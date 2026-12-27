/**
 * AWS GuardDuty threat detection and EventBridge finding alerts
 * (stacksjs/stacks#3620).
 *
 * Emits an enabled AWS::GuardDuty::Detector with S3, EBS malware, RDS login,
 * and Lambda network protection features, plus an EventBridge rule routing
 * findings at or above the configured severity threshold to a KMS-encrypted
 * SNS alert topic (reusing the stack's security alarms topic when CloudTrail
 * or another security module creates one).
 */
import type { CloudFormationResource } from '@ts-cloud/aws-types'
import type { EnvironmentType, GuardDutyStackConfig } from '../types'
import { generateLogicalId } from '../resource-naming'
import { KMS_KEY_ARN } from './storage'

export const VALID_GUARDDUTY_PUBLISHING_FREQUENCIES: ReadonlySet<string> = new Set([
  'FIFTEEN_MINUTES',
  'ONE_HOUR',
  'SIX_HOURS',
])

export interface BuildGuardDutyOptions {
  slug: string
  environment: EnvironmentType
  config: GuardDutyStackConfig
  /** Reuse an in-stack or external KMS key reference instead of creating a new key. */
  sharedKmsKeyRef?: string | Record<string, unknown>
  /** Reuse an in-stack or external SNS alert topic reference instead of creating a new topic. */
  sharedAlarmTopicRef?: string | Record<string, unknown>
  /** Logical ID of the shared in-stack SNS alert topic, so an EventBridge TopicPolicy can be attached once. */
  sharedAlarmTopicId?: string
  /** True when another module already attached the EventBridge SNS TopicPolicy for `sharedAlarmTopicId`. */
  topicPolicyAlreadyCreated?: boolean
  /** Grant AWS Config (`config.amazonaws.com`) KMS access if this module creates a KMS key shared with AWS Config. */
  allowAwsConfigKms?: boolean
  /** Additional email addresses from sibling security modules subscribed to a topic created here. */
  extraAlarmEmails?: string[]
}

export interface BuiltGuardDutyStack {
  resources: Record<string, CloudFormationResource>
  logicalIds: {
    detector: string
    findingsRule: string
    kmsKey?: string
    kmsAlias?: string
    alarmTopic?: string
    alarmTopicPolicy?: string
  }
  /** CloudFormation reference or ARN for the KMS key used/created by GuardDuty, if any. */
  kmsKeyRef?: string | Record<string, unknown>
  /** CloudFormation reference or ARN for the SNS alert topic targeted by findings. */
  alarmTopicRef: string | Record<string, unknown>
  outputs: Record<string, { Value: unknown, Description: string }>
}

/**
 * Build a least-privilege SNS TopicPolicy allowing EventBridge rules in the
 * same account and region to publish security findings to an in-stack topic.
 */
export function buildEventBridgeAlertTopicPolicy(
  slug: string,
  environment: EnvironmentType,
  topicLogicalId: string,
): { logicalId: string, resource: CloudFormationResource } {
  const logicalId = generateLogicalId(`${slug}-${environment}-security-alarms-topic-policy`)
  return {
    logicalId,
    resource: {
      Type: 'AWS::SNS::TopicPolicy',
      Properties: {
        Topics: [{ Ref: topicLogicalId }],
        PolicyDocument: {
          Version: '2012-10-17',
          Statement: [
            {
              Sid: 'AllowEventBridgePublishSecurityFindings',
              Effect: 'Allow',
              Principal: { Service: 'events.amazonaws.com' },
              Action: 'sns:Publish',
              Resource: { Ref: topicLogicalId },
              Condition: {
                ArnLike: {
                  'aws:SourceArn': { 'Fn::Sub': 'arn:${AWS::Partition}:events:${AWS::Region}:${AWS::AccountId}:rule/*' },
                },
                StringEquals: {
                  'aws:SourceAccount': { Ref: 'AWS::AccountId' },
                },
              },
            },
          ],
        },
      },
    },
  }
}

/**
 * Build a rotating, retained KMS key + alias for standalone security alerts
 * and/or AWS Config delivery encryption.
 */
