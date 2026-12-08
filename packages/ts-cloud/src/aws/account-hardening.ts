/**
 * Account-wide AWS settings that belong to no stack: the IAM password policy
 * and an alarm on use of the root user (stacksjs/stacks#3625). Both are in
 * the CIS AWS Foundations benchmark, which AWS Security Hub tests as IAM.15,
 * IAM.16 and CloudWatch.1.
 *
 * Looking and changing are separate. `planAccountHardening` only reads, and
 * says what is in place, what it would change and what it cannot do.
 * `applyAccountHardening` makes the changes of a plan and no others. Nothing
 * here creates, changes or deletes a credential: no password, access key or
 * MFA device, for the root user or anyone else.
 */
import type { CloudTrailEventSelectors, CloudTrailTrail } from './cloudtrail'
import type { MetricAlarm } from './cloudwatch'
import type { LogMetricFilter } from './cloudwatch-logs'
import type { PasswordPolicy, UpdateAccountPasswordPolicyParams } from './iam'
import { CloudTrailClient } from './cloudtrail'
import { CloudWatchClient } from './cloudwatch'
import { CloudWatchLogsClient } from './cloudwatch-logs'
import { IAMClient } from './iam'
import { SNSClient } from './sns'
import { STSClient } from './sts'

/**
 * What the benchmark asks of the password policy: 14 characters, and the last
 * 24 passwords refused. The four character types come from its older versions
 * and from PCI DSS and NIST, and cost nothing next to the length.
 *
 * Expiry is left out on purpose. The benchmark dropped it, and AWS enforces a
 * new expiry at once: every password older than the period would stop working
 * the moment the policy is written.
 */
export const PASSWORD_POLICY_BASELINE = {
  MinimumPasswordLength: 14,
  PasswordReusePrevention: 24,
  RequireUppercaseCharacters: true,
  RequireLowercaseCharacters: true,
  RequireNumbers: true,
  RequireSymbols: true,
} as const

/**
 * The filter pattern the benchmark prescribes for use of the root user, as
 * AWS Security Hub words it. Security Hub fails a filter that adds a term to
 * it, so it is written whole and never edited.
 */
export const ROOT_USAGE_FILTER_PATTERN = '{$.userIdentity.type="Root" && $.userIdentity.invokedBy NOT EXISTS && $.eventType !="AwsServiceEvent"}'

/** Names for what gets created. A filter, alarm or topic that already does the job is used under its own name. */
export interface RootUsageAlarmNames {
  metricFilter: string
  metricNamespace: string
  metricName: string
  alarm: string
  topic: string
}

export const ROOT_USAGE_ALARM_NAMES: RootUsageAlarmNames = {
  metricFilter: 'root-account-usage',
  metricNamespace: 'LogMetrics',
  metricName: 'RootAccountUsage',
  alarm: 'root-account-usage',
  topic: 'account-security-alarms',
}

/** The calls made in one Region: a trail's log group, its filters, its alarms and their topic all live in the same one. */
export type AccountHardeningRegionApi =
  & Pick<CloudTrailClient, 'describeTrails' | 'getTrailStatus' | 'getEventSelectors'>
  & Pick<CloudWatchLogsClient, 'describeMetricFilters' | 'putMetricFilter'>
  & Pick<CloudWatchClient, 'describeAlarms' | 'describeAlarmsForMetric' | 'putMetricAlarm'>
  & Pick<SNSClient, 'listSubscriptionsByTopic' | 'createTopic' | 'subscribe'>

/** Everything account hardening asks of AWS, so a test can stand in for all of it. */
export type AccountHardeningApi =
  & Pick<IAMClient, 'getAccountPasswordPolicy' | 'updateAccountPasswordPolicy'>
  & Pick<STSClient, 'getCallerIdentity'>
  & { region: (region: string) => AccountHardeningRegionApi }

export interface AccountHardeningOptions {
  /** The Region to look for trails from. A trail that applies to all Regions is visible from any. Default `us-east-1`. */
  region?: string
  /** Who to tell when the root user is used. Needed only while the alarm reaches nobody. */
  alarmEmail?: string
  names?: Partial<RootUsageAlarmNames>
}

