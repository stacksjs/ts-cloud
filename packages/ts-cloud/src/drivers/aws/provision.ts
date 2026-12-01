/**
 * AWS EC2 provisioning composition for the Forge/PHP path — the pure, testable
 * pieces shared by {@link import('./driver').AwsDriver.provisionComputeInfrastructure}.
 *
 * Mirrors the Hetzner path: boot a single **Ubuntu** box (same base as Hetzner,
 * so the apt provisioning + nginx vhosts + php-fpm sockets are identical) with
 * the shared bootstrap as UserData, fronted by a security group. The live API
 * orchestration (AMI resolve, VPC/subnet, runInstances, wait) lives in the
 * driver; this module builds the inputs.
 */
import type { CloudConfig, ComputeConfig } from '@ts-cloud/core'
import { isArmInstanceType, mailFirewallPorts, resolveMailProxy, resolveMailService } from '@ts-cloud/core'
import { buildComputeProvisionScripts } from '../shared/compute-provision'
import { buildRpxConfig, buildRpxProvisionScript } from '../shared/rpx-gateway'
import { buildUbuntuBootstrapScript } from '../shared/ubuntu-bootstrap'

/** The EC2 architecture an instance type runs, in the vocabulary `DescribeImages` reports. */
export function awsInstanceArchitecture(instanceType: string): 'arm64' | 'x86_64' {
  return isArmInstanceType(instanceType) ? 'arm64' : 'x86_64'
}

/**
 * SSM public parameter for the latest Canonical Ubuntu 24.04 (Noble) AMI of the
 * instance type's architecture — region-agnostic, so we never hardcode
 * region-specific AMI ids. Canonical names the architectures `arm64` and
 * `amd64`; EC2 refuses to launch a Graviton type (m7g, c7g, t4g, ...) from an
 * amd64 image, so the type decides which one.
 */
export function ubuntuImageParameter(instanceType: string): string {
  const arch = isArmInstanceType(instanceType) ? 'arm64' : 'amd64'
  return `/aws/service/canonical/ubuntu/server/24.04/stable/current/${arch}/hvm/ebs-gp3/ami-id`
}

/**
 * Refuse an explicitly configured image whose architecture the instance type
 * cannot boot, before `RunInstances` turns it into an opaque EC2 error.
 */
export function assertImageArchitecture(imageId: string, imageArchitecture: string | undefined, instanceType: string): void {
  if (!imageArchitecture) return
  const wanted = awsInstanceArchitecture(instanceType)
  if (imageArchitecture !== wanted) {
    throw new Error(
      `compute.image ${imageId} is built for ${imageArchitecture}, but instance type ${instanceType} needs a ${wanted} image. `
      + `Use an ${wanted} image, or pick an instance type of the image's architecture.`,
    )
  }
}

/** A security-group ingress rule. */
export interface AwsIngressRule {
  port: number
  protocol: 'tcp'
  cidr: string
}

/**
 * Ingress rules for a PHP/app box: SSH (deploy fallback), HTTP, HTTPS, and any
 * extra app ports any site declares. Deploys themselves run over SSM.
 */
export function awsComputeIngressRules(config: CloudConfig, environment?: string): AwsIngressRule[] {
  const rules: AwsIngressRule[] = [
    { port: 22, protocol: 'tcp', cidr: '0.0.0.0/0' },
    { port: 80, protocol: 'tcp', cidr: '0.0.0.0/0' },
    { port: 443, protocol: 'tcp', cidr: '0.0.0.0/0' },
  ]
  const extra = new Set<number>()
  for (const site of Object.values(config.sites || {})) {
    if (site && typeof site.port === 'number' && ![22, 80, 443].includes(site.port)) extra.add(site.port)
  }
  for (const port of mailFirewallPorts(resolveMailService(config, { environment }))) extra.add(port)
  for (const port of extra) rules.push({ port, protocol: 'tcp', cidr: '0.0.0.0/0' })
  return rules
}

/**
 * Build the EC2 UserData (raw bash, not yet base64) from the shared Ubuntu
 * bootstrap — the exact same recipe Hetzner uses. Honors a baked golden image
 * (`compute.bakedImage`) by skipping the install-heavy steps.
 */
