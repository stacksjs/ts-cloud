import type { ApplyComputeChangesOptions, CloudConfig, CloudDriver, EnvironmentType, ComputeChangePlan, ComputeStackOutputs, ComputeTarget, FindComputeTargetsOptions, ProvisionComputeOptions, RemoteDeployResult, RunRemoteDeployOptions, UploadReleaseOptions, UploadReleaseResult } from '@ts-cloud/core'
import type { Instance } from '../../aws/ec2'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveAwsInstanceType, resolveProjectStackName } from '@ts-cloud/core'
import { CloudFormationClient } from '../../aws/cloudformation'
import { normalizePublicIpv6 } from '../../deploy/server-dns'
import type { AwsDriverState } from '../shared/driver-state'
import { readDriverState, writeDriverState } from '../shared/driver-state'
import { buildOwnedServicesReconcileScript } from '../shared/compute-provision'
import { buildComputeStorageInstallScript, resolveComputeVolumes } from '../shared/compute-storage'
import { applyAwsVolumes, buildAwsVolumeGrowWaitScript, planAwsVolumes, removeAwsVolumes } from './volumes'
import type { AwsSnapshotPolicyApi, AwsSnapshotPolicyPlan } from './volume-snapshots'
import { applyAwsSnapshotPolicies, describeAwsSnapshotPolicyPlan, planAwsSnapshotPolicies } from './volume-snapshots'
import { DLMClient } from '../../aws/dlm'
import type { ReplaceDeployState, ReplaceDeployTransport, ResolvedReplaceStrategy } from '../shared/replace-deploy'
import { awsReplaceTransport, REPLACEMENT_ROLE } from './replace-transport'
import { summarizeRemoteFailures } from '../shared/remote-failure'
import { buildRootFilesystemGrowScript, planAwsComputeChanges } from './compute-changes'
import { BudgetsClient } from '../../aws/budgets'
import { CloudWatchClient } from '../../aws/cloudwatch'
import { EC2Client } from '../../aws/ec2'
import { IAMClient } from '../../aws/iam'
import { S3Client } from '../../aws/s3'
import { SNSClient } from '../../aws/sns'
import { STSClient } from '../../aws/sts'
import { SSMClient } from '../../aws/ssm'
import type { BoxIamApi } from './instance-profile'
import type { StagingBucketApi } from './staging-bucket'
import { awsStagingBucketName, ensureStagingBucket } from './staging-bucket'
import { ensureBoxInstanceProfile, removeBoxInstanceProfile } from './instance-profile'
import type { AlarmsApi, AlarmTopicApi } from './alarms'
import type { BudgetsApi } from './budget'
import { reconcileAwsBudget } from './budget'
import { buildBoxAlarms, ensureAlarmTopic, reconcileBoxAlarms } from './alarms'
import { ensureElasticIp, releaseElasticIp } from './elastic-ip'
import { UserDataTooLargeError } from '../shared/cloud-init-user-data'
import { assertImageArchitecture, awsBootstrapObjectKey, awsErrorIs, buildAwsBootstrapFetchStub, packAwsUserData, awsRootBlockDeviceMappings, matchesAwsProjectTags, planAwsIngressChanges, awsComputeIngressRules, awsResourceTags, awsSecurityGroupName, buildAwsUserData, encodeUserData, projectResourceTags, resolveAwsImageId, selectProjectSecurityGroup, ubuntuImageParameter } from './provision'

export interface AwsDriverOptions {
  region?: string
  /**
   * Build the EC2 client for a region. Defaults to a real client; tests supply
   * a fake so the driver's decisions can be exercised without AWS.
   */
  ec2Client?: (region: string) => EC2Client
  /** Build the CloudFormation client for a region. Same purpose as {@link ec2Client}. */
  cfnClient?: (region: string) => CloudFormationClient
  /** Build the SSM client for a region (image lookup, Run Command). Same purpose as {@link ec2Client}. */
  ssmClient?: (region: string) => SSMClient
  /** Build the IAM client (global; signed in us-east-1). Same purpose as {@link ec2Client}. */
  iamClient?: () => BoxIamApi
  /** Build the CloudWatch client for a region (box alarms). Same purpose as {@link ec2Client}. */
  cloudWatchClient?: (region: string) => AlarmsApi
  /** Build the SNS client for a region (alarm notifications). Same purpose as {@link ec2Client}. */
  snsClient?: (region: string) => AlarmTopicApi
  /** Build the AWS Budgets client (global). Same purpose as {@link ec2Client}. */
  budgetsClient?: () => BudgetsApi
  /** Build the Data Lifecycle Manager client for a region (volume snapshots). Same purpose as {@link ec2Client}. */
  dlmClient?: (region: string) => AwsSnapshotPolicyApi
  /** The deploying account's id (STS GetCallerIdentity by default). */
  accountId?: () => Promise<string>
  /** Build the S3 client for a region (release staging). Same purpose as {@link ec2Client}. */
  s3Client?: (region: string) => StagingBucketApi
  /**
   * Directory driver state is kept under (see `driver-state`). Defaults to
   * the working directory.
   */
  cwd?: string
  /** Wait between retries. Tests pass one that returns at once. */
  sleep?: (ms: number) => Promise<void>
  /** The clock replace deploys measure warm-up deadlines and retain windows with. */
  now?: () => number
}

/**
 * How long RunInstances keeps being retried while a just-created instance
 * profile propagates through IAM: EC2 refuses a profile seconds old with
 * "Invalid IAM Instance Profile name" although it exists.
 */
const PROFILE_PROPAGATION_ATTEMPTS = 12

/**
 * Wait for cloud-init, then fail with its status and log tail if the first boot
 * failed. Exit 2 is "done with recoverable errors" (deprecated keys and the
 * like) and the box is usable; a box without cloud-init has nothing to wait for.
 */
