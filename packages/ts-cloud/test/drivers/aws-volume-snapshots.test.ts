/**
 * Scheduled volume snapshots: the DLM policy a declaration produces, how a
 * reconcile plans and applies it, and the providers that refuse it.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { ResolvedComputeVolume } from '../../src/drivers/shared/compute-storage'
import type { BoxIamApi } from '../../src/drivers/aws/instance-profile'
import type { BudgetsApi } from '../../src/drivers/aws/budget'
import type { AwsSnapshotPolicyApi } from '../../src/drivers/aws/volume-snapshots'
import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AwsDriver } from '../../src/drivers/aws/driver'
import { applyAwsSnapshotPolicies, AWS_DLM_DEFAULT_ROLE, AWS_DLM_SERVICE_POLICY_ARN, buildAwsSnapshotPolicyDetails, planAwsSnapshotPolicies } from '../../src/drivers/aws/volume-snapshots'
import { planHetznerVolumes } from '../../src/drivers/hetzner/volumes'
import { resolveComputeVolumes } from '../../src/drivers/shared/compute-storage'
import { buildSshComputeStorageScript } from '../../src/drivers/ssh/driver'
import { fakeAws, freshAccountHandlers } from './aws-fake'

const volume = (snapshots: ResolvedComputeVolume['snapshots'], key = 'data'): ResolvedComputeVolume => ({ key, name: `acme-production-${key}`, size: 100, mountPath: `/${key}`, snapshots })

function config(volumes: NonNullable<NonNullable<CloudConfig['infrastructure']>['compute']>['volumes'], provider: 'aws' | 'hetzner' = 'aws'): CloudConfig {
  return {
    project: { name: 'Acme', slug: 'acme', region: 'us-east-1' },
    environments: { production: { type: 'production' } },
    cloud: { provider },
    infrastructure: { compute: { volumes } },
  } as CloudConfig
}

describe('snapshot policy documents', () => {
  it('targets the one volume by name, tags the snapshots and keeps a count', () => {
    expect(buildAwsSnapshotPolicyDetails(volume({ schedule: 'daily', retention: { count: 7 } }), 'acme', 'production')).toEqual({
      PolicyType: 'EBS_SNAPSHOT_MANAGEMENT',
      ResourceTypes: ['VOLUME'],
      TargetTags: [{ Key: 'Name', Value: 'acme-production-data' }],
      Schedules: [{
        Name: 'data snapshots',
        CopyTags: true,
        TagsToAdd: [
          { Key: 'Project', Value: 'acme' },
          { Key: 'Environment', Value: 'production' },
          { Key: 'ts-cloud:snapshot-of', Value: 'acme-production-data' },
        ],
        CreateRule: { Interval: 24, IntervalUnit: 'HOURS', Times: ['03:00'] },
        RetainRule: { Count: 7 },
      }],
    })
  })

  it('maps every schedule form and an age-based retention', () => {
    const rule = (snapshots: ResolvedComputeVolume['snapshots']) => buildAwsSnapshotPolicyDetails(volume(snapshots), 'acme', 'production').Schedules[0]!
    expect(rule({ schedule: 'hourly', at: '00:15', retention: { days: 2 } })).toMatchObject({ CreateRule: { Interval: 1, IntervalUnit: 'HOURS', Times: ['00:15'] }, RetainRule: { Interval: 2, IntervalUnit: 'DAYS' } })
    expect(rule({ schedule: { everyHours: 6 }, retention: { count: 4 } }).CreateRule).toEqual({ Interval: 6, IntervalUnit: 'HOURS', Times: ['03:00'] })
    expect(rule({ schedule: 'weekly', at: '04:30', retention: { count: 4 } }).CreateRule).toEqual({ CronExpression: 'cron(30 4 ? * SUN *)' })
    expect(rule({ schedule: { cron: '0 3 ? * MON-FRI *' }, retention: { count: 4 } }).CreateRule).toEqual({ CronExpression: 'cron(0 3 ? * MON-FRI *)' })
  })

  it('rejects malformed schedules and retention while resolving the volumes', () => {
    for (const [snapshots, message] of [
      [{ schedule: 'monthly', retention: { count: 1 } }, "must be 'hourly', 'daily', 'weekly'"],
      [{ schedule: { everyHours: 5 }, retention: { count: 1 } }, 'everyHours must be one of'],
      [{ schedule: { cron: '0 3 * * *' }, retention: { count: 1 } }, 'six-field AWS cron'],
      [{ schedule: 'daily', at: '3am', retention: { count: 1 } }, 'UTC time as HH:MM'],
      [{ schedule: 'daily', retention: {} }, 'exactly one of count or days'],
      [{ schedule: 'daily', retention: { count: 3, days: 3 } }, 'exactly one of count or days'],
      [{ schedule: 'daily', retention: { count: 0 } }, 'count must be a whole number from 1 to 1000'],
    ] as const)
      expect(() => resolveComputeVolumes(config({ data: { size: 100, mountPath: '/data', snapshots: snapshots as any } }), 'production')).toThrow(message)
  })
})

function fakeDlm(policies: Array<{ id: string, tags: Record<string, string>, details?: unknown, state?: string }> = []) {
  const calls: Array<{ method: string, args: any[] }> = []
  const dlm: AwsSnapshotPolicyApi = {
    getLifecyclePolicies: async () => { calls.push({ method: 'getLifecyclePolicies', args: [] }); return policies.map(policy => ({ PolicyId: policy.id, Tags: policy.tags })) },
    getLifecyclePolicy: async (id: string) => { calls.push({ method: 'getLifecyclePolicy', args: [id] }); const policy = policies.find(p => p.id === id)!; return { PolicyId: id, State: (policy.state ?? 'ENABLED') as any, PolicyDetails: policy.details as any } },
    createLifecyclePolicy: async (input: any) => { calls.push({ method: 'createLifecyclePolicy', args: [input] }); return 'policy-new' },
    updateLifecyclePolicy: async (id: string, input: any) => { calls.push({ method: 'updateLifecyclePolicy', args: [id, input] }) },
    deleteLifecyclePolicy: async (id: string) => { calls.push({ method: 'deleteLifecyclePolicy', args: [id] }) },
  }
  return { dlm, calls, of: (method: string) => calls.filter(call => call.method === method) }
}

function fakeIam(existingRole: boolean) {
  const calls: Array<{ method: string, args: any[] }> = []
  const iam = {
    getRole: async (params: any) => {
      calls.push({ method: 'getRole', args: [params] })
      if (!existingRole) throw new Error('NoSuchEntity: The role with name AWSDataLifecycleManagerDefaultRole cannot be found.')
      return { Arn: 'arn:aws:iam::123456789012:role/AWSDataLifecycleManagerDefaultRole' }
    },
    createRole: async (params: any) => { calls.push({ method: 'createRole', args: [params] }); return { Arn: 'arn:aws:iam::123456789012:role/AWSDataLifecycleManagerDefaultRole' } },
    attachRolePolicy: async (params: any) => { calls.push({ method: 'attachRolePolicy', args: [params] }) },
  }
  return { iam: iam as any, calls }
}

const ownTags = (name: string) => ({ Project: 'acme', Environment: 'production', 'ts-cloud:snapshot-of': name })

describe('reconciling snapshot policies', () => {
  const daily = volume({ schedule: 'daily', retention: { count: 7 } })

  it('creates a missing policy, with the DLM role made on first use, and tags it for the project', async () => {
    const { dlm, of } = fakeDlm([{ id: 'policy-other', tags: { Project: 'other', Environment: 'production', 'ts-cloud:snapshot-of': 'acme-production-data' } }])
    const plans = await planAwsSnapshotPolicies(dlm, 'acme', 'production', [daily])
    expect(plans.map(plan => [plan.volume, plan.action])).toEqual([['acme-production-data', 'create']])
    const { iam, calls } = fakeIam(false)
    await applyAwsSnapshotPolicies(dlm, iam, 'acme', 'production', plans)
    expect(calls.map(call => call.method)).toEqual(['getRole', 'createRole', 'attachRolePolicy'])
    expect(JSON.parse(calls[1]!.args[0].AssumeRolePolicyDocument).Statement[0].Principal.Service).toBe('dlm.amazonaws.com')
    expect(calls[2]!.args[0]).toEqual({ RoleName: AWS_DLM_DEFAULT_ROLE, PolicyArn: AWS_DLM_SERVICE_POLICY_ARN })
    const created = of('createLifecyclePolicy')[0]!.args[0]
    expect(created).toMatchObject({ State: 'ENABLED', ExecutionRoleArn: 'arn:aws:iam::123456789012:role/AWSDataLifecycleManagerDefaultRole', Tags: ownTags('acme-production-data') })
    expect(created.PolicyDetails).toEqual(buildAwsSnapshotPolicyDetails(daily, 'acme', 'production'))
    expect(of('deleteLifecyclePolicy')).toHaveLength(0)
  })

  it('keeps a matching policy, updates a changed or disabled one, and reuses the role', async () => {
    const current = buildAwsSnapshotPolicyDetails(daily, 'acme', 'production')
    const matching = fakeDlm([{ id: 'policy-1', tags: ownTags('acme-production-data'), details: { ...current, PolicyLanguage: 'STANDARD' } }])
    expect((await planAwsSnapshotPolicies(matching.dlm, 'acme', 'production', [daily]))[0]).toMatchObject({ action: 'keep', policyId: 'policy-1' })

    const changed = fakeDlm([{ id: 'policy-1', tags: ownTags('acme-production-data'), details: current }])
    const weekly = volume({ schedule: 'weekly', retention: { days: 30 } })
    const plans = await planAwsSnapshotPolicies(changed.dlm, 'acme', 'production', [weekly])
    expect(plans[0]).toMatchObject({ action: 'update', policyId: 'policy-1' })
    const { iam, calls } = fakeIam(true)
    await applyAwsSnapshotPolicies(changed.dlm, iam, 'acme', 'production', plans)
    expect(calls.map(call => call.method)).toEqual(['getRole'])
    expect(changed.of('updateLifecyclePolicy')[0]!.args).toEqual(['policy-1', expect.objectContaining({ PolicyDetails: buildAwsSnapshotPolicyDetails(weekly, 'acme', 'production') })])

    const disabled = fakeDlm([{ id: 'policy-1', tags: ownTags('acme-production-data'), details: current, state: 'DISABLED' }])
    expect((await planAwsSnapshotPolicies(disabled.dlm, 'acme', 'production', [daily]))[0]!.action).toBe('update')
  })

  it('deletes the policy of a volume whose schedule was removed and never touches its snapshots', async () => {
    const { dlm, of } = fakeDlm([{ id: 'policy-1', tags: ownTags('acme-production-data') }])
    const plans = await planAwsSnapshotPolicies(dlm, 'acme', 'production', [volume(undefined)])
    expect(plans).toEqual([{ volume: 'acme-production-data', action: 'delete', policyId: 'policy-1' }])
    const { iam, calls } = fakeIam(true)
    await applyAwsSnapshotPolicies(dlm, iam, 'acme', 'production', plans)
    expect(of('deleteLifecyclePolicy')[0]!.args).toEqual(['policy-1'])
    expect(calls).toHaveLength(0)
  })

  it('refuses two policies claiming one volume', async () => {
    const { dlm } = fakeDlm([{ id: 'policy-1', tags: ownTags('acme-production-data') }, { id: 'policy-2', tags: ownTags('acme-production-data') }])
    await expect(planAwsSnapshotPolicies(dlm, 'acme', 'production', [daily])).rejects.toThrow('More than one snapshot policy protects volume acme-production-data')
  })
})

describe('the AWS driver applies snapshot policies with the volumes', () => {
  const tags = [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'Role', Value: 'app' }, { Key: 'ManagedBy', Value: 'ts-cloud' }]
  const handlers = (dlm: Record<string, (...args: any[]) => unknown> = {}) => freshAccountHandlers({
    ec2: {
      describeInstances: () => ({ Reservations: [{ Instances: [{ InstanceId: 'i-live', InstanceType: 't3.small', VpcId: 'vpc-1', RootDeviceName: '/dev/sda1', BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeId: 'vol-root' } }], Placement: { AvailabilityZone: 'us-east-1a' }, Tags: tags }] }] }),
      describeSecurityGroups: () => ({ SecurityGroups: [{ GroupId: 'sg-1', GroupName: 'acme-production-app-sg', IpPermissions: [
        { IpProtocol: 'tcp', FromPort: 80, ToPort: 80, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
        { IpProtocol: 'tcp', FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
      ] }] }),
      describeVolumes: (options: { VolumeIds?: string[] }) => {
        if (options.VolumeIds?.[0] === 'vol-root') return { Volumes: [{ VolumeId: 'vol-root', Size: 20 }] }
        if (options.VolumeIds) return { Volumes: [{ VolumeId: options.VolumeIds[0], State: 'available', Attachments: [{ InstanceId: 'i-live', State: 'attached' }], Tags: tags }] }
        return { Volumes: [] }
      },
      createVolume: () => ({ VolumeId: 'vol-data' }),
    },
    ssm: { sendCommand: () => ({ CommandId: 'cmd-1' }), listCommandInvocations: () => [{ InstanceId: 'i-live', Status: 'Success' }] },
    dlm: { getLifecyclePolicies: () => [], createLifecyclePolicy: () => 'policy-new', ...dlm },
  })
  const driverFor = (aws: ReturnType<typeof fakeAws>) => new AwsDriver({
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
    cwd: mkdtempSync(join(tmpdir(), 'ts-cloud-snapshots-')),
    sleep: async () => {},
  })
  const snapshotted = config({ data: { size: 150, mountPath: '/data', snapshots: { schedule: 'daily', retention: { count: 7 } } } })

  it('plans the policy on a dry run without writing it', async () => {
    const aws = fakeAws(handlers())
    const plan = await driverFor(aws).applyComputeChanges({ config: snapshotted, environment: 'production', dryRun: true })
    expect(plan.changes).toContainEqual({ resource: 'acme-production-data', action: 'snapshot-policy-create', detail: 'Snapshot every 24h from 03:00 UTC, keep 7' })
    expect(aws.callsTo('dlm', 'createLifecyclePolicy')).toHaveLength(0)
  })

  it('creates the policy after the volume it targets exists', async () => {
    const aws = fakeAws(handlers())
    await driverFor(aws).applyComputeChanges({ config: snapshotted, environment: 'production' })
    const order = aws.calls.map(call => `${call.service}.${call.method}`)
    expect(order.indexOf('ec2.createVolume')).toBeGreaterThan(-1)
    expect(order.indexOf('dlm.createLifecyclePolicy')).toBeGreaterThan(order.indexOf('ec2.createVolume'))
    expect(aws.callsTo('dlm', 'createLifecyclePolicy')[0]!.args[0].PolicyDetails.TargetTags).toEqual([{ Key: 'Name', Value: 'acme-production-data' }])
  })

  it('does not fail a deploy without snapshots where DLM reads are refused', async () => {
    const aws = fakeAws(handlers({ getLifecyclePolicies: () => { throw new Error('AccessDeniedException: not authorized to perform dlm:GetLifecyclePolicies') } }))
    const plain = config({ data: { size: 150, mountPath: '/data' } })
    await expect(driverFor(aws).applyComputeChanges({ config: plain, environment: 'production', dryRun: true })).resolves.toBeDefined()
    await expect(driverFor(aws).applyComputeChanges({ config: snapshotted, environment: 'production', dryRun: true })).rejects.toThrow('AccessDenied')
  })
})

describe('providers without volume snapshots', () => {
  it('Hetzner refuses a snapshot declaration instead of deploying the volume unprotected', async () => {
    const declarations = resolveComputeVolumes(config({ data: { size: 100, mountPath: '/data', snapshots: { schedule: 'daily', retention: { count: 7 } } } }, 'hetzner'), 'production')
    let listed = false
    await expect(planHetznerVolumes({ listVolumes: async () => { listed = true; return [] } }, { id: 1 } as any, declarations)).rejects.toThrow('Hetzner Cloud has no volume snapshot API')
    expect(listed).toBe(false)
  })

  it('the ssh provider refuses it too', () => {
    const cfg = config({ data: { size: 100, mountPath: '/data', device: '/dev/sdb', snapshots: { schedule: 'daily', retention: { count: 7 } } } })
    expect(() => buildSshComputeStorageScript(cfg, 'production')).toThrow('the ssh provider has none')
  })
})
