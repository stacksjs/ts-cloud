/**
 * AWS CloudWatch Logs Operations
 * Direct API calls without AWS CLI dependency
 */
import { AWSClient } from './client'

export interface LogEvent {
  timestamp?: number
  message?: string
  ingestionTime?: number
}

export interface LogStream {
  logStreamName?: string
  creationTime?: number
  firstEventTimestamp?: number
  lastEventTimestamp?: number
  lastIngestionTime?: number
  uploadSequenceToken?: string
  arn?: string
  storedBytes?: number
}

/** How a metric filter turns a matching log event into a CloudWatch metric. */
export interface LogMetricTransformation {
  metricName: string
  metricNamespace: string
  /** The value published for each matching event, as text: `'1'` counts them. */
  metricValue: string
  /** The value published when events arrive and none match. Without it the metric has no data until one does. */
  defaultValue?: number
}

/** A metric filter on a log group, as `DescribeMetricFilters` returns it. */
export interface LogMetricFilter {
  filterName?: string
  filterPattern?: string
  logGroupName?: string
  creationTime?: number
  /** Always exactly one. */
  metricTransformations?: LogMetricTransformation[]
}

export class CloudWatchLogsClient {
  private client: AWSClient
  private region: string

  constructor(region: string = 'us-east-1', profile?: string) {
    this.region = region
    this.client = new AWSClient(undefined, { profile })
  }

  async createLogGroup(logGroupName: string, tags?: Record<string, string>): Promise<void> {
    await this.client.request({
      service: 'logs',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'X-Amz-Target': 'Logs_20140328.CreateLogGroup', 'Content-Type': 'application/x-amz-json-1.1' },
      body: JSON.stringify({ logGroupName, ...(tags ? { tags } : {}) }),
    })
  }

  async putRetentionPolicy(logGroupName: string, retentionInDays: number): Promise<void> {
    if (
      ![
        1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653,
      ].includes(retentionInDays)
    )
      throw new Error('Unsupported CloudWatch Logs retention period')
    await this.client.request({
      service: 'logs',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'X-Amz-Target': 'Logs_20140328.PutRetentionPolicy', 'Content-Type': 'application/x-amz-json-1.1' },
      body: JSON.stringify({ logGroupName, retentionInDays }),
    })
  }

  async describeLogStreams(options: {
    logGroupName: string
    logStreamNamePrefix?: string
    orderBy?: 'LogStreamName' | 'LastEventTime'
    descending?: boolean
    limit?: number
  }): Promise<{ logStreams?: LogStream[]; nextToken?: string }> {
    const params: Record<string, any> = {
      logGroupName: options.logGroupName,
    }

    if (options.logStreamNamePrefix) params.logStreamNamePrefix = options.logStreamNamePrefix
    if (options.orderBy) params.orderBy = options.orderBy
    if (options.descending !== undefined) params.descending = options.descending
    if (options.limit) params.limit = options.limit

    const result = await this.client.request({
      service: 'logs',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'X-Amz-Target': 'Logs_20140328.DescribeLogStreams',
        'Content-Type': 'application/x-amz-json-1.1',
      },
      body: JSON.stringify(params),
    })

    return result
  }

  async getLogEvents(options: {
    logGroupName: string
    logStreamName: string
    startTime?: number
    endTime?: number
    limit?: number
    startFromHead?: boolean
  }): Promise<{ events?: LogEvent[]; nextForwardToken?: string; nextBackwardToken?: string }> {
    const params: Record<string, any> = {
      logGroupName: options.logGroupName,
      logStreamName: options.logStreamName,
    }

    if (options.startTime) params.startTime = options.startTime
    if (options.endTime) params.endTime = options.endTime
    if (options.limit) params.limit = options.limit
    if (options.startFromHead !== undefined) params.startFromHead = options.startFromHead

    const result = await this.client.request({
      service: 'logs',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'X-Amz-Target': 'Logs_20140328.GetLogEvents',
        'Content-Type': 'application/x-amz-json-1.1',
      },
      body: JSON.stringify(params),
    })

    return result
  }

  async describeLogGroups(options?: {
    logGroupNamePrefix?: string
    limit?: number
  }): Promise<{ logGroups?: { logGroupName?: string; arn?: string; creationTime?: number }[]; nextToken?: string }> {
    const params: Record<string, any> = {}

    if (options?.logGroupNamePrefix) params.logGroupNamePrefix = options.logGroupNamePrefix
    if (options?.limit) params.limit = options.limit

    const result = await this.client.request({
      service: 'logs',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'X-Amz-Target': 'Logs_20140328.DescribeLogGroups',
        'Content-Type': 'application/x-amz-json-1.1',
      },
      body: JSON.stringify(params),
    })

    return result
  }

  async deleteLogGroup(logGroupName: string): Promise<void> {
    await this.client.request({
      service: 'logs',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'X-Amz-Target': 'Logs_20140328.DeleteLogGroup',
        'Content-Type': 'application/x-amz-json-1.1',
      },
      body: JSON.stringify({ logGroupName }),
    })
  }

  async filterLogEvents(options: {
    logGroupName: string
    logStreamNames?: string[]
    startTime?: number
    endTime?: number
    filterPattern?: string
    limit?: number
  }): Promise<{ events?: LogEvent[]; searchedLogStreams?: any[]; nextToken?: string }> {
    const params: Record<string, any> = {
      logGroupName: options.logGroupName,
    }

    if (options.logStreamNames) params.logStreamNames = options.logStreamNames
    if (options.startTime) params.startTime = options.startTime
    if (options.endTime) params.endTime = options.endTime
    if (options.filterPattern) params.filterPattern = options.filterPattern
    if (options.limit) params.limit = options.limit

    const result = await this.client.request({
      service: 'logs',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'X-Amz-Target': 'Logs_20140328.FilterLogEvents',
        'Content-Type': 'application/x-amz-json-1.1',
      },
      body: JSON.stringify(params),
    })

    return result
  }

  /**
   * Every metric filter on a log group, following the pages (50 at a time)
   * so a filter is never missed for sitting past the first.
   */
  async describeMetricFilters(options: {
    logGroupName: string
    filterNamePrefix?: string
  }): Promise<LogMetricFilter[]> {
    const filters: LogMetricFilter[] = []
    let nextToken: string | undefined
    do {
      const result = await this.client.request({
        service: 'logs',
        region: this.region,
        method: 'POST',
        path: '/',
        headers: {
          'X-Amz-Target': 'Logs_20140328.DescribeMetricFilters',
          'Content-Type': 'application/x-amz-json-1.1',
        },
        body: JSON.stringify({
          logGroupName: options.logGroupName,
          ...(options.filterNamePrefix ? { filterNamePrefix: options.filterNamePrefix } : {}),
          ...(nextToken ? { nextToken } : {}),
        }),
      })
      filters.push(...(result?.metricFilters ?? []))
      nextToken = result?.nextToken || undefined
    } while (nextToken)
    return filters
  }

  /** Create a metric filter on a log group, or replace the one of the same name. */
  async putMetricFilter(options: {
    logGroupName: string
    filterName: string
    filterPattern: string
    metricTransformations: LogMetricTransformation[]
  }): Promise<void> {
    await this.client.request({
      service: 'logs',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'X-Amz-Target': 'Logs_20140328.PutMetricFilter',
        'Content-Type': 'application/x-amz-json-1.1',
      },
      body: JSON.stringify({
        logGroupName: options.logGroupName,
        filterName: options.filterName,
        filterPattern: options.filterPattern,
        metricTransformations: options.metricTransformations,
      }),
    })
  }
}