export function buildSecurityAlertsKmsKey(options: {
  slug: string
  environment: EnvironmentType
  nameSuffix: string
  description: string
  retain: boolean
  allowEventBridgeKms: boolean
  allowAwsConfigKms: boolean
}): {
  kmsKeyId: string
  kmsAliasId: string
  kmsKeyRef: Record<string, unknown>
  resources: Record<string, CloudFormationResource>
} {
  const { slug, environment, nameSuffix, description, retain, allowEventBridgeKms, allowAwsConfigKms } = options
  const kmsKeyId = generateLogicalId(`${slug}-${environment}-${nameSuffix}-kms`)
  const kmsAliasId = generateLogicalId(`${slug}-${environment}-${nameSuffix}-kms-alias`)
  const retentionPolicy = retain
    ? { DeletionPolicy: 'Retain' as const, UpdateReplacePolicy: 'Retain' as const }
    : {}

  const keyStatements: Array<Record<string, unknown>> = [
    {
      Sid: 'EnableRootPermissions',
      Effect: 'Allow',
      Principal: { AWS: { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:root' } },
      Action: 'kms:*',
      Resource: '*',
    },
  ]

  if (allowEventBridgeKms) {
    keyStatements.push({
      Sid: 'AllowEventBridgePublishToSns',
      Effect: 'Allow',
      Principal: { Service: 'events.amazonaws.com' },
      Action: ['kms:Decrypt', 'kms:GenerateDataKey*'],
      Resource: '*',
    })
  }

  if (allowAwsConfigKms) {
    keyStatements.push({
      Sid: 'AllowAwsConfigUseKey',
      Effect: 'Allow',
      Principal: { Service: 'config.amazonaws.com' },
      Action: ['kms:Decrypt', 'kms:GenerateDataKey*', 'kms:DescribeKey'],
      Resource: '*',
      Condition: {
        StringEquals: {
          'aws:SourceAccount': { Ref: 'AWS::AccountId' },
        },
      },
    })
  }

  const resources: Record<string, CloudFormationResource> = {
    [kmsKeyId]: {
      Type: 'AWS::KMS::Key',
      ...retentionPolicy,
      Properties: {
        Description: description,
        Enabled: true,
        EnableKeyRotation: true,
        KeySpec: 'SYMMETRIC_DEFAULT',
        KeyUsage: 'ENCRYPT_DECRYPT',
        KeyPolicy: {
          Version: '2012-10-17',
          Statement: keyStatements,
        },
      },
    },
    [kmsAliasId]: {
      Type: 'AWS::KMS::Alias',
      Properties: {
        AliasName: `alias/${slug}-${environment}-${nameSuffix}`,
        TargetKeyId: { Ref: kmsKeyId },
      },
    },
  }

  return {
    kmsKeyId,
    kmsAliasId,
    kmsKeyRef: { 'Fn::GetAtt': [kmsKeyId, 'Arn'] },
    resources,
  }
}

/**
 * Build a KMS-encrypted SNS alert topic with deduplicated email subscriptions.
 */
export function buildSecurityAlertTopic(options: {
  slug: string
  environment: EnvironmentType
  kmsKeyRef: string | Record<string, unknown>
  emails: string[]
}): {
  topicId: string
  resources: Record<string, CloudFormationResource>
} {
  const { slug, environment, kmsKeyRef, emails } = options
  const topicId = generateLogicalId(`${slug}-${environment}-security-alarms-topic`)
  const resources: Record<string, CloudFormationResource> = {
    [topicId]: {
      Type: 'AWS::SNS::Topic',
      Properties: {
        TopicName: `${slug}-${environment}-security-alarms`,
        DisplayName: `${slug} (${environment}) Security Alarms`,
        KmsMasterKeyId: kmsKeyRef,
      },
    },
  }

  const uniqueEmails = [...new Set(emails.map(email => email.trim()).filter(Boolean))]
  for (const [index, email] of uniqueEmails.entries()) {
    const subId = generateLogicalId(`${slug}-${environment}-security-alarm-email-${index + 1}`)
    resources[subId] = {
      Type: 'AWS::SNS::Subscription',
      Properties: {
        TopicArn: { Ref: topicId },
        Protocol: 'email',
        Endpoint: email,
      },
    }
  }

  return { topicId, resources }
}

/**
 * Build CloudFormation resources for GuardDuty threat detection and finding
 * alert routing via EventBridge to SNS.
 */
export function buildGuardDutyStack(options: BuildGuardDutyOptions): BuiltGuardDutyStack {
  const { slug, environment, config } = options
  const frequency = config.findingPublishingFrequency ?? 'FIFTEEN_MINUTES'
  const minSeverity = config.minSeverity ?? 4
  const retain = config.retain !== false

  if (!VALID_GUARDDUTY_PUBLISHING_FREQUENCIES.has(frequency)) {
    throw new Error(
      `infrastructure.security.guardDuty.findingPublishingFrequency must be FIFTEEN_MINUTES, ONE_HOUR, or SIX_HOURS, got ${JSON.stringify(frequency)}.`,
    )
  }

  if (typeof minSeverity !== 'number' || !Number.isFinite(minSeverity) || minSeverity < 0 || minSeverity > 10) {
    throw new Error(
      `infrastructure.security.guardDuty.minSeverity must be a number between 0 and 10, got ${JSON.stringify(minSeverity)}.`,
    )
  }

  if (config.kmsKeyArn !== undefined && !KMS_KEY_ARN.test(config.kmsKeyArn)) {
    throw new Error(
      `infrastructure.security.guardDuty.kmsKeyArn must be a KMS key ARN (arn:aws:kms:<region>:<account>:key/<id>), got ${JSON.stringify(config.kmsKeyArn)}.`,
    )
  }

  const resources: Record<string, CloudFormationResource> = {}
  const outputs: Record<string, { Value: unknown, Description: string }> = {}

  const featureCfg = config.features ?? {}
  const features: Array<{ Name: string, Status: 'ENABLED' | 'DISABLED' }> = [
    { Name: 'S3_DATA_EVENTS', Status: featureCfg.s3DataEvents !== false ? 'ENABLED' : 'DISABLED' },
    { Name: 'EBS_MALWARE_PROTECTION', Status: featureCfg.ebsMalwareProtection !== false ? 'ENABLED' : 'DISABLED' },
    { Name: 'RDS_LOGIN_EVENTS', Status: featureCfg.rdsLoginEvents !== false ? 'ENABLED' : 'DISABLED' },
    { Name: 'LAMBDA_NETWORK_LOGS', Status: featureCfg.lambdaNetworkLogs !== false ? 'ENABLED' : 'DISABLED' },
  ]
  if (featureCfg.eksAuditLogs !== undefined) {
    features.push({ Name: 'EKS_AUDIT_LOGS', Status: featureCfg.eksAuditLogs ? 'ENABLED' : 'DISABLED' })
  }

  const detectorId = generateLogicalId(`${slug}-${environment}-guardduty-detector`)
  resources[detectorId] = {
    Type: 'AWS::GuardDuty::Detector',
    Properties: {
      Enable: true,
      FindingPublishingFrequency: frequency,
      Features: features,
    },
  }

  let kmsKeyId: string | undefined
  let kmsAliasId: string | undefined
  let kmsKeyRef: string | Record<string, unknown> | undefined = config.kmsKeyArn ?? options.sharedKmsKeyRef
  let alarmTopicId: string | undefined
  let alarmTopicPolicyId: string | undefined
  let alarmTopicRef: string | Record<string, unknown>

  if (config.alarmTopicArn) {
    alarmTopicRef = config.alarmTopicArn
  }
  else if (options.sharedAlarmTopicRef) {
    alarmTopicRef = options.sharedAlarmTopicRef
    if (options.sharedAlarmTopicId && !options.topicPolicyAlreadyCreated) {
      const policy = buildEventBridgeAlertTopicPolicy(slug, environment, options.sharedAlarmTopicId)
      alarmTopicPolicyId = policy.logicalId
      resources[policy.logicalId] = policy.resource
    }
  }
  else {
    if (!kmsKeyRef) {
      const kms = buildSecurityAlertsKmsKey({
        slug,
        environment,
        nameSuffix: 'security-alerts',
        description: `Security alert encryption key for ${slug} (${environment})`,
        retain,
        allowEventBridgeKms: true,
        allowAwsConfigKms: options.allowAwsConfigKms === true,
      })
      kmsKeyId = kms.kmsKeyId
      kmsAliasId = kms.kmsAliasId
      kmsKeyRef = kms.kmsKeyRef
      Object.assign(resources, kms.resources)
    }

    const topic = buildSecurityAlertTopic({
      slug,
      environment,
      kmsKeyRef,
      emails: [...(config.alarmEmails ?? []), ...(options.extraAlarmEmails ?? [])],
    })
    alarmTopicId = topic.topicId
    alarmTopicRef = { Ref: topic.topicId }
    Object.assign(resources, topic.resources)

    const policy = buildEventBridgeAlertTopicPolicy(slug, environment, topic.topicId)
    alarmTopicPolicyId = policy.logicalId
    resources[policy.logicalId] = policy.resource

    outputs.SecurityAlarmTopicArn = {
      Value: { Ref: topic.topicId },
      Description: 'SNS topic receiving security alerts',
    }
  }

  const findingsRuleId = generateLogicalId(`${slug}-${environment}-guardduty-findings-rule`)
  const eventPattern: Record<string, unknown> = {
    source: ['aws.guardduty'],
    'detail-type': ['GuardDuty Finding'],
  }
  if (minSeverity > 0) {
    eventPattern.detail = {
      severity: [{ numeric: ['>=', minSeverity] }],
    }
  }

  resources[findingsRuleId] = {
    Type: 'AWS::Events::Rule',
    Properties: {
      Name: `${slug}-${environment}-guardduty-findings`,
      Description: `Routes GuardDuty findings (severity >= ${minSeverity}) to security alerts.`,
      State: 'ENABLED',
      EventPattern: eventPattern,
      Targets: [
        {
          Id: 'GuardDutyFindingsToSns',
          Arn: alarmTopicRef,
        },
      ],
    },
  }

  outputs.GuardDutyDetectorId = {
    Value: { Ref: detectorId },
    Description: 'GuardDuty detector ID',
  }
  outputs.GuardDutyFindingsRuleArn = {
    Value: { 'Fn::GetAtt': [findingsRuleId, 'Arn'] },
    Description: 'EventBridge rule routing GuardDuty findings to alerts',
  }

  return {
    resources,
    logicalIds: {
      detector: detectorId,
      findingsRule: findingsRuleId,
      kmsKey: kmsKeyId,
      kmsAlias: kmsAliasId,
      alarmTopic: alarmTopicId,
      alarmTopicPolicy: alarmTopicPolicyId,
    },
    kmsKeyRef,
    alarmTopicRef,
    outputs,
  }
}
