/**
 * AWS Config recorder, hardened delivery channel, and non-compliant finding
 * alerts (stacksjs/stacks#3620).
 *
 * Emits an AWS::Config::ConfigurationRecorder capturing all supported and
 * global resources continuously, a least-privilege IAM role, a retained and
 * KMS-encrypted delivery S3 bucket with SSE-S3 server access logging, an
 * AWS::Config::DeliveryChannel, and an EventBridge rule routing NON_COMPLIANT
 * Config findings to a KMS-encrypted SNS alert topic.
 */
import type { CloudFormationResource } from '@ts-cloud/aws-types'
import type { AwsConfigStackConfig, EnvironmentType } from '../types'
import { generateLogicalId } from '../resource-naming'
import {
  buildEventBridgeAlertTopicPolicy,
  buildSecurityAlertsKmsKey,
  buildSecurityAlertTopic,
} from './guardduty'
import { KMS_KEY_ARN } from './storage'

export const VALID_CONFIG_RECORDING_FREQUENCIES: ReadonlySet<string> = new Set([
  'CONTINUOUS',
  'DAILY',
])

export const VALID_CONFIG_DELIVERY_FREQUENCIES: ReadonlySet<string> = new Set([
  'One_Hour',
  'Three_Hours',
  'Six_Hours',
  'Twelve_Hours',
  'TwentyFour_Hours',
])

const PUBLIC_ACCESS_BLOCK_ALL = {
  BlockPublicAcls: true,
  BlockPublicPolicy: true,
  IgnorePublicAcls: true,
  RestrictPublicBuckets: true,
} as const

export interface BuildAwsConfigOptions {
  slug: string
  environment: EnvironmentType
  config: AwsConfigStackConfig
  /** Reuse an in-stack or external KMS key reference instead of creating a new key. */
  sharedKmsKeyRef?: string | Record<string, unknown>
  /** Reuse an in-stack or external SNS alert topic reference instead of creating a new topic. */
  sharedAlarmTopicRef?: string | Record<string, unknown>
  /** Logical ID of the shared in-stack SNS alert topic, so an EventBridge TopicPolicy can be attached once. */
  sharedAlarmTopicId?: string
  /** True when another module already attached the EventBridge SNS TopicPolicy for `sharedAlarmTopicId`. */
  topicPolicyAlreadyCreated?: boolean
}

export interface BuiltAwsConfigStack {
  resources: Record<string, CloudFormationResource>
  logicalIds: {
    kmsKey?: string
    kmsAlias?: string
    accessLogsBucket: string
    accessLogsBucketPolicy: string
    configBucket: string
    configBucketPolicy: string
    recorderRole: string
    recorder: string
    deliveryChannel: string
    findingsRule: string
    alarmTopic?: string
    alarmTopicPolicy?: string
  }
  kmsKeyRef: string | Record<string, unknown>
  alarmTopicRef: string | Record<string, unknown>
  outputs: Record<string, { Value: unknown, Description: string }>
}

/**
 * Build CloudFormation resources for AWS Config recording, hardened S3
 * delivery, and EventBridge routing of NON_COMPLIANT evaluations to SNS.
 */
