/**
 * CloudWatch alarms for a lightweight AWS box (`compute.monitoring.alarms`).
 *
 * The on-box collector covers CPU, memory and disk, but it cannot report that
 * the instance itself is unreachable; an alarm evaluated by CloudWatch can.
 * Defaults: both status checks, with the EC2 recover action on a failed
 * system check. Alarms are named `<slug>-<environment>-box-<kind>`, tagged
 * for the project, re-pointed at the current instance on every provision (so
 * they follow a replacement), and deleted when removed from config.
 *
 * Notifications go to an SNS topic: one you name, or `<slug>-<environment>-alarms`
 * created with the configured email subscriptions. The on-box notifier
 * (Slack, Discord, Telegram, webhooks) runs on the box and cannot hear about
 * the box being down, so it is not wired here; subscribe an HTTPS endpoint to
 * the topic to reach a chat channel from outside.
 */
import type { ServerAlarmsConfig, ServerAlarmThreshold } from '@ts-cloud/core'
import type { CloudWatchClient } from '../../aws/cloudwatch'
import type { SNSClient } from '../../aws/sns'
import { awsResourceTags } from './provision'

export type AlarmsApi = Pick<CloudWatchClient, 'describeAlarms' | 'putMetricAlarm' | 'deleteAlarms'>
export type AlarmTopicApi = Pick<SNSClient, 'createTopic' | 'listSubscriptionsByTopic' | 'subscribe'> & Partial<Pick<SNSClient, 'getTopicAttributes' | 'setTopicAttributes'>>

export type BoxAlarm = Parameters<CloudWatchClient['putMetricAlarm']>[0]

/** Prefix shared by every box alarm of a project, so reconciliation finds stale ones. */
export function boxAlarmPrefix(slug: string, environment: string): string {
  return `${slug}-${environment}-box-`
}

function threshold(value: boolean | ServerAlarmThreshold | undefined, period: number, evaluations: number): ServerAlarmThreshold | null {
  if (value === false) return null
  const set = typeof value === 'object' ? value : {}
  return { periodSeconds: set.periodSeconds ?? period, evaluationPeriods: set.evaluationPeriods ?? evaluations }
}