export type AccountHardeningChange =
  | { kind: 'password-policy', summary: string, settings: string[], policy: UpdateAccountPasswordPolicyParams }
  | { kind: 'metric-filter', summary: string, region: string, logGroupName: string, filterName: string, filterPattern: string, metricNamespace: string, metricName: string }
  | { kind: 'topic', summary: string, region: string, topicName: string, topicArn: string }
  | { kind: 'subscription', summary: string, region: string, topicArn: string, email: string }
  | { kind: 'alarm', summary: string, region: string, alarmName: string, metricNamespace: string, metricName: string, topicArn: string }

/**
 * Something applying the plan leaves undone.
 *
 * - `trail`: no trail can carry the alarm, so none of it can be set up
 * - `conflict`: a filter or alarm of the name to create exists and does something else
 * - `subscriber`: the alarm reaches nobody and no address was given
 * - `delivery`: the trail is failing to deliver, so the alarm cannot fire
 * - `confirmation`: an address is subscribed and has not opened its confirmation link
 */
export interface AccountHardeningGap {
  kind: 'trail' | 'conflict' | 'subscriber' | 'delivery' | 'confirmation'
  summary: string
}

export interface AccountHardeningPlan {
  /** The account the credentials belong to. */
  accountId: string
  /** What already meets the baseline, one line each. */
  inPlace: string[]
  /** What applying the plan changes, in the order it happens. */
  changes: AccountHardeningChange[]
  /** What applying the plan leaves undone, and what would finish it. */
  remaining: AccountHardeningGap[]
}

export interface AccountHardeningResult {
  applied: AccountHardeningChange[]
  failed: Array<{ change: AccountHardeningChange, message: string }>
  /** Changes left alone because one they build on failed. */
  skipped: AccountHardeningChange[]
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
const codeOf = (error: unknown): string => String((error as { code?: unknown } | null)?.code ?? '').split('#').pop()!

/**
 * A read whose failure says what could not be read, and the call that reads
 * it: the permission to check. AWS's own error stays on it as `cause`, so a
 * caller can still tell a refusal from a timeout by its code.
 */
async function reading<T>(what: string, call: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  }
  catch (error) {
    throw new Error(`Could not read ${what} (${call}): ${messageOf(error)}`, { cause: error })
  }
}

/**
 * The whole policy to write so the account meets the baseline, and what
 * changes, or null when it already does.
 *
 * `UpdateAccountPasswordPolicy` replaces the policy: a setting left out goes
 * back to its default. So everything the account has is carried over, and
 * nothing gets weaker: a longer minimum stays, and an expiry stays as it is.
 */
export function hardenedPasswordPolicy(current: PasswordPolicy | null): { policy: UpdateAccountPasswordPolicyParams, settings: string[] } | null {
  const baseline = PASSWORD_POLICY_BASELINE
  const settings: string[] = []

  const length = current?.MinimumPasswordLength
  if (!length || length < baseline.MinimumPasswordLength)
    settings.push(length ? `minimum length from ${length} to ${baseline.MinimumPasswordLength} characters` : `minimum length ${baseline.MinimumPasswordLength} characters (AWS's default is 8)`)

  const types: Array<[keyof PasswordPolicy, string]> = [
    ['RequireUppercaseCharacters', 'an uppercase letter'],
    ['RequireLowercaseCharacters', 'a lowercase letter'],
    ['RequireNumbers', 'a number'],
    ['RequireSymbols', 'a symbol'],
  ]
  const missing = types.filter(([key]) => !current?.[key]).map(([, label]) => label)
  if (missing.length)
    settings.push(`require ${missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0]}${current ? '' : ' (AWS\'s default asks for three of the four)'}`)

  const remembered = current?.PasswordReusePrevention
  if (!remembered || remembered < baseline.PasswordReusePrevention)
    settings.push(remembered ? `passwords remembered from ${remembered} to ${baseline.PasswordReusePrevention}` : `refuse the last ${baseline.PasswordReusePrevention} passwords (none are remembered now)`)

  if (!settings.length)
    return null

  return {
    settings,
    policy: {
      MinimumPasswordLength: Math.max(length ?? 0, baseline.MinimumPasswordLength),
      RequireUppercaseCharacters: true,
      RequireLowercaseCharacters: true,
      RequireNumbers: true,
      RequireSymbols: true,
      PasswordReusePrevention: baseline.PasswordReusePrevention,
      AllowUsersToChangePassword: current?.AllowUsersToChangePassword ?? false,
      HardExpiry: current?.HardExpiry ?? false,
      // 0 means "never expires" and cannot be sent: it is the absence of the setting.
      ...(current?.MaxPasswordAge ? { MaxPasswordAge: current.MaxPasswordAge } : {}),
    },
  }
}

