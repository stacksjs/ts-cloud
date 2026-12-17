import type { GcpClientOptions } from '../gcp/client'
import type { CollectorResult, UnifiedMetricSeries, UnifiedPostureFinding, UnifiedResource, UnifiedResourceStatus, UnifiedSpendEntry } from './types'
import { GcpBillingClient } from '../gcp/billing'
import { GcpClient } from '../gcp/client'
import { GcpCloudRunClient } from '../gcp/cloud-run'
import { GcpCloudSqlClient } from '../gcp/cloud-sql'
import { GcpComputeClient } from '../gcp/compute'
import { GcpDnsClient } from '../gcp/dns'
import { GcsClient } from '../gcp/gcs'
import { GcpGkeClient } from '../gcp/gke'
import { GcpMonitoringClient } from '../gcp/monitoring'
import { getRegionLocation } from './regions'

export interface GcpCollectorConfig extends GcpClientOptions {
  label?: string
  includeMetrics?: boolean
  metricWindowMinutes?: number
}

function mapGcpStatus(status?: string): UnifiedResourceStatus {
  switch ((status || '').toUpperCase()) {
    case 'RUNNING':
    case 'RUNNABLE':
    case 'READY': return 'running'
    case 'TERMINATED':
    case 'STOPPED':
    case 'SUSPENDED': return 'stopped'
    case 'PROVISIONING':
    case 'STAGING':
    case 'STOPPING':
    case 'RECONCILING': return 'provisioning'
    case 'ERROR':
    case 'DEGRADED':
    case 'FAILED': return 'degraded'
    default: return 'unknown'
  }
}