export function buildAwsConfigStack(options: BuildAwsConfigOptions): BuiltAwsConfigStack {
  const { slug, environment, config } = options
  const recorderName = config.recorderName || `${slug}-${environment}-config-recorder`
  const deliveryChannelName = config.deliveryChannelName || `${slug}-${environment}-config-delivery`
  const configBucketName = config.bucketName || `${slug}-${environment}-aws-config-logs`
  const accessLogsBucketName = config.accessLogsBucketName || `${slug}-${environment}-aws-config-access-logs`
  const s3KeyPrefix = config.s3KeyPrefix?.replace(/^\/+|\/+$/g, '') || undefined
  const allSupported = config.allSupported !== false
  const includeGlobalResourceTypes = config.includeGlobalResourceTypes !== false
  const recordingFrequency = config.recordingFrequency ?? 'CONTINUOUS'
  const deliveryFrequency = config.deliveryFrequency ?? 'TwentyFour_Hours'
  const retain = config.retain !== false

  if (!VALID_CONFIG_RECORDING_FREQUENCIES.has(recordingFrequency)) {
    throw new Error(
      `infrastructure.security.awsConfig.recordingFrequency must be CONTINUOUS or DAILY, got ${JSON.stringify(recordingFrequency)}.`,
    )
  }

  if (!VALID_CONFIG_DELIVERY_FREQUENCIES.has(deliveryFrequency)) {
    throw new Error(
      `infrastructure.security.awsConfig.deliveryFrequency must be One_Hour, Three_Hours, Six_Hours, Twelve_Hours, or TwentyFour_Hours, got ${JSON.stringify(deliveryFrequency)}.`,
    )
  }

  if (config.kmsKeyArn !== undefined && !KMS_KEY_ARN.test(config.kmsKeyArn)) {
    throw new Error(
      `infrastructure.security.awsConfig.kmsKeyArn must be a KMS key ARN (arn:aws:kms:<region>:<account>:key/<id>), got ${JSON.stringify(config.kmsKeyArn)}.`,
    )
  }

  const resources: Record<string, CloudFormationResource> = {}
  const outputs: Record<string, { Value: unknown, Description: string }> = {}
  const retentionPolicy = retain
    ? { DeletionPolicy: 'Retain' as const, UpdateReplacePolicy: 'Retain' as const }
    : {}

  // 1. KMS key (reuse provided ARN or shared security key, else create a rotating retained key)
  let kmsKeyId: string | undefined
  let kmsAliasId: string | undefined
  let kmsKeyRef: string | Record<string, unknown>

  if (config.kmsKeyArn) {
    kmsKeyRef = config.kmsKeyArn
  }
  else if (options.sharedKmsKeyRef) {
    kmsKeyRef = options.sharedKmsKeyRef
  }
  else {
    const needsEventBridgeKms = !config.alarmTopicArn && !options.sharedAlarmTopicRef
    const kms = buildSecurityAlertsKmsKey({
      slug,
      environment,
      nameSuffix: 'aws-config',
      description: `AWS Config encryption key for ${slug} (${environment})`,
      retain,
      allowEventBridgeKms: needsEventBridgeKms,
      allowAwsConfigKms: true,
    })
    kmsKeyId = kms.kmsKeyId
    kmsAliasId = kms.kmsAliasId
    kmsKeyRef = kms.kmsKeyRef
    Object.assign(resources, kms.resources)
  }

  // 2. S3 Server Access Logs bucket (MUST stay on SSE-S3; AWS S3 rejects KMS destination buckets)
  const accessLogsBucketId = generateLogicalId(accessLogsBucketName)
  const accessLogsBucketPolicyId = `${accessLogsBucketId}Policy`
  const configBucketId = generateLogicalId(configBucketName)
  const configBucketPolicyId = `${configBucketId}Policy`

  resources[accessLogsBucketId] = {
    Type: 'AWS::S3::Bucket',
    ...retentionPolicy,
    Properties: {
      BucketName: accessLogsBucketName,
      PublicAccessBlockConfiguration: { ...PUBLIC_ACCESS_BLOCK_ALL },
      VersioningConfiguration: { Status: 'Enabled' },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          {
            ServerSideEncryptionByDefault: {
              SSEAlgorithm: 'AES256',
            },
          },
        ],
      },
    },
  }

  resources[accessLogsBucketPolicyId] = {
    Type: 'AWS::S3::BucketPolicy',
    ...retentionPolicy,
    Properties: {
      Bucket: { Ref: accessLogsBucketId },
      PolicyDocument: {
        Version: '2012-10-17',
        Statement: [
          {
            Sid: 'AllowS3ServerAccessLogs',
            Effect: 'Allow',
            Principal: { Service: 'logging.s3.amazonaws.com' },
            Action: 's3:PutObject',
            Resource: {
              'Fn::Join': ['', [{ 'Fn::GetAtt': [accessLogsBucketId, 'Arn'] }, '/aws-config-access-logs/*']],
            },
            Condition: {
              ArnLike: {
                // Static bucket ARN string avoids a CloudFormation cycle between
                // the access-logs policy and the Config bucket that depends on it.
                'aws:SourceArn': { 'Fn::Sub': `arn:\${AWS::Partition}:s3:::${configBucketName}` },
              },
              StringEquals: {
                'aws:SourceAccount': { Ref: 'AWS::AccountId' },
              },
            },
          },
        ],
      },
    },
  }

  // 3. AWS Config delivery S3 bucket: KMS-encrypted, versioned, access-logged, retained
  resources[configBucketId] = {
    Type: 'AWS::S3::Bucket',
    ...retentionPolicy,
    DependsOn: accessLogsBucketPolicyId,
    Properties: {
      BucketName: configBucketName,
      PublicAccessBlockConfiguration: { ...PUBLIC_ACCESS_BLOCK_ALL },
      VersioningConfiguration: { Status: 'Enabled' },
      LoggingConfiguration: {
        DestinationBucketName: { Ref: accessLogsBucketId },
        LogFilePrefix: 'aws-config-access-logs/',
      },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          {
            ServerSideEncryptionByDefault: {
              SSEAlgorithm: 'aws:kms',
              KMSMasterKeyID: kmsKeyRef,
            },
            BucketKeyEnabled: true,
          },
        ],
      },
    },
  }

  const deliveryPathPrefix = s3KeyPrefix ? `${s3KeyPrefix}/AWSLogs` : 'AWSLogs'
  const deliveryObjectArnSub = {
    'Fn::Sub': `arn:\${AWS::Partition}:s3:::\${${configBucketId}}/${deliveryPathPrefix}/\${AWS::AccountId}/Config/*`,
  }

  resources[configBucketPolicyId] = {
    Type: 'AWS::S3::BucketPolicy',
    ...retentionPolicy,
    Properties: {
      Bucket: { Ref: configBucketId },
      PolicyDocument: {
        Version: '2012-10-17',
        Statement: [
          {
            Sid: 'AWSConfigBucketPermissionsCheck',
            Effect: 'Allow',
            Principal: { Service: 'config.amazonaws.com' },
            Action: 's3:GetBucketAcl',
            Resource: { 'Fn::GetAtt': [configBucketId, 'Arn'] },
            Condition: {
              StringEquals: {
                'AWS:SourceAccount': { Ref: 'AWS::AccountId' },
              },
            },
          },
          {
            Sid: 'AWSConfigBucketExistenceCheck',
            Effect: 'Allow',
            Principal: { Service: 'config.amazonaws.com' },
            Action: 's3:ListBucket',
            Resource: { 'Fn::GetAtt': [configBucketId, 'Arn'] },
            Condition: {
              StringEquals: {
                'AWS:SourceAccount': { Ref: 'AWS::AccountId' },
              },
            },
          },
          {
            Sid: 'AWSConfigBucketDelivery',
            Effect: 'Allow',
            Principal: { Service: 'config.amazonaws.com' },
            Action: 's3:PutObject',
            Resource: deliveryObjectArnSub,
            Condition: {
              StringEquals: {
                's3:x-amz-acl': 'bucket-owner-full-control',
                'AWS:SourceAccount': { Ref: 'AWS::AccountId' },
              },
            },
          },
        ],
      },
    },
  }

  // 4. IAM role for AWS Config recorder
  const recorderRoleId = generateLogicalId(`${slug}-${environment}-aws-config-role`)
  const roleInlineStatements: Array<Record<string, unknown>> = [
    {
      Sid: 'AllowConfigDeliveryBucketWrite',
      Effect: 'Allow',
      Action: ['s3:GetBucketAcl', 's3:ListBucket'],
      Resource: { 'Fn::GetAtt': [configBucketId, 'Arn'] },
    },
    {
      Sid: 'AllowConfigDeliveryObjectPut',
      Effect: 'Allow',
      Action: 's3:PutObject',
      Resource: deliveryObjectArnSub,
      Condition: {
        StringEquals: {
          's3:x-amz-acl': 'bucket-owner-full-control',
        },
      },
    },
    {
      Sid: 'AllowConfigDeliveryKms',
      Effect: 'Allow',
      Action: ['kms:Decrypt', 'kms:GenerateDataKey*', 'kms:DescribeKey'],
      Resource: kmsKeyRef,
    },
  ]

  if (config.deliverySnsTopicArn) {
    roleInlineStatements.push({
      Sid: 'AllowConfigDeliverySnsPublish',
      Effect: 'Allow',
      Action: 'sns:Publish',
      Resource: config.deliverySnsTopicArn,
    })
  }

  resources[recorderRoleId] = {
    Type: 'AWS::IAM::Role',
    Properties: {
      RoleName: `${slug}-${environment}-aws-config-role`,
      AssumeRolePolicyDocument: {
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: { Service: 'config.amazonaws.com' },
            Action: 'sts:AssumeRole',
            Condition: {
              StringEquals: {
                'aws:SourceAccount': { Ref: 'AWS::AccountId' },
              },
            },
          },
        ],
      },
      ManagedPolicyArns: [
        { 'Fn::Sub': 'arn:${AWS::Partition}:iam::aws:policy/service-role/AWS_ConfigRole' },
      ],
      Policies: [
        {
          PolicyName: `${slug}-${environment}-aws-config-delivery`,
          PolicyDocument: {
            Version: '2012-10-17',
            Statement: roleInlineStatements,
          },
        },
      ],
    },
  }

  // 5. AWS Config ConfigurationRecorder
  const recorderId = generateLogicalId(`${slug}-${environment}-aws-config-recorder`)
  resources[recorderId] = {
    Type: 'AWS::Config::ConfigurationRecorder',
    Properties: {
      Name: recorderName,
      RoleARN: { 'Fn::GetAtt': [recorderRoleId, 'Arn'] },
      RecordingGroup: {
        AllSupported: allSupported,
        IncludeGlobalResourceTypes: includeGlobalResourceTypes,
      },
      RecordingMode: {
        RecordingFrequency: recordingFrequency,
      },
    },
  }

  // 6. AWS Config DeliveryChannel
  const deliveryChannelId = generateLogicalId(`${slug}-${environment}-aws-config-delivery-channel`)
  const deliveryProperties: Record<string, unknown> = {
    Name: deliveryChannelName,
    S3BucketName: { Ref: configBucketId },
    S3KmsKeyArn: kmsKeyRef,
    ConfigSnapshotDeliveryProperties: {
      DeliveryFrequency: deliveryFrequency,
    },
  }
  if (s3KeyPrefix) {
    deliveryProperties.S3KeyPrefix = s3KeyPrefix
  }
  if (config.deliverySnsTopicArn) {
    deliveryProperties.SnsTopicARN = config.deliverySnsTopicArn
  }

  resources[deliveryChannelId] = {
    Type: 'AWS::Config::DeliveryChannel',
    DependsOn: [configBucketPolicyId, recorderId],
    Properties: deliveryProperties,
  }

  // 7. Alert topic + EventBridge rule routing NON_COMPLIANT Config findings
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
    const topic = buildSecurityAlertTopic({
      slug,
      environment,
      kmsKeyRef,
      emails: config.alarmEmails ?? [],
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

  const findingsRuleId = generateLogicalId(`${slug}-${environment}-aws-config-findings-rule`)
  resources[findingsRuleId] = {
    Type: 'AWS::Events::Rule',
    Properties: {
      Name: `${slug}-${environment}-aws-config-findings`,
      Description: 'Routes AWS Config NON_COMPLIANT resource evaluations to security alerts.',
      State: 'ENABLED',
      EventPattern: {
        source: ['aws.config'],
        'detail-type': ['Config Rules Compliance Change'],
        detail: {
          messageType: ['ComplianceChangeNotification'],
          newEvaluationResult: {
            complianceType: ['NON_COMPLIANT'],
          },
        },
      },
      Targets: [
        {
          Id: 'AwsConfigFindingsToSns',
          Arn: alarmTopicRef,
        },
      ],
    },
  }

  outputs.AwsConfigRecorderName = {
    Value: { Ref: recorderId },
    Description: 'AWS Config configuration recorder name',
  }
  outputs.AwsConfigBucket = {
    Value: { Ref: configBucketId },
    Description: 'S3 bucket storing encrypted AWS Config snapshots and history',
  }
  outputs.AwsConfigFindingsRuleArn = {
    Value: { 'Fn::GetAtt': [findingsRuleId, 'Arn'] },
    Description: 'EventBridge rule routing AWS Config NON_COMPLIANT findings to alerts',
  }

  return {
    resources,
    logicalIds: {
      kmsKey: kmsKeyId,
      kmsAlias: kmsAliasId,
      accessLogsBucket: accessLogsBucketId,
      accessLogsBucketPolicy: accessLogsBucketPolicyId,
      configBucket: configBucketId,
      configBucketPolicy: configBucketPolicyId,
      recorderRole: recorderRoleId,
      recorder: recorderId,
      deliveryChannel: deliveryChannelId,
      findingsRule: findingsRuleId,
      alarmTopic: alarmTopicId,
      alarmTopicPolicy: alarmTopicPolicyId,
    },
    kmsKeyRef,
    alarmTopicRef,
    outputs,
  }
}