export const AWS_FIRST_BOOT_WAIT_SCRIPT: string[] = [
  'command -v cloud-init >/dev/null 2>&1 || exit 0',
  'status=0',
  'cloud-init status --wait >/dev/null 2>&1 || status=$?',
  'if [ "$status" -eq 0 ] || [ "$status" -eq 2 ]; then exit 0; fi',
  'echo "First boot failed (cloud-init status exited $status):" >&2',
  'cloud-init status --long >&2 || true',
  'tail -n 40 /var/log/cloud-init-output.log >&2 || true',
  'exit 1',
]
const PROFILE_PROPAGATION_DELAY_MS = 5000

/**
 * Local-state pin (parity with the Hetzner driver's shared-box support): a
 * project riding an instance whose tags belong to another project records
 * `{ "instanceId": "i-..." }` in `storage/cloud/state/<stack>.json`, and target
 * lookups trust that record when the tag scan finds nothing. Exported for
 * tests.
 */
export function readPinnedInstanceId(stackName: string): string | null {
  try {
    const raw = readFileSync(join(process.cwd(), 'storage/cloud/state', `${stackName}.json`), 'utf8')
    const state = JSON.parse(raw) as { instanceId?: unknown }
    return typeof state.instanceId === 'string' && state.instanceId.length > 0 ? state.instanceId : null
  } catch {
    return null
  }
}

/** Whether a reused box has declared size or storage changes to apply. */
function needsComputeChanges(compute: NonNullable<NonNullable<CloudConfig['infrastructure']>['compute']>): boolean {
  return !!(compute.resize || compute.disk?.size !== undefined || compute.volumes || compute.deploymentStorage || compute.persistentStorage)
}

export class AwsDriver implements CloudDriver {
  readonly name = 'aws' as const
  readonly usesCloudFormation = true

  private region: string

  private readonly ec2Client: (region: string) => EC2Client
  private readonly cfnClient: (region: string) => CloudFormationClient
  private readonly ssmClient: (region: string) => SSMClient
  private readonly iamClient: () => BoxIamApi
  private readonly s3Client: (region: string) => StagingBucketApi
  private readonly cloudWatchClient: (region: string) => AlarmsApi
  private readonly budgetsClient: () => BudgetsApi
  private readonly dlmClient: (region: string) => AwsSnapshotPolicyApi
  private readonly accountId: () => Promise<string>
  private readonly snsClient: (region: string) => AlarmTopicApi
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly cwd?: string

  constructor(options: AwsDriverOptions = {}) {
    this.region = options.region || 'us-east-1'
    this.ec2Client = options.ec2Client ?? ((region) => new EC2Client(region))
    this.cfnClient = options.cfnClient ?? ((region) => new CloudFormationClient(region))
    this.ssmClient = options.ssmClient ?? ((region) => new SSMClient(region))
    this.iamClient = options.iamClient ?? (() => new IAMClient('us-east-1'))
    this.s3Client = options.s3Client ?? ((region) => new S3Client(region))
    this.cloudWatchClient = options.cloudWatchClient ?? ((region) => new CloudWatchClient(region))
    this.budgetsClient = options.budgetsClient ?? (() => new BudgetsClient())
    this.dlmClient = options.dlmClient ?? ((region) => new DLMClient(region))
    this.accountId = options.accountId ?? (async () => {
      const account = (await new STSClient('us-east-1').getCallerIdentity()).Account
      if (!account) throw new Error('Could not determine the AWS account id (STS GetCallerIdentity)')
      return account
    })
    this.snsClient = options.snsClient ?? ((region) => new SNSClient(region))
    this.cwd = options.cwd
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = options.now ?? (() => Date.now())
  }

  private resolveRegion(config: CloudConfig): string {
    return config.project.region || this.region
  }

