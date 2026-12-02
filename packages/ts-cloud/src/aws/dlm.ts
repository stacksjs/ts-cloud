/**
 * Amazon Data Lifecycle Manager: scheduled EBS snapshots and their retention.
 * Direct REST-JSON calls, no SDK. Only what volume snapshot policies need.
 */
import { AWSClient } from './client'

export interface DlmTag {
  Key: string
  Value: string
}

/** The `PolicyDetails` of an EBS snapshot policy, as DLM takes and returns it. */
export interface DlmPolicyDetails {
  PolicyType: 'EBS_SNAPSHOT_MANAGEMENT'
  ResourceTypes: Array<'VOLUME'>
  TargetTags: DlmTag[]
  Schedules: Array<{
    Name: string
    CopyTags?: boolean
    TagsToAdd?: DlmTag[]
    CreateRule: { Interval?: number, IntervalUnit?: 'HOURS', Times?: string[], CronExpression?: string }
    RetainRule: { Count?: number, Interval?: number, IntervalUnit?: 'DAYS' }
  }>
}

export interface DlmPolicySummary {
  PolicyId: string
  Description?: string
  State?: 'ENABLED' | 'DISABLED' | 'ERROR'
  Tags?: Record<string, string>
}

export interface DlmPolicy extends DlmPolicySummary {
  ExecutionRoleArn?: string
  PolicyDetails?: DlmPolicyDetails
}

export interface DlmPolicyInput {
  Description: string
  State: 'ENABLED' | 'DISABLED'
  ExecutionRoleArn: string
  PolicyDetails: DlmPolicyDetails
}

export class DLMClient {
  private client: AWSClient

  constructor(private readonly region: string) {
    this.client = new AWSClient()
  }

  private request(method: string, path: string, body?: unknown, queryParams?: Record<string, string>): Promise<any> {
    return this.client.request({
      service: 'dlm',
      region: this.region,
      method,
      path,
      queryParams,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  }

  /** Summaries of the account's EBS volume policies in this region, with their tags. */
  async getLifecyclePolicies(): Promise<DlmPolicySummary[]> {
    const result = await this.request('GET', '/policies', undefined, { resourceTypes: 'VOLUME' })
    return result?.Policies ?? []
  }

  async getLifecyclePolicy(policyId: string): Promise<DlmPolicy> {
    return (await this.request('GET', `/policies/${encodeURIComponent(policyId)}`))?.Policy ?? { PolicyId: policyId }
  }

  async createLifecyclePolicy(input: DlmPolicyInput & { Tags: Record<string, string> }): Promise<string> {
    return (await this.request('POST', '/policies', input))?.PolicyId ?? ''
  }

  async updateLifecyclePolicy(policyId: string, input: DlmPolicyInput): Promise<void> {
    await this.request('PATCH', `/policies/${encodeURIComponent(policyId)}`, input)
  }

  async deleteLifecyclePolicy(policyId: string): Promise<void> {
    await this.request('DELETE', `/policies/${encodeURIComponent(policyId)}`)
  }
}
