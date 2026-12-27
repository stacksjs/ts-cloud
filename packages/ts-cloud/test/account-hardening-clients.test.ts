/**
 * The client calls account hardening is built on (stacksjs/stacks#3625): what
 * each sends and how it reads the answer. The request layer is replaced in
 * every test, so nothing here reaches AWS. XML bodies go through the client's
 * own parser; they follow the response shapes in the AWS API references, with
 * example identifiers.
 */

import { describe, expect, it } from 'bun:test'
import { CloudTrailClient } from '../src/aws/cloudtrail'
import { CloudWatchClient } from '../src/aws/cloudwatch'
import { CloudWatchLogsClient } from '../src/aws/cloudwatch-logs'
import { IAMClient } from '../src/aws/iam'

const XML = '<?xml version="1.0" encoding="UTF-8"?>\n'
const METADATA = '<ResponseMetadata><RequestId>7a62c49f-347e-4fc4-9331-6e8eEXAMPLE</RequestId></ResponseMetadata>'
const TRAIL_ARN = 'arn:aws:cloudtrail:us-east-1:123456789012:trail/management-events'

/** Answer each request with the next of `answers`, as AWSClient hands back a parsed JSON body. */
function respondWithJson(client: object, ...answers: unknown[]): Array<Record<string, any>> {
  const calls: Array<Record<string, any>> = []
  ;(client as any).client.request = async (options: any) => {
    calls.push(options)
    return answers[calls.length - 1] ?? answers.at(-1)
  }
  return calls
}

/** Answer every request with `xml` parsed by the client's own AWSClient. */
function respondWithXml(client: object, xml: string): Array<Record<string, any>> {
  const aws: any = (client as any).client
  const calls: Array<Record<string, any>> = []
  aws.request = async (options: any) => {
    calls.push(options)
    return aws.parseXmlResponse(XML + xml)
  }
  return calls
}

/** Answer every request with raw XML text, as AWSClient does for `rawResponse`. */
function respondWithText(client: object, xml: string): Array<Record<string, any>> {
  const calls: Array<Record<string, any>> = []
  ;(client as any).client.request = async (options: any) => {
    calls.push(options)
    return XML + xml
  }
  return calls
}

describe('CloudTrailClient', () => {
  it('describeTrails asks the Region for its trails, shadow trails included by default', async () => {
    const cloudtrail = new CloudTrailClient('eu-west-1')
    const trail = { Name: 'management-events', TrailARN: TRAIL_ARN, HomeRegion: 'us-east-1', IsMultiRegionTrail: true, CloudWatchLogsLogGroupArn: 'arn:aws:logs:us-east-1:123456789012:log-group:aws-cloudtrail-logs:*' }
    const calls = respondWithJson(cloudtrail, { trailList: [trail] })

    expect(await cloudtrail.describeTrails()).toEqual([trail])
    expect(calls).toEqual([{
      service: 'cloudtrail',
      region: 'eu-west-1',
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'com.amazonaws.cloudtrail.v20131101.CloudTrail_20131101.DescribeTrails',
      },
      body: '{}',
    }])
  })

  it('describeTrails sends the options it is given, and reads an account with no trail as []', async () => {
    const cloudtrail = new CloudTrailClient('us-east-1')
    const calls = respondWithJson(cloudtrail, { trailList: [] }, {})
    expect(await cloudtrail.describeTrails({ trailNameList: [TRAIL_ARN], includeShadowTrails: false })).toEqual([])
    expect(JSON.parse(calls[0].body)).toEqual({ trailNameList: [TRAIL_ARN], includeShadowTrails: false })
    expect(await cloudtrail.describeTrails()).toEqual([])
  })

  it('getTrailStatus and getEventSelectors name the trail the way each call wants it', async () => {
    const cloudtrail = new CloudTrailClient('us-east-1')
    const selectors = { TrailARN: TRAIL_ARN, EventSelectors: [{ ReadWriteType: 'All', IncludeManagementEvents: true, DataResources: [], ExcludeManagementEventSources: [] }] }
    const calls = respondWithJson(cloudtrail, { IsLogging: true, LatestCloudWatchLogsDeliveryTime: 1796688000.123 }, selectors)

    expect(await cloudtrail.getTrailStatus(TRAIL_ARN)).toEqual({ IsLogging: true, LatestCloudWatchLogsDeliveryTime: 1796688000.123 })
    expect(await cloudtrail.getEventSelectors(TRAIL_ARN)).toEqual(selectors as any)
    expect(calls.map(call => [call.headers['X-Amz-Target'].split('.').pop(), JSON.parse(call.body)])).toEqual([
      ['GetTrailStatus', { Name: TRAIL_ARN }],
      ['GetEventSelectors', { TrailName: TRAIL_ARN }],
    ])
  })
})

