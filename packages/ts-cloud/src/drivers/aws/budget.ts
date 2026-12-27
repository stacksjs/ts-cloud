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

export type NamedBudgetsApi = BudgetsApi & Pick<BudgetsClient, 'describeBudgets'>

export const DEFAULT_BUDGET_THRESHOLDS: NonNullable<BudgetConfig['thresholds']> = [80, 100, { percent: 100, forecast: true }]

export function awsBudgetName(slug: string): string {
  return `ts-cloud-${slug}`
}

/**
 * The name of an `infrastructure.budgets` entry. The dot cannot appear in a
 * project slug, so one project's named budgets never look like another
 * project's (`acme` and `acme-api` would both match a `-` prefix).
 */
export function awsNamedBudgetName(slug: string, name: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(name)) throw new Error(`infrastructure.budgets: ${name} must be letters, digits and dashes`)
  return `${awsBudgetName(slug)}.${name}`
}

export interface AwsBudgetDefinition {
  budget: AwsBudget
  notifications: { Notification: AwsBudgetNotification, Subscribers: AwsBudgetSubscriber[] }[]
}

/** The budget and notifications a declaration asks for. Pure. */
export function buildAwsBudget(
  slug: string,
  declaration: BudgetConfig,
  scopedToProject: boolean,
  options: {
    /** The budget's name. @default `ts-cloud-<slug>` */
    name?: string
    /** Where the declaration is, for messages. @default 'infrastructure.budget' */
    path?: string
    /** The alarm topic `notify.alarmTopic` refers to. */
    alarmTopicArn?: string
  } = {},
): AwsBudgetDefinition {
  const path = options.path ?? 'infrastructure.budget'
  if (!(declaration.monthly > 0)) throw new Error(`${path}.monthly must be a positive amount`)
  const currency = declaration.currency ?? 'USD'
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`${path}.currency must be an ISO code such as USD, not ${currency}`)
  if (declaration.notify.alarmTopic && !options.alarmTopicArn)
    throw new Error(`${path}.notify.alarmTopic needs compute.monitoring.alarms.notify, so that the alarm topic exists`)
  const topics = [...new Set([declaration.notify.topicArn, declaration.notify.alarmTopic ? options.alarmTopicArn : undefined].filter((arn): arn is string => !!arn))]
  const subscribers: AwsBudgetSubscriber[] = [
    ...(declaration.notify.emails ?? []).map((email) => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`${path}.notify.emails: ${email} is not an email address`)
      return { SubscriptionType: 'EMAIL' as const, Address: email }
    }),
    ...topics.map(Address => ({ SubscriptionType: 'SNS' as const, Address })),
  ]
  if (!subscribers.length) throw new Error(`${path}.notify needs at least one email or an SNS topic`)
  if (subscribers.filter(s => s.SubscriptionType === 'EMAIL').length > 10) throw new Error(`${path}.notify: AWS allows at most 10 email subscribers`)
  if (subscribers.filter(s => s.SubscriptionType === 'SNS').length > 1) throw new Error(`${path}.notify: AWS allows one SNS topic per notification`)
  for (const region of declaration.regions ?? []) {
    if (!/^[a-z]{2}-[a-z]+(?:-[a-z]+)?-\d$/.test(region)) throw new Error(`${path}.regions: ${region} is not an AWS region`)
  }

  const seen = new Set<string>()
  const notifications = (declaration.thresholds ?? DEFAULT_BUDGET_THRESHOLDS).map((threshold) => {
    const { percent, forecast } = typeof threshold === 'number' ? { percent: threshold, forecast: false } : threshold
    if (!(percent > 0 && percent <= 1000)) throw new Error(`${path}.thresholds: ${percent} is not a percentage`)
    const key = `${forecast ? 'F' : 'A'}${percent}`
    if (seen.has(key)) throw new Error(`${path}.thresholds: ${percent}% ${forecast ? 'forecast' : 'actual'} is declared twice`)
    seen.add(key)
    return {
      Notification: { NotificationType: forecast ? 'FORECASTED' as const : 'ACTUAL' as const, ComparisonOperator: 'GREATER_THAN' as const, Threshold: percent, ThresholdType: 'PERCENTAGE' as const },
      Subscribers: subscribers,
    }
  })
  const filters: Record<string, string[]> = {
    ...(scopedToProject ? { TagKeyValue: [`user:Project$${slug}`] } : {}),
    ...(declaration.regions?.length ? { Region: [...declaration.regions] } : {}),
  }
  return {
    budget: {
      BudgetName: options.name ?? awsBudgetName(slug),
      BudgetLimit: { Amount: String(declaration.monthly), Unit: currency },
      TimeUnit: 'MONTHLY',
      BudgetType: 'COST',
      ...(Object.keys(filters).length ? { CostFilters: filters } : {}),
      // Usage, not the bill after credits: a credit-funded account would
      // otherwise never reach any threshold.
      CostTypes: { IncludeCredit: declaration.includeCredits === true, IncludeRefund: declaration.includeCredits === true },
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
  options: { alarmTopicArn?: string } = {},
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

  const scoped = await projectTagActive(api, slug, name, warn)
  return convergeBudget(api, accountId, buildAwsBudget(slug, declaration, scoped, { alarmTopicArn: options.alarmTopicArn }))
}

/**
 * Reconcile `infrastructure.budgets`: each entry converged as
 * `ts-cloud-<slug>.<name>`, and this project's named budgets that config no
 * longer declares deleted.
 */
export async function reconcileNamedAwsBudgets(
  api: NamedBudgetsApi,
  accountId: string,
  config: CloudConfig,
  warn: (message: string) => void = message => console.warn(`[ts-cloud] ${message}`),
  options: { alarmTopicArn?: string } = {},
): Promise<string[]> {
  const slug = config.project.slug
  const declared = config.infrastructure?.budgets ?? {}
  const report: string[] = []
  const prefix = `${awsBudgetName(slug)}.`
  let existing: string[]
  try {
    existing = (await api.describeBudgets(accountId)).map(b => b.BudgetName).filter(n => n.startsWith(prefix))
  }
  catch (error) {
    // Nothing declared and no Budgets access: nothing to clean up.
    if (!Object.keys(declared).length && awsErrorIs(error, 'AccessDenied')) return []
    throw error
  }
  const wantedNames = new Set<string>()
  let scoped: boolean | undefined
  for (const [key, declaration] of Object.entries(declared)) {
    const name = awsNamedBudgetName(slug, key)
    wantedNames.add(name)
    scoped ??= await projectTagActive(api, slug, name, warn)
    report.push(...await convergeBudget(api, accountId, buildAwsBudget(slug, declaration, scoped, { name, path: `infrastructure.budgets.${key}`, alarmTopicArn: options.alarmTopicArn })))
  }
  for (const name of existing.filter(n => !wantedNames.has(n))) {
    await api.deleteBudget(accountId, name)
    report.push(`deleted budget ${name}`)
  }
  return report
}

async function projectTagActive(api: Pick<BudgetsApi, 'isCostAllocationTagActive'>, slug: string, name: string, warn: (message: string) => void): Promise<boolean> {
  const scoped = await api.isCostAllocationTagActive('Project').catch(() => false)
  if (!scoped)
    warn(`The Project cost-allocation tag is not active, so budget ${name} covers the whole account. Activate it under Billing > Cost allocation tags (or run \`cloud account:apply --identities\`, which activates it) to scope the budget to ${slug}.`)
  return scoped
}

/** Create the budget, or update it in place and bring its notifications to the declaration. */
async function convergeBudget(api: BudgetsApi, accountId: string, wanted: AwsBudgetDefinition): Promise<string[]> {
  const name = wanted.budget.BudgetName
  const existing = await api.describeBudget(accountId, name)
  if (!existing) {
    await api.createBudget(accountId, wanted.budget, wanted.notifications)
    return [`created budget ${name}`]
  }

  const report: string[] = []
  // UpdateBudget replaces the budget: a filter config no longer asks for has
  // to be sent as absent, which it is when CostFilters is omitted.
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