  /**
   * Provision a single Ubuntu EC2 box for the Forge/PHP path — mirroring the
   * Hetzner driver, bypassing the heavy CloudFormation stack. Boots the shared
   * Ubuntu bootstrap (or a baked golden AMI), fronted by a security group, and
   * tagged so deploys (SSM) find it. Idempotent: reuses a running instance.
   *
   * Deploys run over SSM, so the instance needs the SSM agent (in Canonical's
   * images) and an instance profile granting the agent's permissions
   * (AmazonSSMManagedEC2InstanceDefaultPolicy).
   * Unless `compute.server.iamInstanceProfile` names one, a least-privilege
   * role and profile are created for the box (see `ensureBoxInstanceProfile`).
   */
  async provisionComputeInfrastructure(options: ProvisionComputeOptions): Promise<ComputeStackOutputs> {
    const { config, environment } = options
    const region = this.resolveRegion(config)
    const slug = config.project.slug
    const compute = config.infrastructure?.compute
    if (!compute) throw new Error('infrastructure.compute is required to provision AWS compute')

    const ec2 = this.ec2Client(region)
    const stackName = resolveProjectStackName(config, environment)

    // The release staging bucket every site deploy uploads to. Created (or
    // converged) on every provision, before the box that pulls from it.
    const deployBucketName = await ensureStagingBucket(this.s3Client(region), slug, environment, projectResourceTags(config))

    // The project's AWS Budget (infrastructure.budget), created, updated in
    // place, or removed with its declaration.
    await reconcileAwsBudget(this.budgetsClient(), await this.accountId(), config)

    // Idempotency — reuse a running/pending box tagged for this project.
    const existing = await this.findComputeTargets({ slug, environment, role: 'app', region, stackName })
    if (existing.length > 0) {
      const first = existing[0]
      // Network access is reconciled on every provision, so a removed ingress
      // rule is revoked and the address survives a replaced instance. Only on
      // a box this project owns: a pinned shared box belongs to its owner.
      const instance = (await ec2.describeInstances({ InstanceIds: [first.id] })).Reservations?.[0]?.Instances?.[0]
      let publicIp = first.publicIp
      let elasticIpAllocationId: string | undefined
      if (instance?.VpcId && matchesAwsProjectTags(instance.Tags, slug, environment)) {
        await this.ensureSecurityGroup(ec2, config, environment, instance.VpcId)
        const address = await ensureElasticIp(ec2, slug, environment, first.id, projectResourceTags(config))
        publicIp = address.publicIp
        elasticIpAllocationId = address.allocationId
        await this.reconcileAlarms(config, environment, region, first.id)
        // Declared size and disk changes, as on Hetzner, then the owned
        // operational services (Typesense, backups, mail...) so a config change
        // reaches a live box instead of only a brand-new one.
        if (needsComputeChanges(compute)) await this.applyComputeChanges(options)
        await this.reconcileOwnedServices(config, environment, region, first.id)
      }
      await this.recordState(stackName, { region, instanceId: first.id, publicIp, deployBucketName, elasticIpAllocationId })
      return {
        deployBucketName,
        appInstanceId: first.id,
        appPublicIp: publicIp,
        appPublicIpv6: first.publicIpv6,
        sshUser: 'ubuntu',
        deployStoragePath: '/var/ts-cloud/staging',
      }
    }

    const { instanceId, running, profileName } = await this.launchBox(config, environment, region, deployBucketName, 'app')
    // A stable address that outlives this instance (stop/start, replacement).
    const address = await ensureElasticIp(ec2, slug, environment, instanceId, projectResourceTags(config))
    await this.reconcileAlarms(config, environment, region, instanceId)
    // Volumes are formatted and mounted on the box by the storage agent, which
    // needs the first boot (and its Bun) to have finished.
    if (compute.volumes || compute.deploymentStorage || compute.persistentStorage) {
      await this.waitForBoot(region, instanceId)
      await this.applyComputeChanges(options)
      // A service whose data lives on a volume deferred itself at first boot.
      await this.reconcileOwnedServices(config, environment, region, instanceId)
    }
    await this.recordState(stackName, { region, instanceId, publicIp: address.publicIp, deployBucketName, instanceProfile: profileName, elasticIpAllocationId: address.allocationId })
    return {
      deployBucketName,
      appInstanceId: instanceId,
      appPublicIp: address.publicIp,
      appPublicIpv6: normalizePublicIpv6(running.Ipv6Address),
      sshUser: 'ubuntu',
      deployStoragePath: '/var/ts-cloud/staging',
    }
  }


  /**
   * Launch one box from the config: image of the instance type's
   * architecture, the project's security group and instance profile, first
   * boot user data. Tagged with `role`, so a replacement (`app-replacement`)
   * is not a deploy target until the address moves to it.
   */
  private async launchBox(config: CloudConfig, environment: string, region: string, deployBucketName: string, role: string): Promise<{ instanceId: string, running: Instance, profileName: string }> {
    const compute = config.infrastructure?.compute
    if (!compute) throw new Error('infrastructure.compute is required to provision AWS compute')
    const slug = config.project.slug
    const ec2 = this.ec2Client(region)
    const instanceType = resolveAwsInstanceType({
      instanceType: compute.server?.instanceType,
      size: compute.size,
      architecture: compute.architecture,
      fallback: 'small',
    })

    // AMI: explicit golden image, else latest Canonical Ubuntu 24.04 via SSM,
    // in the architecture the instance type runs.
    const configuredImage = resolveAwsImageId(config)
    let imageId: string
    if (configuredImage) {
      imageId = configuredImage
    }
    else {
      const parameter = ubuntuImageParameter(instanceType)
      const param = await this.ssmClient(region).getParameter({ Name: parameter })
      const resolved = param.Parameter?.Value
      if (!resolved) throw new Error(`Could not resolve the Ubuntu 24.04 AMI from SSM parameter ${parameter}`)
      imageId = resolved
    }
    // The image's architecture, root device and root snapshot size decide
    // whether it boots on this type and how the root volume is mapped.
    const image = (await ec2.describeImages({ ImageIds: [imageId] })).Images?.[0]
    if (!image) throw new Error(`Image ${imageId} was not found in ${region}`)
    if (configuredImage) assertImageArchitecture(imageId, image.Architecture, instanceType)
    const blockDeviceMappings = awsRootBlockDeviceMappings(compute.disk, image)

    // A VPC + a subnet to launch into. Prefer a subnet that auto-assigns a
    // public IP, else the instance has no public address for deploys/SSL.
    const vpcs = await ec2.describeVpcs()
    const vpc = (vpcs.Vpcs || []).find((v) => v.IsDefault) || (vpcs.Vpcs || [])[0]
    if (!vpc?.VpcId) throw new Error('No VPC found to launch the instance into')
    const subnets = (await ec2.describeSubnets({ Filters: [{ Name: 'vpc-id', Values: [vpc.VpcId] }] })).Subnets || []
    const subnet = subnets.find((s) => s.MapPublicIpOnLaunch) || subnets[0]
    const subnetId = subnet?.SubnetId
    if (!subnet?.MapPublicIpOnLaunch)
      // eslint-disable-next-line no-console
      console.warn('ts-cloud: no public subnet found; the instance may not get a public IP (deploys/SSL need one).')

    const groupId = await this.ensureSecurityGroup(ec2, config, environment, vpc.VpcId)

    const userData = encodeUserData(await this.firstBootUserData(config, environment, region, deployBucketName))

    // A configured profile is used as-is; otherwise the box gets its own.
    const profile = compute.server?.iamInstanceProfile
      ? { name: compute.server.iamInstanceProfile, created: false }
      : await ensureBoxInstanceProfile(this.iamClient(), config, environment)

    const launch = () => ec2.runInstances({
      ImageId: imageId,
      InstanceType: instanceType,
      MinCount: 1,
      MaxCount: 1,
      SecurityGroupIds: [groupId],
      SubnetId: subnetId,
      UserData: userData,
      IamInstanceProfile: { Name: profile.name },
      BlockDeviceMappings: blockDeviceMappings,
      MetadataOptions: { HttpTokens: 'required', HttpEndpoint: 'enabled' },
      TagSpecifications: [
        {
          ResourceType: 'instance',
          Tags: [{ Key: 'Name', Value: `${slug}-${environment}-${role}` }, ...awsResourceTags(slug, environment, role, projectResourceTags(config))],
        },
        // The root volume too, so it is found (and costed) with its instance.
        { ResourceType: 'volume', Tags: [{ Key: 'Name', Value: `${slug}-${environment}-${role}-root` }, ...awsResourceTags(slug, environment, 'root-volume', projectResourceTags(config))] },
      ],
    })
    const run = await this.launchWithProfileRetry(launch, profile.created)

    const instanceId = run.Instances?.[0]?.InstanceId
    if (!instanceId) throw new Error('RunInstances did not return an instance id')

    const running = await ec2.waitForInstanceState(instanceId, 'running')
    if (!running) throw new Error(`Instance ${instanceId} did not reach 'running' before timeout`)
    return { instanceId, running, profileName: profile.name }
  }

