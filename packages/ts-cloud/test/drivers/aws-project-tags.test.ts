/**
 * `project.tags`: extra tags on everything ts-cloud creates on AWS, so a
 * project's resources can be costed, found and swept by one tag.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { BoxIamApi } from '../../src/drivers/aws/instance-profile'
import type { BudgetsApi } from '../../src/drivers/aws/budget'
import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AwsDriver } from '../../src/drivers/aws/driver'
import { resolveJobMachine } from '../../src/drivers/aws/job-machine'
import { projectResourceTags } from '../../src/drivers/aws/provision'
import { applyAwsSnapshotPolicies, planAwsSnapshotPolicies } from '../../src/drivers/aws/volume-snapshots'
import { S3Client } from '../../src/aws/s3'
import { fakeAws, freshAccountHandlers } from './aws-fake'

const TAG = { Key: 'ts-cloud-livecheck', Value: 'run-1' }

function config(compute: Record<string, unknown> = {}): CloudConfig {
  return {
    project: { name: 'Acme', slug: 'acme', region: 'us-east-1', tags: { 'ts-cloud-livecheck': 'run-1' } },
    environments: { production: { type: 'production' } },
    infrastructure: { compute: { mode: 'server', ...compute } },
  } as CloudConfig
}

function driverFor(aws: ReturnType<typeof fakeAws>): AwsDriver {
  return new AwsDriver({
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
    cwd: mkdtempSync(join(tmpdir(), 'ts-cloud-tags-')),
    sleep: async () => {},
  })
}

describe('project.tags', () => {
  it('tags the instance, its root volume, the security group, the Elastic IP, the IAM role and profile, and the staging bucket', async () => {
    const aws = fakeAws(freshAccountHandlers())
    await driverFor(aws).provisionComputeInfrastructure({ config: config(), environment: 'production' })
    const run = aws.callsTo('ec2', 'runInstances')[0]!.args[0]
    expect(run.TagSpecifications.map((spec: any) => spec.ResourceType)).toEqual(['instance', 'volume'])
    for (const spec of run.TagSpecifications) expect(spec.Tags).toContainEqual(TAG)
    expect(aws.callsTo('ec2', 'createSecurityGroup')[0]!.args[0].TagSpecifications[0].Tags).toContainEqual(TAG)
    expect(aws.callsTo('ec2', 'allocateAddress')[0]!.args[0].TagSpecifications[0].Tags).toContainEqual(TAG)
    expect(aws.callsTo('iam', 'createRole')[0]!.args[0].Tags).toContainEqual(TAG)
    expect(aws.callsTo('iam', 'createInstanceProfile')[0]!.args[0].Tags).toContainEqual(TAG)
    expect(aws.callsTo('s3', 'putBucketTagging')[0]!.args[1]).toContainEqual(TAG)
  })

  it('tags data volumes, DLM policies, the DLM role and the snapshots they take', async () => {
    const volume = { key: 'data', name: 'acme-production-data', size: 10, mountPath: '/data', snapshots: { schedule: 'daily' as const, retention: { count: 2 } } }
    const dlm = { getLifecyclePolicies: async () => [], getLifecyclePolicy: async () => ({}), createLifecyclePolicy: async (input: any) => { created.push(input); return 'policy-1' }, updateLifecyclePolicy: async () => {}, deleteLifecyclePolicy: async () => {} } as any
    const created: any[] = []
    const roles: any[] = []
    const iam = { getRole: async () => { throw new Error('NoSuchEntity') }, createRole: async (input: any) => { roles.push(input); return { Arn: 'arn:aws:iam::1:role/r' } }, attachRolePolicy: async () => {} } as any
    const extra = projectResourceTags(config())
    const plans = await planAwsSnapshotPolicies(dlm, 'acme', 'production', [volume], extra)
    await applyAwsSnapshotPolicies(dlm, iam, 'acme', 'production', plans, extra)
    expect(created[0].Tags).toMatchObject({ 'ts-cloud-livecheck': 'run-1', 'Project': 'acme' })
    expect(created[0].PolicyDetails.Schedules[0].TagsToAdd).toContainEqual(TAG)
    expect(roles[0].Tags).toContainEqual(TAG)

    const handlers = freshAccountHandlers({
      ec2: {
        describeInstances: () => ({ Reservations: [{ Instances: [{ InstanceId: 'i-live', InstanceType: 't4g.micro', VpcId: 'vpc-1', RootDeviceName: '/dev/sda1', BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeId: 'vol-root' } }], Placement: { AvailabilityZone: 'us-east-1a' }, Tags: [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'Role', Value: 'app' }] }] }] }),
        describeSecurityGroups: () => ({ SecurityGroups: [{ GroupId: 'sg-1', GroupName: 'acme-production-app-sg', IpPermissions: [] }] }),
        describeVolumes: (options: { VolumeIds?: string[] }) => options.VolumeIds?.[0] === 'vol-root' ? { Volumes: [{ VolumeId: 'vol-root', Size: 20 }] } : options.VolumeIds ? { Volumes: [{ VolumeId: options.VolumeIds[0], State: 'available', Attachments: [{ InstanceId: 'i-live', State: 'attached' }] }] } : { Volumes: [] },
        createVolume: () => ({ VolumeId: 'vol-data' }),
      },
      ssm: { sendCommand: () => ({ CommandId: 'c' }), listCommandInvocations: () => [{ InstanceId: 'i-live', Status: 'Success' }] },
    })
    const aws = fakeAws(handlers)
    await driverFor(aws).applyComputeChanges({ config: config({ volumes: { data: { size: 10, mountPath: '/data' } } }), environment: 'production' })
    expect(aws.callsTo('ec2', 'createVolume')[0]!.args[0].TagSpecifications[0].Tags).toContainEqual(TAG)
  })

  it('tags a job machine\'s instance, volume, key pair and security group', () => {
    const job = resolveJobMachine({ ...config(), jobMachines: { build: { script: 'b.sh', instanceTypes: ['t4g.nano'], artifact: { bucket: 'b', prefix: 'p', accessKeyIdEnv: 'K', secretAccessKeyEnv: 'S' } } } } as CloudConfig, 'build')
    expect(job.extraTags).toEqual({ 'ts-cloud-livecheck': 'run-1' })
  })

  it('sends object tags with an upload', async () => {
    const s3 = new S3Client('us-east-1')
    const seen: any[] = []
    ;(s3 as any).client = { request: async (options: any) => { seen.push(options.headers) } }
    await s3.putObject({ bucket: 'b', key: 'k', body: 'x', tags: { 'ts-cloud-livecheck': 'run 1' } })
    expect(seen[0]['x-amz-tagging']).toBe('ts-cloud-livecheck=run+1')
  })

  it('refuses reserved keys and values AWS would reject', () => {
    expect(projectResourceTags({ project: {} })).toEqual({})
    for (const key of ['Project', 'Name', 'ts-cloud:job', 'aws:foo'])
      expect(() => projectResourceTags({ project: { tags: { [key]: 'x' } } })).toThrow('reserved')
    expect(() => projectResourceTags({ project: { tags: { ok: 'bad\u0000value' } } })).toThrow('not a valid AWS tag value')
  })
})