/** A filter pattern with its spacing removed, so the benchmark's spelling and AWS's compare equal. */
const compact = (pattern: string | undefined): string => (pattern ?? '').replace(/\s+/g, '')

/** Whether a metric filter counts use of the root user, exactly as the benchmark prescribes. */
export function matchesRootUsage(filter: LogMetricFilter): boolean {
  return compact(filter.filterPattern) === compact(ROOT_USAGE_FILTER_PATTERN)
}

/** Whether a trail records every management event, reads and writes both. */
export function recordsEveryManagementEvent(selectors: CloudTrailEventSelectors): boolean {
  if ((selectors.EventSelectors ?? []).some(selector => selector.IncludeManagementEvents !== false && (selector.ReadWriteType ?? 'All') === 'All'))
    return true
  return (selectors.AdvancedEventSelectors ?? []).some((selector) => {
    const fields = selector.FieldSelectors ?? []
    // A `readOnly` field narrows the selector to reads or to writes.
    return fields.some(field => field.Field === 'eventCategory' && (field.Equals ?? []).includes('Management'))
      && !fields.some(field => field.Field === 'readOnly')
  })
}

interface LogGroupRef { partition: string, region: string, accountId: string, name: string }

/** `arn:aws:logs:us-east-1:123456789012:log-group:name:*` taken apart. */
function parseLogGroupArn(arn: string): LogGroupRef | null {
  const [prefix, partition, service, region, accountId, type, name] = arn.split(':')
  if (prefix !== 'arn' || service !== 'logs' || type !== 'log-group' || !partition || !region || !accountId || !name)
    return null
  return { partition, region, accountId, name }
}

const isSnsTopic = (arn: string): boolean => /^arn:[^:]+:sns:/.test(arn)
const topicNameOf = (arn: string): string => arn.split(':').pop()!
const isMissingTopic = (error: unknown): boolean => ['NotFound', 'NotFoundException'].includes(codeOf(error)) || (error as { statusCode?: number } | null)?.statusCode === 404

interface TopicSubscribers { exists: boolean, confirmed: number, pending: string[], emails: string[] }

/** Who a topic reaches. A subscription counts once its ARN is a real one: until then it is a placeholder. */
async function topicSubscribers(api: AccountHardeningRegionApi, topicArn: string): Promise<TopicSubscribers> {
  const found: TopicSubscribers = { exists: true, confirmed: 0, pending: [], emails: [] }
  let nextToken: string | undefined
  try {
    do {
      const page = await api.listSubscriptionsByTopic(topicArn, nextToken)
      for (const subscription of page.Subscriptions ?? []) {
        const confirmed = String(subscription.SubscriptionArn ?? '').startsWith('arn:')
        const email = subscription.Protocol === 'email' || subscription.Protocol === 'email-json' ? String(subscription.Endpoint ?? '').toLowerCase() : undefined
        if (confirmed)
          found.confirmed++
        else if (email)
          found.pending.push(email)
        if (email)
          found.emails.push(email)
      }
      nextToken = page.NextToken || undefined
    } while (nextToken)
  }
  catch (error) {
    if (isMissingTopic(error))
      return { exists: false, confirmed: 0, pending: [], emails: [] }
    throw new Error(`Could not read who the topic ${topicNameOf(topicArn)} notifies (sns:ListSubscriptionsByTopic): ${messageOf(error)}`, { cause: error })
  }
  return found
}

interface UsableTrail { trail: CloudTrailTrail, logGroup: LogGroupRef, deliveryError?: string }

/**
 * The trails that can carry the alarm, and why each of the others cannot.
 * The benchmark's own test: applies to all Regions, is logging, records read
 * and write management events, and delivers to CloudWatch Logs. The log
 * group has to be this account's, since that is where the filter goes.
 */
