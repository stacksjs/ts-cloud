/**
 * GuardDuty detector, AWS Config recorder and delivery channel, and finding
 * alert routing (stacksjs/stacks#3620).
 */
import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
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

const withSecurity = (security: Record<string, unknown>): CloudConfig => ({
  ...baseApp,
  infrastructure: {
    ...baseApp.infrastructure,
    security,
  },
}) as CloudConfig

const resourcesOf = (template: any, type: string): Array<[string, any]> =>
  Object.entries(template.Resources).filter(([, r]: [string, any]) => r.Type === type) as Array<[string, any]>

/** Walk every Ref, Fn::GetAtt, Fn::Sub, and DependsOn edge to guarantee an acyclic CloudFormation DAG. */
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

describe('GuardDuty and AWS Config stack generation (stacksjs/stacks#3620)', () => {
  it('is off by default when security.guardDuty and security.awsConfig are unset or false', () => {
    for (const cfg of [
      baseApp,
      withSecurity({ guardDuty: false, awsConfig: false }),
      withSecurity({ guardDuty: { enabled: false }, awsConfig: { enabled: false } }),
    ]) {
      const { template } = generate(cfg)
      expect(resourcesOf(template, 'AWS::GuardDuty::Detector')).toEqual([])
      expect(resourcesOf(template, 'AWS::Config::ConfigurationRecorder')).toEqual([])
      expect(resourcesOf(template, 'AWS::Config::DeliveryChannel')).toEqual([])
      expect(resourcesOf(template, 'AWS::Events::Rule')).toEqual([])
    }
  })

  it('creates a standalone GuardDuty detector with findings routed to a KMS-encrypted SNS alert topic', () => {
    const { template } = generate(withSecurity({
      guardDuty: {
        enabled: true,
        alarmEmails: ['security@example.com', 'security@example.com', 'ops@example.com'],
      },
    }))

    expect(findCycle(template)).toBeNull()

    // 1. GuardDuty Detector
    const detectors = resourcesOf(template, 'AWS::GuardDuty::Detector')
    expect(detectors).toHaveLength(1)
    const [, detector] = detectors[0]!
    expect(detector.Properties.Enable).toBe(true)
    expect(detector.Properties.FindingPublishingFrequency).toBe('FIFTEEN_MINUTES')
    expect(detector.Properties.Features).toEqual([
      { Name: 'S3_DATA_EVENTS', Status: 'ENABLED' },
      { Name: 'EBS_MALWARE_PROTECTION', Status: 'ENABLED' },
      { Name: 'RDS_LOGIN_EVENTS', Status: 'ENABLED' },
      { Name: 'LAMBDA_NETWORK_LOGS', Status: 'ENABLED' },
    ])

    // 2. KMS key (rotating, retained, grants EventBridge publish rights)
    const kmsKeys = resourcesOf(template, 'AWS::KMS::Key')
    expect(kmsKeys).toHaveLength(1)
    const [kmsId, kmsKey] = kmsKeys[0]!
    expect(kmsKey.DeletionPolicy).toBe('Retain')
    expect(kmsKey.UpdateReplacePolicy).toBe('Retain')
    expect(kmsKey.Properties.EnableKeyRotation).toBe(true)
    const kmsSids = kmsKey.Properties.KeyPolicy.Statement.map((s: any) => s.Sid)
    expect(kmsSids).toContain('EnableRootPermissions')
    expect(kmsSids).toContain('AllowEventBridgePublishToSns')

    // 3. KMS-encrypted SNS alert topic + EventBridge TopicPolicy + deduplicated emails
    const topics = resourcesOf(template, 'AWS::SNS::Topic')
    expect(topics).toHaveLength(1)
    const [topicId, topic] = topics[0]!
    expect(topic.Properties.TopicName).toBe('my-app-production-security-alarms')
    expect(topic.Properties.KmsMasterKeyId).toEqual({ 'Fn::GetAtt': [kmsId, 'Arn'] })

    const topicPolicies = resourcesOf(template, 'AWS::SNS::TopicPolicy')
    expect(topicPolicies).toHaveLength(1)
    const [, topicPolicy] = topicPolicies[0]!
    expect(topicPolicy.Properties.Topics).toEqual([{ Ref: topicId }])
    const publishStmt = topicPolicy.Properties.PolicyDocument.Statement.find(
      (s: any) => s.Principal?.Service === 'events.amazonaws.com',
    )
    expect(publishStmt).toBeDefined()
    expect(publishStmt.Action).toBe('sns:Publish')

    const subs = resourcesOf(template, 'AWS::SNS::Subscription')
    expect(subs.map(([, s]) => s.Properties.Endpoint)).toEqual(['security@example.com', 'ops@example.com'])

    // 4. EventBridge rule routing GuardDuty findings (severity >= 4) to the alert topic
    const rules = resourcesOf(template, 'AWS::Events::Rule')
    expect(rules).toHaveLength(1)
    const [, rule] = rules[0]!
    expect(rule.Properties.State).toBe('ENABLED')
    expect(rule.Properties.EventPattern).toEqual({
      source: ['aws.guardduty'],
      'detail-type': ['GuardDuty Finding'],
      detail: {
        severity: [{ numeric: ['>=', 4] }],
      },
    })
    expect(rule.Properties.Targets).toEqual([
      { Id: 'GuardDutyFindingsToSns', Arn: { Ref: topicId } },
    ])

    // 5. Outputs
    expect(template.Outputs.GuardDutyDetectorId).toBeDefined()
    expect(template.Outputs.SecurityAlarmTopicArn).toBeDefined()
  })

  it('creates a standalone AWS Config recorder, hardened delivery channel, and non-compliant finding alert rule', () => {
    const { template } = generate(withSecurity({
      awsConfig: {
        enabled: true,
        deliveryFrequency: 'Six_Hours',
        alarmEmails: ['compliance@example.com'],
      },
    }))

    expect(findCycle(template)).toBeNull()

    // 1. ConfigurationRecorder
    const recorders = resourcesOf(template, 'AWS::Config::ConfigurationRecorder')
    expect(recorders).toHaveLength(1)
    const [recorderId, recorder] = recorders[0]!
    expect(recorder.Properties.Name).toBe('my-app-production-config-recorder')
    expect(recorder.Properties.RecordingGroup).toEqual({
      AllSupported: true,
      IncludeGlobalResourceTypes: true,
    })
    expect(recorder.Properties.RecordingMode).toEqual({
      RecordingFrequency: 'CONTINUOUS',
    })

    const roleId = recorder.Properties.RoleARN['Fn::GetAtt'][0] as string
    const role = template.Resources[roleId]
    expect(role.Type).toBe('AWS::IAM::Role')
    expect(role.Properties.ManagedPolicyArns).toEqual([
      { 'Fn::Sub': 'arn:${AWS::Partition}:iam::aws:policy/service-role/AWS_ConfigRole' },
    ])

    // 2. DeliveryChannel
    const channels = resourcesOf(template, 'AWS::Config::DeliveryChannel')
    expect(channels).toHaveLength(1)
    const [, channel] = channels[0]!
    expect(channel.Properties.Name).toBe('my-app-production-config-delivery')
    expect(channel.Properties.ConfigSnapshotDeliveryProperties).toEqual({
      DeliveryFrequency: 'Six_Hours',
    })
    expect(channel.Properties.S3KmsKeyArn).toEqual({ 'Fn::GetAtt': [expect.any(String), 'Arn'] })
    const configBucketId = channel.Properties.S3BucketName.Ref as string
    const kmsId = channel.Properties.S3KmsKeyArn['Fn::GetAtt'][0] as string
    expect(channel.DependsOn).toContain(recorderId)
    expect(channel.DependsOn).toContain(`${configBucketId}Policy`)

    // 3. Config S3 bucket: KMS-encrypted, versioned, access-logged, retained, public-blocked, TLS-only + Config policy
    const configBucket = template.Resources[configBucketId]
    expect(configBucket.Properties.BucketName).toBe('my-app-production-aws-config-logs')
    expect(configBucket.DeletionPolicy).toBe('Retain')
    expect(configBucket.UpdateReplacePolicy).toBe('Retain')
    expect(configBucket.Properties.VersioningConfiguration).toEqual({ Status: 'Enabled' })
    expect(configBucket.Properties.PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    })
    expect(configBucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration).toEqual([
      {
        ServerSideEncryptionByDefault: {
          SSEAlgorithm: 'aws:kms',
          KMSMasterKeyID: { 'Fn::GetAtt': [kmsId, 'Arn'] },
        },
        BucketKeyEnabled: true,
      },
    ])

    const configBucketPolicy = template.Resources[`${configBucketId}Policy`]
    expect(configBucketPolicy.DeletionPolicy).toBe('Retain')
    expect(configBucketPolicy.UpdateReplacePolicy).toBe('Retain')
    expect(configBucketPolicy.Properties.PolicyDocument.Statement.map((s: any) => s.Sid)).toEqual([
      'AWSConfigBucketPermissionsCheck',
      'AWSConfigBucketExistenceCheck',
      'AWSConfigBucketDelivery',
      'DenyInsecureTransport',
    ])

    // 4. Access-logs bucket: SSE-S3 (AES256), versioned, retained, public-blocked, TLS-only
    const accessLogsBucketId = configBucket.Properties.LoggingConfiguration.DestinationBucketName.Ref as string
    const accessLogsBucket = template.Resources[accessLogsBucketId]
    expect(accessLogsBucket.Properties.BucketName).toBe('my-app-production-aws-config-access-logs')
    expect(accessLogsBucket.DeletionPolicy).toBe('Retain')
    expect(accessLogsBucket.UpdateReplacePolicy).toBe('Retain')
    expect(accessLogsBucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration).toEqual([
      { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
    ])
    const accessLogsPolicy = template.Resources[`${accessLogsBucketId}Policy`]
    expect(accessLogsPolicy.Properties.PolicyDocument.Statement.map((s: any) => s.Sid)).toEqual([
      'AllowS3ServerAccessLogs',
      'DenyInsecureTransport',
    ])

    // 5. KMS Key grants AWS Config and EventBridge access
    const kmsKey = template.Resources[kmsId]
    expect(kmsKey.Properties.EnableKeyRotation).toBe(true)
    const kmsSids = kmsKey.Properties.KeyPolicy.Statement.map((s: any) => s.Sid)
    expect(kmsSids).toContain('AllowAwsConfigUseKey')
    expect(kmsSids).toContain('AllowEventBridgePublishToSns')

    // 6. EventBridge rule routing NON_COMPLIANT Config findings to the KMS-encrypted SNS alert topic
    const topics = resourcesOf(template, 'AWS::SNS::Topic')
    expect(topics).toHaveLength(1)
    const [topicId] = topics[0]!
    const rules = resourcesOf(template, 'AWS::Events::Rule')
    expect(rules).toHaveLength(1)
    const [, rule] = rules[0]!
    expect(rule.Properties.State).toBe('ENABLED')
    expect(rule.Properties.EventPattern).toEqual({
      source: ['aws.config'],
      'detail-type': ['Config Rules Compliance Change'],
      detail: {
        messageType: ['ComplianceChangeNotification'],
        newEvaluationResult: {
          complianceType: ['NON_COMPLIANT'],
        },
      },
    })
    expect(rule.Properties.Targets).toEqual([
      { Id: 'AwsConfigFindingsToSns', Arn: { Ref: topicId } },
    ])

    // 7. Outputs
    expect(template.Outputs.AwsConfigRecorderName).toBeDefined()
    expect(template.Outputs.AwsConfigBucket).toBeDefined()
    expect(template.Outputs.SecurityAlarmTopicArn).toBeDefined()
  })

  it('shares one KMS key and one SNS alert topic across CloudTrail, GuardDuty, and AWS Config with no cycles', () => {
    const { template } = generate(withSecurity({
      cloudtrail: { enabled: true, alarmEmails: ['security@example.com'] },
      guardDuty: { enabled: true, alarmEmails: ['ops@example.com'] },
      awsConfig: { enabled: true, alarmEmails: ['security@example.com'] },
    }))

    expect(findCycle(template)).toBeNull()

    // Single shared KMS key + single shared SNS topic + single TopicPolicy
    expect(resourcesOf(template, 'AWS::KMS::Key')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::SNS::Topic')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::SNS::TopicPolicy')).toHaveLength(1)

    const [kmsId, kmsKey] = resourcesOf(template, 'AWS::KMS::Key')[0]!
    const kmsSids = kmsKey.Properties.KeyPolicy.Statement.map((s: any) => s.Sid)
    expect(kmsSids).toContain('AllowCloudTrailEncryptLogs')
    expect(kmsSids).toContain('AllowCloudWatchAlarmsPublishToSns')
    expect(kmsSids).toContain('AllowEventBridgePublishToSns')
    expect(kmsSids).toContain('AllowAwsConfigUseKey')

    const [topicId] = resourcesOf(template, 'AWS::SNS::Topic')[0]!
    const subs = resourcesOf(template, 'AWS::SNS::Subscription')
    expect(subs.map(([, s]) => s.Properties.Endpoint)).toEqual(['security@example.com', 'ops@example.com'])

    // All three services wired cleanly
    expect(resourcesOf(template, 'AWS::CloudTrail::Trail')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::CloudWatch::Alarm')).toHaveLength(14)
    expect(resourcesOf(template, 'AWS::GuardDuty::Detector')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::Config::ConfigurationRecorder')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::Config::DeliveryChannel')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::Events::Rule')).toHaveLength(2)

    // DeliveryChannel uses the shared KMS key, and both EventBridge rules target the shared SNS topic
    const [, channel] = resourcesOf(template, 'AWS::Config::DeliveryChannel')[0]!
    expect(channel.Properties.S3KmsKeyArn).toEqual({ 'Fn::GetAtt': [kmsId, 'Arn'] })
    for (const [, rule] of resourcesOf(template, 'AWS::Events::Rule')) {
      expect(rule.Properties.Targets[0].Arn).toEqual({ Ref: topicId })
    }
  })

  it('supports shorthand true, custom severity, existing KMS key ARN, and existing SNS topic ARN', () => {
    const customKms = 'arn:aws:kms:us-east-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab'
    const customTopic = 'arn:aws:sns:us-east-1:111122223333:existing-security-alerts'

    const shorthand = generate(withSecurity({ guardDuty: true, awsConfig: true })).template
    expect(findCycle(shorthand)).toBeNull()
    expect(resourcesOf(shorthand, 'AWS::GuardDuty::Detector')).toHaveLength(1)
    expect(resourcesOf(shorthand, 'AWS::Config::ConfigurationRecorder')).toHaveLength(1)
    expect(resourcesOf(shorthand, 'AWS::Config::DeliveryChannel')).toHaveLength(1)
    expect(resourcesOf(shorthand, 'AWS::KMS::Key')).toHaveLength(1)
    expect(resourcesOf(shorthand, 'AWS::SNS::Topic')).toHaveLength(1)

    const custom = generate(withSecurity({
      guardDuty: {
        enabled: true,
        findingPublishingFrequency: 'ONE_HOUR',
        minSeverity: 7,
        alarmTopicArn: customTopic,
        features: { ebsMalwareProtection: false },
      },
      awsConfig: {
        enabled: true,
        kmsKeyArn: customKms,
        alarmTopicArn: customTopic,
        s3KeyPrefix: 'org-config',
      },
    })).template

    expect(findCycle(custom)).toBeNull()
    expect(resourcesOf(custom, 'AWS::KMS::Key')).toHaveLength(0)
    expect(resourcesOf(custom, 'AWS::SNS::Topic')).toHaveLength(0)

    const [, detector] = resourcesOf(custom, 'AWS::GuardDuty::Detector')[0]!
    expect(detector.Properties.FindingPublishingFrequency).toBe('ONE_HOUR')
    expect(detector.Properties.Features).toContainEqual({ Name: 'EBS_MALWARE_PROTECTION', Status: 'DISABLED' })

    const gdRule = resourcesOf(custom, 'AWS::Events::Rule').find(([, r]) => r.Properties.EventPattern.source[0] === 'aws.guardduty')![1]
    expect(gdRule.Properties.EventPattern.detail.severity).toEqual([{ numeric: ['>=', 7] }])
    expect(gdRule.Properties.Targets[0].Arn).toBe(customTopic)

    const [, channel] = resourcesOf(custom, 'AWS::Config::DeliveryChannel')[0]!
    expect(channel.Properties.S3KmsKeyArn).toBe(customKms)
    expect(channel.Properties.S3KeyPrefix).toBe('org-config')
  })

  it('rejects invalid GuardDuty and AWS Config options', () => {
    expect(() => generate(withSecurity({ guardDuty: { enabled: true, findingPublishingFrequency: 'FIVE_MINUTES' } }))).toThrow('findingPublishingFrequency')
    expect(() => generate(withSecurity({ guardDuty: { enabled: true, minSeverity: 11 } }))).toThrow('minSeverity')
    expect(() => generate(withSecurity({ guardDuty: { enabled: true, kmsKeyArn: 'alias/bad' } }))).toThrow('kmsKeyArn')
    expect(() => generate(withSecurity({ awsConfig: { enabled: true, recordingFrequency: 'HOURLY' } }))).toThrow('recordingFrequency')
    expect(() => generate(withSecurity({ awsConfig: { enabled: true, deliveryFrequency: 'Two_Hours' } }))).toThrow('deliveryFrequency')
    expect(() => generate(withSecurity({ awsConfig: { enabled: true, kmsKeyArn: 'alias/bad' } }))).toThrow('kmsKeyArn')
  })

  it('deep-merges environment security overrides and lets an environment turn GuardDuty or AWS Config off', () => {
    const base = withSecurity({ guardDuty: true, awsConfig: true })
    base.environments.production = {
      type: 'production',
      infrastructure: { security: { waf: { enabled: false } } },
    }
    base.environments.staging = {
      type: 'staging',
      infrastructure: { security: { guardDuty: false, awsConfig: false } },
    }

    const prod = JSON.parse(new InfrastructureGenerator({ config: base, environment: 'production' }).generate().toJSON())
    expect(resourcesOf(prod, 'AWS::GuardDuty::Detector')).toHaveLength(1)
    expect(resourcesOf(prod, 'AWS::Config::ConfigurationRecorder')).toHaveLength(1)

    const staging = JSON.parse(new InfrastructureGenerator({ config: base, environment: 'staging' }).generate().toJSON())
    expect(resourcesOf(staging, 'AWS::GuardDuty::Detector')).toHaveLength(0)
    expect(resourcesOf(staging, 'AWS::Config::ConfigurationRecorder')).toHaveLength(0)
    expect(resourcesOf(staging, 'AWS::Config::DeliveryChannel')).toHaveLength(0)
  })

  it('omits severity filter when minSeverity is 0 and creates a topic encrypted with CloudTrail KMS when cisAlarms is false', () => {
    const { template } = generate(withSecurity({
      cloudtrail: { enabled: true, cisAlarms: false },
      guardDuty: { enabled: true, minSeverity: 0, alarmEmails: ['soc@example.com'] },
      awsConfig: { enabled: true },
    }))

    expect(findCycle(template)).toBeNull()
    expect(resourcesOf(template, 'AWS::KMS::Key')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::SNS::Topic')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::SNS::TopicPolicy')).toHaveLength(1)

    const gdRule = resourcesOf(template, 'AWS::Events::Rule').find(([, r]) => r.Properties.EventPattern.source[0] === 'aws.guardduty')![1]
    expect(gdRule.Properties.EventPattern).toEqual({
      source: ['aws.guardduty'],
      'detail-type': ['GuardDuty Finding'],
    })
  })
})