  /**
   * The transport a replace deploy (`compute.deployStrategy: { type: 'replace' }`)
   * runs on, for `runReplaceDeploy`, `rollbackReplaceDeploy` and
   * `finalizeReplaceDeploy`. `deploy` ships the release to exactly the box it
   * is given; the owned services are reconciled on that box first. The record
   * is kept in driver state, which also names the box holding the address.
   */
  replaceDeployTransport(options: { config: CloudConfig, environment: EnvironmentType, strategy: ResolvedReplaceStrategy, deploy: (target: ComputeTarget) => Promise<void> }): ReplaceDeployTransport {
    const { config, environment } = options
    if (config.cloud?.attachTo) throw new Error('Only the compute owner may replace the server')
    const region = this.resolveRegion(config)
    const stackName = resolveProjectStackName(config, environment)
    const transport = awsReplaceTransport({
      ec2: this.ec2Client(region),
      config,
      environment,
      strategy: options.strategy,
      launch: async () => {
        const deployBucketName = await ensureStagingBucket(this.s3Client(region), config.project.slug, environment, projectResourceTags(config))
        const { instanceId } = await this.launchBox(config, environment, region, deployBucketName, REPLACEMENT_ROLE)
        await this.waitForBoot(region, instanceId)
        return instanceId
      },
      run: (instanceId, commands, comment, timeoutSeconds) => this.runOnBox(region, instanceId, commands, comment, timeoutSeconds),
      deploy: async (target) => {
        await this.reconcileOwnedServices(config, environment, region, target.id)
        await options.deploy(target)
      },
      save: (state) => this.recordState(stackName, { region, replace: state, instanceId: state.serving === 'replacement' && state.replacement ? state.replacement.id : state.old.id }),
      now: this.now,
      sleep: this.sleep,
    })
    return {
      ...transport,
      // The box's status-check alarms (and EC2 recovery) follow the address.
      switchAddress: async (target) => {
        await transport.switchAddress(target)
        await this.reconcileAlarms(config, environment, region, target.id)
      },
    }
  }

  /** The last replace deploy's record, if there was one. */
  async readReplaceState(config: CloudConfig, environment: EnvironmentType): Promise<ReplaceDeployState | undefined> {
    const state = await readDriverState<AwsDriverState>(resolveProjectStackName(config, environment), this.cwd)
    return state?.provider === 'aws' ? state.replace : undefined
  }