describe('CloudWatchLogsClient metric filters', () => {
  const filter = (name: string) => ({ filterName: name, filterPattern: '{ $.errorCode = "*" }', logGroupName: 'aws-cloudtrail-logs', metricTransformations: [{ metricNamespace: 'LogMetrics', metricName: name, metricValue: '1' }] })

  it('describeMetricFilters follows every page', async () => {
    const logs = new CloudWatchLogsClient('us-east-1')
    const calls = respondWithJson(logs, { metricFilters: [filter('a'), filter('b')], nextToken: 'page-2' }, { metricFilters: [filter('c')] })

    expect((await logs.describeMetricFilters({ logGroupName: 'aws-cloudtrail-logs' })).map(found => found.filterName)).toEqual(['a', 'b', 'c'])
    expect(calls.map(call => [call.headers['X-Amz-Target'], JSON.parse(call.body)])).toEqual([
      ['Logs_20140328.DescribeMetricFilters', { logGroupName: 'aws-cloudtrail-logs' }],
      ['Logs_20140328.DescribeMetricFilters', { logGroupName: 'aws-cloudtrail-logs', nextToken: 'page-2' }],
    ])
  })

  it('describeMetricFilters reads a log group with none as []', async () => {
    const logs = new CloudWatchLogsClient('us-east-1')
    respondWithJson(logs, { metricFilters: [] })
    expect(await logs.describeMetricFilters({ logGroupName: 'aws-cloudtrail-logs', filterNamePrefix: 'root' })).toEqual([])
  })

  it('putMetricFilter sends the filter and its one transformation', async () => {
    const logs = new CloudWatchLogsClient('us-east-1')
    const calls = respondWithJson(logs, null)
    await logs.putMetricFilter({
      logGroupName: 'aws-cloudtrail-logs',
      filterName: 'root-account-usage',
      filterPattern: '{$.userIdentity.type="Root"}',
      metricTransformations: [{ metricNamespace: 'LogMetrics', metricName: 'RootAccountUsage', metricValue: '1', defaultValue: 0 }],
    })
    expect(calls[0].headers).toEqual({ 'X-Amz-Target': 'Logs_20140328.PutMetricFilter', 'Content-Type': 'application/x-amz-json-1.1' })
    expect(JSON.parse(calls[0].body)).toEqual({
      logGroupName: 'aws-cloudtrail-logs',
      filterName: 'root-account-usage',
      filterPattern: '{$.userIdentity.type="Root"}',
      metricTransformations: [{ metricNamespace: 'LogMetrics', metricName: 'RootAccountUsage', metricValue: '1', defaultValue: 0 }],
    })
  })
})

