/**
 * Planning `applyComputeChanges` for a lightweight AWS box: what differs
 * between config and the running instance, as a plan the CLI can show before
 * anything changes (`buddy cloud:apply --dry-run`).
 *
 * Covered: the security group's inbound rules, growing the root volume (and
 * its filesystem, online), and changing the instance type. A type change stops
 * the instance, so, as on Hetzner, it only happens when `compute.resize` asks
 * for it; otherwise the plan says it is held.
 */
import type { CloudConfig, ComputeChangePlan } from '@ts-cloud/core'
import type { Instance, SecurityGroup, Volume } from '../../aws/ec2'
import type { AwsIngressChanges } from './provision'
import { resolveAwsInstanceType } from '@ts-cloud/core'
import { awsComputeIngressRules, awsInstanceArchitecture, planAwsIngressChanges } from './provision'

export interface AwsBoxSnapshot {
  instance: Instance
  rootVolume?: Volume
  securityGroup?: SecurityGroup
}

export interface AwsComputePlan {
  plan: ComputeChangePlan
  ingress: AwsIngressChanges
  /** New instance type, when a resize is planned. */
  resizeTo?: string
  /** New root volume size in GB, when growth is planned. */
  growRootTo?: number
}

export function planAwsComputeChanges(config: CloudConfig, environment: string, box: AwsBoxSnapshot, options: { storageOnly?: boolean } = {}): AwsComputePlan {
  const compute = config.infrastructure?.compute ?? {}
  const instanceId = box.instance.InstanceId ?? ''
  const plan: ComputeChangePlan = { serverId: instanceId, changes: [] }

  const ingress = planAwsIngressChanges(box.securityGroup?.IpPermissions ?? [], awsComputeIngressRules(config, environment))
  for (const permission of ingress.revoke) {
    const cidr = permission.IpRanges?.[0]?.CidrIp ?? permission.Ipv6Ranges?.[0]?.CidrIpv6
    plan.changes.push({ resource: box.securityGroup?.GroupName ?? 'security group', action: 'revoke', detail: `${permission.IpProtocol} ${permission.FromPort} from ${cidr}` })
  }
  for (const permission of ingress.authorize) {
    const cidr = permission.IpRanges?.[0]?.CidrIp ?? permission.Ipv6Ranges?.[0]?.CidrIpv6
    plan.changes.push({ resource: box.securityGroup?.GroupName ?? 'security group', action: 'authorize', detail: `${permission.IpProtocol} ${permission.FromPort} from ${cidr}` })
  }

  let growRootTo: number | undefined
  const wantedRoot = compute.disk?.size
  const currentRoot = box.rootVolume?.Size
  if (wantedRoot !== undefined && currentRoot !== undefined) {
    if (wantedRoot < currentRoot)
      throw new Error(`Refusing to shrink the root volume of ${instanceId}: ${currentRoot} GB to ${wantedRoot} GB (EBS volumes only grow)`)
    if (wantedRoot > currentRoot) {
      growRootTo = wantedRoot
      plan.changes.push({ resource: box.rootVolume?.VolumeId ?? 'root volume', action: 'grow', detail: `${currentRoot} GB to ${wantedRoot} GB, filesystem grown online` })
    }
  }

  let resizeTo: string | undefined
  const wantedType = resolveAwsInstanceType({ instanceType: compute.server?.instanceType, size: compute.size, architecture: compute.architecture, fallback: 'small' })
  const currentType = box.instance.InstanceType
  if (!options.storageOnly && currentType && wantedType !== currentType) {
    if (awsInstanceArchitecture(wantedType) !== awsInstanceArchitecture(currentType)) {
      plan.changes.push({ resource: instanceId, action: 'hold', detail: `${currentType} to ${wantedType} changes CPU architecture; the box's image cannot boot on it, so this needs a new instance` })
    }
    else if (compute.resize) {
      resizeTo = wantedType
      plan.changes.push({ resource: instanceId, action: 'resize', detail: `${currentType} to ${wantedType} (stops and starts the instance; the Elastic IP stays)` })
    }
    else {
      plan.changes.push({ resource: instanceId, action: 'hold', detail: `${currentType} differs from the declared ${wantedType}; set compute.resize to change it (stops the instance)` })
    }
  }

  return { plan, ingress, resizeTo, growRootTo }
}

/**
 * Grow the root partition and filesystem to the volume's new size, online.
 * Waits (bounded) for the kernel to see the larger device first: EBS applies
 * a modification in the background. ext4 and xfs, the two Ubuntu ships.
 */
export function buildRootFilesystemGrowScript(targetGb: number): string[] {
  return [
    'set -euo pipefail',
    'root_src=$(findmnt -n -o SOURCE /)',
    'root_fs=$(findmnt -n -o FSTYPE /)',
    'root_part=$(basename "$root_src")',
    'root_disk=$(lsblk -no PKNAME "$root_src")',
    `want=$((${targetGb} * 1024 * 1024 * 1024))`,
    'for i in $(seq 1 60); do [ "$(lsblk -bdno SIZE "/dev/$root_disk")" -ge "$want" ] && break; sleep 5; done',
    '[ "$(lsblk -bdno SIZE "/dev/$root_disk")" -ge "$want" ] || { echo "root device /dev/$root_disk did not reach the new size" >&2; exit 1; }',
    'if [ -f "/sys/class/block/$root_part/partition" ]; then',
    '  growpart "/dev/$root_disk" "$(cat "/sys/class/block/$root_part/partition")" || [ $? -eq 1 ]',
    'fi',
    'case "$root_fs" in',
    '  ext4) resize2fs "$root_src" ;;',
    '  xfs) xfs_growfs / ;;',
    '  *) echo "cannot grow a $root_fs root filesystem" >&2; exit 1 ;;',
    'esac',
    'df -h /',
  ]
}
