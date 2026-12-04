import type { CloudConfig, CloudDriver, ComputeTarget, EnvironmentType } from '@ts-cloud/core'
import type { ECSClient, LambdaClient } from '../aws'
import type { RuntimeDiscoveryAdapter, RuntimeDiscoveryContext, RuntimeInventory } from './model'
import { resolveCloudProvider, resolveDeploymentMode } from '@ts-cloud/core'
import { ECSClient as LiveECSClient, LambdaClient as LiveLambdaClient } from '../aws'
import { createCloudDriver } from '../drivers'
import { ecsWorkloads, lambdaWorkloads } from './adapters/aws'
import { DockerDiscoveryAdapter } from './adapters/docker'
import { SystemdDiscoveryAdapter } from './adapters/systemd'
import { discoverRuntimeInventory } from './inventory'

interface EcsReader extends Pick<
  ECSClient,
  'listClusters' | 'listServices' | 'describeServices' | 'listTasks' | 'describeTasks'
> {
  describeTaskDefinition?: ECSClient['describeTaskDefinition']
}
interface LambdaReader extends Pick<LambdaClient, 'listFunctions'> {}

export interface RuntimeServiceDependencies {
  driver?: CloudDriver
  ecs?: EcsReader
  lambda?: LambdaReader
}

function commandOutput(result: Awaited<ReturnType<CloudDriver['runRemoteDeploy']>>, source: string): string {
  if (!result.success) throw new Error(result.error || result.perInstance?.[0]?.error || `${source} discovery failed`)
  return result.perInstance?.[0]?.output ?? ''
}

function systemdDiscoveryScript(): string[] {
  // Read one coherent snapshot. Per-unit, per-property commands can exhaust the
  // inventory deadline on an otherwise healthy host with many system services.
  const properties = 'Id,LoadState,ActiveState,SubState,Description,UnitFileState,MainPID,MemoryCurrent,NRestarts,ActiveEnterTimestamp,FragmentPath,WorkingDirectory,User'
  return [
    'set -uo pipefail',
    'command -v systemctl >/dev/null 2>&1 || { echo "systemctl is unavailable" >&2; exit 127; }',
    `systemctl show --no-pager --all --property=${properties} -- '*.service' | awk '`,
    'BEGIN { RS = ""; FS = "\\n"; count = split("Id LoadState ActiveState SubState Description UnitFileState MainPID MemoryCurrent NRestarts ActiveEnterTimestamp FragmentPath WorkingDirectory User", keys, " ") }',
    '{',
    '  for (key in values) delete values[key]',
    '  for (line = 1; line <= NF; line++) {',
    '    separator = index($line, "=")',
    '    if (separator == 0) continue',
    '    key = substr($line, 1, separator - 1)',
    '    value = substr($line, separator + 1)',
    '    gsub(/[\\t\\r]/, " ", value)',
    '    values[key] = value',
    '  }',
    '  if (values["Id"] == "") next',
    '  printf "TSCLOUD_SYSTEMD"',
    '  for (field = 1; field <= count; field++) printf "\\t%s", values[keys[field]]',
    '  printf "\\n"',
    '}',
    "'",
  ]
}

function dockerDiscoveryScript(): string[] {
  return [
    'set -uo pipefail',
    'if ! command -v docker >/dev/null 2>&1; then echo "[]"; exit 0; fi',
    'ids=$(docker ps -aq)',
    'if [ -z "$ids" ]; then echo "[]"; else docker inspect $ids; fi',
  ]
}

function targetAdapter(
  provider: 'systemd' | 'docker',
  driver: CloudDriver,
  target: ComputeTarget,
  config: CloudConfig,
  environment: EnvironmentType,
): RuntimeDiscoveryAdapter {
  const id = `${provider}:${target.id}`
  const read = async (): Promise<string> =>
    commandOutput(
      await driver.runRemoteDeploy({
        targets: [target],
        commands: provider === 'systemd' ? systemdDiscoveryScript() : dockerDiscoveryScript(),
        timeoutSeconds: 30,
        comment: `ts-cloud runtime discovery:${provider}`,
        tags: { Project: config.project.slug, Environment: environment, Role: 'app' },
        region: config.project.region,
      }),
      id,
    )
  return provider === 'systemd' ? new SystemdDiscoveryAdapter(read, id) : new DockerDiscoveryAdapter(read, id)
}

async function collectPages<T>(
  read: (nextToken?: string) => Promise<{ items: T[]; nextToken?: string }>,
  maxPages = 100,
): Promise<T[]> {
  const items: T[] = []
  let nextToken: string | undefined
  for (let page = 0; page < maxPages; page++) {
    const result = await read(nextToken)
    items.push(...result.items)
    if (!result.nextToken) return items
    nextToken = result.nextToken
  }
  throw new Error(`Provider pagination exceeded ${maxPages} pages`)
}