describe('CloudWatchClient.describeAlarmsForMetric', () => {
  const alarm = (name: string, actions: string, enabled = 'true') => `<member><AlarmName>${name}</AlarmName><AlarmArn>arn:aws:cloudwatch:us-east-1:123456789012:alarm:${name}</AlarmArn><ActionsEnabled>${enabled}</ActionsEnabled><OKActions/>${actions}<InsufficientDataActions/><StateValue>OK</StateValue><MetricName>RootAccountUsage</MetricName><Namespace>LogMetrics</Namespace><Statistic>Sum</Statistic><Dimensions/><Period>300</Period><EvaluationPeriods>1</EvaluationPeriods><Threshold>1.0</Threshold><ComparisonOperator>GreaterThanOrEqualToThreshold</ComparisonOperator><TreatMissingData>notBreaching</TreatMissingData></member>`
  const body = (alarms: string) => `<DescribeAlarmsForMetricResponse xmlns="http://monitoring.amazonaws.com/doc/2010-08-01/"><DescribeAlarmsForMetricResult><MetricAlarms>${alarms}</MetricAlarms></DescribeAlarmsForMetricResult>${METADATA}</DescribeAlarmsForMetricResponse>`
  const TOPIC = 'arn:aws:sns:us-east-1:123456789012:account-security-alarms'

  it('returns the one alarm with its one action as a list', async () => {
    const cloudwatch = new CloudWatchClient('us-east-1')
    const calls = respondWithXml(cloudwatch, body(alarm('root-account-usage', `<AlarmActions><member>${TOPIC}</member></AlarmActions>`)))

    expect(await cloudwatch.describeAlarmsForMetric({ Namespace: 'LogMetrics', MetricName: 'RootAccountUsage' })).toEqual([{
      AlarmName: 'root-account-usage',
      AlarmArn: 'arn:aws:cloudwatch:us-east-1:123456789012:alarm:root-account-usage',
      StateValue: 'OK',
      MetricName: 'RootAccountUsage',
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      Threshold: 1,
      Namespace: 'LogMetrics',
      AlarmActions: [TOPIC],
      ActionsEnabled: true,
    }])
    expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toEqual({
      Version: '2010-08-01',
      Action: 'DescribeAlarmsForMetric',
      Namespace: 'LogMetrics',
      MetricName: 'RootAccountUsage',
    })
    expect(calls[0].service).toBe('monitoring')
  })

  it('reads several alarms, several actions, no action and switched-off actions', async () => {
    const cloudwatch = new CloudWatchClient('us-east-1')
    respondWithXml(cloudwatch, body(
      alarm('both', `<AlarmActions><member>${TOPIC}</member><member>arn:aws:sns:us-east-1:123456789012:pager</member></AlarmActions>`)
      + alarm('silent', '<AlarmActions/>')
      + alarm('muted', `<AlarmActions><member>${TOPIC}</member></AlarmActions>`, 'false'),
    ))
    const alarms = await cloudwatch.describeAlarmsForMetric({ Namespace: 'LogMetrics', MetricName: 'RootAccountUsage' })
    expect(alarms.map(found => [found.AlarmName, found.AlarmActions, found.ActionsEnabled])).toEqual([
      ['both', [TOPIC, 'arn:aws:sns:us-east-1:123456789012:pager'], true],
      ['silent', [], true],
      ['muted', [TOPIC], false],
    ])
  })

  it('returns [] for a metric no alarm watches, and sends the dimensions it is given', async () => {
    const cloudwatch = new CloudWatchClient('us-east-1')
    const calls = respondWithXml(cloudwatch, body(''))
    expect(await cloudwatch.describeAlarmsForMetric({ Namespace: 'AWS/EC2', MetricName: 'CPUUtilization', Dimensions: [{ Name: 'InstanceId', Value: 'i-0123456789abcdef0' }] })).toEqual([])
    const sent = Object.fromEntries(new URLSearchParams(calls[0].body))
    expect(sent['Dimensions.member.1.Name']).toBe('InstanceId')
    expect(sent['Dimensions.member.1.Value']).toBe('i-0123456789abcdef0')
  })

  it('describeAlarms reports the actions too', async () => {
    const cloudwatch = new CloudWatchClient('us-east-1')
    respondWithXml(cloudwatch, `<DescribeAlarmsResponse xmlns="http://monitoring.amazonaws.com/doc/2010-08-01/"><DescribeAlarmsResult><CompositeAlarms/><MetricAlarms>${alarm('root-account-usage', `<AlarmActions><member>${TOPIC}</member></AlarmActions>`)}</MetricAlarms></DescribeAlarmsResult>${METADATA}</DescribeAlarmsResponse>`)
    expect(await cloudwatch.describeAlarms({ AlarmNamePrefix: 'root-account-usage' })).toMatchObject([{ AlarmName: 'root-account-usage', AlarmActions: [TOPIC], ActionsEnabled: true }])
  })
})

