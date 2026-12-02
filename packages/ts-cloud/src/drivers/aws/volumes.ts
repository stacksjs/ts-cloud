/**
 * EBS volumes for a lightweight AWS box (`compute.volumes`), mirroring the
 * Hetzner volume lifecycle in `../hetzner/volumes`.
 *
 * Plan, then apply: create the volume in the instance's availability zone,
 * attach it, wait for it, grow it when the declared size goes up (never
 * shrink). Formatting a blank volume, mounting it by filesystem UUID,
 * persisting it in fstab and growing the filesystem online are the shared
 * storage agent's job (`buildComputeStorageInstallScript`), the same one the
 * Hetzner path runs. Volumes are tagged for the project and environment and,
 * unless `deleteProtection: false`, outlive the instance's teardown.
 */
import type { EC2Client, Instance, Volume } from '../../aws/ec2'
import type { MountedComputeVolume, ResolvedComputeVolume } from '../shared/compute-storage'
import { awsEbsSettings, awsResourceTags, matchesAwsProjectTags } from './provision'

export type AwsVolumeApi = Pick<EC2Client, 'describeVolumes' | 'createVolume' | 'attachVolume' | 'modifyVolume' | 'deleteVolume'>

export interface AwsVolumePlan {
  declaration: ResolvedComputeVolume
  existing?: Volume
  actions: Array<'create' | 'attach' | 'grow' | 'mount'>
}

/** The tag that names which declared volume an EBS volume is. */
export const AWS_VOLUME_KEY_TAG = 'ts-cloud:volume'

/** The stable Linux path of an EBS volume on a Nitro instance (every current type). */
export function awsVolumeDevicePath(volumeId: string): string {
  return `/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_${volumeId.replace('-', '')}`
}

async function projectVolumes(ec2: AwsVolumeApi, slug: string, environment: string): Promise<Volume[]> {
  const { Volumes } = await ec2.describeVolumes({
    Filters: [
      { Name: 'tag:Project', Values: [slug] },
      { Name: 'tag:Environment', Values: [environment] },
    ],
  })
  return (Volumes ?? []).filter(volume => matchesAwsProjectTags(volume.Tags, slug, environment) && volume.State !== 'deleting' && volume.State !== 'deleted')
}

function nameOf(volume: Volume): string | undefined {
  return volume.Tags?.find(tag => tag.Key === 'Name')?.Value
}

export async function planAwsVolumes(ec2: AwsVolumeApi, instance: Instance, slug: string, environment: string, declarations: ResolvedComputeVolume[]): Promise<AwsVolumePlan[]> {
  if (!declarations.length) return []
  const existing = await projectVolumes(ec2, slug, environment)
  const zone = instance.Placement?.AvailabilityZone
  return declarations.map((declaration) => {
    awsEbsSettings(declaration) // validates type/iops/throughput before anything is created
    const matches = existing.filter(volume => nameOf(volume) === declaration.name)
    if (matches.length > 1) throw new Error(`Ambiguous volume name: ${declaration.name}`)
    const volume = matches[0]
    const attachedTo = volume?.Attachments?.find(attachment => attachment.State !== 'detached')?.InstanceId
    if (volume && attachedTo && attachedTo !== instance.InstanceId)
      throw new Error(`Volume ${declaration.name} (${volume.VolumeId}) is attached to ${attachedTo}; refusing to detach live storage`)
    if (volume && zone && volume.AvailabilityZone !== zone)
      throw new Error(`Volume ${declaration.name} is in ${volume.AvailabilityZone}, the instance is in ${zone}`)
    if (volume?.Size !== undefined && volume.Size > declaration.size)
      throw new Error(`Refusing to shrink volume ${declaration.name}: ${volume.Size} GB to ${declaration.size} GB`)
    const actions: AwsVolumePlan['actions'] = []
    if (!volume) actions.push('create', 'attach')
    else {
      if (!attachedTo) actions.push('attach')
      if (volume.Size !== undefined && volume.Size < declaration.size) actions.push('grow')
    }
    actions.push('mount')
    return { declaration, existing: volume, actions }
  })
}

/** The first free `/dev/sd[f-p]` name: EBS's recommended range for data volumes. */
export function freeDeviceName(instance: Instance, taken: Set<string>): string {
  for (const used of instance.BlockDeviceMappings ?? []) if (used.DeviceName) taken.add(used.DeviceName.replace('/dev/xvd', '/dev/sd'))
  for (const letter of 'fghijklmnop') {
    const name = `/dev/sd${letter}`
    if (!taken.has(name)) {
      taken.add(name)
      return name
    }
  }
  throw new Error('No free EBS device name left on the instance (sdf to sdp)')
}

