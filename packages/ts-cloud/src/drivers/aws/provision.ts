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
import type { IpPermission } from '../../aws/ec2'
import { isArmInstanceType, linkListenPorts, mailFirewallPorts, resolveMailProxy, resolveMailService } from '@ts-cloud/core'
import { createHash } from 'node:crypto'
import { EC2_USER_DATA_LIMIT, packCloudInitUserData } from '../shared/cloud-init-user-data'
import { buildComputeProvisionScripts } from '../shared/compute-provision'
import { buildRpxConfig, buildRpxProvisionScript, usesRpxProxy } from '../shared/rpx-gateway'
import { sftpFirewallPorts } from '../shared/sftp-provision'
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
  protocol: 'tcp' | 'udp'
  cidr: string
}

const WORLD = ['0.0.0.0/0']

/**
 * Inbound rules for the app box's security group.
 *
 * - 80 and 443 are open to the world.
 * - SSH (22) is closed by default: deploys run over SSM, and shell access is
 *   Session Manager. `compute.allowSsh: true` opens it to the world.
 * - Site ports are published only when nothing fronts them. Behind the rpx
 *   gateway every upstream is reached over loopback, and publishing those
 *   ports would bypass TLS and every gateway policy (the Hetzner firewall
 *   makes the same call).
 * - Declared operator ports (`compute.firewall.allowedPorts`), the SFTP
 *   server and exposed mail ports are open to the world.
 * - `compute.ingress` replaces the sources of its ports, or opens a closed
 *   port to the sources it names.
 */
export function awsComputeIngressRules(config: CloudConfig, environment?: string): AwsIngressRule[] {
  const compute = config.infrastructure?.compute ?? {}
  const sources = new Map<string, string[]>()
  const open = (port: number, cidrs: string[] = WORLD, protocol: 'tcp' | 'udp' = 'tcp'): void => {
    sources.set(`${protocol}:${port}`, cidrs)
  }
  open(80)
  open(443)
  if (Array.isArray(compute.sshCidrs) && compute.sshCidrs.length > 0) {
    const cidrs = [...new Set(compute.sshCidrs.map(c => c.trim()).filter(Boolean))]
    for (const cidr of cidrs) {
      if (!/^[\d.]+\/\d{1,2}$/.test(cidr) && !/^[\da-f:]+\/\d{1,3}$/i.test(cidr))
        throw new Error(`compute.sshCidrs: ${cidr} is not a CIDR`)
    }
    if (cidrs.length > 0) open(22, cidrs)
  }
  else if (compute.allowSsh === true) {
    open(22)
  }
  if (!usesRpxProxy({ ...compute, proxy: resolveMailProxy(config, { environment }) })) {
    for (const site of Object.values(config.sites || {})) {
      if (site && typeof site.port === 'number' && site.port !== 22) open(site.port)
    }
  }
  for (const port of compute.firewall?.allowedPorts ?? []) open(port)
  for (const port of sftpFirewallPorts(config.infrastructure?.sftp)) open(port)
  for (const port of mailFirewallPorts(resolveMailService(config, { environment }))) open(port)
  // The private link's tunnel, when another environment reaches this box. Its
  // peer's address is not known here, and WireGuard answers no unknown key.
  for (const port of linkListenPorts(config, environment)) open(port, WORLD, 'udp')

  for (const rule of compute.ingress ?? []) {
    if (!Number.isInteger(rule.port) || rule.port < 1 || rule.port > 65535)
      throw new Error(`compute.ingress: invalid port ${rule.port}`)
    for (const cidr of rule.cidrs) {
      if (!/^[\d.]+\/\d{1,2}$/.test(cidr) && !/^[\da-f:]+\/\d{1,3}$/i.test(cidr))
        throw new Error(`compute.ingress: ${cidr} (port ${rule.port}) is not a CIDR`)
    }
    // An entry with no sources closes the port.
    if (rule.cidrs.length === 0) sources.delete(`${rule.protocol ?? 'tcp'}:${rule.port}`)
    else open(rule.port, [...new Set(rule.cidrs)], rule.protocol ?? 'tcp')
  }

  return [...sources].flatMap(([key, cidrs]) => {
    const [protocol, port] = key.split(':') as ['tcp' | 'udp', string]
    return cidrs.map(cidr => ({ port: Number(port), protocol, cidr }))
  })
}

/** The rule changes that bring a security group to the desired ingress. */
export interface AwsIngressChanges {
  authorize: IpPermission[]
  revoke: IpPermission[]
}

/**
 * Diff a group's current inbound rules against the desired ones. Only CIDR
 * rules are considered; rules that reference other security groups were not
 * written by ts-cloud and are left alone.
 */