export function buildAwsUserData(config: CloudConfig, environment?: string): string {
  const compute = { ...config.infrastructure?.compute, proxy: resolveMailProxy(config, { environment }) }
  const provision = buildComputeProvisionScripts(config, { environment })
  const rpxProvision =
    compute.proxy?.engine === 'rpx'
      ? buildRpxProvisionScript({
          proxy: compute.proxy,
          config: buildRpxConfig(config.sites ?? {}, { proxy: compute.proxy, slug: config.project.slug, mail: resolveMailService(config, { environment }) }),
          slug: config.project.slug,
          bunBin: compute.runtime === 'node' || compute.runtime === 'deno' ? undefined : '/usr/local/bin/bun',
        })
      : undefined

  return buildUbuntuBootstrapScript({
    runtime: provision.runtime,
    runtimeVersion: provision.runtimeVersion,
    systemPackages: compute.systemPackages,
    database: config.infrastructure?.database,
    phpProvision: provision.phpProvision,
    servicesProvision: provision.servicesProvision,
    rpxProvision,
    baked: compute.bakedImage === true,
    swapGb: compute.swapGb,
  })
}

/** Base64-encode UserData for the EC2 RunInstances API. */
export function encodeUserData(userData: string): string {
  return Buffer.from(userData, 'utf8').toString('base64')
}

/**
 * Resolve the AMI to boot: an explicit `compute.image` (a golden AMI), else the
 * caller resolves {@link ubuntuImageParameter} via SSM. Returns the explicit id
 * or `null` to signal "resolve Ubuntu via SSM".
 */
export function resolveAwsImageId(config: CloudConfig): string | null {
  return config.infrastructure?.compute?.image ?? null
}

/** The security group name ts-cloud gives a project's app box. */
export function awsSecurityGroupName(slug: string, environment: string): string {
  return `${slug}-${environment}-app-sg`
}

/**
 * Tags ts-cloud puts on every AWS resource it creates for a project — the same
 * vocabulary the instances are tagged with, so teardown can tell what it owns
 * from what it merely found.
 */
export function awsResourceTags(slug: string, environment: string, role = 'app'): { Key: string; Value: string }[] {
  return [
    { Key: 'Project', Value: slug },
    { Key: 'Environment', Value: environment },
    { Key: 'Role', Value: role },
    { Key: 'ManagedBy', Value: 'ts-cloud' },
  ]
}

/** Whether a resource's tags mark it as belonging to this project and environment. */
export function matchesAwsProjectTags(
  tags: { Key?: string; Value?: string }[] | undefined,
  slug: string,
  environment: string,
): boolean {
  if (!tags?.length) return false
  const value = (key: string): string | undefined => tags.find((tag) => tag.Key === key)?.Value
  return value('Project') === slug && value('Environment') === environment
}

/** A security group as teardown needs to judge it. */
export interface AwsSecurityGroupCandidate {
  GroupId?: string
  GroupName?: string
  VpcId?: string
  Tags?: { Key?: string; Value?: string }[]
}

export interface SelectSecurityGroupOptions {
  slug: string
  environment: string
  /** VPC the project's instances were in, when it could still be read. */
  vpcId?: string
}

/**
 * Pick the security group teardown should delete: the one provisioning would
 * have reused.
 *
 * Provisioning scopes its lookup to a VPC, because a same-named group in
 * another VPC belongs to something else — teardown has to be at least as
 * careful, or it deletes another VPC's group (or fails forever against one
 * still in use, reporting nothing).
 *
 * A group tagged for a different project or environment is never a candidate.
 * Groups created before ts-cloud tagged them carry no tags at all; those are
 * still deleted, but only when the VPC pins them to this project's box.
 */