export async function collectGcpProject(config: GcpCollectorConfig = {}): Promise<CollectorResult> {
  const client = new GcpClient(config)
  const projectId = client.projectId
  const accountLabel = config.label || projectId
  const resources: UnifiedResource[] = []
  const metrics: UnifiedMetricSeries[] = []
  const spend: UnifiedSpendEntry[] = []
  const findings: UnifiedPostureFinding[] = []
  const warnings: string[] = []

  const compute = new GcpComputeClient(client)
  const gcs = new GcsClient(client)
  const sql = new GcpCloudSqlClient(client)
  const run = new GcpCloudRunClient(client)
  const gke = new GcpGkeClient(client)
  const dns = new GcpDnsClient(client)

  const [instances, disks, firewalls, buckets, sqlInstances, runServices, gkeClusters, dnsZones] = await Promise.all([
    compute.listInstances(projectId).catch((e) => {
      warnings.push(`GCP Compute instances: ${e?.message || e}`)
      return []
    }),
    compute.listDisks(projectId).catch((e) => {
      warnings.push(`GCP Compute disks: ${e?.message || e}`)
      return []
    }),
    compute.listFirewalls(projectId).catch((e) => {
      warnings.push(`GCP Firewalls: ${e?.message || e}`)
      return []
    }),
    gcs.listBuckets(projectId).catch((e) => {
      warnings.push(`GCP Cloud Storage: ${e?.message || e}`)
      return []
    }),
    sql.listInstances(projectId).catch((e) => {
      warnings.push(`GCP Cloud SQL: ${e?.message || e}`)
      return []
    }),
    run.listServices(projectId).catch((e) => {
      warnings.push(`GCP Cloud Run: ${e?.message || e}`)
      return []
    }),
    gke.listClusters(projectId).catch((e) => {
      warnings.push(`GCP GKE: ${e?.message || e}`)
      return []
    }),
    dns.listManagedZones(projectId).catch((e) => {
      warnings.push(`GCP Cloud DNS: ${e?.message || e}`)
      return []
    }),
  ])

  for (const inst of instances) {
    resources.push({
      id: `gcp:${projectId}:gce:${inst.zone}:${inst.id}`,
      externalId: inst.id,
      provider: 'gcp',
      accountLabel,
      kind: 'compute',
      name: inst.name,
      region: inst.region,
      location: getRegionLocation('gcp', inst.region),
      status: mapGcpStatus(inst.status),
      instanceType: inst.machineType,
      ipv4: inst.externalIp || inst.internalIp,
      diskGb: inst.disks.reduce((sum, d) => sum + (d.diskSizeGb || 0), 0) || undefined,
      tags: inst.labels,
      metadata: {
        zone: inst.zone,
        internalIp: inst.internalIp,
        externalIp: inst.externalIp,
        networkTags: inst.tags,
        cpuPlatform: inst.cpuPlatform,
      },
      createdAt: inst.creationTimestamp,
    })
  }

  for (const disk of disks) {
    const id = `gcp:${projectId}:disk:${disk.zone}:${disk.id}`
    const attached = disk.users.length > 0
    resources.push({
      id,
      externalId: disk.id,
      provider: 'gcp',
      accountLabel,
      kind: 'volume',
      name: disk.name,
      region: disk.region,
      location: getRegionLocation('gcp', disk.region),
      status: attached ? 'running' : 'stopped',
      diskGb: disk.sizeGb,
      monthlyEstimateCents: Math.round(disk.sizeGb * 10),
      tags: disk.labels,
      metadata: { zone: disk.zone, type: disk.type, users: disk.users },
      createdAt: disk.creationTimestamp,
    })
    if (!attached) {
      findings.push({
        id: `posture:${id}:unattached`,
        provider: 'gcp',
        accountLabel,
        resourceId: id,
        resourceName: disk.name,
        severity: 'low',
        category: 'cost',
        title: 'Unattached Persistent Disk',
        description: `Disk ${disk.name} (${disk.sizeGb} GB) in ${disk.zone} is not attached to any VM.`,
        remediation: 'Create a snapshot if needed and delete the unattached disk.',
      })
    }
  }

  for (const fw of firewalls) {
    const id = `gcp:${projectId}:fw:${fw.id}`
    resources.push({
      id,
      externalId: fw.id,
      provider: 'gcp',
      accountLabel,
      kind: 'firewall',
      name: fw.name,
      region: 'us-central1',
      location: getRegionLocation('gcp', 'us-central1'),
      status: fw.disabled ? 'stopped' : 'running',
      tags: {},
      metadata: { network: fw.network, direction: fw.direction, sourceRanges: fw.sourceRanges, allowed: fw.allowed },
    })
    if (!fw.disabled && fw.direction === 'INGRESS' && fw.sourceRanges.includes('0.0.0.0/0')) {
      for (const rule of fw.allowed) {
        const ports = rule.ports || []
        const sensitive = ports.find(p => ['22', '3389', '5432', '3306', '6379'].includes(p))
        if (sensitive) {
          findings.push({
            id: `posture:${id}:port-${sensitive}`,
            provider: 'gcp',
            accountLabel,
            resourceId: id,
            resourceName: fw.name,
            severity: sensitive === '22' ? 'high' : 'critical',
            category: 'network',
            title: `GCP firewall allows 0.0.0.0/0 on port ${sensitive}`,
            description: `Firewall rule ${fw.name} on VPC ${fw.network} exposes TCP/${sensitive} to the public internet.`,
            remediation: 'Restrict sourceRanges or use Identity-Aware Proxy (IAP) TCP forwarding.',
          })
        }
      }
    }
  }

  for (const b of buckets) {
    const region = (b.location || 'us').toLowerCase()
    const id = `gcp:${projectId}:gcs:${b.name}`
    resources.push({
      id,
      externalId: b.name,
      provider: 'gcp',
      accountLabel,
      kind: 'bucket',
      name: b.name,
      region,
      location: getRegionLocation('gcp', region),
      status: 'running',
      tags: b.labels || {},
      metadata: {
        storageClass: b.storageClass,
        locationType: b.locationType,
        uniformAccess: b.iamConfiguration?.uniformBucketLevelAccess?.enabled,
        publicAccessPrevention: b.iamConfiguration?.publicAccessPrevention,
      },
      createdAt: b.timeCreated,
    })
  }

  for (const db of sqlInstances) {
    const id = `gcp:${projectId}:sql:${db.region}:${db.name}`
    resources.push({
      id,
      externalId: db.name,
      provider: 'gcp',
      accountLabel,
      kind: 'database',
      name: db.name,
      region: db.region,
      location: getRegionLocation('gcp', db.region),
      status: mapGcpStatus(db.state),
      instanceType: db.tier,
      diskGb: db.storageGb,
      ipv4: db.ipv4 || db.privateIp,
      tags: db.labels,
      metadata: { databaseVersion: db.databaseVersion, backupEnabled: db.backupEnabled, availabilityType: db.availabilityType },
      createdAt: db.createTime,
    })
    if (!db.backupEnabled) {
      findings.push({
        id: `posture:${id}:no-backups`,
        provider: 'gcp',
        accountLabel,
        resourceId: id,
        resourceName: db.name,
        severity: 'medium',
        category: 'backup',
        title: 'Cloud SQL automated backups disabled',
        description: `Cloud SQL instance ${db.name} (${db.databaseVersion}) has automated backups turned off.`,
        remediation: 'Enable automated daily backups and point-in-time recovery in Cloud SQL settings.',
      })
    }
  }

  for (const svc of runServices) {
    resources.push({
      id: `gcp:${projectId}:run:${svc.region}:${svc.shortName}`,
      externalId: svc.name,
      provider: 'gcp',
      accountLabel,
      kind: 'serverless',
      name: svc.shortName,
      region: svc.region,
      location: getRegionLocation('gcp', svc.region),
      status: 'running',
      tags: svc.labels,
      metadata: { uri: svc.uri, ingress: svc.ingress, minInstances: svc.minInstanceCount, maxInstances: svc.maxInstanceCount },
    })
  }

  for (const cluster of gkeClusters) {
    resources.push({
      id: `gcp:${projectId}:gke:${cluster.location}:${cluster.name}`,
      externalId: cluster.id,
      provider: 'gcp',
      accountLabel,
      kind: 'kubernetes',
      name: cluster.name,
      region: cluster.location,
      location: getRegionLocation('gcp', cluster.location),
      status: mapGcpStatus(cluster.status),
      ipv4: cluster.endpoint,
      tags: cluster.labels,
      metadata: {
        version: cluster.currentMasterVersion,
        nodeCount: cluster.currentNodeCount,
        autopilot: cluster.autopilotEnabled,
      },
      createdAt: cluster.createTime,
    })
  }

  for (const zone of dnsZones) {
    resources.push({
      id: `gcp:${projectId}:dns:${zone.id}`,
      externalId: zone.id,
      provider: 'gcp',
      accountLabel,
      kind: 'dns',
      name: zone.dnsName || zone.name,
      region: 'us-central1',
      location: getRegionLocation('gcp', 'us-central1'),
      status: 'running',
      tags: {},
      metadata: { visibility: zone.visibility, nameServers: zone.nameServers },
      createdAt: zone.creationTime,
    })
  }

  // Optional live Cloud Monitoring CPU metrics
  if (config.includeMetrics !== false && instances.length > 0) {
    try {
      const mon = new GcpMonitoringClient(client)
      const endTime = new Date()
      const startTime = new Date(endTime.getTime() - (config.metricWindowMinutes ?? 60) * 60_000)
      const series = await mon.getComputeCpuUtilization({ projectId, startTime, endTime })
      for (const s of series) {
        const instanceId = s.resourceLabels.instance_id
        const match = instances.find(i => i.id === instanceId)
        metrics.push({
          resourceId: match ? `gcp:${projectId}:gce:${match.zone}:${match.id}` : `gcp:${projectId}:gce:${instanceId}`,
          provider: 'gcp',
          metric: 'cpu_pct',
          unit: 'percent',
          points: s.points.map(p => ({ timestamp: p.timestamp, value: Math.round(p.value * 10000) / 100 })),
        })
      }
    }
    catch (err: any) {
      warnings.push(`GCP Cloud Monitoring: ${err?.message || err}`)
    }
  }

  // Optional Billing metadata
  try {
    const billing = new GcpBillingClient(client)
    const info = await billing.getProjectBillingInfo(projectId)
    if (info.billingAccountName) {
      const budgets = await billing.listBudgets(info.billingAccountName).catch(() => [])
      for (const b of budgets) {
        spend.push({
          provider: 'gcp',
          accountLabel,
          service: b.displayName || 'GCP Budget',
          amountCents: 0,
          projectedMonthCents: b.amountUnits * 100,
          currency: b.currencyCode,
        })
      }
    }
  }
  catch {
    // Cloud Billing API may not be enabled on read-only projects
  }

  return {
    provider: 'gcp',
    accountLabel,
    resources,
    metrics,
    spend,
    findings,
    warnings,
    collectedAt: new Date().toISOString(),
  }
}
