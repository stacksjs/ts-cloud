/**
 * Account hardening: the IAM password policy and the alarm on use of the root
 * user (stacksjs/stacks#3625). Every call here goes to a fake account that
 * records what was asked of it: nothing in this file may reach AWS.
 */
import type { AccountHardeningApi, AccountHardeningOptions, AccountHardeningRegionApi } from './account-hardening'
import type { CloudTrailEventSelectors, CloudTrailStatus, CloudTrailTrail } from './cloudtrail'
import type { MetricAlarm } from './cloudwatch'
import type { LogMetricFilter } from './cloudwatch-logs'
import type { PasswordPolicy } from './iam'
import { describe, expect, it } from 'bun:test'
import {
  applyAccountHardening,
  hardenedPasswordPolicy,
  matchesRootUsage,
  planAccountHardening,
  recordsEveryManagementEvent,
  ROOT_USAGE_FILTER_PATTERN,
} from './account-hardening'

const ACCOUNT = '123456789012'
const TRAIL_ARN = `arn:aws:cloudtrail:us-east-1:${ACCOUNT}:trail/management-events`
const LOG_GROUP = 'aws-cloudtrail-logs'
const TOPIC_ARN = `arn:aws:sns:us-east-1:${ACCOUNT}:account-security-alarms`
const EVERYTHING: CloudTrailEventSelectors = { EventSelectors: [{ ReadWriteType: 'All', IncludeManagementEvents: true }] }

/** An error as AWSClient throws it: a message, AWS's code and the HTTP status. */
function awsError(code: string, statusCode: number, message = code): Error {
  return Object.assign(new Error(`AWS Error [${code}]: ${message}`), { code, statusCode })
}

interface Subscription { SubscriptionArn: string, Protocol: string, Endpoint: string }

interface FakeAccount {
  accountId: string
  /** null: the account has no policy of its own, and AWS answers NoSuchEntity. */
  passwordPolicy: PasswordPolicy | null
  trails: CloudTrailTrail[]
  status: Record<string, CloudTrailStatus>
  selectors: Record<string, CloudTrailEventSelectors>
  /** Metric filters by `region/logGroupName`. */
  filters: Record<string, LogMetricFilter[]>
  /** Alarms by Region. */
  alarms: Record<string, MetricAlarm[]>
  /** Subscriptions by topic ARN. A topic that is not a key does not exist. */
  topics: Record<string, Subscription[]>
  /** Calls that fail, by the name they are recorded under. */
  fail: Record<string, Error>
  /** Subscriptions a page of ListSubscriptionsByTopic holds, to test paging. */
  pageSize: number
}

/** An account with a usable trail and nothing else: no policy, no filter, no alarm, no topic. */
function freshAccount(overrides: Partial<FakeAccount> = {}): FakeAccount {
  return {
    accountId: ACCOUNT,
    passwordPolicy: null,
    trails: [{
      Name: 'management-events',
      TrailARN: TRAIL_ARN,
      HomeRegion: 'us-east-1',
      IsMultiRegionTrail: true,
      CloudWatchLogsLogGroupArn: `arn:aws:logs:us-east-1:${ACCOUNT}:log-group:${LOG_GROUP}:*`,
    }],
    status: { [TRAIL_ARN]: { IsLogging: true } },
    selectors: { [TRAIL_ARN]: EVERYTHING },
    filters: {},
    alarms: {},
    topics: {},
    fail: {},
    pageSize: 100,
    ...overrides,
  }
}

/**
 * AWS, as far as account hardening is concerned. `calls` is every call made,
 * in order; `writes` is the ones that change the account, with what was sent.
 * A write changes the fake's state, so planning again after an apply reads
 * what the apply did.
 */