export function planAwsIngressChanges(existing: IpPermission[], desired: AwsIngressRule[]): AwsIngressChanges {
  const key = (protocol: string, from: number | undefined, to: number | undefined, cidr: string): string => `${protocol}|${from ?? ''}|${to ?? ''}|${cidr}`
  const wanted = new Map(desired.map(rule => [key(rule.protocol, rule.port, rule.port, rule.cidr), rule]))
  const present = new Set<string>()
  const revoke: IpPermission[] = []
  for (const permission of existing) {
    const protocol = permission.IpProtocol ?? ''
    for (const range of permission.IpRanges ?? []) {
      if (!range.CidrIp) continue
      const k = key(protocol, permission.FromPort, permission.ToPort, range.CidrIp)
      if (wanted.has(k)) present.add(k)
      else revoke.push({ IpProtocol: protocol, FromPort: permission.FromPort, ToPort: permission.ToPort, IpRanges: [{ CidrIp: range.CidrIp }] })
    }
    for (const range of permission.Ipv6Ranges ?? []) {
      if (!range.CidrIpv6) continue
      const k = key(protocol, permission.FromPort, permission.ToPort, range.CidrIpv6)
      if (wanted.has(k)) present.add(k)
      else revoke.push({ IpProtocol: protocol, FromPort: permission.FromPort, ToPort: permission.ToPort, Ipv6Ranges: [{ CidrIpv6: range.CidrIpv6 }] })
    }
  }
  const authorize = [...wanted].filter(([k]) => !present.has(k)).map(([, rule]) => ({
    IpProtocol: rule.protocol,
    FromPort: rule.port,
    ToPort: rule.port,
    ...(rule.cidr.includes(':') ? { Ipv6Ranges: [{ CidrIpv6: rule.cidr }] } : { IpRanges: [{ CidrIp: rule.cidr }] }),
  }))
  return { authorize, revoke }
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
          config: buildRpxConfig(config.sites ?? {}, { proxy: compute.proxy, dnsProvider: config.infrastructure?.dns?.provider, slug: config.project.slug, mail: resolveMailService(config, { environment }) }),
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

/** Base64-encode UserData (text or gzipped bytes) for the EC2 RunInstances API. */
export function encodeUserData(userData: string | Buffer): string {
  return (typeof userData === 'string' ? Buffer.from(userData, 'utf8') : userData).toString('base64')
}

/**
 * The bootstrap as EC2 user data: the shared cloud-config wrapper (the one
 * Hetzner uses), gzipped whole when only that fits under
 * {@link EC2_USER_DATA_LIMIT}. Throws `UserDataTooLargeError` with the sizes
 * when even that is too big.
 */
export function packAwsUserData(bootstrapScript: string): string | Buffer {
  return packCloudInitUserData(bootstrapScript, { limit: EC2_USER_DATA_LIMIT, encoding: 'binary', accepts: 'EC2 accepts user data of' })
}

/** Staging-bucket key for an over-limit bootstrap: content-addressed, so identical boots share one object. */
export function awsBootstrapObjectKey(bootstrapScript: string): string {
  return `bootstrap/${createHash('sha256').update(bootstrapScript).digest('hex')}.sh`
}

/**
 * A small first-boot script that fetches the real bootstrap from the staging
 * bucket with the instance profile and runs it. Used when the bootstrap does
 * not fit in user data even compressed. The object's SHA-256 is its key, and
 * it is checked before anything runs.
 */
export function buildAwsBootstrapFetchStub(bucket: string, key: string, region: string): string {
  const sha = key.replace(/^bootstrap\//, '').replace(/\.sh$/, '')
  return [
    '#!/bin/bash',
    'set -euo pipefail',
    'command -v aws >/dev/null 2>&1 || snap install aws-cli --classic',
    'for attempt in 1 2 3 4 5 6; do',
    `  aws s3 cp "s3://${bucket}/${key}" /var/lib/cloud/ts-cloud-bootstrap.sh --region ${region} && break`,
    '  [ "$attempt" = 6 ] && exit 1',
    '  sleep 10',
    'done',
    `echo "${sha}  /var/lib/cloud/ts-cloud-bootstrap.sh" | sha256sum --check --status`,
    'chmod 0700 /var/lib/cloud/ts-cloud-bootstrap.sh',
    'exec bash /var/lib/cloud/ts-cloud-bootstrap.sh',
    '',
  ].join('\n')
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
export function awsResourceTags(slug: string, environment: string, role = 'app', extra: Record<string, string> = {}): { Key: string; Value: string }[] {
  return [
    { Key: 'Project', Value: slug },
    { Key: 'Environment', Value: environment },
    { Key: 'Role', Value: role },
    { Key: 'ManagedBy', Value: 'ts-cloud' },
    ...Object.entries(extra).map(([Key, Value]) => ({ Key, Value })),
  ]
}

const RESERVED_TAG = /^(?:Project|Environment|Role|ManagedBy|Name|ts-cloud:.*|aws:.*)$/i

/**
 * The validated `project.tags`: extra tags for every resource ts-cloud
 * creates. Reserved keys and values AWS would refuse are rejected here,
 * before anything is created half-tagged.
 */
export function projectResourceTags(config: { project: { tags?: Record<string, string> } }): Record<string, string> {
  const tags = config.project.tags ?? {}
  const entries = Object.entries(tags)
  if (entries.length > 40) throw new Error('project.tags allows at most 40 tags (AWS allows 50 per resource; ts-cloud uses up to 10)')
  for (const [key, value] of entries) {
    if (RESERVED_TAG.test(key)) throw new Error(`project.tags.${key} is reserved for ts-cloud or AWS`)
    if (!/^[\p{L}\p{N}\s_.:/=+\-@]{1,128}$/u.test(key)) throw new Error(`project.tags key ${JSON.stringify(key)} is not a valid AWS tag key`)
    if (typeof value !== 'string' || !/^[\p{L}\p{N}\s_.:/=+\-@]{0,256}$/u.test(value)) throw new Error(`project.tags.${key} is not a valid AWS tag value`)
  }
  return { ...tags }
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
