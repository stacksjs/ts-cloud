/**
 * CloudTrail to CloudWatch Logs with CIS AWS Foundations alarms
 * (stacksjs/stacks#3619).
 */
import type { CloudConfig } from '@ts-cloud/core'
import { CIS_CLOUDTRAIL_ALARMS } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { ROOT_USAGE_FILTER_PATTERN } from '../src/aws/account-hardening'
import { InfrastructureGenerator } from '../src/generators/infrastructure'

function generate(config: CloudConfig): { template: any, generator: InfrastructureGenerator } {
  const generator = new InfrastructureGenerator({ config, environment: 'production' })
  generator.generate()
  return { template: JSON.parse(generator.toJSON()), generator }
}

const baseApp: CloudConfig = {
  project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
  environments: { production: { type: 'production' } },
  sites: { web: { domain: 'my-app.example.com', root: '.output', start: 'bun run server.ts', port: 3000 } },
  infrastructure: {
    compute: { size: 'small', runtime: 'bun' },
    database: 'sqlite',
    storage: {
      uploads: { versioning: true },
    },
  },
} as CloudConfig

const withCloudTrail = (cloudtrail: unknown): CloudConfig => ({
  ...baseApp,
  infrastructure: {
    ...baseApp.infrastructure,
    security: { cloudtrail },
  },
}) as CloudConfig

const resourcesOf = (template: any, type: string): Array<[string, any]> =>
  Object.entries(template.Resources).filter(([, r]: [string, any]) => r.Type === type) as Array<[string, any]>

/** Walk every Ref, Fn::GetAtt, and DependsOn edge to guarantee an acyclic CloudFormation DAG. */
function findCycle(template: any): string[] | null {
  const ids = new Set(Object.keys(template.Resources))
  const deps = new Map<string, Set<string>>()

  function collectRefs(node: unknown, out: Set<string>): void {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) collectRefs(item, out)
      return
    }
    const obj = node as Record<string, unknown>
    if (typeof obj.Ref === 'string' && ids.has(obj.Ref))
      out.add(obj.Ref)
    if (Array.isArray(obj['Fn::GetAtt']) && typeof obj['Fn::GetAtt'][0] === 'string' && ids.has(obj['Fn::GetAtt'][0]))
      out.add(obj['Fn::GetAtt'][0])
    if (typeof obj['Fn::Sub'] === 'string') {
      for (const m of obj['Fn::Sub'].matchAll(/\$\{([A-Za-z0-9]+)(?:\.[^}]+)?\}/g)) {
        if (ids.has(m[1]!)) out.add(m[1]!)
      }
    }
    for (const value of Object.values(obj)) collectRefs(value, out)
  }

  for (const [id, resource] of Object.entries<any>(template.Resources)) {
    const edges = new Set<string>()
    if (typeof resource.DependsOn === 'string' && ids.has(resource.DependsOn))
      edges.add(resource.DependsOn)
    else if (Array.isArray(resource.DependsOn))
      for (const d of resource.DependsOn) if (ids.has(d)) edges.add(d)
    collectRefs(resource.Properties, edges)
    edges.delete(id)
    deps.set(id, edges)
  }

  const state = new Map<string, 'visiting' | 'done'>()
  const stack: string[] = []
  function dfs(node: string): string[] | null {
    state.set(node, 'visiting')
    stack.push(node)
    for (const next of deps.get(node) ?? []) {
      if (state.get(next) === 'visiting')
        return [...stack.slice(stack.indexOf(next)), next]
      if (!state.has(next)) {
        const found = dfs(next)
        if (found) return found
      }
    }
    stack.pop()
    state.set(node, 'done')
    return null
  }

  for (const id of ids) {
    if (!state.has(id)) {
      const found = dfs(id)
      if (found) return found
    }
  }
  return null
}

