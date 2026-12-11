/**
 * AWS Budgets, and the Cost Explorer call that says whether a cost-allocation
 * tag is active. Both are global JSON 1.1 APIs signed in us-east-1.
 */
import { AWSClient } from './client'

export interface AwsBudget {
  BudgetName: string
  BudgetLimit: { Amount: string, Unit: string }
  TimeUnit: 'MONTHLY'
  BudgetType: 'COST'
  /** e.g. `{ TagKeyValue: ['user:Project$acme'] }`. */
  CostFilters?: Record<string, string[]>
  /** What counts as spend. AWS includes credits and refunds unless told not to. */
  CostTypes?: { IncludeCredit?: boolean, IncludeRefund?: boolean }
}

export interface AwsBudgetNotification {
  NotificationType: 'ACTUAL' | 'FORECASTED'
  ComparisonOperator: 'GREATER_THAN'
  Threshold: number
  ThresholdType: 'PERCENTAGE'
}

export interface AwsBudgetSubscriber {
  SubscriptionType: 'EMAIL' | 'SNS'
  Address: string
}

export class BudgetsClient {
  private client: AWSClient

  constructor(profile?: string) {
    this.client = new AWSClient(undefined, { profile })
  }

  private async call(service: 'budgets' | 'ce', target: string, body: Record<string, unknown>): Promise<any> {
    return this.client.request({
      service,
      region: 'us-east-1',
      method: 'POST',
      path: '/',
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': target },
      body: JSON.stringify(body),
    })
  }

  /** Every budget in the account (paged). */
  async describeBudgets(accountId: string): Promise<AwsBudget[]> {
    const budgets: AwsBudget[] = []
    let NextToken: string | undefined
    do {
      const page = await this.call('budgets', 'AWSBudgetServiceGateway.DescribeBudgets', { AccountId: accountId, MaxResults: 100, ...(NextToken ? { NextToken } : {}) })
      budgets.push(...(page?.Budgets ?? []))
      NextToken = page?.NextToken
    } while (NextToken)
    return budgets
  }

  /** Activate user-defined cost-allocation tag keys, so budgets and Cost Explorer can filter on them. */
  async activateCostAllocationTags(tagKeys: string[]): Promise<void> {
    await this.call('ce', 'AWSInsightsIndexService.UpdateCostAllocationTagsStatus', { CostAllocationTagsStatus: tagKeys.map(TagKey => ({ TagKey, Status: 'Active' })) })
  }

  /** The budget, or null when there is none of that name. */
  async describeBudget(accountId: string, budgetName: string): Promise<AwsBudget | null> {
    try {
      return (await this.call('budgets', 'AWSBudgetServiceGateway.DescribeBudget', { AccountId: accountId, BudgetName: budgetName }))?.Budget ?? null
    }
    catch (error) {
      if (/NotFoundException/.test(`${(error as { code?: string }).code ?? ''} ${(error as Error).message ?? ''}`)) return null
      throw error
    }
  }

  async createBudget(accountId: string, budget: AwsBudget, notifications: { Notification: AwsBudgetNotification, Subscribers: AwsBudgetSubscriber[] }[]): Promise<void> {
    await this.call('budgets', 'AWSBudgetServiceGateway.CreateBudget', { AccountId: accountId, Budget: budget, NotificationsWithSubscribers: notifications })
  }

  async updateBudget(accountId: string, budget: AwsBudget): Promise<void> {
    await this.call('budgets', 'AWSBudgetServiceGateway.UpdateBudget', { AccountId: accountId, NewBudget: budget })
  }

  async deleteBudget(accountId: string, budgetName: string): Promise<void> {
    await this.call('budgets', 'AWSBudgetServiceGateway.DeleteBudget', { AccountId: accountId, BudgetName: budgetName })
  }

  async describeNotificationsForBudget(accountId: string, budgetName: string): Promise<AwsBudgetNotification[]> {
    return (await this.call('budgets', 'AWSBudgetServiceGateway.DescribeNotificationsForBudget', { AccountId: accountId, BudgetName: budgetName, MaxResults: 100 }))?.Notifications ?? []
  }

  async describeSubscribersForNotification(accountId: string, budgetName: string, notification: AwsBudgetNotification): Promise<AwsBudgetSubscriber[]> {
    return (await this.call('budgets', 'AWSBudgetServiceGateway.DescribeSubscribersForNotification', { AccountId: accountId, BudgetName: budgetName, Notification: notification, MaxResults: 100 }))?.Subscribers ?? []
  }

  async createNotification(accountId: string, budgetName: string, notification: AwsBudgetNotification, subscribers: AwsBudgetSubscriber[]): Promise<void> {
    await this.call('budgets', 'AWSBudgetServiceGateway.CreateNotification', { AccountId: accountId, BudgetName: budgetName, Notification: notification, Subscribers: subscribers })
  }

  async deleteNotification(accountId: string, budgetName: string, notification: AwsBudgetNotification): Promise<void> {
    await this.call('budgets', 'AWSBudgetServiceGateway.DeleteNotification', { AccountId: accountId, BudgetName: budgetName, Notification: notification })
  }

  /** Whether a user-defined cost-allocation tag key is active for billing. */
  async isCostAllocationTagActive(tagKey: string): Promise<boolean> {
    const answer = await this.call('ce', 'AWSInsightsIndexService.ListCostAllocationTags', { TagKeys: [tagKey], Type: 'UserDefined' })
    return (answer?.CostAllocationTags ?? []).some((tag: { TagKey?: string, Status?: string }) => tag.TagKey === tagKey && tag.Status === 'Active')
  }
}
