/**
 * Reconcile `infrastructure.budget` with an AWS Budget named
 * `ts-cloud-<slug>`: create it, update its amount and scope in place, bring
 * its notifications to the declared thresholds and subscribers, and delete it
 * once the declaration is gone.
 *
 * One budget per project (every environment shares the project's config):
 * scoped to `Project=<slug>` when that cost-allocation tag is active, else
 * account-wide with a warning, because a filter on an inactive tag matches
 * nothing and the budget would never fire.
 */
import type { BudgetConfig, CloudConfig } from '@ts-cloud/core'
import type { AwsBudget, AwsBudgetNotification, AwsBudgetSubscriber, BudgetsClient } from '../../aws/budgets'
import { awsErrorIs } from './provision'

export type BudgetsApi = Pick<BudgetsClient,
  | 'describeBudget' | 'createBudget' | 'updateBudget' | 'deleteBudget' | 'describeNotificationsForBudget'
  | 'describeSubscribersForNotification' | 'createNotification' | 'deleteNotification' | 'isCostAllocationTagActive'>

export const DEFAULT_BUDGET_THRESHOLDS: NonNullable<BudgetConfig['thresholds']> = [80, 100, { percent: 100, forecast: true }]

export function awsBudgetName(slug: string): string {
  return `ts-cloud-${slug}`
}

export interface AwsBudgetDefinition {
  budget: AwsBudget
  notifications: { Notification: AwsBudgetNotification, Subscribers: AwsBudgetSubscriber[] }[]
}

/** The budget and notifications a declaration asks for. Pure. */
export function buildAwsBudget(slug: string, declaration: BudgetConfig, scopedToProject: boolean): AwsBudgetDefinition {
  if (!(declaration.monthly > 0)) throw new Error('infrastructure.budget.monthly must be a positive amount')
  const currency = declaration.currency ?? 'USD'
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`infrastructure.budget.currency must be an ISO code such as USD, not ${currency}`)
  const subscribers: AwsBudgetSubscriber[] = [
    ...(declaration.notify.emails ?? []).map((email) => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`infrastructure.budget.notify.emails: ${email} is not an email address`)
      return { SubscriptionType: 'EMAIL' as const, Address: email }
    }),
    ...(declaration.notify.topicArn ? [{ SubscriptionType: 'SNS' as const, Address: declaration.notify.topicArn }] : []),
  ]
  if (!subscribers.length) throw new Error('infrastructure.budget.notify needs at least one email or an SNS topic')
  if (subscribers.filter(s => s.SubscriptionType === 'EMAIL').length > 10) throw new Error('infrastructure.budget.notify: AWS allows at most 10 email subscribers')

  const seen = new Set<string>()
  const notifications = (declaration.thresholds ?? DEFAULT_BUDGET_THRESHOLDS).map((threshold) => {
    const { percent, forecast } = typeof threshold === 'number' ? { percent: threshold, forecast: false } : threshold
    if (!(percent > 0 && percent <= 1000)) throw new Error(`infrastructure.budget.thresholds: ${percent} is not a percentage`)
    const key = `${forecast ? 'F' : 'A'}${percent}`
    if (seen.has(key)) throw new Error(`infrastructure.budget.thresholds: ${percent}% ${forecast ? 'forecast' : 'actual'} is declared twice`)
    seen.add(key)
    return {
      Notification: { NotificationType: forecast ? 'FORECASTED' as const : 'ACTUAL' as const, ComparisonOperator: 'GREATER_THAN' as const, Threshold: percent, ThresholdType: 'PERCENTAGE' as const },
      Subscribers: subscribers,
    }
  })
  return {
    budget: {
      BudgetName: awsBudgetName(slug),
      BudgetLimit: { Amount: String(declaration.monthly), Unit: currency },
      TimeUnit: 'MONTHLY',
      BudgetType: 'COST',
      ...(scopedToProject ? { CostFilters: { TagKeyValue: [`user:Project$${slug}`] } } : {}),
    },
    notifications,
  }
}

const notificationKey = (n: AwsBudgetNotification): string => `${n.NotificationType}|${n.ComparisonOperator}|${Number(n.Threshold)}|${n.ThresholdType ?? 'PERCENTAGE'}`
const subscribersKey = (subscribers: AwsBudgetSubscriber[]): string => subscribers.map(s => `${s.SubscriptionType}:${s.Address.toLowerCase()}`).sort().join(',')

export async function reconcileAwsBudget(
  api: BudgetsApi,
  accountId: string,
  config: CloudConfig,
  warn: (message: string) => void = message => console.warn(`[ts-cloud] ${message}`),
): Promise<string[]> {
  const slug = config.project.slug
  const name = awsBudgetName(slug)
  const declaration = config.infrastructure?.budget

  if (!declaration) {
    // Removing the declaration removes the budget, but a deployer allowed no
    // Budgets access at all has nothing to clean up and must not fail.
    try {
      if (!await api.describeBudget(accountId, name)) return []
    }
    catch (error) {
      if (awsErrorIs(error, 'AccessDenied')) return []
      throw error
    }
    await api.deleteBudget(accountId, name)
    return [`deleted budget ${name}`]
  }

  const scoped = await api.isCostAllocationTagActive('Project').catch(() => false)
  if (!scoped)
    warn(`The Project cost-allocation tag is not active, so budget ${name} covers the whole account. Activate it under Billing > Cost allocation tags to scope the budget to ${slug}.`)
  const wanted = buildAwsBudget(slug, declaration, scoped)

  const existing = await api.describeBudget(accountId, name)
  if (!existing) {
    await api.createBudget(accountId, wanted.budget, wanted.notifications)
    return [`created budget ${name}`]
  }

  const report: string[] = []
  await api.updateBudget(accountId, wanted.budget)
  report.push(`updated budget ${name}`)
  const current = await api.describeNotificationsForBudget(accountId, name)
  const desired = new Map(wanted.notifications.map(n => [notificationKey(n.Notification), n]))
  for (const notification of current) {
    const key = notificationKey(notification)
    const want = desired.get(key)
    if (want && subscribersKey(await api.describeSubscribersForNotification(accountId, name, notification)) === subscribersKey(want.Subscribers)) {
      desired.delete(key)
      continue
    }
    await api.deleteNotification(accountId, name, notification)
    report.push(`removed notification ${key}`)
  }
  for (const [key, notification] of desired) {
    await api.createNotification(accountId, name, notification.Notification, notification.Subscribers)
    report.push(`added notification ${key}`)
  }
  return report
}