function fakeAws(account: FakeAccount) {
  const calls: string[] = []
  const writes: Array<[string, unknown]> = []
  const called = (name: string): void => {
    calls.push(name)
    if (account.fail[name])
      throw account.fail[name]
  }
  const wrote = (name: string, sent: unknown): void => {
    called(name)
    writes.push([name, sent])
  }

  const region = (name: string): AccountHardeningRegionApi => ({
    describeTrails: async () => {
      called(`${name} cloudtrail:DescribeTrails`)
      return account.trails
    },
    getTrailStatus: async (trail) => {
      called(`${name} cloudtrail:GetTrailStatus ${trail}`)
      return account.status[trail] ?? {}
    },
    getEventSelectors: async (trail) => {
      called(`${name} cloudtrail:GetEventSelectors ${trail}`)
      return account.selectors[trail] ?? {}
    },
    describeMetricFilters: async ({ logGroupName }) => {
      called(`${name} logs:DescribeMetricFilters ${logGroupName}`)
      return account.filters[`${name}/${logGroupName}`] ?? []
    },
    putMetricFilter: async (options) => {
      wrote(`${name} logs:PutMetricFilter`, options)
      const key = `${name}/${options.logGroupName}`
      account.filters[key] = [...(account.filters[key] ?? []).filter(filter => filter.filterName !== options.filterName), options]
    },
    describeAlarms: async (options) => {
      called(`${name} cloudwatch:DescribeAlarms ${options?.AlarmNamePrefix}`)
      return (account.alarms[name] ?? []).filter(alarm => alarm.AlarmName!.startsWith(options?.AlarmNamePrefix ?? ''))
    },
    describeAlarmsForMetric: async ({ Namespace, MetricName }) => {
      called(`${name} cloudwatch:DescribeAlarmsForMetric ${Namespace}/${MetricName}`)
      return (account.alarms[name] ?? []).filter(alarm => alarm.Namespace === Namespace && alarm.MetricName === MetricName)
    },
    putMetricAlarm: async (options) => {
      wrote(`${name} cloudwatch:PutMetricAlarm`, options)
      account.alarms[name] = [
        ...(account.alarms[name] ?? []).filter(alarm => alarm.AlarmName !== options.AlarmName),
        { AlarmName: options.AlarmName, Namespace: options.Namespace, MetricName: options.MetricName, AlarmActions: options.AlarmActions, ActionsEnabled: true },
      ]
    },
    listSubscriptionsByTopic: async (topicArn, nextToken) => {
      called(`${name} sns:ListSubscriptionsByTopic ${topicArn}${nextToken ? ` ${nextToken}` : ''}`)
      const subscriptions = account.topics[topicArn]
      if (!subscriptions)
        throw awsError('NotFound', 404, 'Topic does not exist')
      const start = Number(nextToken ?? 0)
      const end = start + account.pageSize
      return { Subscriptions: subscriptions.slice(start, end), NextToken: end < subscriptions.length ? String(end) : undefined }
    },
    createTopic: async (params) => {
      wrote(`${name} sns:CreateTopic`, params)
      const arn = `arn:aws:sns:${name}:${account.accountId}:${params.Name}`
      account.topics[arn] ??= []
      return { TopicArn: arn }
    },
    subscribe: async (params) => {
      wrote(`${name} sns:Subscribe`, params)
      if (!account.topics[params.TopicArn])
        throw awsError('NotFound', 404, 'Topic does not exist')
      // What SNS lists for an address that has not opened its link yet.
      account.topics[params.TopicArn].push({ SubscriptionArn: 'PendingConfirmation', Protocol: params.Protocol, Endpoint: params.Endpoint })
      return { SubscriptionArn: 'pending confirmation' }
    },
  })

  const api: AccountHardeningApi = {
    getCallerIdentity: async () => {
      called('sts:GetCallerIdentity')
      return { Account: account.accountId, Arn: `arn:aws:iam::${account.accountId}:user/deployer`, UserId: 'AIDAEXAMPLE' }
    },
    getAccountPasswordPolicy: async () => {
      called('iam:GetAccountPasswordPolicy')
      if (!account.passwordPolicy)
        throw awsError('NoSuchEntity', 404, `The Password Policy with domain name ${account.accountId} cannot be found.`)
      return account.passwordPolicy
    },
    updateAccountPasswordPolicy: async (params) => {
      wrote('iam:UpdateAccountPasswordPolicy', params)
      // A setting left out goes back to AWS's default, which is what makes the merge matter.
      account.passwordPolicy = { ...params, ExpirePasswords: Boolean(params.MaxPasswordAge) }
    },
    region,
  }

  return { api, calls, writes, account }
}

const BASELINE_POLICY = {
  MinimumPasswordLength: 14,
  RequireUppercaseCharacters: true,
  RequireLowercaseCharacters: true,
  RequireNumbers: true,
  RequireSymbols: true,
  PasswordReusePrevention: 24,
  AllowUsersToChangePassword: false,
  HardExpiry: false,
}

const ROOT_FILTER: LogMetricFilter = {
  filterName: 'cis-root-usage',
  // The benchmark's own spacing, which is not AWS's.
  filterPattern: '{ $.userIdentity.type = "Root" && $.userIdentity.invokedBy NOT EXISTS && $.eventType != "AwsServiceEvent" }',
  metricTransformations: [{ metricNamespace: 'CISBenchmark', metricName: 'RootUsage', metricValue: '1' }],
}
const CONFIRMED: Subscription = { SubscriptionArn: `arn:aws:sns:us-east-1:${ACCOUNT}:alerts:6b0e71bd-7e97-4d97-80ce-4a0994e55286`, Protocol: 'email', Endpoint: 'oncall@example.com' }
const HARDENED: Partial<FakeAccount> = { passwordPolicy: { ...BASELINE_POLICY } }

async function plan(account: FakeAccount, options: AccountHardeningOptions = {}) {
  const aws = fakeAws(account)
  return { ...aws, plan: await planAccountHardening(aws.api, options) }
}

describe('planAccountHardening on an account nobody has hardened', () => {
  it('lists every change in the order it will happen, and writes nothing', async () => {
    const { plan: planned, writes } = await plan(freshAccount(), { alarmEmail: 'security@example.com' })

    expect(planned.accountId).toBe(ACCOUNT)
    expect(planned.changes.map(change => [change.kind, change.summary])).toEqual([
      ['password-policy', 'Give the account an IAM password policy. It has none, so AWS\'s default applies.'],
      ['metric-filter', 'Create the metric filter root-account-usage on the log group aws-cloudtrail-logs (us-east-1), counting use of the root user as LogMetrics/RootAccountUsage.'],
      ['topic', 'Create the SNS topic account-security-alarms (us-east-1).'],
      ['subscription', 'Subscribe security@example.com to the topic account-security-alarms.'],
      ['alarm', 'Create the alarm root-account-usage: any use of the root user within five minutes notifies the topic account-security-alarms.'],
    ])
    expect(planned.changes[0]).toMatchObject({
      settings: [
        'minimum length 14 characters (AWS\'s default is 8)',
        'require an uppercase letter, a lowercase letter, a number and a symbol (AWS\'s default asks for three of the four)',
        'refuse the last 24 passwords (none are remembered now)',
      ],
      policy: BASELINE_POLICY,
    })
    expect(planned.inPlace).toEqual(['The trail management-events records every Region and delivers to the log group aws-cloudtrail-logs (us-east-1).'])
    expect(planned.remaining).toEqual([{
      kind: 'confirmation',
      summary: 'AWS sends security@example.com a message from AWS Notifications. The alarm reaches that address once the link in it is opened.',
    }])
    expect(writes).toEqual([])
  })

  it('says the alarm will reach nobody when no address is given, and still plans the rest', async () => {
    const { plan: planned } = await plan(freshAccount())
    expect(planned.changes.map(change => change.kind)).toEqual(['password-policy', 'metric-filter', 'topic', 'alarm'])
    expect(planned.remaining).toEqual([{
      kind: 'subscriber',
      summary: 'The alarm reaches nobody: the topic account-security-alarms has no subscriber. Give an address to subscribe.',
    }])
  })

  it('refuses an address that is not one before asking AWS anything', async () => {
    const aws = fakeAws(freshAccount())
    await expect(planAccountHardening(aws.api, { alarmEmail: 'security' })).rejects.toThrow('The alarm address "security" is not an email address.')
    expect(aws.calls).toEqual([])
  })
})

