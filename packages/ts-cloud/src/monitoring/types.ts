import type { CloudProviderId, CloudRegionLocation } from './regions'

export type UnifiedResourceKind =
  | 'compute'
  | 'database'
  | 'bucket'
  | 'kubernetes'
  | 'serverless'
  | 'loadbalancer'
  | 'dns'
  | 'cdn'
  | 'volume'
  | 'firewall'
  | 'network'
  | 'ip'

export type UnifiedResourceStatus = 'running' | 'stopped' | 'degraded' | 'provisioning' | 'unknown'

export interface UnifiedResource {
  id: string
  externalId: string
  provider: CloudProviderId
  accountLabel: string
  kind: UnifiedResourceKind
  name: string
  region: string
  location?: CloudRegionLocation
  status: UnifiedResourceStatus
  instanceType?: string
  vcpus?: number
  memoryMb?: number
  diskGb?: number
  ipv4?: string
  ipv6?: string
  monthlyEstimateCents?: number
  tags: Record<string, string>
  metadata: Record<string, unknown>
  createdAt?: string
}

export interface UnifiedMetricPoint {
  timestamp: string
  value: number
}

export interface UnifiedMetricSeries {
  resourceId: string
  provider: CloudProviderId
  metric: 'cpu_pct' | 'mem_pct' | 'net_in_bps' | 'net_out_bps' | 'disk_read_iops' | 'disk_write_iops'
  unit: string
  points: UnifiedMetricPoint[]
}

export interface UnifiedSpendEntry {
  provider: CloudProviderId
  accountLabel: string
  service: string
  region?: string
  amountCents: number
  projectedMonthCents: number
  currency: string
}

export interface UnifiedPostureFinding {
  id: string
  provider: CloudProviderId
  accountLabel: string
  resourceId: string
  resourceName: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  category: 'network' | 'storage' | 'encryption' | 'backup' | 'cost'
  title: string
  description: string
  remediation: string
}

export interface CollectorResult {
  provider: CloudProviderId
  accountLabel: string
  resources: UnifiedResource[]
  metrics: UnifiedMetricSeries[]
  spend: UnifiedSpendEntry[]
  findings: UnifiedPostureFinding[]
  warnings: string[]
  collectedAt: string
}

export interface MultiCloudSnapshot {
  collectedAt: string
  resources: UnifiedResource[]
  metrics: UnifiedMetricSeries[]
  spend: UnifiedSpendEntry[]
  findings: UnifiedPostureFinding[]
  warnings: string[]
  byProvider: Record<string, { resourceCount: number, monthlyEstimateCents: number, findingsCount: number }>
}
