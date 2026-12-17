import type { AwsCollectorConfig } from './aws-collector'
import type { GcpCollectorConfig } from './gcp-collector'
import type { HetznerCollectorConfig } from './hetzner-collector'
import type { CollectorResult, MultiCloudSnapshot } from './types'
import { collectAwsAccount } from './aws-collector'
import { collectGcpProject } from './gcp-collector'
import { collectHetznerProject } from './hetzner-collector'

export * from './aws-collector'
export * from './gcp-collector'
export * from './hetzner-collector'
export * from './regions'
export * from './types'

export interface MultiCloudMonitorConfig {
  aws?: AwsCollectorConfig[]
  gcp?: GcpCollectorConfig[]
  hetzner?: HetznerCollectorConfig[]
}

/**
 * Unified multi-cloud infrastructure monitor across AWS, Google Cloud (GCP),
 * and Hetzner Cloud. Executes collectors in parallel with per-account fault
 * isolation so a single expired key or unreachable API never fails the rest.
 */
export class MultiCloudMonitor {
  private readonly config: MultiCloudMonitorConfig

  constructor(config: MultiCloudMonitorConfig = {}) {
    this.config = config
  }

  async collect(): Promise<MultiCloudSnapshot> {
    const tasks: Array<Promise<CollectorResult>> = []

    for (const aws of this.config.aws || []) {
      tasks.push(
        collectAwsAccount(aws).catch(err => ({
          provider: 'aws',
          accountLabel: aws.label || aws.profile || 'aws',
          resources: [],
          metrics: [],
          spend: [],
          findings: [],
          warnings: [`AWS collector failed: ${err?.message || err}`],
          collectedAt: new Date().toISOString(),
        })),
      )
    }

    for (const gcp of this.config.gcp || []) {
      tasks.push(
        collectGcpProject(gcp).catch(err => ({
          provider: 'gcp',
          accountLabel: gcp.label || gcp.projectId || 'gcp',
          resources: [],
          metrics: [],
          spend: [],
          findings: [],
          warnings: [`GCP collector failed: ${err?.message || err}`],
          collectedAt: new Date().toISOString(),
        })),
      )
    }

    for (const hetzner of this.config.hetzner || []) {
      tasks.push(
        collectHetznerProject(hetzner).catch(err => ({
          provider: 'hetzner',
          accountLabel: hetzner.label || 'hetzner',
          resources: [],
          metrics: [],
          spend: [],
          findings: [],
          warnings: [`Hetzner collector failed: ${err?.message || err}`],
          collectedAt: new Date().toISOString(),
        })),
      )
    }

    const settled = await Promise.all(tasks)
    const resources = settled.flatMap(r => r.resources)
    const metrics = settled.flatMap(r => r.metrics)
    const spend = settled.flatMap(r => r.spend)
    const findings = settled.flatMap(r => r.findings)
    const warnings = settled.flatMap(r => r.warnings)

    const byProvider: MultiCloudSnapshot['byProvider'] = {}
    for (const res of resources) {
      const bucket = byProvider[res.provider] || { resourceCount: 0, monthlyEstimateCents: 0, findingsCount: 0 }
      bucket.resourceCount += 1
      bucket.monthlyEstimateCents += res.monthlyEstimateCents ?? 0
      byProvider[res.provider] = bucket
    }
    for (const f of findings) {
      const bucket = byProvider[f.provider] || { resourceCount: 0, monthlyEstimateCents: 0, findingsCount: 0 }
      bucket.findingsCount += 1
      byProvider[f.provider] = bucket
    }

    return {
      collectedAt: new Date().toISOString(),
      resources,
      metrics,
      spend,
      findings,
      warnings,
      byProvider,
    }
  }
}