describe('a plan that cannot be made', () => {
  it('says there are no credentials in the client\'s own words, and asks nothing more', async () => {
    // What AWSClient throws when the environment, the shared files and the instance all have none.
    const missing = Object.assign(new Error('AWS credentials not found. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY environment variables, or run on an EC2 instance with an IAM role.'), { code: 'CredentialsMissing' })
    const aws = fakeAws(freshAccount({ fail: { 'sts:GetCallerIdentity': missing } }))
    const thrown = await planAccountHardening(aws.api).catch(error => error)
    // The same error, not one that speaks of "these credentials" when there are none.
    expect(thrown).toBe(missing)
    expect(aws.calls).toEqual(['sts:GetCallerIdentity'])
  })

  it('names the call when the credentials are refused, and keeps AWS\'s error as the cause', async () => {
    const refused = awsError('InvalidClientTokenId', 403, 'The security token included in the request is invalid.')
    const aws = fakeAws(freshAccount({ fail: { 'sts:GetCallerIdentity': refused } }))
    const thrown = await planAccountHardening(aws.api).catch(error => error)
    expect(thrown.message).toBe('Could not read which AWS account these credentials belong to (sts:GetCallerIdentity): AWS Error [InvalidClientTokenId]: The security token included in the request is invalid.')
    expect(thrown.cause).toBe(refused)
    expect(aws.calls).toEqual(['sts:GetCallerIdentity'])
  })

  it('keeps AWS\'s error as the cause of every other read that fails', async () => {
    const denied = awsError('AccessDenied', 403, 'not authorized')
    const silent: Partial<FakeAccount> = {
      ...HARDENED,
      filters: { [`us-east-1/${LOG_GROUP}`]: [ROOT_FILTER] },
      alarms: { 'us-east-1': [{ AlarmName: 'cis-root-usage-alarm', Namespace: 'CISBenchmark', MetricName: 'RootUsage', AlarmActions: [`arn:aws:sns:us-east-1:${ACCOUNT}:alerts`], ActionsEnabled: true }] },
      topics: { [`arn:aws:sns:us-east-1:${ACCOUNT}:alerts`]: [] },
    }
    const reads: Array<[string, string, Partial<FakeAccount>]> = [
      ['iam:GetAccountPasswordPolicy', 'Could not read the account\'s password policy (iam:GetAccountPasswordPolicy)', {}],
      ['us-east-1 cloudtrail:DescribeTrails', 'Could not read this account\'s CloudTrail trails (cloudtrail:DescribeTrails)', {}],
      [`us-east-1 cloudtrail:GetTrailStatus ${TRAIL_ARN}`, 'Could not read whether the trail management-events is logging (cloudtrail:GetTrailStatus)', {}],
      [`us-east-1 cloudtrail:GetEventSelectors ${TRAIL_ARN}`, 'Could not read which events the trail management-events records (cloudtrail:GetEventSelectors)', {}],
      [`us-east-1 logs:DescribeMetricFilters ${LOG_GROUP}`, `Could not read the metric filters on the log group ${LOG_GROUP} (logs:DescribeMetricFilters)`, {}],
      ['us-east-1 cloudwatch:DescribeAlarmsForMetric LogMetrics/RootAccountUsage', 'Could not read the alarms on LogMetrics/RootAccountUsage (cloudwatch:DescribeAlarmsForMetric)', {}],
      ['us-east-1 cloudwatch:DescribeAlarms root-account-usage', 'Could not read the alarm root-account-usage (cloudwatch:DescribeAlarms)', {}],
      [`us-east-1 sns:ListSubscriptionsByTopic arn:aws:sns:us-east-1:${ACCOUNT}:alerts`, 'Could not read who the topic alerts notifies (sns:ListSubscriptionsByTopic)', silent],
    ]
    for (const [call, saying, account] of reads) {
      const aws = fakeAws(freshAccount({ ...account, fail: { [call]: denied } }))
      const thrown = await planAccountHardening(aws.api).catch(error => error)
      expect(thrown.message).toBe(`${saying}: AWS Error [AccessDenied]: not authorized`)
      expect(thrown.cause).toBe(denied)
      // The read that failed is the last thing asked, and nothing was written.
      expect(aws.calls.at(-1)).toBe(call)
      expect(aws.writes).toEqual([])
    }
  })
})