describe('IAMClient account password policy', () => {
  it('reads the policy AWS documents, numbers as numbers', async () => {
    const iam = new IAMClient()
    // The sample response of the GetAccountPasswordPolicy API reference.
    respondWithText(iam, `<GetAccountPasswordPolicyResponse xmlns="https://iam.amazonaws.com/doc/2010-05-08/"><GetAccountPasswordPolicyResult><PasswordPolicy><AllowUsersToChangePassword>true</AllowUsersToChangePassword><RequireUppercaseCharacters>true</RequireUppercaseCharacters><RequireSymbols>true</RequireSymbols><ExpirePasswords>false</ExpirePasswords><PasswordReusePrevention>12</PasswordReusePrevention><RequireLowercaseCharacters>true</RequireLowercaseCharacters><MaxPasswordAge>90</MaxPasswordAge><HardExpiry>false</HardExpiry><RequireNumbers>true</RequireNumbers><MinimumPasswordLength>12</MinimumPasswordLength></PasswordPolicy></GetAccountPasswordPolicyResult>${METADATA}</GetAccountPasswordPolicyResponse>`)
    expect(await iam.getAccountPasswordPolicy()).toEqual({
      MinimumPasswordLength: 12,
      RequireSymbols: true,
      RequireNumbers: true,
      RequireUppercaseCharacters: true,
      RequireLowercaseCharacters: true,
      AllowUsersToChangePassword: true,
      ExpirePasswords: false,
      MaxPasswordAge: 90,
      PasswordReusePrevention: 12,
      HardExpiry: false,
    })
  })

  it('reads a policy with no expiry and no reuse limit as having neither', async () => {
    const iam = new IAMClient()
    respondWithText(iam, `<GetAccountPasswordPolicyResponse xmlns="https://iam.amazonaws.com/doc/2010-05-08/"><GetAccountPasswordPolicyResult><PasswordPolicy><MinimumPasswordLength>8</MinimumPasswordLength><RequireSymbols>false</RequireSymbols><RequireNumbers>false</RequireNumbers><RequireUppercaseCharacters>false</RequireUppercaseCharacters><RequireLowercaseCharacters>false</RequireLowercaseCharacters><AllowUsersToChangePassword>false</AllowUsersToChangePassword><ExpirePasswords>false</ExpirePasswords></PasswordPolicy></GetAccountPasswordPolicyResult>${METADATA}</GetAccountPasswordPolicyResponse>`)
    expect(await iam.getAccountPasswordPolicy()).toMatchObject({ MinimumPasswordLength: 8, MaxPasswordAge: undefined, PasswordReusePrevention: undefined, RequireSymbols: false })
  })

  it('writes every setting it is given and none it is not', async () => {
    const iam = new IAMClient()
    const calls = respondWithText(iam, `<UpdateAccountPasswordPolicyResponse xmlns="https://iam.amazonaws.com/doc/2010-05-08/">${METADATA}</UpdateAccountPasswordPolicyResponse>`)
    await iam.updateAccountPasswordPolicy({
      MinimumPasswordLength: 14,
      RequireUppercaseCharacters: true,
      RequireLowercaseCharacters: true,
      RequireNumbers: true,
      RequireSymbols: true,
      PasswordReusePrevention: 24,
      AllowUsersToChangePassword: false,
      HardExpiry: false,
    })
    expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toEqual({
      Action: 'UpdateAccountPasswordPolicy',
      Version: '2010-05-08',
      MinimumPasswordLength: '14',
      RequireUppercaseCharacters: 'true',
      RequireLowercaseCharacters: 'true',
      RequireNumbers: 'true',
      RequireSymbols: 'true',
      PasswordReusePrevention: '24',
      AllowUsersToChangePassword: 'false',
      HardExpiry: 'false',
    })
    expect(calls[0]).toMatchObject({ service: 'iam', region: 'us-east-1', method: 'POST' })
  })
})