  /**
   * Converge an existing box to config without deploying sites: security
   * group rules, root volume growth (filesystem grown online over SSM), and,
   * only when `compute.resize` asks, the instance type (stop, modify, start).
   * With `dryRun` it returns the plan and changes nothing.
   */
  async applyComputeChanges(options: ApplyComputeChangesOptions): Promise<ComputeChangePlan> {
    const { config, environment } = options
    if (config.cloud?.attachTo) throw new Error('Only the compute owner may reconcile server size and storage')
    const region = this.resolveRegion(config)
    const slug = config.project.slug
    const ec2 = this.ec2Client(region)

    const owned = (await ec2.describeInstances({
      Filters: [
        { Name: 'tag:Project', Values: [slug] },
        { Name: 'tag:Environment', Values: [environment] },
        { Name: 'tag:Role', Values: ['app'] },
        { Name: 'instance-state-name', Values: ['running', 'pending', 'stopped'] },
      ],
    })).Reservations?.flatMap(reservation => reservation.Instances ?? []) ?? []
    const instance = owned[0]
    if (!instance?.InstanceId) throw new Error('No existing compute instance found; provision the server first')
    const instanceId = instance.InstanceId

    const rootVolumeId = instance.BlockDeviceMappings?.find(mapping => mapping.DeviceName === instance.RootDeviceName)?.Ebs?.VolumeId
    const rootVolume = rootVolumeId ? (await ec2.describeVolumes({ VolumeIds: [rootVolumeId] })).Volumes?.[0] : undefined
    const sgName = awsSecurityGroupName(slug, environment)
    const securityGroup = instance.VpcId
      ? (await ec2.describeSecurityGroups({ Filters: [{ Name: 'group-name', Values: [sgName] }, { Name: 'vpc-id', Values: [instance.VpcId] }] })).SecurityGroups?.[0]
      : undefined

    const { plan, resizeTo, growRootTo } = planAwsComputeChanges(config, environment, { instance, rootVolume, securityGroup }, { storageOnly: options.storageOnly })
    const compute = config.infrastructure?.compute
    const declaredVolumes = resolveComputeVolumes(config, environment)
    const volumes = await planAwsVolumes(ec2, instance, slug, environment, declaredVolumes)
    plan.changes.push(...volumes.flatMap(volume => volume.actions.map(action => ({ resource: volume.declaration.name, action, detail: `${volume.declaration.size} GB at ${volume.declaration.mountPath}` }))))
    const snapshotPolicies = await this.planSnapshotPolicies(region, slug, environment, declaredVolumes, projectResourceTags(config))
    plan.changes.push(...snapshotPolicies.filter(policy => policy.action !== 'keep').map(policy => ({ resource: policy.volume, action: `snapshot-policy-${policy.action}`, detail: describeAwsSnapshotPolicyPlan(policy) })))
    if (compute?.deploymentStorage) plan.changes.push({ resource: compute.deploymentStorage.volume, action: 'place-deployments', detail: `Reconcile release directories on the volume; ${compute.deploymentStorage.migrateExisting ? 'verify and migrate existing files' : 'refuse nonempty directories'}` })
    if (compute?.persistentStorage) plan.changes.push({ resource: compute.persistentStorage.volume, action: 'place-persistent-data', detail: `Verify and migrate ${compute.persistentStorage.paths.length} persistent directories with declared writers stopped during cutover` })
    if (options.dryRun) return plan

    if (instance.VpcId) await this.ensureSecurityGroup(ec2, config, environment, instance.VpcId)
    if (growRootTo !== undefined && rootVolumeId) {
      await ec2.modifyVolume({ VolumeId: rootVolumeId, Size: growRootTo })
      await this.runOnBox(region, instanceId, buildRootFilesystemGrowScript(growRootTo), 'ts-cloud grow root filesystem', 900)
    }
    const mounted = await applyAwsVolumes(ec2, instance, slug, environment, volumes, this.sleep, projectResourceTags(config))
    // After the volumes exist and carry their Name tags, which the policies target.
    await applyAwsSnapshotPolicies(this.dlmClient(region), this.iamClient(), slug, environment, snapshotPolicies, projectResourceTags(config))
    if (compute?.volumes || compute?.deploymentStorage) {
      const grown = volumes.filter(volume => volume.actions.includes('grow')).map(volume => ({ device: mounted.find(m => m.key === volume.declaration.key)!.device, size: volume.declaration.size }))
      await this.runOnBox(region, instanceId, [
        'set -e',
        ...buildAwsVolumeGrowWaitScript(grown),
        ...buildComputeStorageInstallScript({ volumes: mounted, deploymentStorage: compute?.deploymentStorage, persistentStorage: compute?.persistentStorage, webRoot: '/var/www' }),
      ], 'ts-cloud apply configured compute storage', 7200)
    }
    if (resizeTo) {
      await ec2.stopInstances([instanceId])
      if (!await ec2.waitForInstanceState(instanceId, 'stopped', { maxWaitMs: 600000 })) throw new Error(`Instance ${instanceId} did not stop; its type was not changed`)
      await ec2.modifyInstanceType({ InstanceId: instanceId, InstanceType: resizeTo })
      await ec2.startInstances([instanceId])
      if (!await ec2.waitForInstanceState(instanceId, 'running', { maxWaitMs: 600000 })) throw new Error(`Instance ${instanceId} did not come back after the resize to ${resizeTo}`)
    }
    return plan
  }

  /**
   * The snapshot policies the declared volumes need. When no volume declares
   * snapshots this still looks, so a schedule removed from config takes its
   * policy with it; an account that refuses DLM reads there cannot have had
   * ts-cloud create a policy, so there is nothing to remove.
   */
  private async planSnapshotPolicies(region: string, slug: string, environment: string, volumes: ReturnType<typeof resolveComputeVolumes>, extraTags: Record<string, string> = {}): Promise<AwsSnapshotPolicyPlan[]> {
    if (!volumes.length) return []
    try {
      return await planAwsSnapshotPolicies(this.dlmClient(region), slug, environment, volumes, extraTags)
    }
    catch (error) {
      if (!volumes.some(volume => volume.snapshots) && awsErrorIs(error, 'AccessDenied', 'UnauthorizedOperation', 'not authorized'))
        return []
      throw error
    }
  }

  /**
   * Re-apply the box owner's operational services (the same script the
   * Hetzner and ssh drivers run on a reused box). Idempotent, so it is safe on
   * every provision; a failure carries the remote error output.
   */
  private async reconcileOwnedServices(config: CloudConfig, environment: string, region: string, instanceId: string): Promise<void> {
    const scripts = buildOwnedServicesReconcileScript(config, environment)
    if (!scripts.length) return
    await this.runOnBox(region, instanceId, ['set -e', ...scripts], 'ts-cloud reconcile owned services', 1800)
  }