async function findUsableTrails(api: AccountHardeningApi, region: string, accountId: string): Promise<{ usable: UsableTrail[], unusable: string[] }> {
  const trails = await reading('this account\'s CloudTrail trails', 'cloudtrail:DescribeTrails', () => api.region(region).describeTrails())
  const usable: UsableTrail[] = []
  const unusable: string[] = []

  for (const trail of [...trails].sort((a, b) => String(a.Name).localeCompare(String(b.Name)))) {
    const name = trail.Name ?? trail.TrailARN ?? 'a trail'
    if (!trail.IsMultiRegionTrail) {
      unusable.push(`${name} records one Region only`)
      continue
    }
    const logGroup = trail.CloudWatchLogsLogGroupArn ? parseLogGroupArn(trail.CloudWatchLogsLogGroupArn) : null
    if (!logGroup) {
      unusable.push(`${name} delivers to S3 only, not to CloudWatch Logs`)
      continue
    }
    if (logGroup.accountId !== accountId) {
      unusable.push(`${name} delivers to a log group in account ${logGroup.accountId}, which is where its alarm belongs`)
      continue
    }

    // A trail is asked about in the Region it lives in, and by ARN: a name is not enough from anywhere else.
    const home = api.region(trail.HomeRegion ?? region)
    const id = trail.TrailARN ?? name
    const status = await reading(`whether the trail ${name} is logging`, 'cloudtrail:GetTrailStatus', () => home.getTrailStatus(id))
    if (!status.IsLogging) {
      unusable.push(`${name} is not logging`)
      continue
    }
    const selectors = await reading(`which events the trail ${name} records`, 'cloudtrail:GetEventSelectors', () => home.getEventSelectors(id))
    if (!recordsEveryManagementEvent(selectors)) {
      unusable.push(`${name} does not record every management event, reads and writes both`)
      continue
    }
    usable.push({ trail, logGroup, deliveryError: status.LatestCloudWatchLogsDeliveryError || undefined })
  }

  return { usable, unusable }
}