export function selectProjectSecurityGroup(
  groups: AwsSecurityGroupCandidate[],
  options: SelectSecurityGroupOptions,
): AwsSecurityGroupCandidate | undefined {
  const name = awsSecurityGroupName(options.slug, options.environment)

  return groups.find((group) => {
    if (group.GroupName !== name) return false
    if (options.vpcId && group.VpcId && group.VpcId !== options.vpcId) return false

    // Tagged for someone else: not ours, whatever it is called.
    const tagged = !!group.Tags?.some((tag) => tag.Key === 'Project')
    if (tagged) return matchesAwsProjectTags(group.Tags, options.slug, options.environment)

    // Untagged (pre-tagging releases): only when the VPC places it on this
    // project's box, so an unrelated group of the same name is left alone.
    return !!options.vpcId && group.VpcId === options.vpcId
  })
}

/** Whether an AWS error carries one of these error codes (in its code, name or message). */
export function awsErrorIs(error: unknown, ...codes: string[]): boolean {
  const e = error as { code?: unknown, name?: unknown, message?: unknown } | undefined
  const text = `${e?.code ?? ''} ${e?.name ?? ''} ${e?.message ?? ''}`
  return codes.some(code => text.includes(code))
}

/** The EBS volume type for a `compute.disk.type`. */
export function awsEbsVolumeType(type: NonNullable<ComputeConfig['disk']>['type']): string {
  switch (type) {
    case undefined:
    case 'ssd': return 'gp3'
    case 'premium': return 'io2'
    default: return type
  }
}

/** Root volume size when `compute.disk.size` is unset; matches the CloudFormation path. */
export const AWS_DEFAULT_ROOT_GB = 20

/** EBS settings for a volume of the given type, from `compute.disk`-shaped input. */
export function awsEbsSettings(disk: { type?: NonNullable<ComputeConfig['disk']>['type'], iops?: number, throughput?: number, encrypted?: boolean }): { VolumeType: string, Iops?: number, Throughput?: number, Encrypted: boolean } {
  const volumeType = awsEbsVolumeType(disk.type)
  const iops = disk.iops ?? (volumeType === 'io1' || volumeType === 'io2' ? 3000 : undefined)
  if (disk.iops !== undefined && !['gp3', 'io1', 'io2'].includes(volumeType))
    throw new Error(`EBS volume type ${volumeType} does not take provisioned IOPS`)
  if (disk.throughput !== undefined && volumeType !== 'gp3')
    throw new Error(`Only gp3 volumes take a throughput setting, not ${volumeType}`)
  return {
    VolumeType: volumeType,
    ...(iops !== undefined ? { Iops: iops } : {}),
    ...(disk.throughput !== undefined ? { Throughput: disk.throughput } : {}),
    Encrypted: disk.encrypted !== false,
  }
}

/**
 * The root volume mapping for RunInstances from `compute.disk`: gp3 and
 * encrypted unless configured otherwise, 20 GB by default, on the image's own
 * root device. A size below the image's root snapshot fails here, with both
 * sizes, instead of as an EC2 error.
 */
export function awsRootBlockDeviceMappings(
  disk: ComputeConfig['disk'],
  image: { ImageId?: string, RootDeviceName?: string, BlockDeviceMappings?: { DeviceName?: string, Ebs?: { VolumeSize?: number } }[] },
): { DeviceName: string, Ebs: { VolumeSize: number, VolumeType: string, Iops?: number, Throughput?: number, Encrypted: boolean, DeleteOnTermination: boolean } }[] {
  const device = image.RootDeviceName || '/dev/sda1'
  const snapshotGb = image.BlockDeviceMappings?.find(mapping => mapping.DeviceName === device)?.Ebs?.VolumeSize
  const size = disk?.size ?? Math.max(AWS_DEFAULT_ROOT_GB, snapshotGb ?? 0)
  if (!Number.isInteger(size) || size < 1)
    throw new Error(`compute.disk.size must be a whole number of GB, got ${size}`)
  if (snapshotGb !== undefined && size < snapshotGb)
    throw new Error(`compute.disk.size is ${size} GB, but image ${image.ImageId ?? ''} needs a root volume of at least ${snapshotGb} GB`)
  return [{ DeviceName: device, Ebs: { VolumeSize: size, ...awsEbsSettings(disk ?? {}), DeleteOnTermination: true } }]
}
