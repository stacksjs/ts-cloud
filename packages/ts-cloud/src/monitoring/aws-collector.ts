import type { CollectorResult, UnifiedPostureFinding, UnifiedResource, UnifiedResourceStatus, UnifiedSpendEntry } from './types'
import { CloudFrontClient } from '../aws/cloudfront'
import { CostExplorerClient } from '../aws/cost-explorer'
import { EC2Client } from '../aws/ec2'
import { LambdaClient } from '../aws/lambda'
import { RDSClient } from '../aws/rds'
import { Route53Client } from '../aws/route53'
import { S3Client } from '../aws/s3'
import { getRegionLocation } from './regions'

export interface AwsCollectorConfig {
  label?: string
  regions?: string[]
  profile?: string
  includeSpend?: boolean
}

function mapEc2Status(state?: string): UnifiedResourceStatus {
  switch ((state || '').toLowerCase()) {
    case 'running': return 'running'
    case 'stopped':
    case 'terminated': return 'stopped'
    case 'pending':
    case 'stopping':
    case 'shutting-down': return 'provisioning'
    default: return 'unknown'
  }
}

export async function collectAwsAccount(config: AwsCollectorConfig = {}): Promise<CollectorResult> {
  const accountLabel = config.label || config.profile || 'aws-default'
  const regions = config.regions && config.regions.length > 0 ? config.regions : ['us-east-1']
  const resources: UnifiedResource[] = []
  const findings: UnifiedPostureFinding[] = []
  const spend: UnifiedSpendEntry[] = []
  const warnings: string[] = []

  // Regional resources
  for (const region of regions) {
    const location = getRegionLocation('aws', region)

    // EC2 Instances + Volumes + Security Groups
    try {
      const ec2 = new EC2Client(region)
      const [instancesRes, volumesRes, sgsRes] = await Promise.all([
        ec2.describeInstances().catch((e) => {
          warnings.push(`AWS EC2 (${region}): ${e?.message || e}`)
          return { Reservations: [] }
        }),
        ec2.describeVolumes().catch(() => ({ Volumes: [] })),
        ec2.describeSecurityGroups().catch(() => ({ SecurityGroups: [] })),
      ])

      for (const res of instancesRes.Reservations || []) {
        for (const inst of res.Instances || []) {
          const tags: Record<string, string> = {}
          for (const t of inst.Tags || []) {
            if (t.Key) tags[t.Key] = t.Value || ''
          }
          const name = tags.Name || inst.InstanceId || 'ec2-instance'
          resources.push({
            id: `aws:${accountLabel}:ec2:${region}:${inst.InstanceId}`,
            externalId: inst.InstanceId || name,
            provider: 'aws',
            accountLabel,
            kind: 'compute',
            name,
            region,
            location,
            status: mapEc2Status(inst.State?.Name),
            instanceType: inst.InstanceType,
            ipv4: inst.PublicIpAddress || inst.PrivateIpAddress,
            tags,
            metadata: {
              vpcId: inst.VpcId,
              subnetId: inst.SubnetId,
              availabilityZone: inst.Placement?.AvailabilityZone,
              architecture: inst.Architecture,
              privateIp: inst.PrivateIpAddress,
            },
            createdAt: inst.LaunchTime,
          })
        }
      }

      for (const vol of (volumesRes as any).Volumes || []) {
        const attached = Array.isArray(vol.Attachments) && vol.Attachments.length > 0
        const id = `aws:${accountLabel}:ebs:${region}:${vol.VolumeId}`
        resources.push({
          id,
          externalId: vol.VolumeId,
          provider: 'aws',
          accountLabel,
          kind: 'volume',
          name: vol.VolumeId,
          region,
          location,
          status: attached ? 'running' : 'stopped',
          diskGb: Number(vol.Size || 0),
          monthlyEstimateCents: Math.round(Number(vol.Size || 0) * 8),
          tags: {},
          metadata: { volumeType: vol.VolumeType, encrypted: Boolean(vol.Encrypted), attached },
        })
        if (!attached) {
          findings.push({
            id: `posture:${id}:unattached`,
            provider: 'aws',
            accountLabel,
            resourceId: id,
            resourceName: vol.VolumeId,
            severity: 'low',
            category: 'cost',
            title: 'Unattached EBS volume',
            description: `EBS volume ${vol.VolumeId} (${vol.Size} GB) in ${region} is not attached to any EC2 instance.`,
            remediation: 'Snapshot and delete unused EBS volumes to eliminate idle storage charges.',
          })
        }
        if (vol.Encrypted === false) {
          findings.push({
            id: `posture:${id}:unencrypted`,
            provider: 'aws',
            accountLabel,
            resourceId: id,
            resourceName: vol.VolumeId,
            severity: 'medium',
            category: 'encryption',
            title: 'Unencrypted EBS volume',
            description: `EBS volume ${vol.VolumeId} in ${region} does not have encryption at rest enabled.`,
            remediation: 'Enable default EBS encryption for this region and migrate to an encrypted volume.',
          })
        }
      }

      for (const sg of (sgsRes as any).SecurityGroups || []) {
        const id = `aws:${accountLabel}:sg:${region}:${sg.GroupId}`
        const perms = Array.isArray(sg.IpPermissions) ? sg.IpPermissions : []
        for (const perm of perms) {
          const ranges = Array.isArray(perm.IpRanges) ? perm.IpRanges : []
          const openWorld = ranges.some((r: any) => r.CidrIp === '0.0.0.0/0')
          const port = Number(perm.FromPort)
          if (openWorld && (port === 22 || port === 3389 || port === 5432 || port === 3306 || port === 6379)) {
            findings.push({
              id: `posture:${id}:port-${port}`,
              provider: 'aws',
              accountLabel,
              resourceId: id,
              resourceName: sg.GroupName || sg.GroupId,
              severity: port === 22 || port === 3389 ? 'high' : 'critical',
              category: 'network',
              title: `Security group exposes port ${port} to 0.0.0.0/0`,
              description: `${sg.GroupName || sg.GroupId} in ${region} allows unrestricted public ingress on TCP/${port}.`,
              remediation: 'Restrict ingress to known VPN/CIDR blocks or use AWS SSM Session Manager instead of open SSH.',
            })
          }
        }
      }
    }
    catch (err: any) {
      warnings.push(`AWS EC2 collector (${region}): ${err?.message || err}`)
    }

    // RDS Databases
    try {
      const rds = new RDSClient(region)
      const dbs = await rds.describeDBInstances()
      for (const db of dbs.DBInstances || []) {
        const id = `aws:${accountLabel}:rds:${region}:${db.DBInstanceIdentifier}`
        resources.push({
          id,
          externalId: db.DBInstanceIdentifier || '',
          provider: 'aws',
          accountLabel,
          kind: 'database',
          name: db.DBInstanceIdentifier || 'rds-instance',
          region,
          location,
          status: db.DBInstanceStatus === 'available' ? 'running' : 'degraded',
          instanceType: db.DBInstanceClass,
          diskGb: db.AllocatedStorage,
          tags: {},
          metadata: {
            engine: db.Engine,
            engineVersion: db.EngineVersion,
            multiAz: db.MultiAZ,
            publiclyAccessible: db.PubliclyAccessible,
            storageEncrypted: db.StorageEncrypted,
          },
        })
        if (db.PubliclyAccessible) {
          findings.push({
            id: `posture:${id}:public-rds`,
            provider: 'aws',
            accountLabel,
            resourceId: id,
            resourceName: db.DBInstanceIdentifier || id,
            severity: 'high',
            category: 'network',
            title: 'Publicly accessible RDS instance',
            description: `RDS database ${db.DBInstanceIdentifier} (${db.Engine}) in ${region} has PubliclyAccessible enabled.`,
            remediation: 'Disable PubliclyAccessible and route database traffic inside private VPC subnets.',
          })
        }
      }
    }
    catch (err: any) {
      warnings.push(`AWS RDS (${region}): ${err?.message || err}`)
    }

    // Lambda Functions
    try {
      const lambda = new LambdaClient(region, config.profile)
      const fns = await lambda.listFunctions()
      for (const fn of fns.Functions || []) {
        resources.push({
          id: `aws:${accountLabel}:lambda:${region}:${fn.FunctionName}`,
          externalId: fn.FunctionArn || fn.FunctionName || '',
          provider: 'aws',
          accountLabel,
          kind: 'serverless',
          name: fn.FunctionName || 'lambda',
          region,
          location,
          status: 'running',
          memoryMb: fn.MemorySize,
          tags: {},
          metadata: { runtime: fn.Runtime, timeout: fn.Timeout, codeSize: fn.CodeSize },
        })
      }
    }
    catch (err: any) {
      warnings.push(`AWS Lambda (${region}): ${err?.message || err}`)
    }
  }

  // Global AWS resources: S3, CloudFront, Route53
  try {
    const s3 = new S3Client(regions[0], config.profile)
    const buckets = await s3.listBuckets()
    for (const b of buckets.Buckets || []) {
      resources.push({
        id: `aws:${accountLabel}:s3:${b.Name}`,
        externalId: b.Name,
        provider: 'aws',
        accountLabel,
        kind: 'bucket',
        name: b.Name,
        region: regions[0],
        location: getRegionLocation('aws', regions[0]),
        status: 'running',
        tags: {},
        metadata: { creationDate: b.CreationDate },
        createdAt: b.CreationDate,
      })
    }
  }
  catch (err: any) {
    warnings.push(`AWS S3: ${err?.message || err}`)
  }

  try {
    const cf = new CloudFrontClient(config.profile)
    const dists = await cf.listDistributions()
    for (const d of (dists as any).DistributionList?.Items || []) {
      resources.push({
        id: `aws:${accountLabel}:cloudfront:${d.Id}`,
        externalId: d.Id,
        provider: 'aws',
        accountLabel,
        kind: 'cdn',
        name: d.Aliases?.Items?.[0] || d.DomainName || d.Id,
        region: 'us-east-1',
        location: getRegionLocation('aws', 'us-east-1'),
        status: d.Enabled ? 'running' : 'stopped',
        tags: {},
        metadata: { domainName: d.DomainName, status: d.Status },
      })
    }
  }
  catch (err: any) {
    warnings.push(`AWS CloudFront: ${err?.message || err}`)
  }

  try {
    const r53 = new Route53Client('us-east-1')
    const zones = await r53.listHostedZones()
    for (const z of (zones as any).HostedZones || []) {
      resources.push({
        id: `aws:${accountLabel}:route53:${z.Id}`,
        externalId: z.Id,
        provider: 'aws',
        accountLabel,
        kind: 'dns',
        name: z.Name,
        region: 'us-east-1',
        location: getRegionLocation('aws', 'us-east-1'),
        status: 'running',
        tags: {},
        metadata: { recordCount: z.ResourceRecordSetCount },
      })
    }
  }
  catch (err: any) {
    warnings.push(`AWS Route53: ${err?.message || err}`)
  }

  if (config.includeSpend !== false) {
    try {
      const ce = new CostExplorerClient(config.profile)
      const now = new Date()
      const start = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`
      const end = now.toISOString().slice(0, 10)
      if (start !== end) {
        const services = await ce.getCostByService({ start, end })
        const dayOfMonth = Math.max(1, now.getUTCDate())
        const daysInMonth = new Date(now.getUTCFullYear(), now.getUTCMonth() + 1, 0).getUTCDate()
        for (const item of services || []) {
          const amount = Number(item.amount || 0)
          if (amount <= 0) continue
          const cents = Math.round(amount * 100)
          spend.push({
            provider: 'aws',
            accountLabel,
            service: item.service || 'AWS',
            amountCents: cents,
            projectedMonthCents: Math.round((cents / dayOfMonth) * daysInMonth),
            currency: item.unit || 'USD',
          })
        }
      }
    }
    catch (err: any) {
      warnings.push(`AWS Cost Explorer: ${err?.message || err}`)
    }
  }

  return {
    provider: 'aws',
    accountLabel,
    resources,
    metrics: [],
    spend,
    findings,
    warnings,
    collectedAt: new Date().toISOString(),
  }
}