/** Plan the root-user alarm onto a plan that already holds the account and the password policy. */
async function planRootUsageAlarm(api: AccountHardeningApi, plan: AccountHardeningPlan, options: AccountHardeningOptions): Promise<void> {
  const names = { ...ROOT_USAGE_ALARM_NAMES, ...options.names }
  const email = options.alarmEmail?.trim() || undefined

  const lookedFrom = options.region ?? 'us-east-1'
  const { usable, unusable } = await findUsableTrails(api, lookedFrom, plan.accountId)
  if (!usable.length) {
    const needs = 'a trail that applies to all Regions, is logging, records read and write management events, and delivers to a CloudWatch Logs log group in this account'
    plan.remaining.push({
      kind: 'trail',
      summary: unusable.length
        ? `None of this account's CloudTrail trails can carry an alarm on use of the root user: ${unusable.join('; ')}. It takes ${needs}.`
        // Seen from one Region: a trail that applies to all of them would show here, one for another Region alone would not.
        : `No CloudTrail trail covers ${lookedFrom} in this account, so there is nothing to raise an alarm on use of the root user from. It takes ${needs}.`,
    })
    return
  }

  // Prefer the trail whose log group already counts root use: that is the one to finish, not to duplicate.
  const candidates: Array<UsableTrail & { filters: LogMetricFilter[] }> = []
  for (const candidate of usable) {
    const filters = await reading(`the metric filters on the log group ${candidate.logGroup.name}`, 'logs:DescribeMetricFilters', () => api.region(candidate.logGroup.region).describeMetricFilters({ logGroupName: candidate.logGroup.name }))
    candidates.push({ ...candidate, filters })
  }
  const chosen = candidates.find(candidate => candidate.filters.some(matchesRootUsage)) ?? candidates[0]
  const { logGroup } = chosen
  const regional = api.region(logGroup.region)
  const trailName = chosen.trail.Name ?? 'the trail'

  plan.inPlace.push(`The trail ${trailName} records every Region and delivers to the log group ${logGroup.name} (${logGroup.region}).`)
  if (chosen.deliveryError)
    plan.remaining.push({ kind: 'delivery', summary: `CloudTrail reports an error delivering the trail ${trailName} to CloudWatch Logs, and the alarm cannot fire until it is fixed: ${chosen.deliveryError}` })

  // The metric filter. More than one may count root use: take the one an alarm already notifies from.
  const matching = chosen.filters.filter(filter => matchesRootUsage(filter) && filter.metricTransformations?.[0])
  const alarmsOn = (namespace: string, name: string): Promise<MetricAlarm[]> =>
    reading(`the alarms on ${namespace}/${name}`, 'cloudwatch:DescribeAlarmsForMetric', () => regional.describeAlarmsForMetric({ Namespace: namespace, MetricName: name }))
  let metric: { namespace: string, name: string }
  let alarms: MetricAlarm[] = []
  if (matching.length) {
    let picked = matching[0]
    for (const [index, filter] of matching.entries()) {
      const transformation = filter.metricTransformations![0]
      const watching = await alarmsOn(transformation.metricNamespace, transformation.metricName)
      if (index === 0 || watching.some(notifies)) {
        picked = filter
        alarms = watching
      }
      if (watching.some(notifies))
        break
    }
    const transformation = picked.metricTransformations![0]
    metric = { namespace: transformation.metricNamespace, name: transformation.metricName }
    plan.inPlace.push(`The metric filter ${picked.filterName} counts use of the root user as ${metric.namespace}/${metric.name}.`)
  }
  else {
    if (chosen.filters.some(filter => filter.filterName === names.metricFilter)) {
      plan.remaining.push({ kind: 'conflict', summary: `The log group ${logGroup.name} has a metric filter named ${names.metricFilter} whose pattern is not the benchmark's, so it was left alone and no alarm was planned. Rename or delete it, or create the filter under another name.` })
      return
    }
    metric = { namespace: names.metricNamespace, name: names.metricName }
    plan.changes.push({
      kind: 'metric-filter',
      summary: `Create the metric filter ${names.metricFilter} on the log group ${logGroup.name} (${logGroup.region}), counting use of the root user as ${metric.namespace}/${metric.name}.`,
      region: logGroup.region,
      logGroupName: logGroup.name,
      filterName: names.metricFilter,
      filterPattern: ROOT_USAGE_FILTER_PATTERN,
      metricNamespace: metric.namespace,
      metricName: metric.name,
    })
    // An alarm can outlive the filter that fed it.
    alarms = await alarmsOn(metric.namespace, metric.name)
  }

  // The alarm, and the topic it notifies.
  const alarm = alarms.find(notifies)
  let topicArn: string
  let topic: TopicSubscribers
  let replaces = false
  if (alarm) {
    const topics = alarm.AlarmActions!.filter(isSnsTopic)
    topicArn = topics[0]
    topic = await topicSubscribers(regional, topicArn)
    // An alarm may notify several topics. One that reaches somebody is enough.
    for (const other of topics.slice(1)) {
      if (topic.confirmed)
        break
      const subscribers = await topicSubscribers(regional, other)
      if (subscribers.confirmed) {
        topicArn = other
        topic = subscribers
      }
    }
    plan.inPlace.push(`The alarm ${alarm.AlarmName} watches ${metric.namespace}/${metric.name} and notifies the topic ${topicNameOf(topicArn)}.`)
  }
  else {
    // The alarm is written by name, so look at what holds that name before writing over it.
    const named = (await reading(`the alarm ${names.alarm}`, 'cloudwatch:DescribeAlarms', () => regional.describeAlarms({ AlarmNamePrefix: names.alarm }))).find(existing => existing.AlarmName === names.alarm)
    if (named && (named.Namespace !== metric.namespace || named.MetricName !== metric.name)) {
      plan.remaining.push({ kind: 'conflict', summary: `An alarm named ${names.alarm} exists and watches ${named.Namespace}/${named.MetricName}, not use of the root user, so it was left alone. Rename or delete it, or create the alarm under another name.` })
      return
    }
    replaces = Boolean(named)
    topicArn = `arn:${logGroup.partition}:sns:${logGroup.region}:${plan.accountId}:${names.topic}`
    topic = await topicSubscribers(regional, topicArn)
    if (!topic.exists)
      plan.changes.push({ kind: 'topic', summary: `Create the SNS topic ${names.topic} (${logGroup.region}).`, region: logGroup.region, topicName: names.topic, topicArn })
  }

  // Who the topic reaches.
  if (email && !topic.emails.includes(email.toLowerCase())) {
    plan.changes.push({ kind: 'subscription', summary: `Subscribe ${email} to the topic ${topicNameOf(topicArn)}.`, region: logGroup.region, topicArn, email })
    plan.remaining.push({ kind: 'confirmation', summary: `AWS sends ${email} a message from AWS Notifications. The alarm reaches that address once the link in it is opened.` })
  }
  for (const pending of topic.pending)
    plan.remaining.push({ kind: 'confirmation', summary: `${pending} has not confirmed its subscription to the topic ${topicNameOf(topicArn)}. The alarm reaches that address once the link in the message from AWS Notifications is opened.` })
  if (topic.confirmed)
    plan.inPlace.push(`The topic ${topicNameOf(topicArn)} has ${topic.confirmed} confirmed ${topic.confirmed === 1 ? 'subscriber' : 'subscribers'}.`)
  else if (!email && !topic.pending.length)
    plan.remaining.push({ kind: 'subscriber', summary: `The alarm reaches nobody: the topic ${topicNameOf(topicArn)} has no subscriber. Give an address to subscribe.` })

  if (!alarm) {
    plan.changes.push({
      kind: 'alarm',
      summary: `${replaces ? `Replace the alarm ${names.alarm}, which notifies nobody` : `Create the alarm ${names.alarm}`}: any use of the root user within five minutes notifies the topic ${topicNameOf(topicArn)}.`,
      region: logGroup.region,
      alarmName: names.alarm,
      metricNamespace: metric.namespace,
      metricName: metric.name,
      topicArn,
    })
  }
}

