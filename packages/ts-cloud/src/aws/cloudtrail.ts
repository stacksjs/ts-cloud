/**
 * AWS CloudTrail: the read calls that say which trails record an account and
 * where they deliver. Direct API calls, no AWS SDK.
 */
import { AWSClient } from './client'

/** A trail as `DescribeTrails` returns it. String fields exist only when the trail has a value for them. */
export interface CloudTrailTrail {
  Name?: string
  TrailARN?: string
  /** The Region the trail was created in. A multi-Region trail is listed in every Region and lives in this one. */
  HomeRegion?: string
  IsMultiRegionTrail?: boolean
  IsOrganizationTrail?: boolean
  IncludeGlobalServiceEvents?: boolean
  LogFileValidationEnabled?: boolean
  S3BucketName?: string
  S3KeyPrefix?: string
  /** Set only when the trail also delivers to CloudWatch Logs, which is what a metric filter needs. */
  CloudWatchLogsLogGroupArn?: string
  CloudWatchLogsRoleArn?: string
  KmsKeyId?: string
  HasCustomEventSelectors?: boolean
  HasInsightSelectors?: boolean
}

export interface CloudTrailStatus {
  IsLogging?: boolean
  LatestDeliveryError?: string
  LatestCloudWatchLogsDeliveryError?: string
  LatestCloudWatchLogsDeliveryTime?: number
  LatestDeliveryTime?: number
  StartLoggingTime?: number
  StopLoggingTime?: number
}

export interface CloudTrailEventSelector {
  ReadWriteType?: 'ReadOnly' | 'WriteOnly' | 'All'
  IncludeManagementEvents?: boolean
  ExcludeManagementEventSources?: string[]
  DataResources?: Array<{ Type?: string, Values?: string[] }>
}

export interface CloudTrailAdvancedFieldSelector {
  Field: string
  Equals?: string[]
  StartsWith?: string[]
  EndsWith?: string[]
  NotEquals?: string[]
  NotStartsWith?: string[]
  NotEndsWith?: string[]
}

export interface CloudTrailAdvancedEventSelector {
  Name?: string
  FieldSelectors: CloudTrailAdvancedFieldSelector[]
}

export interface CloudTrailEventSelectors {
  TrailARN?: string
  EventSelectors?: CloudTrailEventSelector[]
  AdvancedEventSelectors?: CloudTrailAdvancedEventSelector[]
}

export class CloudTrailClient {
  private client: AWSClient
  private region: string

  constructor(region: string = 'us-east-1', profile?: string) {
    this.region = region
    this.client = new AWSClient(undefined, { profile })
  }

  private async call(action: string, params: Record<string, unknown>): Promise<any> {
    return await this.client.request({
      service: 'cloudtrail',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': `com.amazonaws.cloudtrail.v20131101.CloudTrail_20131101.${action}`,
      },
      body: JSON.stringify(params),
    })
  }

  /**
   * The trails that record this Region: its own, and (unless
   * `includeShadowTrails` is false) the multi-Region and organization trails
   * that live elsewhere and are replicated here.
   */
  async describeTrails(options: { trailNameList?: string[], includeShadowTrails?: boolean } = {}): Promise<CloudTrailTrail[]> {
    const params: Record<string, unknown> = {}
    if (options.trailNameList?.length)
      params.trailNameList = options.trailNameList
    if (options.includeShadowTrails !== undefined)
      params.includeShadowTrails = options.includeShadowTrails
    const result = await this.call('DescribeTrails', params)
    return result?.trailList ?? []
  }

  /**
   * Whether a trail is recording, and its latest delivery errors. Pass the
   * trail's ARN: a name is only enough for a trail that lives in this Region
   * and this account.
   */
  async getTrailStatus(trail: string): Promise<CloudTrailStatus> {
    return (await this.call('GetTrailStatus', { Name: trail })) ?? {}
  }

  /** Which events a trail records. A trail has basic selectors or advanced ones, never both. */
  async getEventSelectors(trail: string): Promise<CloudTrailEventSelectors> {
    return (await this.call('GetEventSelectors', { TrailName: trail })) ?? {}
  }
}
