import type { GcpClient, GcpClientOptions } from './client'
import { GcpClient as Client } from './client'

const MONITORING_BASE = 'https://monitoring.googleapis.com/v3'

export interface GcpTimeSeriesPoint {
  timestamp: string
  value: number
}

export interface GcpTimeSeries {
  metricType: string
  resourceType: string
  resourceLabels: Record<string, string>
  metricLabels: Record<string, string>
  points: GcpTimeSeriesPoint[]
}

export interface GcpTimeSeriesQuery {
  projectId?: string
  filter: string
  startTime: Date | string
  endTime: Date | string
  alignmentPeriodSeconds?: number
  aligner?: 'ALIGN_MEAN' | 'ALIGN_MAX' | 'ALIGN_MIN' | 'ALIGN_SUM' | 'ALIGN_RATE' | 'ALIGN_PERCENTILE_95'
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function extractNumericValue(val: any): number {
  if (!val || typeof val !== 'object') return 0
  if (typeof val.doubleValue === 'number') return val.doubleValue
  if (val.int64Value !== undefined) return Number(val.int64Value)
  if (typeof val.distributionValue?.mean === 'number') return val.distributionValue.mean
  if (typeof val.boolValue === 'boolean') return val.boolValue ? 1 : 0
  return 0
}

export class GcpMonitoringClient {
  private readonly client: GcpClient

  constructor(clientOrOptions: GcpClient | GcpClientOptions = {}) {
    this.client = clientOrOptions instanceof Client ? clientOrOptions : new Client(clientOrOptions)
  }

  async listTimeSeries(query: GcpTimeSeriesQuery): Promise<GcpTimeSeries[]> {
    const projectId = query.projectId || this.client.projectId
    const items = await this.client.paginate<any>(
      `${MONITORING_BASE}/projects/${encodeURIComponent(projectId)}/timeSeries`,
      'timeSeries',
      {
        query: {
          filter: query.filter,
          'interval.startTime': toIso(query.startTime),
          'interval.endTime': toIso(query.endTime),
          ...(query.alignmentPeriodSeconds ? { 'aggregation.alignmentPeriod': `${query.alignmentPeriodSeconds}s` } : {}),
          ...(query.aligner ? { 'aggregation.perSeriesAligner': query.aligner } : {}),
        },
      },
    )

    return items.map(ts => ({
      metricType: String(ts.metric?.type || ''),
      resourceType: String(ts.resource?.type || ''),
      resourceLabels: ts.resource?.labels || {},
      metricLabels: ts.metric?.labels || {},
      points: (ts.points || [])
        .map((pt: any) => ({
          timestamp: String(pt.interval?.endTime || pt.interval?.startTime || ''),
          value: extractNumericValue(pt.value),
        }))
        .reverse(),
    }))
  }

  async getComputeCpuUtilization(options: {
    projectId?: string
    instanceId?: string
    startTime: Date | string
    endTime: Date | string
    alignmentPeriodSeconds?: number
  }): Promise<GcpTimeSeries[]> {
    const filters = ['metric.type="compute.googleapis.com/instance/cpu/utilization"']
    if (options.instanceId) {
      filters.push(`resource.labels.instance_id="${options.instanceId}"`)
    }
    return this.listTimeSeries({
      projectId: options.projectId,
      filter: filters.join(' AND '),
      startTime: options.startTime,
      endTime: options.endTime,
      alignmentPeriodSeconds: options.alignmentPeriodSeconds ?? 300,
      aligner: 'ALIGN_MEAN',
    })
  }
}