/** Whether an alarm tells anyone: it has an SNS topic to notify, and its actions are not switched off. */
function notifies(alarm: MetricAlarm): boolean {
  return alarm.ActionsEnabled !== false && (alarm.AlarmActions ?? []).some(isSnsTopic)
}

/**
 * Look at the account and say what hardening it would take. Reads only.
 *
 * Throws when something cannot be read, naming the call that reads it and
 * carrying AWS's error as `cause`. Finding no credentials at all throws the
 * client's own error, whose `code` is `CredentialsMissing`. A policy or a
 * filter that could not be read is never taken for one that is not there:
 * that is how a stricter setting gets overwritten.
 */
export async function planAccountHardening(api: AccountHardeningApi, options: AccountHardeningOptions = {}): Promise<AccountHardeningPlan> {
  if (options.alarmEmail !== undefined && !/^[^\s@]+@[^\s@]+$/.test(options.alarmEmail.trim()))
    throw new Error(`The alarm address "${options.alarmEmail}" is not an email address.`)

  let identity: Awaited<ReturnType<AccountHardeningApi['getCallerIdentity']>>
  try {
    identity = await api.getCallerIdentity()
  }
  catch (error) {
    // With no credentials at all there is no "these credentials" to speak of: the client's own error says what to set.
    if (codeOf(error) === 'CredentialsMissing')
      throw error
    throw new Error(`Could not read which AWS account these credentials belong to (sts:GetCallerIdentity): ${messageOf(error)}`, { cause: error })
  }
  if (!identity.Account)
    throw new Error('Could not read which AWS account these credentials belong to (sts:GetCallerIdentity): AWS returned no account')
  const plan: AccountHardeningPlan = { accountId: identity.Account, inPlace: [], changes: [], remaining: [] }

  let current: PasswordPolicy | null
  try {
    current = await api.getAccountPasswordPolicy()
  }
  catch (error) {
    // No policy of its own is a normal state for an account: AWS's default applies.
    if (codeOf(error) !== 'NoSuchEntity')
      throw new Error(`Could not read the account's password policy (iam:GetAccountPasswordPolicy): ${messageOf(error)}`, { cause: error })
    current = null
  }
  const password = hardenedPasswordPolicy(current)
  if (password)
    plan.changes.push({ kind: 'password-policy', summary: current ? 'Tighten the IAM password policy, keeping the rest of it as it is.' : 'Give the account an IAM password policy. It has none, so AWS\'s default applies.', ...password })
  else
    plan.inPlace.push(`The IAM password policy asks for ${current!.MinimumPasswordLength} characters of all four types and refuses the last ${current!.PasswordReusePrevention} passwords.`)

  await planRootUsageAlarm(api, plan, options)
  return plan
}