export class EcsRuntimeAdapter implements RuntimeDiscoveryAdapter {
  readonly id = 'ecs:aws'
  readonly provider = 'ecs' as const
  constructor(
    private readonly client: EcsReader,
    private readonly prefix: string,
  ) {}

  async discover(context: RuntimeDiscoveryContext): Promise<import('./model').RuntimeWorkload[]> {
    const clusters = await collectPages(async (nextToken) => {
      const page = await this.client.listClusters({ nextToken, maxResults: 100 })
      return { items: page.clusterArns ?? [], nextToken: page.nextToken }
    })
    const services = []
    const tasks = []
    const taskDefinitions: any[] = []
    for (const cluster of clusters) {
      const serviceArns = (
        await collectPages(async (nextToken) => {
          const page = await this.client.listServices(cluster, { nextToken, maxResults: 100 })
          return { items: page.serviceArns ?? [], nextToken: page.nextToken }
        })
      ).filter((arn) => arn.split('/').at(-1)?.startsWith(this.prefix))
      for (let index = 0; index < serviceArns.length; index += 10) {
        const described = await this.client.describeServices({
          cluster,
          services: serviceArns.slice(index, index + 10),
        })
        services.push(...(described.services ?? []))
      }
      for (const service of services.filter((item) => item.clusterArn === cluster || !item.clusterArn)) {
        const taskArns = await collectPages(async (nextToken) => {
          const page = await this.client.listTasks(cluster, service.serviceName, { nextToken, maxResults: 100 })
          return { items: page.taskArns ?? [], nextToken: page.nextToken }
        })
        for (let index = 0; index < taskArns.length; index += 100) {
          const described = await this.client.describeTasks(cluster, taskArns.slice(index, index + 100))
          tasks.push(...(described.tasks ?? []))
        }
      }
    }
    if (this.client.describeTaskDefinition) {
      for (const arn of [
        ...new Set(services.map((service) => service.taskDefinition).filter((value): value is string => !!value)),
      ]) {
        const described = await this.client.describeTaskDefinition(arn)
        if (described.taskDefinition) taskDefinitions.push(described.taskDefinition)
      }
    }
    return ecsWorkloads(services, tasks, context, this.id, taskDefinitions)
  }
}

export class LambdaRuntimeAdapter implements RuntimeDiscoveryAdapter {
  readonly id = 'lambda:aws'
  readonly provider = 'lambda' as const
  constructor(
    private readonly client: LambdaReader,
    private readonly prefix: string,
  ) {}
  async discover(context: RuntimeDiscoveryContext): Promise<import('./model').RuntimeWorkload[]> {
    const functions = (
      await collectPages(async (Marker) => {
        const page = await this.client.listFunctions({ Marker, MaxItems: 50 })
        return { items: page.Functions ?? [], nextToken: page.NextMarker }
      })
    ).filter((fn) => fn.FunctionName?.startsWith(this.prefix))
    return lambdaWorkloads(functions, context, this.id)
  }
}

export async function createRuntimeAdapters(
  config: CloudConfig,
  environment: EnvironmentType,
  dependencies: RuntimeServiceDependencies = {},
): Promise<RuntimeDiscoveryAdapter[]> {
  const adapters: RuntimeDiscoveryAdapter[] = []
  const mode = resolveDeploymentMode(config)
  const provider = resolveCloudProvider(config)
  const profile = config.aws?.profile
  const region = config.aws?.region ?? config.project.region ?? 'us-east-1'
  const prefix = `${config.project.slug}-${environment}`

  if (mode !== 'serverless') {
    const driver = dependencies.driver ?? createCloudDriver({ config })
    const targets = await driver.findComputeTargets({ slug: config.project.slug, environment, role: 'app' })
    for (const target of targets) {
      adapters.push(targetAdapter('systemd', driver, target, config, environment))
      adapters.push(targetAdapter('docker', driver, target, config, environment))
    }
  }
  if (provider === 'aws') {
    adapters.push(new EcsRuntimeAdapter(dependencies.ecs ?? new LiveECSClient(region, profile), prefix))
    adapters.push(new LambdaRuntimeAdapter(dependencies.lambda ?? new LiveLambdaClient(region, profile), prefix))
  }
  return adapters
}

export async function resolveRuntimeInventory(
  config: CloudConfig,
  environment: EnvironmentType,
  dependencies: RuntimeServiceDependencies = {},
): Promise<RuntimeInventory> {
  const context = { project: config.project.slug, environment }
  try {
    return await discoverRuntimeInventory(await createRuntimeAdapters(config, environment, dependencies), context)
  } catch (error: any) {
    return {
      generatedAt: new Date().toISOString(),
      workloads: [],
      sources: [
        {
          id: 'runtime:bootstrap',
          provider: resolveCloudProvider(config) === 'aws' ? 'ecs' : 'systemd',
          status: 'error',
          discoveredAt: new Date().toISOString(),
          staleAfterSeconds: 60,
          itemCount: 0,
          message: String(error?.message ?? error).slice(0, 500),
        },
      ],
      degraded: true,
    }
  }
}