describe('CloudTrail stack generation (stacksjs/stacks#3619)', () => {
  it('is off by default when security.cloudtrail is unset or false', () => {
    for (const cfg of [baseApp, withCloudTrail(false), withCloudTrail({ enabled: false })]) {
      const { template } = generate(cfg)
      expect(resourcesOf(template, 'AWS::CloudTrail::Trail')).toEqual([])
      expect(resourcesOf(template, 'AWS::Logs::MetricFilter')).toEqual([])
      expect(resourcesOf(template, 'AWS::CloudWatch::Alarm')).toEqual([])
      expect(resourcesOf(template, 'AWS::KMS::Key')).toEqual([])
      expect(resourcesOf(template, 'AWS::SNS::Topic')).toEqual([])
    }
  })

  it('creates a multi-region, KMS-encrypted, log-validated trail delivering to CloudWatch Logs with all 14 CIS alarms', () => {
    const { template } = generate(withCloudTrail({
      enabled: true,
      alarmEmails: ['security@example.com', 'security@example.com', 'ops@example.com'],
    }))

    // Guarantee the synthesized CloudFormation template has zero circular dependencies
    expect(findCycle(template)).toBeNull()

    // 1. Trail
    const trails = resourcesOf(template, 'AWS::CloudTrail::Trail')
    expect(trails).toHaveLength(1)
    const [, trail] = trails[0]!
    expect(trail.Properties.TrailName).toBe('my-app-production-trail')
    expect(trail.Properties.IsLogging).toBe(true)
    expect(trail.Properties.IsMultiRegionTrail).toBe(true)
    expect(trail.Properties.IncludeGlobalServiceEvents).toBe(true)
    expect(trail.Properties.EnableLogFileValidation).toBe(true)
    expect(trail.Properties.EventSelectors).toEqual([{ ReadWriteType: 'All', IncludeManagementEvents: true }])
    expect(trail.Properties.KMSKeyId).toEqual({ 'Fn::GetAtt': [expect.any(String), 'Arn'] })
    expect(trail.Properties.CloudWatchLogsLogGroupArn).toEqual({ 'Fn::GetAtt': [expect.any(String), 'Arn'] })
    expect(trail.Properties.CloudWatchLogsRoleArn).toEqual({ 'Fn::GetAtt': [expect.any(String), 'Arn'] })

    const trailBucketId = trail.Properties.S3BucketName.Ref as string
    const kmsKeyId = trail.Properties.KMSKeyId['Fn::GetAtt'][0] as string
    const logGroupId = trail.Properties.CloudWatchLogsLogGroupArn['Fn::GetAtt'][0] as string
    const deliveryRoleId = trail.Properties.CloudWatchLogsRoleArn['Fn::GetAtt'][0] as string
    expect(trail.DependsOn).toEqual([`${trailBucketId}Policy`, deliveryRoleId, logGroupId])

    // 2. KMS Key: rotating, retained, policy grants CloudTrail + CloudWatch Logs + CloudWatch Alarms
    const kmsKey = template.Resources[kmsKeyId]
    expect(kmsKey.Type).toBe('AWS::KMS::Key')
    expect(kmsKey.DeletionPolicy).toBe('Retain')
    expect(kmsKey.UpdateReplacePolicy).toBe('Retain')
    expect(kmsKey.Properties.EnableKeyRotation).toBe(true)
    const kmsSids = kmsKey.Properties.KeyPolicy.Statement.map((s: any) => s.Sid)
    expect(kmsSids).toEqual([
      'EnableRootPermissions',
      'AllowCloudTrailEncryptLogs',
      'AllowCloudTrailDescribeKey',
      'AllowCloudWatchLogsUseKey',
      'AllowCloudWatchAlarmsPublishToSns',
    ])

    // 3. Trail bucket: KMS-encrypted, versioned, access-logged, retained, TLS-only + CloudTrail policy
    const trailBucket = template.Resources[trailBucketId]
    expect(trailBucket.Properties.BucketName).toBe('my-app-production-cloudtrail-logs')
    expect(trailBucket.DeletionPolicy).toBe('Retain')
    expect(trailBucket.UpdateReplacePolicy).toBe('Retain')
    expect(trailBucket.Properties.VersioningConfiguration).toEqual({ Status: 'Enabled' })
    expect(trailBucket.Properties.PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    })
    expect(trailBucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration).toEqual([
      {
        ServerSideEncryptionByDefault: {
          SSEAlgorithm: 'aws:kms',
          KMSMasterKeyID: { 'Fn::GetAtt': [kmsKeyId, 'Arn'] },
        },
        BucketKeyEnabled: true,
      },
    ])

    const accessLogsBucketId = trailBucket.Properties.LoggingConfiguration.DestinationBucketName.Ref as string
    expect(trailBucket.Properties.LoggingConfiguration.LogFilePrefix).toBe('cloudtrail-access-logs/')

    const trailPolicy = template.Resources[`${trailBucketId}Policy`]
    expect(trailPolicy.DeletionPolicy).toBe('Retain')
    expect(trailPolicy.UpdateReplacePolicy).toBe('Retain')
    expect(trailPolicy.Properties.PolicyDocument.Statement.map((s: any) => s.Sid)).toEqual([
      'AWSCloudTrailAclCheck',
      'AWSCloudTrailWrite',
      'DenyInsecureTransport',
    ])

    // 4. Access-logs bucket: MUST stay SSE-S3 (AES256), versioned, retained, TLS-only + S3 logging policy
    const accessLogsBucket = template.Resources[accessLogsBucketId]
    expect(accessLogsBucket.Properties.BucketName).toBe('my-app-production-cloudtrail-access-logs')
    expect(accessLogsBucket.DeletionPolicy).toBe('Retain')
    expect(accessLogsBucket.UpdateReplacePolicy).toBe('Retain')
    expect(accessLogsBucket.Properties.VersioningConfiguration).toEqual({ Status: 'Enabled' })
    expect(accessLogsBucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration).toEqual([
      { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
    ])
    const accessLogsPolicy = template.Resources[`${accessLogsBucketId}Policy`]
    expect(accessLogsPolicy.DeletionPolicy).toBe('Retain')
    expect(accessLogsPolicy.UpdateReplacePolicy).toBe('Retain')
    expect(accessLogsPolicy.Properties.PolicyDocument.Statement.map((s: any) => s.Sid)).toEqual([
      'AllowS3ServerAccessLogs',
      'DenyInsecureTransport',
    ])

    // 5. CloudWatch LogGroup + least-privilege delivery role
    const logGroup = template.Resources[logGroupId]
    expect(logGroup.Type).toBe('AWS::Logs::LogGroup')
    expect(logGroup.DeletionPolicy).toBe('Retain')
    expect(logGroup.UpdateReplacePolicy).toBe('Retain')
    expect(logGroup.Properties.LogGroupName).toBe('/aws/cloudtrail/my-app-production')
    expect(logGroup.Properties.RetentionInDays).toBe(365)
    expect(logGroup.Properties.KmsKeyId).toEqual({ 'Fn::GetAtt': [kmsKeyId, 'Arn'] })

    const role = template.Resources[deliveryRoleId]
    expect(role.Type).toBe('AWS::IAM::Role')
    expect(role.Properties.Policies[0].PolicyDocument.Statement).toEqual([
      {
        Sid: 'AllowCloudTrailLogDelivery',
        Effect: 'Allow',
        Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
        Resource: { 'Fn::GetAtt': [logGroupId, 'Arn'] },
      },
    ])

    // 6. SNS topic (KMS-encrypted) + deduplicated email subscriptions
    const topics = resourcesOf(template, 'AWS::SNS::Topic')
    expect(topics).toHaveLength(1)
    const [topicId, topic] = topics[0]!
    expect(topic.Properties.TopicName).toBe('my-app-production-security-alarms')
    expect(topic.Properties.KmsMasterKeyId).toEqual({ 'Fn::GetAtt': [kmsKeyId, 'Arn'] })

    const subs = resourcesOf(template, 'AWS::SNS::Subscription')
    expect(subs.map(([, s]) => s.Properties.Endpoint)).toEqual(['security@example.com', 'ops@example.com'])

    // 7. All 14 CIS metric filters & alarms, with root pattern matching account-hardening.ts exactly
    const filters = resourcesOf(template, 'AWS::Logs::MetricFilter')
    const alarms = resourcesOf(template, 'AWS::CloudWatch::Alarm')
    expect(filters).toHaveLength(CIS_CLOUDTRAIL_ALARMS.length)
    expect(alarms).toHaveLength(CIS_CLOUDTRAIL_ALARMS.length)
    expect(CIS_CLOUDTRAIL_ALARMS).toHaveLength(14)

    const rootFilter = filters.find(([, f]) => f.Properties.FilterName === 'my-app-production-root-account-usage')!
    expect(rootFilter[1].Properties.FilterPattern).toBe(ROOT_USAGE_FILTER_PATTERN)

    for (const [, alarm] of alarms) {
      expect(alarm.Properties.Namespace).toBe('LogMetrics')
      expect(alarm.Properties.Statistic).toBe('Sum')
      expect(alarm.Properties.Period).toBe(300)
      expect(alarm.Properties.EvaluationPeriods).toBe(1)
      expect(alarm.Properties.Threshold).toBe(1)
      expect(alarm.Properties.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold')
      expect(alarm.Properties.TreatMissingData).toBe('notBreaching')
      expect(alarm.Properties.AlarmActions).toEqual([{ Ref: topicId }])
    }

    // 8. Outputs
    expect(template.Outputs.CloudTrailArn).toBeDefined()
    expect(template.Outputs.CloudTrailBucket).toBeDefined()
    expect(template.Outputs.CloudTrailLogGroup).toBeDefined()
    expect(template.Outputs.CloudTrailKmsKeyArn).toBeDefined()
    expect(template.Outputs.SecurityAlarmTopicArn).toBeDefined()
  })

  it('supports shorthand true, custom retention (HIPAA 6-year 2192d), existing KMS key ARN, and existing SNS topic ARN', () => {
    const customKms = 'arn:aws:kms:us-east-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab'
    const customTopic = 'arn:aws:sns:us-east-1:111122223333:existing-security-alerts'

    const shorthand = generate(withCloudTrail(true)).template
    expect(resourcesOf(shorthand, 'AWS::CloudTrail::Trail')).toHaveLength(1)
    expect(resourcesOf(shorthand, 'AWS::CloudWatch::Alarm')).toHaveLength(14)

    const custom = generate(withCloudTrail({
      enabled: true,
      logRetentionDays: 2192,
      kmsKeyArn: customKms,
      alarmTopicArn: customTopic,
    })).template

    expect(findCycle(custom)).toBeNull()
    expect(resourcesOf(custom, 'AWS::KMS::Key')).toHaveLength(0)
    expect(resourcesOf(custom, 'AWS::SNS::Topic')).toHaveLength(0)
    expect(resourcesOf(custom, 'AWS::CloudTrail::Trail')[0]![1].Properties.KMSKeyId).toBe(customKms)
    expect(resourcesOf(custom, 'AWS::Logs::LogGroup')[0]![1].Properties.RetentionInDays).toBe(2192)
    for (const [, alarm] of resourcesOf(custom, 'AWS::CloudWatch::Alarm'))
      expect(alarm.Properties.AlarmActions).toEqual([customTopic])
  })

  it('rejects invalid CloudWatch log retention periods and malformed KMS key ARNs', () => {
    expect(() => generate(withCloudTrail({ enabled: true, logRetentionDays: 366 }))).toThrow('logRetentionDays')
    expect(() => generate(withCloudTrail({ enabled: true, kmsKeyArn: 'alias/my-key' }))).toThrow('kmsKeyArn')
  })

  it('deep-merges environment security overrides without dropping base cloudtrail, and lets an environment turn it off', () => {
    const base = withCloudTrail({ enabled: true, logRetentionDays: 365 })
    base.environments.production = {
      type: 'production',
      infrastructure: { security: { waf: { enabled: false } } },
    }
    base.environments.staging = {
      type: 'staging',
      infrastructure: { security: { cloudtrail: false } },
    }

    const prod = JSON.parse(new InfrastructureGenerator({ config: base, environment: 'production' }).generate().toJSON())
    expect(resourcesOf(prod, 'AWS::CloudTrail::Trail')).toHaveLength(1)

    const staging = JSON.parse(new InfrastructureGenerator({ config: base, environment: 'staging' }).generate().toJSON())
    expect(resourcesOf(staging, 'AWS::CloudTrail::Trail')).toHaveLength(0)
  })
})