  /**
   * Wait until a new instance answers SSM and its first boot has finished.
   * A first boot that failed is an error here, with cloud-init's own account
   * of it: carrying on surfaced it later as a step's missing prerequisite
   * ("Configured compute storage requires Bun on the host").
   * The SSM agent registers a minute or so after launch, and until then
   * SendCommand refuses the instance id.
   */
  private async waitForBoot(region: string, instanceId: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.runOnBox(region, instanceId, AWS_FIRST_BOOT_WAIT_SCRIPT, 'ts-cloud wait for first boot', 3600)
        return
      }
      catch (error) {
        if (!awsErrorIs(error, 'InvalidInstanceId') || attempt >= 40) throw error
        await this.sleep(15000)
      }
    }
  }

  /** Run a script on one instance over SSM, throwing with the remote output on failure. */
  private async runOnBox(region: string, instanceId: string, commands: string[], comment: string, timeoutSeconds: number): Promise<void> {
    const result = await this.runSsm(region, { targets: [{ id: instanceId }], commands, comment, timeoutSeconds })
    if (!result.success) throw new Error(`${comment} failed on ${instanceId}: ${result.error ?? 'unknown error'}`)
  }

  /**
   * Find or create the app security group in `vpcId` and reconcile its
   * inbound rules to config: missing rules are authorized and rules no
   * longer declared are revoked. A same-named group in another VPC is never
   * reused.
   */
  private async ensureSecurityGroup(ec2: EC2Client, config: CloudConfig, environment: string, vpcId: string): Promise<string> {
    const slug = config.project.slug
    const sgName = awsSecurityGroupName(slug, environment)
    const found = await ec2.describeSecurityGroups({
      Filters: [
        { Name: 'group-name', Values: [sgName] },
        { Name: 'vpc-id', Values: [vpcId] },
      ],
    })
    const group = found.SecurityGroups?.[0]
    let groupId = group?.GroupId
    if (!groupId) {
      const created = await ec2.createSecurityGroup({
        GroupName: sgName,
        Description: `ts-cloud ${slug}/${environment} app`,
        VpcId: vpcId,
        // Tagged so teardown can tell a group ts-cloud created from one it
        // merely found under the same name.
        TagSpecifications: [{ ResourceType: 'security-group', Tags: awsResourceTags(slug, environment, 'app', projectResourceTags(config)) }],
      })
      groupId = created.GroupId
      if (!groupId) throw new Error(`CreateSecurityGroup returned no id for ${sgName}`)
    }
    const changes = planAwsIngressChanges(group?.IpPermissions ?? [], awsComputeIngressRules(config, environment))
    if (changes.revoke.length > 0)
      await ec2.revokeSecurityGroupIngress({ GroupId: groupId, IpPermissions: changes.revoke })
    if (changes.authorize.length > 0) {
      await ec2.authorizeSecurityGroupIngress({ GroupId: groupId, IpPermissions: changes.authorize }).catch((e: unknown) => {
        if (!awsErrorIs(e, 'InvalidPermission.Duplicate')) throw e
      })
    }
    return groupId
  }

  /**
   * The bootstrap as user data: compressed when only that fits; when even
   * that is too large, a fetch-and-run stub with the bootstrap itself in the
   * staging bucket (which the instance profile can read).
   */
  private async firstBootUserData(config: CloudConfig, environment: string, region: string, bucket: string): Promise<string | Buffer> {
    const bootstrap = buildAwsUserData(config, environment)
    try {
      return packAwsUserData(bootstrap)
    }
    catch (error) {
      if (!(error instanceof UserDataTooLargeError)) throw error
      const key = awsBootstrapObjectKey(bootstrap)
      await this.s3Client(region).putObject({ bucket, key, body: bootstrap, contentType: 'text/x-shellscript', tags: projectResourceTags(config) })
      return packAwsUserData(buildAwsBootstrapFetchStub(bucket, key, region))
    }
  }

  /**
   * Reconcile the box's CloudWatch alarms to `compute.monitoring.alarms`,
   * pointed at `instanceId`. With no alarms declared, any left from earlier
   * config are deleted.
   */
  private async reconcileAlarms(config: CloudConfig, environment: string, region: string, instanceId: string): Promise<void> {
    const slug = config.project.slug
    const monitoring = config.infrastructure?.compute?.monitoring
    const alarms = typeof monitoring === 'object' ? monitoring.alarms : undefined
    const topicArn = alarms ? await ensureAlarmTopic(this.snsClient(region), slug, environment, alarms.notify, projectResourceTags(config)) : undefined
    const desired = alarms ? buildBoxAlarms({ slug, environment, region, instanceId, alarms, topicArn, extraTags: projectResourceTags(config) }) : []
    await reconcileBoxAlarms(this.cloudWatchClient(region), slug, environment, desired)
  }

  /** Merge what provisioning learned into the stack's driver state. */
  private async recordState(stackName: string, update: Omit<AwsDriverState, 'provider' | 'stackName'>): Promise<void> {
    const previous = await readDriverState<AwsDriverState>(stackName, this.cwd)
    const base = previous?.provider === 'aws' ? previous : undefined
    await writeDriverState(stackName, { ...base, ...update, provider: 'aws', stackName }, this.cwd)
  }

  /**
   * RunInstances, retried while a profile created moments ago propagates.
   * Only that one eventual-consistency error is retried, and only a bounded
   * number of times; anything else fails at once.
   */
  private async launchWithProfileRetry<T>(launch: () => Promise<T>, profileIsNew: boolean): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await launch()
      }
      catch (error) {
        const propagating = awsErrorIs(error, 'Invalid IAM Instance Profile', 'iamInstanceProfile', 'InvalidParameterValue')
          && /instance profile/i.test(error instanceof Error ? error.message : String(error))
        if (!profileIsNew || !propagating || attempt >= PROFILE_PROPAGATION_ATTEMPTS) throw error
        await this.sleep(PROFILE_PROPAGATION_DELAY_MS)
      }
    }
  }

  /**
   * Terminate the lightweight EC2 box and delete the security group ts-cloud
   * created for it.
   *
   * Only this project's own resources are removed: the group must sit in the
   * VPC the instances ran in, and must not be tagged for another project. A
   * group ts-cloud found rather than created is left where it is.
   */
  async destroyCompute(options: ProvisionComputeOptions): Promise<{ destroyed: string[] }> {
    const { config, environment } = options
    const slug = config.project.slug
    const region = this.resolveRegion(config)
    const ec2 = this.ec2Client(region)
    const destroyed: string[] = []

    const targets = await this.findComputeTargets({ slug, environment, role: 'app', region })
    const ids = targets.map((t) => t.id)

    // Read the VPC before the instances go away — afterwards there is nothing
    // left to place the security group by.
    let vpcId: string | undefined
    if (ids.length > 0) {
      const described = await ec2.describeInstances({ InstanceIds: ids }).catch(() => ({ Reservations: [] }))
      vpcId = described.Reservations?.flatMap((reservation) => reservation.Instances ?? []).find((i) => i.VpcId)?.VpcId
    }

    if (ids.length > 0) {
      await ec2.terminateInstances(ids)
      destroyed.push(...ids.map((id) => `instance ${id}`))
      // The SG can't be deleted until the ENIs detach; wait then retry.
      await Promise.all(ids.map((id) => ec2.waitForInstanceState(id, 'terminated').catch(() => undefined)))
    }

    const sgName = awsSecurityGroupName(slug, environment)
    const filters: { Name: string; Values: string[] }[] = [{ Name: 'group-name', Values: [sgName] }]
    if (vpcId) filters.push({ Name: 'vpc-id', Values: [vpcId] })

    const found = await ec2.describeSecurityGroups({ Filters: filters }).catch(() => ({ SecurityGroups: [] }))
    const group = selectProjectSecurityGroup(found.SecurityGroups ?? [], { slug, environment, vpcId })

    if (group?.GroupId) {
      for (let i = 0; i < 10; i++) {
        try {
          await ec2.deleteSecurityGroup(group.GroupId)
          destroyed.push(`security group ${sgName}`)
          break
        }
        catch {
          await this.sleep(3000)
        }
      }
    }

    // Volumes outlive the instance unless declared with deleteProtection: false.
    const declaredVolumes = resolveComputeVolumes(config, environment)
    if (declaredVolumes.some(volume => volume.deleteProtection === false))
      destroyed.push(...await removeAwsVolumes(ec2, slug, environment, declaredVolumes, this.sleep))

    // Alarms watch an instance that no longer exists.
    destroyed.push(...(await reconcileBoxAlarms(this.cloudWatchClient(region), slug, environment, [])).deleted.map(name => `alarm ${name}`))

    // The address is released once its instance is gone.
    destroyed.push(...await releaseElasticIp(ec2, slug, environment))

    // The role and profile go once nothing runs as them. A configured profile
    // was never ts-cloud's, and one not tagged for this project is left alone.
    if (!config.infrastructure?.compute?.server?.iamInstanceProfile)
      destroyed.push(...await removeBoxInstanceProfile(this.iamClient(), slug, environment))
    return { destroyed }
  }

  async getComputeOutputs(options: ProvisionComputeOptions): Promise<ComputeStackOutputs> {
    return (await this.resolveOutputs(options)).outputs
  }

  /**
   * Outputs from the CloudFormation stack when there is one, else from the
   * lightweight box: its instance by tag, and the staging bucket the driver
   * creates for it.
   */
  private async resolveOutputs(options: ProvisionComputeOptions): Promise<{ lightweight: boolean, outputs: ComputeStackOutputs }> {
    const region = this.resolveRegion(options.config)
    const stackName = resolveProjectStackName(options.config, options.environment)
    const cfn = this.cfnClient(region)
    try {
      const outputs = await cfn.getStackOutputs(stackName)
      return {
        lightweight: false,
        outputs: {
          deployBucketName: outputs.deployBucketName,
          appInstanceId: outputs.appInstanceId,
          appPublicIp: outputs.appPublicIp,
          sshUser: 'ec2-user',
        },
      }
    } catch (err: unknown) {
      // Only fall back for "stack does not exist" (the lightweight EC2 boot
      // path creates no CloudFormation stack). Rethrow transient/permission
      // errors so they aren't masked as a missing stack.
      if (!/does not exist|ValidationError/i.test(err instanceof Error ? err.message : '')) throw err
      // Tag-based lookup of the instance booted by provisionComputeInfrastructure.
      const targets = await this.findComputeTargets({
        slug: options.config.project.slug,
        environment: options.environment,
        role: 'app',
        region,
        stackName,
      })
      const first = targets[0]
      const state = await readDriverState<AwsDriverState>(stackName, this.cwd)
      return {
        lightweight: true,
        outputs: {
          deployBucketName: (state?.provider === 'aws' ? state.deployBucketName : undefined)
            ?? awsStagingBucketName(options.config.project.slug, options.environment),
          appInstanceId: first?.id,
          appPublicIp: first?.publicIp,
          appPublicIpv6: first?.publicIpv6,
          sshUser: 'ubuntu',
          deployStoragePath: '/var/ts-cloud/staging',
        },
      }
    }
  }

  async uploadRelease(options: UploadReleaseOptions): Promise<UploadReleaseResult> {
    const region = this.resolveRegion(options.config)
    const { lightweight, outputs } = await this.resolveOutputs({
      config: options.config,
      environment: options.environment,
    })

    const s3 = this.s3Client(region)
    let bucket = outputs.deployBucketName
    if (lightweight) {
      // The lightweight path owns its staging bucket: make sure it exists
      // (a deploy from a checkout that never provisioned, or a bucket removed
      // by hand) rather than failing on a name nothing created.
      bucket = await ensureStagingBucket(s3, options.config.project.slug, options.environment, projectResourceTags(options.config))
    }
    if (!bucket) {
      throw new Error('No deployBucketName in stack outputs. Re-deploy infrastructure to add the staging bucket.')
    }

    await s3.putObject({
      bucket,
      key: options.remoteKey,
      body: readFileSync(options.localPath),
      contentType: 'application/gzip',
      tags: projectResourceTags(options.config),
    })

    return { artifactRef: `s3://${bucket}/${options.remoteKey}` }
  }

  async findComputeTargets(options: FindComputeTargetsOptions): Promise<ComputeTarget[]> {
    // A caller that resolved the region from config passes it; otherwise the
    // driver's own region stands in. Without this, a driver whose region
    // differs from `config.project.region` would scan one region while
    // provision and destroy act on another.
    const region = options.region ?? this.region
    const ec2 = this.ec2Client(region)
    const filters = [
      { Name: 'tag:Project', Values: [options.slug] },
      { Name: 'tag:Environment', Values: [options.environment] },
      { Name: 'tag:Role', Values: [options.role || 'app'] },
      { Name: 'instance-state-name', Values: ['running', 'pending'] },
    ]

    const result = await ec2.describeInstances({ Filters: filters })
    const targets = this.reservationsToTargets(result.Reservations)
    if (targets.length > 0 || (options.role || 'app') !== 'app') return targets

    // Tag scan found nothing. Parity with the Hetzner driver's state pinning:
    // a project riding a shared instance (tagged for another project) records
    // its instance id locally, or has it in its own CloudFormation stack
    // outputs. Resolve by id — filtered to live instances, so a terminated
    // pin is never targeted.
    const stackName = options.stackName ?? `${options.slug}-${options.environment}`
    let pinnedId = readPinnedInstanceId(stackName)
    if (!pinnedId) {
      try {
        pinnedId = (await this.cfnClient(region).getStackOutputs(stackName)).appInstanceId ?? null
      } catch {
        pinnedId = null // no stack (lightweight boot path) — nothing to pin from
      }
    }
    if (!pinnedId) return []

    try {
      const pinned = await ec2.describeInstances({
        InstanceIds: [pinnedId],
        Filters: [{ Name: 'instance-state-name', Values: ['running', 'pending'] }],
      })
      return this.reservationsToTargets(pinned.Reservations)
    } catch {
      return [] // stale pin at a terminated/foreign instance
    }
  }

  private reservationsToTargets(reservations?: { Instances?: Instance[] }[]): ComputeTarget[] {
    const targets: ComputeTarget[] = []
    for (const reservation of reservations || []) {
      for (const instance of reservation.Instances || []) {
        if (!instance.InstanceId) continue
        const nameTag = instance.Tags?.find((tag) => tag.Key === 'Name')?.Value
        targets.push({
          id: instance.InstanceId,
          name: nameTag,
          publicIp: instance.PublicIpAddress,
          publicIpv6: normalizePublicIpv6(instance.Ipv6Address),
          privateIp: instance.PrivateIpAddress,
          status: instance.State?.Name,
        })
      }
    }
    return targets
  }

  /**
   * SSM AWS-RunShellScript executes the joined commands with `/bin/sh` (dash on
   * Ubuntu), which rejects bash-only syntax like `set -o pipefail`. Our deploy
   * scripts are bash, so run them through a bash heredoc.
   */
  private bashWrap(commands: string[]): string[] {
    return ["bash <<'TS_CLOUD_BASH_EOF'", commands.join('\n'), 'TS_CLOUD_BASH_EOF']
  }

  async runRemoteDeploy(options: RunRemoteDeployOptions): Promise<RemoteDeployResult> {
    // The config's region when the caller resolved one: SSM commands must go
    // where findComputeTargets looked, not wherever this driver was built.
    return this.runSsm(options.region ?? this.region, options)
  }

  private async runSsm(region: string, options: RunRemoteDeployOptions): Promise<RemoteDeployResult> {
    const ssm = this.ssmClient(region)

    if (options.targets.length > 0) {
      const sendResult = await ssm.sendCommand({
        InstanceIds: options.targets.map((target) => target.id),
        DocumentName: 'AWS-RunShellScript',
        Parameters: { commands: this.bashWrap(options.commands) },
        TimeoutSeconds: options.timeoutSeconds || 600,
        Comment: options.comment,
      })

      if (!sendResult.CommandId) {
        return { success: false, instanceCount: 0, perInstance: [], error: 'Failed to send SSM command' }
      }

      return this.pollSsmCommand(
        ssm,
        sendResult.CommandId,
        options.targets.length,
        // Give the poller the caller's timeout (plus a grace margin so SSM's
        // own TimedOut status lands first) instead of giving up at a hardcoded
        // 10 minutes while a long deploy is legitimately still running.
        ((options.timeoutSeconds || 600) + 30) * 1000,
      )
    }

    if (!options.tags || Object.keys(options.tags).length === 0) {
      return { success: false, instanceCount: 0, perInstance: [], error: 'No targets or tags provided for AWS deploy' }
    }

    const result = await ssm.sendCommandByTags({
      tags: options.tags,
      commands: this.bashWrap(options.commands),
      timeoutSeconds: options.timeoutSeconds || 600,
      comment: options.comment,
    })

    return {
      success: result.success,
      instanceCount: result.instanceCount,
      perInstance: result.perInstance.map((item) => ({
        instanceId: item.instanceId,
        status: item.status,
        output: item.output,
        error: item.error,
      })),
      error: result.error,
    }
  }

  private async pollSsmCommand(
    ssm: SSMClient,
    commandId: string,
    expectedCount: number,
    maxWait = 600000,
  ): Promise<RemoteDeployResult> {
    const pollInterval = 3000
    const startTime = Date.now()
    const terminalStatuses = new Set(['Success', 'Failed', 'Cancelled', 'TimedOut'])
    let lastInvocations: Array<{
      InstanceId: string
      Status?: string
      StandardOutputContent?: string
      StandardErrorContent?: string
    }> = []

    while (Date.now() - startTime < maxWait) {
      await this.sleep(pollInterval)
      try {
        const invocations = await ssm.listCommandInvocations({ CommandId: commandId, Details: true })
        lastInvocations = invocations
        if (
          lastInvocations.length >= expectedCount &&
          lastInvocations.every((i) => terminalStatuses.has(i.Status || ''))
        ) {
          break
        }
      } catch {
        // keep polling
      }
    }

    const perInstance = lastInvocations.map((item) => ({
      instanceId: item.InstanceId,
      status: item.Status || 'Unknown',
      output: item.StandardOutputContent,
      error: item.StandardErrorContent,
    }))

    const success = perInstance.length > 0 && perInstance.every((item) => item.status === 'Success')
    return {
      success,
      instanceCount: perInstance.length,
      perInstance,
      // Include each failing invocation's StandardErrorContent — callers report
      // `result.error` alone, so without this the reason is captured and then
      // dropped on the floor.
      error: success
        ? undefined
        : summarizeRemoteFailures(perInstance, 'One or more SSM command invocations failed'),
    }
  }
}