describe('applyAccountHardening', () => {
  it('makes exactly the changes the plan listed', async () => {
    const aws = fakeAws(freshAccount())
    const planned = await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' })
    const result = await applyAccountHardening(aws.api, planned)

    expect(result).toEqual({ applied: planned.changes, failed: [], skipped: [] })
    expect(aws.writes).toEqual([
      ['iam:UpdateAccountPasswordPolicy', BASELINE_POLICY],
      ['us-east-1 logs:PutMetricFilter', {
        logGroupName: LOG_GROUP,
        filterName: 'root-account-usage',
        filterPattern: '{$.userIdentity.type="Root" && $.userIdentity.invokedBy NOT EXISTS && $.eventType !="AwsServiceEvent"}',
        metricTransformations: [{ metricNamespace: 'LogMetrics', metricName: 'RootAccountUsage', metricValue: '1', defaultValue: 0 }],
      }],
      ['us-east-1 sns:CreateTopic', { Name: 'account-security-alarms' }],
      ['us-east-1 sns:Subscribe', { TopicArn: TOPIC_ARN, Protocol: 'email', Endpoint: 'security@example.com' }],
      ['us-east-1 cloudwatch:PutMetricAlarm', {
        AlarmName: 'root-account-usage',
        AlarmDescription: 'The root user of this AWS account was used. CloudTrail has what it did and from where.',
        Namespace: 'LogMetrics',
        MetricName: 'RootAccountUsage',
        Statistic: 'Sum',
        Period: 300,
        EvaluationPeriods: 1,
        Threshold: 1,
        ComparisonOperator: 'GreaterThanOrEqualToThreshold',
        TreatMissingData: 'notBreaching',
        AlarmActions: [TOPIC_ARN],
      }],
    ])
  })

  it('leaves an account that plans to nothing, bar the link only a person can open', async () => {
    const aws = fakeAws(freshAccount())
    await applyAccountHardening(aws.api, await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' }))
    aws.writes.length = 0

    const again = await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' })
    expect(again.changes).toEqual([])
    expect(again.inPlace).toEqual([
      'The IAM password policy asks for 14 characters of all four types and refuses the last 24 passwords.',
      'The trail management-events records every Region and delivers to the log group aws-cloudtrail-logs (us-east-1).',
      'The metric filter root-account-usage counts use of the root user as LogMetrics/RootAccountUsage.',
      'The alarm root-account-usage watches LogMetrics/RootAccountUsage and notifies the topic account-security-alarms.',
    ])
    expect(again.remaining).toEqual([{
      kind: 'confirmation',
      summary: 'security@example.com has not confirmed its subscription to the topic account-security-alarms. The alarm reaches that address once the link in the message from AWS Notifications is opened.',
    }])

    // The link is opened: SNS gives the subscription a real ARN.
    aws.account.topics[TOPIC_ARN][0].SubscriptionArn = `${TOPIC_ARN}:0b9a1b83-9d5c-4f6e-a6a4-1f2c8a3e5d77`
    const done = await planAccountHardening(aws.api)
    expect(done.changes).toEqual([])
    expect(done.remaining).toEqual([])
    expect(done.inPlace.at(-1)).toBe('The topic account-security-alarms has 1 confirmed subscriber.')
    expect(aws.writes).toEqual([])
  })

  it('uses the ARN CreateTopic answers with for the subscription and the alarm', async () => {
    const aws = fakeAws(freshAccount())
    const planned = await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' })
    const created = 'arn:aws:sns:us-east-1:123456789012:account-security-alarms-as-created'
    const region = aws.api.region
    aws.api.region = (name) => {
      const regional = region(name)
      return { ...regional, createTopic: async () => { aws.account.topics[created] = []; return { TopicArn: created } } }
    }
    await applyAccountHardening(aws.api, planned)
    expect(aws.writes.filter(([name]) => name.endsWith('sns:Subscribe'))).toEqual([['us-east-1 sns:Subscribe', { TopicArn: created, Protocol: 'email', Endpoint: 'security@example.com' }]])
    expect((aws.writes.at(-1)![1] as { AlarmActions: string[] }).AlarmActions).toEqual([created])
  })

  it('reports a refused step, skips what builds on it and still sets the password policy', async () => {
    const aws = fakeAws(freshAccount({ fail: { 'us-east-1 logs:PutMetricFilter': awsError('AccessDeniedException', 400, 'User is not authorized to perform: logs:PutMetricFilter') } }))
    const planned = await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' })
    const result = await applyAccountHardening(aws.api, planned)

    expect(result.applied.map(change => change.kind)).toEqual(['password-policy'])
    expect(result.failed.map(failure => [failure.change.kind, failure.message])).toEqual([
      ['metric-filter', 'AWS Error [AccessDeniedException]: User is not authorized to perform: logs:PutMetricFilter'],
    ])
    expect(result.skipped.map(change => change.kind)).toEqual(['topic', 'subscription', 'alarm'])
    expect(aws.writes.map(([name]) => name)).toEqual(['iam:UpdateAccountPasswordPolicy'])
  })

  it('still sets the alarm up when the password policy is refused', async () => {
    const aws = fakeAws(freshAccount({ fail: { 'iam:UpdateAccountPasswordPolicy': awsError('AccessDenied', 403, 'not authorized to perform: iam:UpdateAccountPasswordPolicy') } }))
    const result = await applyAccountHardening(aws.api, await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' }))
    expect(result.failed.map(failure => failure.change.kind)).toEqual(['password-policy'])
    expect(result.applied.map(change => change.kind)).toEqual(['metric-filter', 'topic', 'subscription', 'alarm'])
    expect(result.skipped).toEqual([])
  })
})

describe('the password policy', () => {
  it('keeps what the account has and never weakens it', async () => {
    const { plan: planned } = await plan(freshAccount({
      passwordPolicy: { MinimumPasswordLength: 16, RequireSymbols: true, RequireNumbers: false, RequireUppercaseCharacters: false, RequireLowercaseCharacters: true, AllowUsersToChangePassword: true, ExpirePasswords: true, MaxPasswordAge: 60, PasswordReusePrevention: 5, HardExpiry: true },
    }))
    expect(planned.changes[0]).toEqual({
      kind: 'password-policy',
      summary: 'Tighten the IAM password policy, keeping the rest of it as it is.',
      settings: ['require an uppercase letter and a number', 'passwords remembered from 5 to 24'],
      policy: {
        MinimumPasswordLength: 16,
        RequireUppercaseCharacters: true,
        RequireLowercaseCharacters: true,
        RequireNumbers: true,
        RequireSymbols: true,
        PasswordReusePrevention: 24,
        AllowUsersToChangePassword: true,
        HardExpiry: true,
        MaxPasswordAge: 60,
      },
    })
  })

  it('raises a short minimum and says from what', () => {
    expect(hardenedPasswordPolicy({ ...BASELINE_POLICY, MinimumPasswordLength: 8 })).toEqual({
      settings: ['minimum length from 8 to 14 characters'],
      policy: BASELINE_POLICY,
    })
  })

  it('never sends an expiry the account does not have: 0 is refused by AWS', () => {
    const { policy } = hardenedPasswordPolicy({ MinimumPasswordLength: 6, MaxPasswordAge: 0, ExpirePasswords: false })!
    expect('MaxPasswordAge' in policy).toBe(false)
    expect(hardenedPasswordPolicy(null)!.policy).toEqual(BASELINE_POLICY)
  })

  it('is left alone once it meets the baseline, a stricter one included', async () => {
    const { plan: planned } = await plan(freshAccount({ passwordPolicy: { ...BASELINE_POLICY, MinimumPasswordLength: 20, MaxPasswordAge: 90 } }))
    expect(planned.changes.some(change => change.kind === 'password-policy')).toBe(false)
    expect(planned.inPlace[0]).toBe('The IAM password policy asks for 20 characters of all four types and refuses the last 24 passwords.')
  })

  it('is never written over when it could not be read', async () => {
    // Taking a refused read for "no policy" would replace a stricter policy with the baseline alone.
    const aws = fakeAws(freshAccount({
      passwordPolicy: { ...BASELINE_POLICY, MaxPasswordAge: 30 },
      fail: { 'iam:GetAccountPasswordPolicy': awsError('AccessDenied', 403, 'User is not authorized to perform: iam:GetAccountPasswordPolicy') },
    }))
    await expect(planAccountHardening(aws.api)).rejects.toThrow(
      'Could not read the account\'s password policy (iam:GetAccountPasswordPolicy): AWS Error [AccessDenied]: User is not authorized to perform: iam:GetAccountPasswordPolicy',
    )
    expect(aws.writes).toEqual([])
  })
})

describe('the trail the alarm is raised from', () => {
  it('says there is nothing to alarm on in an account with no trail, and still plans the password policy', async () => {
    const aws = fakeAws(freshAccount({ trails: [] }))
    const planned = await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' })
    expect(planned.changes.map(change => change.kind)).toEqual(['password-policy'])
    expect(planned.remaining).toEqual([{
      kind: 'trail',
      summary: 'No CloudTrail trail covers us-east-1 in this account, so there is nothing to raise an alarm on use of the root user from. It takes a trail that applies to all Regions, is logging, records read and write management events, and delivers to a CloudWatch Logs log group in this account.',
    }])

    const result = await applyAccountHardening(aws.api, planned)
    expect(result.applied.map(change => change.kind)).toEqual(['password-policy'])
    expect(aws.writes.map(([name]) => name)).toEqual(['iam:UpdateAccountPasswordPolicy'])
  })

  it('says why each trail cannot carry it', async () => {
    const group = (account: string) => `arn:aws:logs:us-east-1:${account}:log-group:trail-logs:*`
    const trail = (name: string, rest: Partial<CloudTrailTrail>): CloudTrailTrail => ({ Name: name, TrailARN: `arn:aws:cloudtrail:us-east-1:${ACCOUNT}:trail/${name}`, HomeRegion: 'us-east-1', IsMultiRegionTrail: true, ...rest })
    const arn = (name: string) => `arn:aws:cloudtrail:us-east-1:${ACCOUNT}:trail/${name}`
    const { plan: planned, calls } = await plan(freshAccount({
      ...HARDENED,
      trails: [
        trail('writes-only', { CloudWatchLogsLogGroupArn: group(ACCOUNT) }),
        trail('one-region', { IsMultiRegionTrail: false, CloudWatchLogsLogGroupArn: group(ACCOUNT) }),
        trail('stopped', { CloudWatchLogsLogGroupArn: group(ACCOUNT) }),
        trail('organization', { IsOrganizationTrail: true, CloudWatchLogsLogGroupArn: group('999999999999') }),
        trail('archive', {}),
      ],
      status: { [arn('writes-only')]: { IsLogging: true }, [arn('stopped')]: { IsLogging: false } },
      selectors: { [arn('writes-only')]: { EventSelectors: [{ ReadWriteType: 'WriteOnly', IncludeManagementEvents: true }] } },
    }))

    expect(planned.changes).toEqual([])
    expect(planned.remaining).toEqual([{
      kind: 'trail',
      summary: 'None of this account\'s CloudTrail trails can carry an alarm on use of the root user: '
        + 'archive delivers to S3 only, not to CloudWatch Logs; '
        + 'one-region records one Region only; '
        + 'organization delivers to a log group in account 999999999999, which is where its alarm belongs; '
        + 'stopped is not logging; '
        + 'writes-only does not record every management event, reads and writes both. '
        + 'It takes a trail that applies to all Regions, is logging, records read and write management events, and delivers to a CloudWatch Logs log group in this account.',
    }])
    // A trail that fails on what DescribeTrails says is not asked about further.
    expect(calls.filter(call => call.includes('GetTrailStatus'))).toEqual([
      `us-east-1 cloudtrail:GetTrailStatus ${arn('stopped')}`,
      `us-east-1 cloudtrail:GetTrailStatus ${arn('writes-only')}`,
    ])
  })

  it('works in the Region the trail and its log group live in, wherever it looked from', async () => {
    const arn = `arn:aws:cloudtrail:eu-west-1:${ACCOUNT}:trail/management-events`
    const aws = fakeAws(freshAccount({
      ...HARDENED,
      trails: [{ Name: 'management-events', TrailARN: arn, HomeRegion: 'eu-west-1', IsMultiRegionTrail: true, CloudWatchLogsLogGroupArn: `arn:aws:logs:eu-west-1:${ACCOUNT}:log-group:${LOG_GROUP}:*` }],
      status: { [arn]: { IsLogging: true } },
      selectors: { [arn]: EVERYTHING },
    }))
    const planned = await planAccountHardening(aws.api, { region: 'us-east-1', alarmEmail: 'security@example.com' })
    expect(aws.calls).toEqual([
      'sts:GetCallerIdentity',
      'iam:GetAccountPasswordPolicy',
      'us-east-1 cloudtrail:DescribeTrails',
      `eu-west-1 cloudtrail:GetTrailStatus ${arn}`,
      `eu-west-1 cloudtrail:GetEventSelectors ${arn}`,
      'eu-west-1 logs:DescribeMetricFilters aws-cloudtrail-logs',
      'eu-west-1 cloudwatch:DescribeAlarmsForMetric LogMetrics/RootAccountUsage',
      'eu-west-1 cloudwatch:DescribeAlarms root-account-usage',
      `eu-west-1 sns:ListSubscriptionsByTopic arn:aws:sns:eu-west-1:${ACCOUNT}:account-security-alarms`,
    ])

    await applyAccountHardening(aws.api, planned)
    expect(aws.writes.map(([name]) => name)).toEqual(['eu-west-1 logs:PutMetricFilter', 'eu-west-1 sns:CreateTopic', 'eu-west-1 sns:Subscribe', 'eu-west-1 cloudwatch:PutMetricAlarm'])
  })

  it('finishes the trail that already counts root use instead of starting on another', async () => {
    const second = `arn:aws:cloudtrail:us-east-1:${ACCOUNT}:trail/second`
    const { plan: planned } = await plan(freshAccount({
      ...HARDENED,
      trails: [
        ...freshAccount().trails,
        { Name: 'second', TrailARN: second, HomeRegion: 'us-east-1', IsMultiRegionTrail: true, CloudWatchLogsLogGroupArn: `arn:aws:logs:us-east-1:${ACCOUNT}:log-group:second-logs:*` },
      ],
      status: { [TRAIL_ARN]: { IsLogging: true }, [second]: { IsLogging: true } },
      selectors: { [TRAIL_ARN]: EVERYTHING, [second]: EVERYTHING },
      filters: { 'us-east-1/second-logs': [ROOT_FILTER] },
    }))
    expect(planned.inPlace.slice(1, 3)).toEqual([
      'The trail second records every Region and delivers to the log group second-logs (us-east-1).',
      'The metric filter cis-root-usage counts use of the root user as CISBenchmark/RootUsage.',
    ])
    expect(planned.changes.map(change => change.kind)).toEqual(['topic', 'alarm'])
  })

  it('reports a trail that is failing to deliver, since the alarm would never fire', async () => {
    const { plan: planned } = await plan(freshAccount({ ...HARDENED, status: { [TRAIL_ARN]: { IsLogging: true, LatestCloudWatchLogsDeliveryError: 'Access denied. Check the trust relationships for your IAM role.' } } }))
    expect(planned.remaining[0]).toEqual({
      kind: 'delivery',
      summary: 'CloudTrail reports an error delivering the trail management-events to CloudWatch Logs, and the alarm cannot fire until it is fixed: Access denied. Check the trust relationships for your IAM role.',
    })
  })

  it('throws, naming the call, when the trails cannot be read', async () => {
    const aws = fakeAws(freshAccount({ fail: { 'us-east-1 cloudtrail:DescribeTrails': awsError('AccessDeniedException', 400, 'not authorized') } }))
    await expect(planAccountHardening(aws.api)).rejects.toThrow('Could not read this account\'s CloudTrail trails (cloudtrail:DescribeTrails): AWS Error [AccessDeniedException]: not authorized')
  })
})

describe('an alarm that is already there', () => {
  const alarm = (rest: Partial<MetricAlarm> = {}): MetricAlarm => ({ AlarmName: 'cis-root-usage-alarm', Namespace: 'CISBenchmark', MetricName: 'RootUsage', AlarmActions: [`arn:aws:sns:us-east-1:${ACCOUNT}:alerts`], ActionsEnabled: true, ...rest })
  const withFilter = (rest: Partial<FakeAccount> = {}): FakeAccount => freshAccount({ ...HARDENED, filters: { [`us-east-1/${LOG_GROUP}`]: [ROOT_FILTER] }, ...rest })
  const ALERTS = `arn:aws:sns:us-east-1:${ACCOUNT}:alerts`

  it('is used under its own names, and nothing is created beside it', async () => {
    const { plan: planned } = await plan(withFilter({ alarms: { 'us-east-1': [alarm()] }, topics: { [ALERTS]: [CONFIRMED] } }))
    expect(planned.changes).toEqual([])
    expect(planned.remaining).toEqual([])
    expect(planned.inPlace).toEqual([
      'The IAM password policy asks for 14 characters of all four types and refuses the last 24 passwords.',
      'The trail management-events records every Region and delivers to the log group aws-cloudtrail-logs (us-east-1).',
      'The metric filter cis-root-usage counts use of the root user as CISBenchmark/RootUsage.',
      'The alarm cis-root-usage-alarm watches CISBenchmark/RootUsage and notifies the topic alerts.',
      'The topic alerts has 1 confirmed subscriber.',
    ])
  })

  it('that reaches nobody is said to, and gets the address when one is given', async () => {
    const silent = withFilter({ alarms: { 'us-east-1': [alarm()] }, topics: { [ALERTS]: [] } })
    expect((await plan(silent)).plan).toMatchObject({
      changes: [],
      remaining: [{ kind: 'subscriber', summary: 'The alarm reaches nobody: the topic alerts has no subscriber. Give an address to subscribe.' }],
    })
    const { plan: planned } = await plan(silent, { alarmEmail: 'Security@Example.com' })
    expect(planned.changes).toEqual([{ kind: 'subscription', summary: 'Subscribe Security@Example.com to the topic alerts.', region: 'us-east-1', topicArn: ALERTS, email: 'Security@Example.com' }])
  })

  it('does not subscribe an address the topic already has, whatever its case', async () => {
    const { plan: planned } = await plan(withFilter({ alarms: { 'us-east-1': [alarm()] }, topics: { [ALERTS]: [CONFIRMED] } }), { alarmEmail: 'OnCall@example.com' })
    expect(planned.changes).toEqual([])
  })

  it('counts a confirmed subscriber on a later page', async () => {
    const pending = (n: number): Subscription => ({ SubscriptionArn: 'PendingConfirmation', Protocol: 'https', Endpoint: `https://hooks.example.com/${n}` })
    const { plan: planned, calls } = await plan(withFilter({ alarms: { 'us-east-1': [alarm()] }, topics: { [ALERTS]: [pending(1), pending(2), CONFIRMED] }, pageSize: 2 }))
    expect(calls.filter(call => call.includes('ListSubscriptionsByTopic'))).toEqual([`us-east-1 sns:ListSubscriptionsByTopic ${ALERTS}`, `us-east-1 sns:ListSubscriptionsByTopic ${ALERTS} 2`])
    expect(planned.remaining).toEqual([])
    expect(planned.inPlace.at(-1)).toBe('The topic alerts has 1 confirmed subscriber.')
  })

  it('uses whichever of its topics reaches somebody', async () => {
    const pager = `arn:aws:sns:us-east-1:${ACCOUNT}:pager`
    const { plan: planned } = await plan(withFilter({ alarms: { 'us-east-1': [alarm({ AlarmActions: ['arn:aws:automate:us-east-1:ec2:stop', ALERTS, pager] })] }, topics: { [ALERTS]: [], [pager]: [CONFIRMED] } }))
    expect(planned.remaining).toEqual([])
    expect(planned.inPlace.slice(-2)).toEqual([
      'The alarm cis-root-usage-alarm watches CISBenchmark/RootUsage and notifies the topic pager.',
      'The topic pager has 1 confirmed subscriber.',
    ])
  })

  it('that is muted or notifies no topic does not count: one that does is created beside it', async () => {
    for (const muted of [alarm({ ActionsEnabled: false }), alarm({ AlarmActions: [] })]) {
      const { plan: planned } = await plan(withFilter({ alarms: { 'us-east-1': [muted] }, topics: { [ALERTS]: [CONFIRMED] } }), { alarmEmail: 'security@example.com' })
      expect(planned.changes.map(change => [change.kind, change.summary])).toEqual([
        ['topic', 'Create the SNS topic account-security-alarms (us-east-1).'],
        ['subscription', 'Subscribe security@example.com to the topic account-security-alarms.'],
        ['alarm', 'Create the alarm root-account-usage: any use of the root user within five minutes notifies the topic account-security-alarms.'],
      ])
      expect(planned.changes.at(-1)).toMatchObject({ metricNamespace: 'CISBenchmark', metricName: 'RootUsage', topicArn: TOPIC_ARN })
    }
  })

  it('of the name to create, on the same metric and notifying nobody, is replaced and said to be', async () => {
    const { plan: planned } = await plan(withFilter({ alarms: { 'us-east-1': [alarm({ AlarmName: 'root-account-usage', AlarmActions: [] })] } }))
    expect(planned.changes.at(-1)!.summary).toBe('Replace the alarm root-account-usage, which notifies nobody: any use of the root user within five minutes notifies the topic account-security-alarms.')
  })

  it('of the name to create that watches something else is left alone', async () => {
    const aws = fakeAws(withFilter({ alarms: { 'us-east-1': [alarm({ AlarmName: 'root-account-usage', Namespace: 'AWS/EC2', MetricName: 'CPUUtilization' })] } }))
    const planned = await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' })
    expect(planned.changes).toEqual([])
    expect(planned.remaining).toEqual([{
      kind: 'conflict',
      summary: 'An alarm named root-account-usage exists and watches AWS/EC2/CPUUtilization, not use of the root user, so it was left alone. Rename or delete it, or create the alarm under another name.',
    }])
    await applyAccountHardening(aws.api, planned)
    expect(aws.writes).toEqual([])
  })

  it('outlives its filter: the filter is recreated and the alarm kept', async () => {
    const { plan: planned } = await plan(freshAccount({
      ...HARDENED,
      alarms: { 'us-east-1': [alarm({ Namespace: 'LogMetrics', MetricName: 'RootAccountUsage' })] },
      topics: { [ALERTS]: [CONFIRMED] },
    }))
    expect(planned.changes.map(change => change.kind)).toEqual(['metric-filter'])
    expect(planned.remaining).toEqual([])
  })
})

describe('a metric filter that is already there', () => {
  it('counts when it is the benchmark\'s pattern, however it is spaced', () => {
    expect(matchesRootUsage(ROOT_FILTER)).toBe(true)
    expect(matchesRootUsage({ filterPattern: ROOT_USAGE_FILTER_PATTERN })).toBe(true)
  })

  it('does not count with a term added, changed or removed', () => {
    for (const pattern of [
      '{ $.userIdentity.type = "Root" && $.userIdentity.invokedBy NOT EXISTS && $.eventType != "AwsServiceEvent" && $.eventName = "ConsoleLogin" }',
      '{ $.userIdentity.type = "Root" && $.userIdentity.invokedBy NOT EXISTS }',
      '{ $.userIdentity.type = "IAMUser" && $.userIdentity.invokedBy NOT EXISTS && $.eventType != "AwsServiceEvent" }',
      '',
      undefined,
    ])
      expect(matchesRootUsage({ filterPattern: pattern })).toBe(false)
  })

  it('of the name to create with another pattern is left alone, and no alarm is planned on it', async () => {
    const aws = fakeAws(freshAccount({ ...HARDENED, filters: { [`us-east-1/${LOG_GROUP}`]: [{ filterName: 'root-account-usage', filterPattern: '{ $.userIdentity.type = "Root" }', metricTransformations: [{ metricNamespace: 'Mine', metricName: 'Root', metricValue: '1' }] }] } }))
    const planned = await planAccountHardening(aws.api, { alarmEmail: 'security@example.com' })
    expect(planned.changes).toEqual([])
    expect(planned.remaining).toEqual([{
      kind: 'conflict',
      summary: 'The log group aws-cloudtrail-logs has a metric filter named root-account-usage whose pattern is not the benchmark\'s, so it was left alone and no alarm was planned. Rename or delete it, or create the filter under another name.',
    }])
  })

  it('is created under another name when one is given', async () => {
    const { plan: planned } = await plan(freshAccount(HARDENED), { names: { metricFilter: 'root-use', alarm: 'root-use', topic: 'security' } })
    expect(planned.changes.map(change => change.summary)).toEqual([
      'Create the metric filter root-use on the log group aws-cloudtrail-logs (us-east-1), counting use of the root user as LogMetrics/RootAccountUsage.',
      'Create the SNS topic security (us-east-1).',
      'Create the alarm root-use: any use of the root user within five minutes notifies the topic security.',
    ])
  })

  it('takes the filter an alarm already notifies from when two count root use', async () => {
    const other: LogMetricFilter = { filterName: 'a-root-usage', filterPattern: ROOT_USAGE_FILTER_PATTERN, metricTransformations: [{ metricNamespace: 'Other', metricName: 'Root', metricValue: '1' }] }
    const alerts = `arn:aws:sns:us-east-1:${ACCOUNT}:alerts`
    const { plan: planned } = await plan(freshAccount({
      ...HARDENED,
      filters: { [`us-east-1/${LOG_GROUP}`]: [other, ROOT_FILTER] },
      alarms: { 'us-east-1': [{ AlarmName: 'cis-root-usage-alarm', Namespace: 'CISBenchmark', MetricName: 'RootUsage', AlarmActions: [alerts], ActionsEnabled: true }] },
      topics: { [alerts]: [CONFIRMED] },
    }))
    expect(planned.changes).toEqual([])
    expect(planned.inPlace[2]).toBe('The metric filter cis-root-usage counts use of the root user as CISBenchmark/RootUsage.')
  })
})

describe('recordsEveryManagementEvent', () => {
  it('takes a basic selector with reads and writes', () => {
    expect(recordsEveryManagementEvent(EVERYTHING)).toBe(true)
    // What a trail made without selectors has: both default to everything.
    expect(recordsEveryManagementEvent({ EventSelectors: [{}] })).toBe(true)
  })

  it('refuses reads only, writes only, and management events switched off', () => {
    expect(recordsEveryManagementEvent({ EventSelectors: [{ ReadWriteType: 'ReadOnly', IncludeManagementEvents: true }] })).toBe(false)
    expect(recordsEveryManagementEvent({ EventSelectors: [{ ReadWriteType: 'WriteOnly', IncludeManagementEvents: true }] })).toBe(false)
    expect(recordsEveryManagementEvent({ EventSelectors: [{ ReadWriteType: 'All', IncludeManagementEvents: false }] })).toBe(false)
    expect(recordsEveryManagementEvent({})).toBe(false)
  })

  it('reads advanced selectors: management events, not narrowed to reads or writes', () => {
    const management = { Field: 'eventCategory', Equals: ['Management'] }
    expect(recordsEveryManagementEvent({ AdvancedEventSelectors: [{ FieldSelectors: [management] }] })).toBe(true)
    expect(recordsEveryManagementEvent({ AdvancedEventSelectors: [{ FieldSelectors: [management, { Field: 'eventSource', NotEquals: ['kms.amazonaws.com'] }] }] })).toBe(true)
    expect(recordsEveryManagementEvent({ AdvancedEventSelectors: [{ FieldSelectors: [management, { Field: 'readOnly', Equals: ['false'] }] }] })).toBe(false)
    expect(recordsEveryManagementEvent({ AdvancedEventSelectors: [{ FieldSelectors: [{ Field: 'eventCategory', Equals: ['Data'] }, { Field: 'resources.type', Equals: ['AWS::S3::Object'] }] }] })).toBe(false)
  })
})