/**
 * Make the changes of a plan, in order. A change that fails is reported with
 * AWS's reason, the ones that build on it are skipped, and the rest go ahead:
 * a refused password policy does not stop the alarm.
 */
export async function applyAccountHardening(api: AccountHardeningApi, plan: AccountHardeningPlan): Promise<AccountHardeningResult> {
  const result: AccountHardeningResult = { applied: [], failed: [], skipped: [] }
  // CreateTopic answers with the topic's ARN, which is what the later steps must use.
  const topics = new Map<string, string>()
  let alarmChainBroken = false

  for (const change of plan.changes) {
    if (change.kind !== 'password-policy' && alarmChainBroken) {
      result.skipped.push(change)
      continue
    }
    try {
      switch (change.kind) {
        case 'password-policy':
          await api.updateAccountPasswordPolicy(change.policy)
          break
        case 'metric-filter':
          await api.region(change.region).putMetricFilter({
            logGroupName: change.logGroupName,
            filterName: change.filterName,
            filterPattern: change.filterPattern,
            // 0 when events arrive and none is the root user's, so the metric has data and the alarm a state.
            metricTransformations: [{ metricNamespace: change.metricNamespace, metricName: change.metricName, metricValue: '1', defaultValue: 0 }],
          })
          break
        case 'topic': {
          const created = await api.region(change.region).createTopic({ Name: change.topicName })
          if (!created.TopicArn)
            throw new Error('AWS returned no ARN for the topic')
          topics.set(change.topicArn, created.TopicArn)
          break
        }
        case 'subscription':
          await api.region(change.region).subscribe({ TopicArn: topics.get(change.topicArn) ?? change.topicArn, Protocol: 'email', Endpoint: change.email })
          break
        case 'alarm':
          await api.region(change.region).putMetricAlarm({
            AlarmName: change.alarmName,
            // What the person who gets the notification reads first.
            AlarmDescription: 'The root user of this AWS account was used. CloudTrail has what it did and from where.',
            Namespace: change.metricNamespace,
            MetricName: change.metricName,
            Statistic: 'Sum',
            Period: 300,
            EvaluationPeriods: 1,
            Threshold: 1,
            ComparisonOperator: 'GreaterThanOrEqualToThreshold',
            // No events at all is not root use.
            TreatMissingData: 'notBreaching',
            AlarmActions: [topics.get(change.topicArn) ?? change.topicArn],
          })
          break
      }
      result.applied.push(change)
    }
    catch (error) {
      result.failed.push({ change, message: messageOf(error) })
      if (change.kind !== 'password-policy')
        alarmChainBroken = true
    }
  }

  return result
}

/** Account hardening against the real AWS APIs, with the credentials the environment provides. */
export function awsAccountHardeningApi(): AccountHardeningApi {
  const iam = new IAMClient()
  const sts = new STSClient()
  const regions = new Map<string, AccountHardeningRegionApi>()

  return {
    getCallerIdentity: () => sts.getCallerIdentity(),
    getAccountPasswordPolicy: () => iam.getAccountPasswordPolicy(),
    updateAccountPasswordPolicy: params => iam.updateAccountPasswordPolicy(params),
    region(region) {
      let api = regions.get(region)
      if (!api) {
        const trails = new CloudTrailClient(region)
        const logs = new CloudWatchLogsClient(region)
        const cloudwatch = new CloudWatchClient(region)
        const sns = new SNSClient(region)
        api = {
          describeTrails: options => trails.describeTrails(options),
          getTrailStatus: trail => trails.getTrailStatus(trail),
          getEventSelectors: trail => trails.getEventSelectors(trail),
          describeMetricFilters: options => logs.describeMetricFilters(options),
          putMetricFilter: options => logs.putMetricFilter(options),
          describeAlarms: options => cloudwatch.describeAlarms(options),
          describeAlarmsForMetric: options => cloudwatch.describeAlarmsForMetric(options),
          putMetricAlarm: options => cloudwatch.putMetricAlarm(options),
          listSubscriptionsByTopic: (topicArn, nextToken) => sns.listSubscriptionsByTopic(topicArn, nextToken),
          createTopic: params => sns.createTopic(params),
          subscribe: params => sns.subscribe(params),
        }
        regions.set(region, api)
      }
      return api
    },
  }
}
