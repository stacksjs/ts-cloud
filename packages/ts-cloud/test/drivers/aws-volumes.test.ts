/**
 * EBS volumes for the lightweight AWS box, and pre-attached disks on the ssh
 * provider: plan, apply, reuse and grow, against a recording fake.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { Instance } from '../../src/aws/ec2'
import type { AwsVolumeApi } from '../../src/drivers/aws/volumes'
import { describe, expect, it } from 'bun:test'
import { applyAwsVolumes, awsVolumeDevicePath, planAwsVolumes, removeAwsVolumes } from '../../src/drivers/aws/volumes'
import { computeStorageAgent } from '../../src/drivers/shared/compute-storage-agent'
import { resolveComputeVolumes } from '../../src/drivers/shared/compute-storage'
import { buildSshComputeStorageScript } from '../../src/drivers/ssh/driver'
import { fakeAws } from './aws-fake'

const tags = [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'ManagedBy', Value: 'ts-cloud' }]

function config(volumes: NonNullable<NonNullable<CloudConfig['infrastructure']>['compute']>['volumes']): CloudConfig {
  return {
    project: { name: 'Acme', slug: 'acme', region: 'us-east-1' },
    environments: { production: { type: 'production' } },
    infrastructure: { compute: { volumes } },
  }
}

const instance: Instance = {
  InstanceId: 'i-live',
  Placement: { AvailabilityZone: 'us-east-1a' },
  RootDeviceName: '/dev/sda1',
  BlockDeviceMappings: [{ DeviceName: '/dev/sda1' }],
}

const data = { data: { size: 150, mountPath: '/data' } }
const noSleep = async (): Promise<void> => {}

function ec2With(volumes: unknown[]) {
  const aws = fakeAws({
    ec2: {
      describeVolumes: (options: { VolumeIds?: string[] }) => {
        if (options.VolumeIds) return { Volumes: [{ VolumeId: options.VolumeIds[0], State: 'available', Size: 150, Attachments: [{ InstanceId: 'i-live', State: 'attached' }], Tags: tags }] }
        return { Volumes: volumes }
      },
      createVolume: () => ({ VolumeId: 'vol-0abc' }),
    },
  })
  return { aws, ec2: aws.client<AwsVolumeApi>('ec2')('us-east-1') }
}

describe('planAwsVolumes', () => {
  it('creates and attaches a missing volume', async () => {
    const { ec2 } = ec2With([])
    const plans = await planAwsVolumes(ec2, instance, 'acme', 'production', resolveComputeVolumes(config(data), 'production'))
    expect(plans.map(plan => plan.actions)).toEqual([['create', 'attach', 'mount']])
  })

  it('reuses an attached volume without reattaching, and grows it when the size goes up', async () => {
    const existing = { VolumeId: 'vol-1', Size: 100, AvailabilityZone: 'us-east-1a', State: 'in-use', Attachments: [{ InstanceId: 'i-live', State: 'attached' }], Tags: [...tags, { Key: 'Name', Value: 'acme-production-data' }] }
    const { ec2 } = ec2With([existing])
    const plans = await planAwsVolumes(ec2, instance, 'acme', 'production', resolveComputeVolumes(config(data), 'production'))
    expect(plans[0]!.actions).toEqual(['grow', 'mount'])
  })

  it('refuses to shrink, to steal a volume from another instance, or to cross zones', async () => {
    const named = { Key: 'Name', Value: 'acme-production-data' }
    const declarations = resolveComputeVolumes(config(data), 'production')
    await expect(planAwsVolumes(ec2With([{ VolumeId: 'vol-1', Size: 200, AvailabilityZone: 'us-east-1a', Tags: [...tags, named] }]).ec2, instance, 'acme', 'production', declarations)).rejects.toThrow(/Refusing to shrink volume acme-production-data: 200 GB to 150 GB/)
    await expect(planAwsVolumes(ec2With([{ VolumeId: 'vol-1', Size: 150, AvailabilityZone: 'us-east-1a', Attachments: [{ InstanceId: 'i-other', State: 'attached' }], Tags: [...tags, named] }]).ec2, instance, 'acme', 'production', declarations)).rejects.toThrow(/attached to i-other/)
    await expect(planAwsVolumes(ec2With([{ VolumeId: 'vol-1', Size: 150, AvailabilityZone: 'us-east-1b', Tags: [...tags, named] }]).ec2, instance, 'acme', 'production', declarations)).rejects.toThrow(/in us-east-1b, the instance is in us-east-1a/)
  })
})

describe('applyAwsVolumes', () => {
  it('creates an encrypted, tagged gp3 volume in the instance zone and attaches it on a free device', async () => {
    const { aws, ec2 } = ec2With([])
    const declarations = resolveComputeVolumes(config({ data: { size: 150, mountPath: '/data', throughput: 250 } }), 'production')
    const plans = await planAwsVolumes(ec2, instance, 'acme', 'production', declarations)
    const mounted = await applyAwsVolumes(ec2, instance, 'acme', 'production', plans, noSleep)
    const created = aws.callsTo('ec2', 'createVolume')[0]!.args[0]
    expect(created).toMatchObject({ AvailabilityZone: 'us-east-1a', Size: 150, VolumeType: 'gp3', Throughput: 250, Encrypted: true })
    expect(created.TagSpecifications[0].Tags).toContainEqual({ Key: 'Name', Value: 'acme-production-data' })
    expect(created.TagSpecifications[0].Tags).toContainEqual({ Key: 'Project', Value: 'acme' })
    expect(aws.callsTo('ec2', 'attachVolume')[0]!.args[0]).toEqual({ VolumeId: 'vol-0abc', InstanceId: 'i-live', Device: '/dev/sdf' })
    expect(mounted).toEqual([expect.objectContaining({ id: 'vol-0abc', device: awsVolumeDevicePath('vol-0abc'), mountPath: '/data', allowFormat: true })])
    expect(awsVolumeDevicePath('vol-0abc')).toBe('/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_vol0abc')
  })

  it('grows an existing volume in place without creating or attaching', async () => {
    const existing = { VolumeId: 'vol-1', Size: 100, AvailabilityZone: 'us-east-1a', State: 'in-use', Attachments: [{ InstanceId: 'i-live', State: 'attached' }], Tags: [...tags, { Key: 'Name', Value: 'acme-production-data' }] }
    const { aws, ec2 } = ec2With([existing])
    const plans = await planAwsVolumes(ec2, instance, 'acme', 'production', resolveComputeVolumes(config(data), 'production'))
    await applyAwsVolumes(ec2, instance, 'acme', 'production', plans, noSleep)
    expect(aws.callsTo('ec2', 'createVolume')).toHaveLength(0)
    expect(aws.callsTo('ec2', 'attachVolume')).toHaveLength(0)
    expect(aws.callsTo('ec2', 'modifyVolume')[0]!.args[0]).toEqual({ VolumeId: 'vol-1', Size: 150 })
  })

  it('never lets the agent format an adopted, untagged volume', async () => {
    const adopted = { VolumeId: 'vol-9', Size: 150, AvailabilityZone: 'us-east-1a', State: 'in-use', Attachments: [{ InstanceId: 'i-live', State: 'attached' }], Tags: [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'Name', Value: 'acme-production-data' }] }
    const { ec2 } = ec2With([adopted])
    const plans = await planAwsVolumes(ec2, instance, 'acme', 'production', resolveComputeVolumes(config(data), 'production'))
    expect((await applyAwsVolumes(ec2, instance, 'acme', 'production', plans, noSleep))[0]!.allowFormat).toBe(false)
  })

  it('deletes on teardown only volumes declared without delete protection', async () => {
    const named = (name: string, id: string) => ({ VolumeId: id, State: 'available', Tags: [...tags, { Key: 'Name', Value: name }] })
    const { aws, ec2 } = ec2With([named('acme-production-data', 'vol-1'), named('acme-production-scratch', 'vol-2')])
    const declarations = resolveComputeVolumes(config({ data: { size: 150, mountPath: '/data' }, scratch: { size: 20, mountPath: '/scratch', deleteProtection: false } }), 'production')
    expect(await removeAwsVolumes(ec2, 'acme', 'production', declarations, noSleep)).toEqual(['volume acme-production-scratch (vol-2)'])
    expect(aws.callsTo('ec2', 'deleteVolume').map(call => call.args[0])).toEqual(['vol-2'])
  })
})

describe('pre-attached disks on the ssh provider', () => {
  it('formats-if-blank and mounts the declared device through the shared agent', () => {
    const script = buildSshComputeStorageScript(config({ data: { size: 150, mountPath: '/data', device: '/dev/disk/by-id/nvme-data' } }), 'production').join('\n')
    expect(script).toContain('compute-storage.mjs')
    const policy = JSON.parse(/printf %s '(\{"volumes".*?)' > \/etc\/ts-cloud\/compute-storage\.json\.candidate/.exec(script)![1]!)
    expect(policy.volumes[0]).toMatchObject({ device: '/dev/disk/by-id/nvme-data', mountPath: '/data', allowFormat: true })
  })

  it('needs a device for each volume and rejects one outside /dev', () => {
    expect(() => buildSshComputeStorageScript(config(data), 'production')).toThrow(/needs a device on the ssh provider/)
    expect(() => buildSshComputeStorageScript(config({ data: { size: 150, mountPath: '/data', device: '/etc/passwd' } }), 'production')).toThrow(/absolute path under \/dev/)
    expect(buildSshComputeStorageScript(config(undefined), 'production')).toEqual([])
  })

  it('the agent refuses to format a partitioned disk that has no filesystem', () => {
    expect(computeStorageAgent.toString()).toContain('carries a partition table')
  })
})