export async function waitForVolume(ec2: AwsVolumeApi, volumeId: string, ready: (volume: Volume) => boolean, what: string, sleep: (ms: number) => Promise<void>): Promise<Volume> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const volume = (await ec2.describeVolumes({ VolumeIds: [volumeId] })).Volumes?.[0]
    if (volume && ready(volume)) return volume
    if (volume?.State === 'error') throw new Error(`Volume ${volumeId} entered the error state`)
    await sleep(5000)
  }
  throw new Error(`Volume ${volumeId} did not become ${what} in time`)
}

export async function applyAwsVolumes(ec2: AwsVolumeApi, instance: Instance, slug: string, environment: string, plans: AwsVolumePlan[], sleep: (ms: number) => Promise<void>, extraTags: Record<string, string> = {}): Promise<MountedComputeVolume[]> {
  const instanceId = instance.InstanceId!
  const zone = instance.Placement?.AvailabilityZone
  const taken = new Set<string>()
  const mounted: MountedComputeVolume[] = []
  for (const plan of plans) {
    let volume = plan.existing
    if (!volume) {
      if (!zone) throw new Error(`Instance ${instanceId} reports no availability zone to create ${plan.declaration.name} in`)
      volume = await ec2.createVolume({
        AvailabilityZone: zone,
        Size: plan.declaration.size,
        ...awsEbsSettings(plan.declaration),
        TagSpecifications: [{
          ResourceType: 'volume',
          Tags: [
            { Key: 'Name', Value: plan.declaration.name },
            { Key: AWS_VOLUME_KEY_TAG, Value: plan.declaration.key },
            ...awsResourceTags(slug, environment, 'volume', extraTags),
          ],
        }],
      })
      if (!volume.VolumeId) throw new Error(`CreateVolume returned no id for ${plan.declaration.name}`)
      volume = await waitForVolume(ec2, volume.VolumeId, v => v.State === 'available', 'available', sleep)
    }
    const volumeId = volume.VolumeId!
    if (plan.actions.includes('attach')) {
      await ec2.attachVolume({ VolumeId: volumeId, InstanceId: instanceId, Device: freeDeviceName(instance, taken) })
      volume = await waitForVolume(ec2, volumeId, v => !!v.Attachments?.some(a => a.InstanceId === instanceId && a.State === 'attached'), 'attached', sleep)
    }
    if (plan.actions.includes('grow'))
      await ec2.modifyVolume({ VolumeId: volumeId, Size: plan.declaration.size })
    // ts-cloud's own volume is safe to format when (and only when) the agent
    // finds it blank; an adopted, untagged one never is.
    const ours = !!volume.Tags?.some(tag => tag.Key === 'ManagedBy' && tag.Value === 'ts-cloud') || !plan.existing
    mounted.push({ ...plan.declaration, id: volumeId, device: awsVolumeDevicePath(volumeId), allowFormat: ours })
  }
  return mounted
}

/**
 * Wait on the box until each grown volume's device reports its new size, so
 * the agent's online `resize2fs` sees it. EBS applies a modification in the
 * background.
 */
export function buildAwsVolumeGrowWaitScript(volumes: { device: string, size: number }[]): string[] {
  return volumes.flatMap(volume => [
    `for i in $(seq 1 60); do [ "$(blockdev --getsize64 ${volume.device} 2>/dev/null || echo 0)" -ge $((${volume.size} * 1024 * 1024 * 1024)) ] && break; sleep 5; done`,
  ])
}

/**
 * Teardown: delete the volumes declared with `deleteProtection: false` once
 * their instance is gone; report the ones kept.
 */
export async function removeAwsVolumes(ec2: AwsVolumeApi, slug: string, environment: string, declarations: ResolvedComputeVolume[], sleep: (ms: number) => Promise<void>): Promise<string[]> {
  const existing = await projectVolumes(ec2, slug, environment)
  const report: string[] = []
  for (const volume of existing) {
    const declaration = declarations.find(d => d.name === nameOf(volume))
    if (!volume.VolumeId || declaration?.deleteProtection !== false) continue
    await waitForVolume(ec2, volume.VolumeId, v => v.State === 'available', 'detached', sleep)
    await ec2.deleteVolume(volume.VolumeId)
    report.push(`volume ${declaration.name} (${volume.VolumeId})`)
  }
  return report
}