/** The alarms config asks for, on `instanceId`, notifying `topicArn` when there is one. */
export function buildBoxAlarms({ slug, environment, region, instanceId, alarms, topicArn, extraTags = {}, ownsInstance = true }: {
  slug: string
  environment: string
  region: string
  instanceId: string
  alarms: ServerAlarmsConfig
  topicArn?: string
  extraTags?: Record<string, string>
  /**
   * False for a box another project owns (a tenant on a shared host): its
   * alarms notify, but never recover the instance, which is the owner's call.
   */
  ownsInstance?: boolean
}): BoxAlarm[] {
  const prefix = boxAlarmPrefix(slug, environment)
  const notify = topicArn ? [topicArn] : []
  const common = {
    Namespace: 'AWS/EC2',
    Dimensions: [{ Name: 'InstanceId', Value: instanceId }],
    Tags: awsResourceTags(slug, environment, 'app', extraTags),
  }
  const result: BoxAlarm[] = []

  const instance = threshold(alarms.instanceStatusCheck, 60, 2)
  if (instance) {
    result.push({
      ...common,
      AlarmName: `${prefix}instance-status-check`,
      AlarmDescription: `${slug}/${environment}: the instance ${instanceId} fails its instance status check (OS unreachable)`,
      MetricName: 'StatusCheckFailed_Instance',
      Statistic: 'Maximum',
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      Threshold: 1,
      Period: instance.periodSeconds!,
      EvaluationPeriods: instance.evaluationPeriods!,
      TreatMissingData: 'breaching',
      AlarmActions: notify,
      OKActions: notify,
    })
  }

  const system = threshold(alarms.systemStatusCheck, 60, 2)
  if (system) {
    const recover = ownsInstance && (typeof alarms.systemStatusCheck === 'object' ? alarms.systemStatusCheck.recover !== false : true)
    result.push({
      ...common,
      AlarmName: `${prefix}system-status-check`,
      AlarmDescription: `${slug}/${environment}: the host under ${instanceId} fails its system status check${recover ? '; EC2 recovers the instance onto healthy hardware' : ''}`,
      MetricName: 'StatusCheckFailed_System',
      Statistic: 'Maximum',
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      Threshold: 1,
      Period: system.periodSeconds!,
      EvaluationPeriods: system.evaluationPeriods!,
      AlarmActions: [...(recover ? [`arn:aws:automate:${region}:ec2:recover`] : []), ...notify],
      OKActions: notify,
    })
  }

  if (alarms.cpu) {
    const cpu = threshold(alarms.cpu, 300, 3)!
    const percent = alarms.cpu.threshold ?? 80
    const minutes = (cpu.evaluationPeriods ?? 3) * (cpu.periodSeconds ?? 300) / 60
    if (!(percent > 0 && percent <= 100)) throw new Error(`monitoring.alarms.cpu.threshold must be a percentage, not ${percent}`)
    result.push({
      ...common,
      AlarmName: `${prefix}cpu`,
      AlarmDescription: `${slug}/${environment}: CPU on ${instanceId} at or above ${percent}% for ${minutes} minutes`,
      MetricName: 'CPUUtilization',
      Statistic: 'Average',
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      Threshold: percent,
      Period: cpu.periodSeconds!,
      EvaluationPeriods: cpu.evaluationPeriods!,
      AlarmActions: notify,
      OKActions: notify,
    })
  }

  if (alarms.networkOut) {
    const out = threshold(alarms.networkOut, 3600, 1)!
    const gigabytes = alarms.networkOut.gigabytes
    if (!(gigabytes > 0)) throw new Error(`monitoring.alarms.networkOut.gigabytes must be a positive number, not ${gigabytes}`)
    const hours = (out.periodSeconds ?? 3600) / 3600
    result.push({
      ...common,
      AlarmName: `${prefix}network-out`,
      AlarmDescription: `${slug}/${environment}: ${instanceId} sent ${gigabytes} GB or more in ${hours === 1 ? 'an hour' : `${hours} hours`}${(out.evaluationPeriods ?? 1) > 1 ? `, ${out.evaluationPeriods} periods running` : ''}`,
      MetricName: 'NetworkOut',
      Statistic: 'Sum',
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      Threshold: gigabytes * 1e9,
      Period: out.periodSeconds!,
      EvaluationPeriods: out.evaluationPeriods!,
      TreatMissingData: 'notBreaching',
      AlarmActions: notify,
      OKActions: notify,
    })
  }

  for (const alarm of result) {
    if (alarm.Period < 10 || (alarm.Period > 10 && alarm.Period < 60) || alarm.Period % (alarm.Period >= 60 ? 60 : 10) !== 0)
      throw new Error(`${alarm.AlarmName}: periodSeconds must be 10, 30 or a multiple of 60`)
    if (!Number.isInteger(alarm.EvaluationPeriods) || alarm.EvaluationPeriods < 1)
      throw new Error(`${alarm.AlarmName}: evaluationPeriods must be a positive whole number`)
  }
  return result
}

/** The name of the topic a project's alarms (and budgets with `notify.alarmTopic`) notify. */
export function alarmTopicName(slug: string, environment: string): string {
  return `${slug}-${environment}-alarms`
}

/**
 * The topic's access policy: the account owner's default rights, plus
 * publishing by AWS Budgets from this account, which a budget needs before it
 * can notify an SNS topic. CloudWatch alarms in the same account need no grant.
 */
export function alarmTopicPolicy(topicArn: string): object {
  const account = topicArn.split(':')[4]
  return {
    Version: '2008-10-17',
    Statement: [
      {
        Sid: 'OwnerManages',
        Effect: 'Allow',
        Principal: { AWS: '*' },
        Action: ['SNS:GetTopicAttributes', 'SNS:SetTopicAttributes', 'SNS:AddPermission', 'SNS:RemovePermission', 'SNS:DeleteTopic', 'SNS:Subscribe', 'SNS:ListSubscriptionsByTopic', 'SNS:Publish'],
        Resource: topicArn,
        Condition: { StringEquals: { 'AWS:SourceOwner': account } },
      },
      {
        Sid: 'BudgetsPublish',
        Effect: 'Allow',
        Principal: { Service: 'budgets.amazonaws.com' },
        Action: 'SNS:Publish',
        Resource: topicArn,
        Condition: { StringEquals: { 'aws:SourceAccount': account } },
      },
    ],
  }
}

