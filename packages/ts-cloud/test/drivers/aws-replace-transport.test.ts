/**
 * A replace deploy on the AWS driver, end to end against a stateful fake of
 * EC2, EBS and SSM: roles, the Elastic IP, restored and moved volumes, warm-up
 * failure, rollback and finalize.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { BoxIamApi } from '../../src/drivers/aws/instance-profile'
import type { BudgetsApi } from '../../src/drivers/aws/budget'
import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AwsDriver } from '../../src/drivers/aws/driver'
import { replaceHealthCheckTarget } from '../../src/drivers/aws/replace-transport'
import { finalizeReplaceDeploy, resolveReplaceStrategy, rollbackReplaceDeploy, runReplaceDeploy } from '../../src/drivers/shared/replace-deploy'
import { fakeAws, freshAccountHandlers } from './aws-fake'

type Tag = { Key: string, Value: string }

function world() {
  const instances = new Map<string, any>()
  const volumes = new Map<string, any>()
  const address = { AllocationId: 'eipalloc-1', PublicIp: '198.51.100.20', InstanceId: 'i-old', Tags: [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'Role', Value: 'app' }, { Key: 'ManagedBy', Value: 'ts-cloud' }] }
  const commands: Array<{ instance: string, script: string }> = []
  let failHealth = false
  let failWhen: ((command: { instance: string, script: string }) => boolean) | undefined
  let next = 0
  const project = (role: string): Tag[] => [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'Role', Value: role }, { Key: 'ManagedBy', Value: 'ts-cloud' }]
  instances.set('i-old', { InstanceId: 'i-old', State: { Name: 'running' }, PrivateIpAddress: '10.0.0.4', Placement: { AvailabilityZone: 'us-east-1a' }, BlockDeviceMappings: [], Tags: project('app') })
  volumes.set('vol-uploads', { VolumeId: 'vol-uploads', State: 'in-use', Size: 50, AvailabilityZone: 'us-east-1a', Attachments: [{ InstanceId: 'i-old', State: 'attached' }], Tags: [{ Key: 'Name', Value: 'acme-production-uploads' }, ...project('volume')] })
  volumes.set('vol-index', { VolumeId: 'vol-index', State: 'in-use', Size: 100, AvailabilityZone: 'us-east-1a', Attachments: [{ InstanceId: 'i-old', State: 'attached' }], Tags: [{ Key: 'Name', Value: 'acme-production-index' }, ...project('volume')] })

  const tagMatches = (tags: Tag[] = [], filters: Array<{ Name: string, Values: string[] }> = []) => filters.every((filter) => {
    if (filter.Name.startsWith('tag:')) return tags.some(tag => tag.Key === filter.Name.slice(4) && filter.Values.includes(tag.Value))
    if (filter.Name === 'tag-key') return tags.some(tag => filter.Values.includes(tag.Key))
    return true
  })
  const setTags = (target: any, tags: Tag[]) => {
    for (const tag of tags) target.Tags = [...target.Tags.filter((t: Tag) => t.Key !== tag.Key), tag]
  }

  const handlers = freshAccountHandlers({
    ec2: {
      describeInstances: (params: any) => {
        const list = params?.InstanceIds ? params.InstanceIds.map((id: string) => instances.get(id)).filter(Boolean) : [...instances.values()].filter(instance => tagMatches(instance.Tags, params?.Filters) && (params?.Filters?.find((f: any) => f.Name === 'instance-state-name')?.Values ?? ['running']).includes(instance.State.Name))
        return { Reservations: [{ Instances: list }] }
      },
      runInstances: (params: any) => {
        const id = `i-new${next++ || ''}`
        instances.set(id, { InstanceId: id, State: { Name: 'running' }, PrivateIpAddress: '10.0.0.5', Placement: { AvailabilityZone: 'us-east-1a' }, BlockDeviceMappings: [], Tags: params.TagSpecifications[0].Tags })
        return { Instances: [{ InstanceId: id }] }
      },
      waitForInstanceState: (id: string) => instances.get(id),
      createTags: ({ Resources, Tags }: { Resources: string[], Tags: Tag[] }) => {
        for (const id of Resources) setTags(instances.get(id) ?? volumes.get(id), Tags)
      },
      terminateInstances: (ids: string[]) => {
        for (const id of ids) {
          instances.get(id).State = { Name: 'terminated' }
          for (const volume of volumes.values()) if (volume.Attachments?.some((a: any) => a.InstanceId === id)) { volume.Attachments = []; volume.State = 'available' }
        }
        return {}
      },
      describeVolumes: (params: any) => {
        if (params?.VolumeIds) return { Volumes: params.VolumeIds.map((id: string) => volumes.get(id)).filter(Boolean) }
        const attachment = params?.Filters?.find((f: any) => f.Name === 'attachment.instance-id')?.Values?.[0]
        return { Volumes: [...volumes.values()].filter(volume => tagMatches(volume.Tags, params?.Filters) && (!attachment || volume.Attachments?.some((a: any) => a.InstanceId === attachment))) }
      },
      describeSnapshots: () => ({ Snapshots: [
        { SnapshotId: 'snap-old', State: 'completed', StartTime: '2026-11-30T03:00:00Z', VolumeSize: 100, Tags: [{ Key: 'Project', Value: 'acme' }, { Key: 'ts-cloud:snapshot-of', Value: 'acme-production-index' }] },
        { SnapshotId: 'snap-new', State: 'completed', StartTime: '2026-12-01T03:00:00Z', VolumeSize: 100, Tags: [{ Key: 'Project', Value: 'acme' }, { Key: 'ts-cloud:snapshot-of', Value: 'acme-production-index' }] },
      ] }),
      createVolume: (params: any) => {
        const id = `vol-restored${volumes.size}`
        volumes.set(id, { VolumeId: id, State: 'available', Size: params.Size, SnapshotId: params.SnapshotId, AvailabilityZone: params.AvailabilityZone, Attachments: [], Tags: params.TagSpecifications[0].Tags })
        return { VolumeId: id }
      },
      attachVolume: ({ VolumeId, InstanceId }: any) => { const volume = volumes.get(VolumeId); volume.Attachments = [{ InstanceId, State: 'attached' }]; volume.State = 'in-use' },
      detachVolume: ({ VolumeId }: any) => { const volume = volumes.get(VolumeId); volume.Attachments = []; volume.State = 'available' },
      deleteVolume: (id: string) => { volumes.delete(id) },
      describeAddresses: () => ({ Addresses: [address] }),
      associateAddress: ({ InstanceId }: any) => { address.InstanceId = InstanceId },
    },
    ssm: {
      sendCommand: (params: any) => {
        const script = params.Parameters.commands.join('\n')
        commands.push({ instance: params.InstanceIds[0], script })
        return { CommandId: `cmd-${commands.length}` }
      },
      listCommandInvocations: ({ CommandId }: any) => {
        const command = commands[Number(CommandId.slice(4)) - 1]!
        const failed = (failHealth && command.script.includes('curl -fsS -o /dev/null')) || !!failWhen?.(command)
        return [{ InstanceId: command.instance, Status: failed ? 'Failed' : 'Success', StandardErrorContent: failed ? 'curl: (22) 503' : '' }]
      },
    },
  })
  return { instances, volumes, address, commands, handlers, roleOf: (id: string) => instances.get(id)?.Tags.find((t: Tag) => t.Key === 'Role')?.Value, failHealth: () => { failHealth = true }, failWhen: (test: typeof failWhen) => { failWhen = test } }
}

const config: CloudConfig = {
  project: { name: 'Acme', slug: 'acme', region: 'us-east-1' },
  environments: { production: { type: 'production' } },
  sites: { web: { domain: 'acme.example', port: 3000, root: '.', start: 'bun run start' } },
  infrastructure: {
    compute: {
      mode: 'server',
      volumes: {
        index: { size: 100, mountPath: '/data/index', snapshots: { schedule: 'daily', retention: { count: 7 } } },
        uploads: { size: 50, mountPath: '/data/uploads' },
      },
      deployStrategy: { type: 'replace', warmUp: { command: 'systemctl start acme-index-warm', healthCheck: { path: '/health' } }, timeoutSeconds: 120, retainOldForMinutes: 30, volumes: { index: 'from-snapshot', uploads: 'move' } },
    },
  },
} as CloudConfig

function setup() {
  const w = world()
  const aws = fakeAws(w.handlers)
  let clock = Date.parse('2026-12-01T12:00:00Z')
  const deployed: string[] = []
  const driver = new AwsDriver({
    region: 'us-east-1',
    ec2Client: aws.client('ec2'),
    cfnClient: aws.client('cfn'),
    ssmClient: aws.client('ssm'),
    iamClient: () => aws.client<BoxIamApi>('iam')('us-east-1'),
    s3Client: aws.client('s3'),
    cloudWatchClient: aws.client('cloudwatch'),
    snsClient: aws.client('sns'),
    budgetsClient: () => aws.client<BudgetsApi>('budgets')('us-east-1'),
    dlmClient: aws.client('dlm'),
    accountId: async () => '123456789012',
    cwd: mkdtempSync(join(tmpdir(), 'ts-cloud-replace-')),
    sleep: async (ms) => { clock += ms },
    now: () => clock,
  })
  const strategy = resolveReplaceStrategy(config)!
  const transport = driver.replaceDeployTransport({ config, environment: 'production', strategy, deploy: async (target) => { deployed.push(target.id) } })
  // A later `cloud deploy:rollback` or finalize runs in a new process, with a transport that has seen nothing.
  const freshTransport = () => driver.replaceDeployTransport({ config, environment: 'production', strategy, deploy: async (target) => { deployed.push(target.id) } })
  return { w, aws, driver, strategy, transport, freshTransport, deployed, advance: (ms: number) => { clock += ms } }
}

describe('a replace deploy on AWS', () => {
  it('launches a replacement that is not a deploy target, warms it on restored data, then moves the address and roles', async () => {
    const { w, aws, driver, strategy, transport, deployed } = setup()
    const state = await runReplaceDeploy(transport, strategy)
    expect(state).toMatchObject({ phase: 'retaining', serving: 'replacement', old: { id: 'i-old' }, replacement: { id: 'i-new' } })

    // Launched as a replacement, not Role=app, and only it got the release.
    expect(aws.callsTo('ec2', 'runInstances')[0]!.args[0].TagSpecifications[0].Tags).toContainEqual({ Key: 'Role', Value: 'app-replacement' })
    expect(deployed).toEqual(['i-new'])

    // The index came from the newest snapshot and now carries the volume's name;
    // the original is retired but kept.
    const restored = [...w.volumes.values()].find(volume => volume.SnapshotId)!
    expect(restored.SnapshotId).toBe('snap-new')
    expect(restored.Attachments[0].InstanceId).toBe('i-new')
    expect(restored.Tags).toContainEqual({ Key: 'Name', Value: 'acme-production-index' })
    expect(w.volumes.get('vol-index').Tags).toContainEqual({ Key: 'Name', Value: 'acme-production-index-retired' })

    // Uploads moved: released on the old box, attached and mounted on the new one.
    expect(w.volumes.get('vol-uploads').Attachments[0].InstanceId).toBe('i-new')
    const onOld = w.commands.filter(c => c.instance === 'i-old').map(c => c.script)
    expect(onOld.some(script => script.includes('systemd-escape -p --suffix=mount') && script.includes("'/data/uploads'"))).toBe(true)
    const onNew = w.commands.filter(c => c.instance === 'i-new').map(c => c.script)
    expect(onNew.some(script => script.includes('systemctl start acme-index-warm'))).toBe(true)
    // No rpx in front: the Bun site answers on its own port, not :80.
    expect(onNew.some(script => script.includes("curl -fsS -o /dev/null --max-time 10 -H 'Host: acme.example' 'http://127.0.0.1:3000/health'"))).toBe(true)

    // The address and the roles moved together.
    expect(w.address.InstanceId).toBe('i-new')
    expect(w.roleOf('i-new')).toBe('app')
    expect(w.roleOf('i-old')).toBe('app-standby')
    expect(await driver.readReplaceState(config, 'production')).toMatchObject({ phase: 'retaining' })
  })

  it('removes the replacement and its restored volume when the health check never passes, leaving the old box serving', async () => {
    const { w, strategy, transport } = setup()
    w.failHealth()
    const state = await runReplaceDeploy(transport, strategy)
    expect(state.phase).toBe('aborted')
    expect(state.error).toContain('never passed its health check /health')
    expect(w.instances.get('i-new').State.Name).toBe('terminated')
    expect([...w.volumes.values()].some(volume => volume.SnapshotId)).toBe(false)
    expect(w.address.InstanceId).toBe('i-old')
    expect(w.roleOf('i-old')).toBe('app')
    expect(w.volumes.get('vol-uploads').Attachments[0].InstanceId).toBe('i-old')
  })

  it('rolls back by address within the window: volumes, names and roles return, the replacement goes', async () => {
    const { w, strategy, transport } = setup()
    const retaining = await runReplaceDeploy(transport, strategy)
    const before = w.commands.length
    const state = await rollbackReplaceDeploy(transport, retaining)
    expect(state).toMatchObject({ phase: 'rolled-back', serving: 'old' })
    expect(w.address.InstanceId).toBe('i-old')
    expect(w.roleOf('i-old')).toBe('app')
    expect(w.volumes.get('vol-uploads').Attachments[0].InstanceId).toBe('i-old')
    expect(w.volumes.get('vol-index').Tags).toContainEqual({ Key: 'Name', Value: 'acme-production-index' })
    expect([...w.volumes.values()].some(volume => volume.SnapshotId)).toBe(false)
    expect(w.instances.get('i-new').State.Name).toBe('terminated')
    // Nothing was redeployed onto the old box: the services the move stopped are started again.
    expect(w.commands.slice(before).some(c => c.instance === 'i-old' && c.script.includes('xargs -r systemctl start'))).toBe(true)
  })

  it('rolls back from a new process: the old box is sent every volume it has, not only the one coming back', async () => {
    const { w, strategy, transport, freshTransport } = setup()
    const retaining = await runReplaceDeploy(transport, strategy)
    const before = w.commands.length
    const state = await rollbackReplaceDeploy(freshTransport(), retaining)
    expect(state.phase).toBe('rolled-back')
    // The storage agent refuses a policy that drops a volume it manages, so the
    // policy mounting uploads on the old box must still name its index.
    const mountOnOld = w.commands.slice(before).find(c => c.instance === 'i-old' && c.script.includes('"id":"vol-uploads"'))!
    expect(mountOnOld.script).toContain('"id":"vol-index"')
  })

  it('a rollback whose mount fails on the old box gives the volume back to the replacement, which keeps serving', async () => {
    const { w, driver, strategy, transport, freshTransport } = setup()
    const retaining = await runReplaceDeploy(transport, strategy)
    w.failWhen(c => c.instance === 'i-old' && c.script.includes('"id":"vol-uploads"'))
    const before = w.commands.length
    const error = await rollbackReplaceDeploy(freshTransport(), retaining).then(() => undefined, (e: Error) => e)
    expect(error?.message).toContain('Rollback failed moving volume uploads to i-old')
    expect(error?.message).toContain('i-new keeps serving with its volumes')
    // Back where it was serving from, mounted with the replacement's other volume, its users started again.
    expect(w.volumes.get('vol-uploads').Attachments[0].InstanceId).toBe('i-new')
    const remount = w.commands.slice(before).filter(c => c.instance === 'i-new' && c.script.includes('"id":"vol-uploads"'))
    expect(remount.at(-1)!.script).toMatch(/"id":"vol-restored\d+"/)
    expect(w.commands.slice(before).some(c => c.instance === 'i-new' && c.script.includes('xargs -r systemctl start'))).toBe(true)
    expect(w.address.InstanceId).toBe('i-new')
    expect(w.roleOf('i-new')).toBe('app')
    expect(w.instances.get('i-new').State.Name).toBe('running')
    // Still retaining, with uploads still recorded as moved: a later rollback or finalize works from here.
    expect(await driver.readReplaceState(config, 'production')).toMatchObject({ phase: 'retaining', moved: ['uploads'] })
    w.failWhen(undefined)
    expect((await rollbackReplaceDeploy(freshTransport(), retaining)).phase).toBe('rolled-back')
    expect(w.volumes.get('vol-uploads').Attachments[0].InstanceId).toBe('i-old')
  })

  it('terminates the old box only after the retain window, keeping its protected retired volume', async () => {
    const { w, strategy, transport, advance } = setup()
    const retaining = await runReplaceDeploy(transport, strategy)
    expect((await finalizeReplaceDeploy(transport, retaining)).phase).toBe('retaining')
    expect(w.instances.get('i-old').State.Name).toBe('running')
    advance(30 * 60_000)
    expect((await finalizeReplaceDeploy(transport, retaining)).phase).toBe('done')
    expect(w.instances.get('i-old').State.Name).toBe('terminated')
    expect(w.volumes.has('vol-index')).toBe(true)
  })
})

describe('replaceHealthCheckTarget', () => {
  const web = { domain: 'acme.example', port: 3000, root: '.', start: 'bun run start' }
  const base = (compute: object = {}): CloudConfig => ({ ...config, sites: { web }, infrastructure: { compute: { mode: 'server', ...compute } } }) as CloudConfig

  it('uses the site port when no gateway fronts the box', () => {
    expect(replaceHealthCheckTarget(base(), {})).toEqual({ port: 3000, host: 'acme.example' })
  })

  it('uses the rpx gateway on :80 when rpx fronts the box', () => {
    expect(replaceHealthCheckTarget(base({ proxy: { engine: 'rpx' } }), {})).toEqual({ port: 80, host: 'acme.example' })
  })

  it('checks the site the host names, and :80 for a site with no port (nginx)', () => {
    const cfg = { ...base(), sites: { docs: { domain: 'docs.acme.example', root: 'dist' }, web } } as CloudConfig
    expect(replaceHealthCheckTarget(cfg, { host: 'acme.example' })).toEqual({ port: 3000, host: 'acme.example' })
    expect(replaceHealthCheckTarget(cfg, {})).toEqual({ port: 80, host: 'docs.acme.example' })
  })

  it('keeps an explicit port', () => {
    expect(replaceHealthCheckTarget(base(), { port: 8080 })).toEqual({ port: 8080, host: 'acme.example' })
  })
})