/**
 * The topic alarms notify: the configured one, or the project's own with its
 * email and HTTPS subscriptions. An HTTPS endpoint stays "pending
 * confirmation" until it fetches the SubscribeURL SNS posts to it.
 */
export async function ensureAlarmTopic(sns: AlarmTopicApi, slug: string, environment: string, notify: ServerAlarmsConfig['notify'], extraTags: Record<string, string> = {}, options: { allowBudgets?: boolean } = {}): Promise<string | undefined> {
  if (notify?.topicArn) return notify.topicArn
  const emails = notify?.emails ?? []
  const endpoints = notify?.endpoints ?? []
  if (!emails.length && !endpoints.length) return undefined
  for (const email of emails) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`monitoring.alarms.notify.emails: ${email} is not an email address`)
  }
  for (const endpoint of endpoints) {
    let url: URL
    try { url = new URL(endpoint) }
    catch { throw new Error(`monitoring.alarms.notify.endpoints: ${endpoint} is not a URL`) }
    if (url.protocol !== 'https:') throw new Error(`monitoring.alarms.notify.endpoints: ${endpoint} must be https`)
  }
  // CreateTopic is idempotent for the same name and attributes.
  const { TopicArn } = await sns.createTopic({ Name: alarmTopicName(slug, environment), Tags: awsResourceTags(slug, environment, 'app', extraTags) })
  if (!TopicArn) throw new Error('CreateTopic returned no topic ARN')
  if (options.allowBudgets) {
    if (!sns.getTopicAttributes || !sns.setTopicAttributes) throw new Error('ensureAlarmTopic: allowBudgets needs getTopicAttributes and setTopicAttributes')
    const policy = JSON.stringify(alarmTopicPolicy(TopicArn))
    const current = (await sns.getTopicAttributes(TopicArn)).Policy
    if (!current || JSON.stringify(JSON.parse(current)) !== policy)
      await sns.setTopicAttributes({ TopicArn, AttributeName: 'Policy', AttributeValue: policy })
  }
  const { Subscriptions } = await sns.listSubscriptionsByTopic(TopicArn)
  const subscribed = (protocol: string) => new Set((Subscriptions ?? []).filter(s => s.Protocol === protocol).map(s => s.Endpoint?.toLowerCase()))
  const emailSubs = subscribed('email')
  for (const email of emails) {
    if (!emailSubs.has(email.toLowerCase())) await sns.subscribe({ TopicArn, Protocol: 'email', Endpoint: email })
  }
  // An HTTPS endpoint confirms itself, so one still pending missed its
  // confirmation (it was not deployed yet, or was down): subscribing again
  // makes SNS send it another. A pending email waits for a person instead.
  const confirmedHttps = new Set((Subscriptions ?? [])
    .filter(s => s.Protocol === 'https' && s.SubscriptionArn && s.SubscriptionArn !== 'PendingConfirmation')
    .map(s => s.Endpoint?.toLowerCase()))
  for (const endpoint of endpoints) {
    if (!confirmedHttps.has(endpoint.toLowerCase())) await sns.subscribe({ TopicArn, Protocol: 'https', Endpoint: endpoint })
  }
  return TopicArn
}

/**
 * Put every desired alarm (create or update, which also re-points it at the
 * current instance) and delete this project's box alarms that config no
 * longer declares.
 */
export async function reconcileBoxAlarms(cloudwatch: AlarmsApi, slug: string, environment: string, desired: BoxAlarm[]): Promise<{ put: string[], deleted: string[] }> {
  for (const alarm of desired) await cloudwatch.putMetricAlarm(alarm)
  const wanted = new Set(desired.map(alarm => alarm.AlarmName))
  const existing = await cloudwatch.describeAlarms({ AlarmNamePrefix: boxAlarmPrefix(slug, environment), MaxRecords: 100 })
  const stale = existing.map(alarm => alarm.AlarmName).filter((name): name is string => !!name && !wanted.has(name))
  await cloudwatch.deleteAlarms(stale)
  return { put: [...wanted], deleted: stale }
}
