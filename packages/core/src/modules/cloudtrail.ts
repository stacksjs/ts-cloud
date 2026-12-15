/**
 * CloudTrail to CloudWatch Logs with CIS AWS Foundations alarms
 * (stacksjs/stacks#3619).
 *
 * Emits a multi-region CloudTrail trail with log file integrity validation,
 * KMS encryption with automatic key rotation, a versioned and access-logged
 * trail bucket retained on stack deletion, an SSE-S3 access-logs bucket
 * (required by AWS S3 server access logging), a KMS-encrypted CloudWatch Logs
 * group with a least-privilege delivery role, and the 14 CIS AWS Foundations
 * CloudWatch metric filters and alarms (Security Hub CloudWatch.1-14).
 */
import type { CloudFormationResource } from '@ts-cloud/aws-types'
import type { CloudTrailStackConfig, EnvironmentType } from '../types'
import { generateLogicalId } from '../resource-naming'
import { KMS_KEY_ARN } from './storage'

/** Valid CloudWatch Logs retention periods in days, per AWS Logs API. */
export const VALID_CLOUDWATCH_LOG_RETENTION_DAYS: ReadonlySet<number> = new Set([
  1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653,
])

export interface CisCloudTrailAlarmDefinition {
  /** Stable identifier used for filter/alarm names and logical IDs. */
  id: string
  /** CIS AWS Foundations control reference (v1.4/v3.0/v5.0). */
  cisControl: string
  /** AWS Security Hub control ID. */
  securityHubId: string
  /** CloudWatch metric name under the configured namespace. */
  metricName: string
  /** Exact CloudWatch Logs filter pattern required by CIS / AWS Security Hub. */
  filterPattern: string
  /** Human-readable alarm description. */
  description: string
}

/**
 * The 14 canonical CIS AWS Foundations CloudTrail metric filters and alarms
 * (AWS Security Hub CloudWatch.1 through CloudWatch.14).
 *
 * Filter patterns follow AWS Security Hub's exact wording so automated
 * compliance scanners match them without false failures.
 */
export const CIS_CLOUDTRAIL_ALARMS: readonly CisCloudTrailAlarmDefinition[] = Object.freeze([
  {
    id: 'root-account-usage',
    cisControl: 'CIS 4.3',
    securityHubId: 'CloudWatch.1',
    metricName: 'RootAccountUsage',
    filterPattern: '{$.userIdentity.type="Root" && $.userIdentity.invokedBy NOT EXISTS && $.eventType !="AwsServiceEvent"}',
    description: 'Triggers on any use of the AWS root account (CIS 4.3 / CloudWatch.1).',
  },
  {
    id: 'unauthorized-api-calls',
    cisControl: 'CIS 4.1',
    securityHubId: 'CloudWatch.2',
    metricName: 'UnauthorizedAPICalls',
    filterPattern: '{($.errorCode="*UnauthorizedOperation") || ($.errorCode="AccessDenied*")}',
    description: 'Triggers on unauthorized AWS API calls (CIS 4.1 / CloudWatch.2).',
  },
  {
    id: 'console-signin-without-mfa',
    cisControl: 'CIS 4.2',
    securityHubId: 'CloudWatch.3',
    metricName: 'ConsoleSignInWithoutMFA',
    filterPattern: '{($.eventName="ConsoleLogin") && ($.additionalEventData.MFAUsed !="Yes")}',
    description: 'Triggers on AWS Management Console sign-ins without MFA (CIS 4.2 / CloudWatch.3).',
  },
  {
    id: 'iam-policy-changes',
    cisControl: 'CIS 4.4',
    securityHubId: 'CloudWatch.4',
    metricName: 'IAMPolicyChanges',
    filterPattern: '{($.eventName=DeleteGroupPolicy) || ($.eventName=DeleteRolePolicy) || ($.eventName=DeleteUserPolicy) || ($.eventName=PutGroupPolicy) || ($.eventName=PutRolePolicy) || ($.eventName=PutUserPolicy) || ($.eventName=CreatePolicy) || ($.eventName=DeletePolicy) || ($.eventName=CreatePolicyVersion) || ($.eventName=DeletePolicyVersion) || ($.eventName=AttachRolePolicy) || ($.eventName=DetachRolePolicy) || ($.eventName=AttachUserPolicy) || ($.eventName=DetachUserPolicy) || ($.eventName=AttachGroupPolicy) || ($.eventName=DetachGroupPolicy)}',
    description: 'Triggers on IAM policy creation, modification, attachment, or deletion (CIS 4.4 / CloudWatch.4).',
  },
  {
    id: 'cloudtrail-config-changes',
    cisControl: 'CIS 4.5',
    securityHubId: 'CloudWatch.5',
    metricName: 'CloudTrailChanges',
    filterPattern: '{($.eventName=CreateTrail) || ($.eventName=UpdateTrail) || ($.eventName=DeleteTrail) || ($.eventName=StartLogging) || ($.eventName=StopLogging)}',
    description: 'Triggers on CloudTrail configuration changes or logging interruption (CIS 4.5 / CloudWatch.5).',
  },
  {
    id: 'console-auth-failures',
    cisControl: 'CIS 4.6',
    securityHubId: 'CloudWatch.6',
    metricName: 'ConsoleAuthenticationFailures',
    filterPattern: '{($.eventName=ConsoleLogin) && ($.errorMessage="Failed authentication")}',
    description: 'Triggers on AWS Management Console authentication failures (CIS 4.6 / CloudWatch.6).',
  },
  {
    id: 'kms-key-disable-or-delete',
    cisControl: 'CIS 4.7',
    securityHubId: 'CloudWatch.7',
    metricName: 'DisablingOrScheduledDeletionOfCMK',
    filterPattern: '{($.eventSource=kms.amazonaws.com) && (($.eventName=DisableKey) || ($.eventName=ScheduleKeyDeletion))}',
    description: 'Triggers when a customer-managed KMS key is disabled or scheduled for deletion (CIS 4.7 / CloudWatch.7).',
  },
  {
    id: 's3-bucket-policy-changes',
    cisControl: 'CIS 4.8',
    securityHubId: 'CloudWatch.8',
    metricName: 'S3BucketPolicyChanges',
    filterPattern: '{($.eventSource=s3.amazonaws.com) && (($.eventName=PutBucketAcl) || ($.eventName=PutBucketPolicy) || ($.eventName=PutBucketCors) || ($.eventName=PutBucketLifecycle) || ($.eventName=PutBucketReplication) || ($.eventName=DeleteBucketPolicy) || ($.eventName=DeleteBucketCors) || ($.eventName=DeleteBucketLifecycle) || ($.eventName=DeleteBucketReplication))}',
    description: 'Triggers on S3 bucket policy, ACL, CORS, lifecycle, or replication changes (CIS 4.8 / CloudWatch.8).',
  },
  {
    id: 'aws-config-changes',
    cisControl: 'CIS 4.9',
    securityHubId: 'CloudWatch.9',
    metricName: 'AWSConfigChanges',
    filterPattern: '{($.eventSource=config.amazonaws.com) && (($.eventName=StopConfigurationRecorder) || ($.eventName=DeleteDeliveryChannel) || ($.eventName=PutDeliveryChannel) || ($.eventName=PutConfigurationRecorder))}',
    description: 'Triggers on AWS Config recorder or delivery channel changes (CIS 4.9 / CloudWatch.9).',
  },
  {
    id: 'security-group-changes',
    cisControl: 'CIS 4.10',
    securityHubId: 'CloudWatch.10',
    metricName: 'SecurityGroupChanges',
    filterPattern: '{($.eventName=AuthorizeSecurityGroupIngress) || ($.eventName=AuthorizeSecurityGroupEgress) || ($.eventName=RevokeSecurityGroupIngress) || ($.eventName=RevokeSecurityGroupEgress) || ($.eventName=CreateSecurityGroup) || ($.eventName=DeleteSecurityGroup)}',
    description: 'Triggers on EC2 security group rule or lifecycle changes (CIS 4.10 / CloudWatch.10).',
  },
  {
    id: 'nacl-changes',
    cisControl: 'CIS 4.11',
    securityHubId: 'CloudWatch.11',
    metricName: 'NetworkACLChanges',
    filterPattern: '{($.eventName=CreateNetworkAcl) || ($.eventName=CreateNetworkAclEntry) || ($.eventName=DeleteNetworkAcl) || ($.eventName=DeleteNetworkAclEntry) || ($.eventName=ReplaceNetworkAclEntry) || ($.eventName=ReplaceNetworkAclAssociation)}',
    description: 'Triggers on VPC Network ACL changes (CIS 4.11 / CloudWatch.11).',
  },
  {
    id: 'network-gateway-changes',
    cisControl: 'CIS 4.12',
    securityHubId: 'CloudWatch.12',
    metricName: 'NetworkGatewayChanges',
    filterPattern: '{($.eventName=CreateCustomerGateway) || ($.eventName=DeleteCustomerGateway) || ($.eventName=AttachInternetGateway) || ($.eventName=CreateInternetGateway) || ($.eventName=DeleteInternetGateway) || ($.eventName=DetachInternetGateway)}',
    description: 'Triggers on VPC Internet or Customer Gateway changes (CIS 4.12 / CloudWatch.12).',
  },
  {
    id: 'route-table-changes',
    cisControl: 'CIS 4.13',
    securityHubId: 'CloudWatch.13',
    metricName: 'RouteTableChanges',
    filterPattern: '{($.eventName=CreateRoute) || ($.eventName=CreateRouteTable) || ($.eventName=ReplaceRoute) || ($.eventName=ReplaceRouteTableAssociation) || ($.eventName=DeleteRouteTable) || ($.eventName=DeleteRoute) || ($.eventName=DisassociateRouteTable)}',
    description: 'Triggers on VPC route table changes (CIS 4.13 / CloudWatch.13).',
  },
  {
    id: 'vpc-changes',
    cisControl: 'CIS 4.14',
    securityHubId: 'CloudWatch.14',
    metricName: 'VPCChanges',
    filterPattern: '{($.eventName=CreateVpc) || ($.eventName=DeleteVpc) || ($.eventName=ModifyVpcAttribute) || ($.eventName=AcceptVpcPeeringConnection) || ($.eventName=CreateVpcPeeringConnection) || ($.eventName=DeleteVpcPeeringConnection) || ($.eventName=RejectVpcPeeringConnection) || ($.eventName=AttachClassicLinkVpc) || ($.eventName=DetachClassicLinkVpc) || ($.eventName=DisableVpcClassicLink) || ($.eventName=EnableVpcClassicLink)}',
    description: 'Triggers on VPC lifecycle or peering changes (CIS 4.14 / CloudWatch.14).',
  },
])

export interface BuildCloudTrailOptions {
  slug: string
  environment: EnvironmentType
  config: CloudTrailStackConfig
  /** Grant EventBridge (`events.amazonaws.com`) KMS access when GuardDuty or AWS Config shares this key for SNS encryption. */
  allowEventBridgeKms?: boolean
  /** Grant AWS Config (`config.amazonaws.com`) KMS access when AWS Config shares this key for S3 delivery encryption. */
  allowAwsConfigKms?: boolean
  /** Additional email addresses from sibling security modules (GuardDuty, AWS Config) subscribed to the shared alert topic. */
  extraAlarmEmails?: string[]
  /** Additional CloudWatch Logs group ARNs (e.g. VPC Flow Logs) permitted to encrypt under this KMS key. */
  extraLogGroupArns?: Array<Record<string, unknown>>
}

export interface BuiltCloudTrailStack {
  resources: Record<string, CloudFormationResource>
  logicalIds: {
    kmsKey?: string
    kmsAlias?: string
    accessLogsBucket: string
    accessLogsBucketPolicy: string
    trailBucket: string
    trailBucketPolicy: string
    logGroup?: string
    deliveryRole?: string
    trail: string
    alarmTopic?: string
  }
  /** CloudFormation reference or ARN for the KMS key encrypting CloudTrail resources. */
  kmsKeyRef: string | Record<string, unknown>
  /** CloudFormation reference or ARN for the SNS alert topic, when CIS alarms are enabled. */
  alarmTopicRef?: string | Record<string, unknown>
  outputs: Record<string, { Value: unknown, Description: string }>
}

const PUBLIC_ACCESS_BLOCK_ALL = {
  BlockPublicAcls: true,
  BlockPublicPolicy: true,
  IgnorePublicAcls: true,
  RestrictPublicBuckets: true,
} as const

/**
 * Build the CloudFormation resources for a hardened CloudTrail trail,
 * its retained/versioned/logged S3 buckets, KMS key, CloudWatch Logs
 * delivery pipeline, and CIS AWS Foundations alarms.
 */
export function buildCloudTrailStack(options: BuildCloudTrailOptions): BuiltCloudTrailStack {
  const { slug, environment, config } = options
  const trailName = config.name || `${slug}-${environment}-trail`
  const trailBucketName = config.bucketName || `${slug}-${environment}-cloudtrail-logs`
  const accessLogsBucketName = config.accessLogsBucketName || `${slug}-${environment}-cloudtrail-access-logs`
  const logGroupName = config.logGroupName || `/aws/cloudtrail/${slug}-${environment}`
  const logRetentionDays = config.logRetentionDays ?? 365
  const cloudWatchLogs = config.cloudWatchLogs !== false
  const multiRegion = config.multiRegion !== false
  const includeGlobalServiceEvents = config.includeGlobalServiceEvents !== false
  const logFileValidation = config.logFileValidation !== false
  const retain = config.retain !== false
  const cisAlarms = config.cisAlarms !== false && cloudWatchLogs
  const metricNamespace = config.metricNamespace || 'LogMetrics'

  if (!VALID_CLOUDWATCH_LOG_RETENTION_DAYS.has(logRetentionDays)) {
    throw new Error(
      `infrastructure.security.cloudtrail.logRetentionDays must be a valid CloudWatch Logs retention period (e.g. 90, 365, 2192, 2557), got ${logRetentionDays}.`,
    )
  }

  if (config.kmsKeyArn !== undefined && !KMS_KEY_ARN.test(config.kmsKeyArn)) {
    throw new Error(
      `infrastructure.security.cloudtrail.kmsKeyArn must be a KMS key ARN (arn:aws:kms:<region>:<account>:key/<id>), got ${JSON.stringify(config.kmsKeyArn)}.`,
    )
  }

  const resources: Record<string, CloudFormationResource> = {}
  const outputs: Record<string, { Value: unknown, Description: string }> = {}
  const retentionPolicy = retain
    ? { DeletionPolicy: 'Retain' as const, UpdateReplacePolicy: 'Retain' as const }
    : {}

  const trailArnSub = { 'Fn::Sub': `arn:\${AWS::Partition}:cloudtrail:\${AWS::Region}:\${AWS::AccountId}:trail/${trailName}` }
  const logGroupArnSub = { 'Fn::Sub': `arn:\${AWS::Partition}:logs:\${AWS::Region}:\${AWS::AccountId}:log-group:${logGroupName}` }

  // 1. KMS key (created with rotation and retention unless the project supplies one)
  let kmsKeyLogicalId: string | undefined
  let kmsAliasLogicalId: string | undefined
  let kmsKeyRef: string | Record<string, unknown>

  if (config.kmsKeyArn) {
    kmsKeyRef = config.kmsKeyArn
  }
  else {
    kmsKeyLogicalId = generateLogicalId(`${slug}-${environment}-cloudtrail-kms`)
    kmsAliasLogicalId = generateLogicalId(`${slug}-${environment}-cloudtrail-kms-alias`)
    kmsKeyRef = { 'Fn::GetAtt': [kmsKeyLogicalId, 'Arn'] }

    const keyStatements: Array<Record<string, unknown>> = [
      {
        Sid: 'EnableRootPermissions',
        Effect: 'Allow',
        Principal: { AWS: { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:root' } },
        Action: 'kms:*',
        Resource: '*',
      },
      {
        Sid: 'AllowCloudTrailEncryptLogs',
        Effect: 'Allow',
        Principal: { Service: 'cloudtrail.amazonaws.com' },
        Action: 'kms:GenerateDataKey*',
        Resource: '*',
        Condition: {
          StringLike: {
            'kms:EncryptionContext:aws:cloudtrail:arn': { 'Fn::Sub': 'arn:${AWS::Partition}:cloudtrail:*:${AWS::AccountId}:trail/*' },
          },
          StringEquals: {
            'aws:SourceArn': trailArnSub,
          },
        },
      },
      {
        Sid: 'AllowCloudTrailDescribeKey',
        Effect: 'Allow',
        Principal: { Service: 'cloudtrail.amazonaws.com' },
        Action: 'kms:DescribeKey',
        Resource: '*',
      },
    ]

    if (cloudWatchLogs || (options.extraLogGroupArns && options.extraLogGroupArns.length > 0)) {
      const logArns: Array<Record<string, unknown>> = [
        ...(cloudWatchLogs ? [logGroupArnSub] : []),
        ...(options.extraLogGroupArns ?? []),
      ]
      keyStatements.push({
        Sid: 'AllowCloudWatchLogsUseKey',
        Effect: 'Allow',
        Principal: { Service: { 'Fn::Sub': 'logs.${AWS::Region}.amazonaws.com' } },
        Action: [
          'kms:Encrypt*',
          'kms:Decrypt*',
          'kms:ReEncrypt*',
          'kms:GenerateDataKey*',
          'kms:Describe*',
        ],
        Resource: '*',
        Condition: {
          ArnEquals: {
            'kms:EncryptionContext:aws:logs:arn': logArns.length === 1 ? logArns[0] : logArns,
          },
        },
      })
    }

    if (cisAlarms && !config.alarmTopicArn) {
      keyStatements.push({
        Sid: 'AllowCloudWatchAlarmsPublishToSns',
        Effect: 'Allow',
        Principal: { Service: 'cloudwatch.amazonaws.com' },
        Action: ['kms:Decrypt', 'kms:GenerateDataKey*'],
        Resource: '*',
      })
    }

    if (options.allowEventBridgeKms) {
      keyStatements.push({
        Sid: 'AllowEventBridgePublishToSns',
        Effect: 'Allow',
        Principal: { Service: 'events.amazonaws.com' },
        Action: ['kms:Decrypt', 'kms:GenerateDataKey*'],
        Resource: '*',
      })
    }

    if (options.allowAwsConfigKms) {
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

    resources[kmsKeyLogicalId] = {
      Type: 'AWS::KMS::Key',
      ...retentionPolicy,
      Properties: {
        Description: `CloudTrail log encryption key for ${slug} (${environment})`,
        Enabled: true,
        EnableKeyRotation: true,
        KeySpec: 'SYMMETRIC_DEFAULT',
        KeyUsage: 'ENCRYPT_DECRYPT',
        KeyPolicy: {
          Version: '2012-10-17',
          Statement: keyStatements,
        },
      },
    }

    resources[kmsAliasLogicalId] = {
      Type: 'AWS::KMS::Alias',
      Properties: {
        AliasName: `alias/${slug}-${environment}-cloudtrail`,
        TargetKeyId: { Ref: kmsKeyLogicalId },
      },
    }
  }

  // 2. S3 Server Access Logs bucket (MUST stay on SSE-S3; S3 server access
  //    logging rejects KMS-encrypted destination buckets).
  const accessLogsBucketId = generateLogicalId(accessLogsBucketName)
  const accessLogsBucketPolicyId = `${accessLogsBucketId}Policy`
  const trailBucketId = generateLogicalId(trailBucketName)
  const trailBucketPolicyId = `${trailBucketId}Policy`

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
              'Fn::Join': ['', [{ 'Fn::GetAtt': [accessLogsBucketId, 'Arn'] }, '/cloudtrail-access-logs/*']],
            },
            Condition: {
              ArnLike: {
                // Static bucket ARN string avoids a CloudFormation cycle between
                // the access-logs policy and the trail bucket that depends on it.
                'aws:SourceArn': { 'Fn::Sub': `arn:\${AWS::Partition}:s3:::${trailBucketName}` },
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

  // 3. CloudTrail S3 bucket: KMS-encrypted, versioned, server-access-logged, retained
  resources[trailBucketId] = {
    Type: 'AWS::S3::Bucket',
    ...retentionPolicy,
    DependsOn: accessLogsBucketPolicyId,
    Properties: {
      BucketName: trailBucketName,
      PublicAccessBlockConfiguration: { ...PUBLIC_ACCESS_BLOCK_ALL },
      VersioningConfiguration: { Status: 'Enabled' },
      LoggingConfiguration: {
        DestinationBucketName: { Ref: accessLogsBucketId },
        LogFilePrefix: 'cloudtrail-access-logs/',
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

  resources[trailBucketPolicyId] = {
    Type: 'AWS::S3::BucketPolicy',
    ...retentionPolicy,
    Properties: {
      Bucket: { Ref: trailBucketId },
      PolicyDocument: {
        Version: '2012-10-17',
        Statement: [
          {
            Sid: 'AWSCloudTrailAclCheck',
            Effect: 'Allow',
            Principal: { Service: 'cloudtrail.amazonaws.com' },
            Action: 's3:GetBucketAcl',
            Resource: { 'Fn::GetAtt': [trailBucketId, 'Arn'] },
            Condition: {
              StringEquals: {
                'aws:SourceArn': trailArnSub,
              },
            },
          },
          {
            Sid: 'AWSCloudTrailWrite',
            Effect: 'Allow',
            Principal: { Service: 'cloudtrail.amazonaws.com' },
            Action: 's3:PutObject',
            Resource: {
              'Fn::Sub': `arn:\${AWS::Partition}:s3:::\${${trailBucketId}}/AWSLogs/\${AWS::AccountId}/*`,
            },
            Condition: {
              StringEquals: {
                's3:x-amz-acl': 'bucket-owner-full-control',
                'aws:SourceArn': trailArnSub,
              },
            },
          },
        ],
      },
    },
  }

  // 4. CloudWatch Logs log group + least-privilege CloudTrail delivery role
  let logGroupId: string | undefined
  let deliveryRoleId: string | undefined

  if (cloudWatchLogs) {
    logGroupId = generateLogicalId(`${slug}-${environment}-cloudtrail-log-group`)
    deliveryRoleId = generateLogicalId(`${slug}-${environment}-cloudtrail-logs-role`)

    resources[logGroupId] = {
      Type: 'AWS::Logs::LogGroup',
      ...retentionPolicy,
      Properties: {
        LogGroupName: logGroupName,
        RetentionInDays: logRetentionDays,
        KmsKeyId: kmsKeyRef,
      },
    }

    resources[deliveryRoleId] = {
      Type: 'AWS::IAM::Role',
      Properties: {
        RoleName: `${slug}-${environment}-cloudtrail-logs-role`,
        AssumeRolePolicyDocument: {
          Version: '2012-10-17',
          Statement: [
            {
              Effect: 'Allow',
              Principal: { Service: 'cloudtrail.amazonaws.com' },
              Action: 'sts:AssumeRole',
            },
          ],
        },
        Policies: [
          {
            PolicyName: 'CloudTrailCloudWatchLogsDelivery',
            PolicyDocument: {
              Version: '2012-10-17',
              Statement: [
                {
                  Sid: 'AllowCloudTrailLogDelivery',
                  Effect: 'Allow',
                  Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
                  Resource: { 'Fn::GetAtt': [logGroupId, 'Arn'] },
                },
              ],
            },
          },
        ],
      },
    }
  }

  // 5. CloudTrail trail
  const trailId = generateLogicalId(`${slug}-${environment}-cloudtrail`)
  const trailDependsOn = [trailBucketPolicyId, ...(deliveryRoleId && logGroupId ? [deliveryRoleId, logGroupId] : [])]

  resources[trailId] = {
    Type: 'AWS::CloudTrail::Trail',
    DependsOn: trailDependsOn,
    Properties: {
      TrailName: trailName,
      S3BucketName: { Ref: trailBucketId },
      IsLogging: true,
      IsMultiRegionTrail: multiRegion,
      IncludeGlobalServiceEvents: includeGlobalServiceEvents,
      EnableLogFileValidation: logFileValidation,
      KMSKeyId: kmsKeyRef,
      ...(logGroupId && deliveryRoleId
        ? {
            CloudWatchLogsLogGroupArn: { 'Fn::GetAtt': [logGroupId, 'Arn'] },
            CloudWatchLogsRoleArn: { 'Fn::GetAtt': [deliveryRoleId, 'Arn'] },
          }
        : {}),
      EventSelectors: [
        {
          ReadWriteType: 'All',
          IncludeManagementEvents: true,
        },
      ],
    },
  }

  // 6. Alert channel (SNS topic) + CIS metric filters & alarms
  let alarmTopicId: string | undefined
  let alarmTopicRef: string | Record<string, unknown> | undefined

  if (cisAlarms && logGroupId) {
    let alarmActionTarget: string | Record<string, unknown>

    if (config.alarmTopicArn) {
      alarmActionTarget = config.alarmTopicArn
    }
    else {
      alarmTopicId = generateLogicalId(`${slug}-${environment}-security-alarms-topic`)
      alarmActionTarget = { Ref: alarmTopicId }

      resources[alarmTopicId] = {
        Type: 'AWS::SNS::Topic',
        Properties: {
          TopicName: `${slug}-${environment}-security-alarms`,
          DisplayName: `${slug} (${environment}) Security Alarms`,
          KmsMasterKeyId: kmsKeyRef,
        },
      }

      const uniqueEmails = [...new Set([
        ...(config.alarmEmails ?? []),
        ...(options.extraAlarmEmails ?? []),
      ].map(email => email.trim()).filter(Boolean))]
      for (const [index, email] of uniqueEmails.entries()) {
        const subId = generateLogicalId(`${slug}-${environment}-security-alarm-email-${index + 1}`)
        resources[subId] = {
          Type: 'AWS::SNS::Subscription',
          Properties: {
            TopicArn: { Ref: alarmTopicId },
            Protocol: 'email',
            Endpoint: email,
          },
        }
      }
    }

    alarmTopicRef = alarmActionTarget

    for (const def of CIS_CLOUDTRAIL_ALARMS) {
      const filterId = generateLogicalId(`${slug}-${environment}-cis-filter-${def.id}`)
      const alarmId = generateLogicalId(`${slug}-${environment}-cis-alarm-${def.id}`)

      resources[filterId] = {
        Type: 'AWS::Logs::MetricFilter',
        Properties: {
          FilterName: `${slug}-${environment}-${def.id}`,
          LogGroupName: { Ref: logGroupId },
          FilterPattern: def.filterPattern,
          MetricTransformations: [
            {
              MetricNamespace: metricNamespace,
              MetricName: def.metricName,
              MetricValue: '1',
            },
          ],
        },
      }

      resources[alarmId] = {
        Type: 'AWS::CloudWatch::Alarm',
        DependsOn: filterId,
        Properties: {
          AlarmName: `${slug}-${environment}-${def.id}`,
          AlarmDescription: def.description,
          Namespace: metricNamespace,
          MetricName: def.metricName,
          Statistic: 'Sum',
          Period: 300,
          EvaluationPeriods: 1,
          Threshold: 1,
          ComparisonOperator: 'GreaterThanOrEqualToThreshold',
          TreatMissingData: 'notBreaching',
          AlarmActions: [alarmActionTarget],
        },
      }
    }
  }

  outputs.CloudTrailArn = {
    Value: { 'Fn::GetAtt': [trailId, 'Arn'] },
    Description: 'CloudTrail trail ARN',
  }
  outputs.CloudTrailBucket = {
    Value: { Ref: trailBucketId },
    Description: 'S3 bucket storing encrypted CloudTrail logs',
  }
  outputs.CloudTrailKmsKeyArn = {
    Value: kmsKeyRef,
    Description: 'KMS key ARN encrypting CloudTrail logs',
  }
  if (logGroupId) {
    outputs.CloudTrailLogGroup = {
      Value: { Ref: logGroupId },
      Description: 'CloudWatch Logs group receiving CloudTrail events',
    }
  }
  if (alarmTopicId) {
    outputs.SecurityAlarmTopicArn = {
      Value: { Ref: alarmTopicId },
      Description: 'SNS topic receiving CIS CloudTrail security alarms',
    }
  }

  return {
    resources,
    logicalIds: {
      kmsKey: kmsKeyLogicalId,
      kmsAlias: kmsAliasLogicalId,
      accessLogsBucket: accessLogsBucketId,
      accessLogsBucketPolicy: accessLogsBucketPolicyId,
      trailBucket: trailBucketId,
      trailBucketPolicy: trailBucketPolicyId,
      logGroup: logGroupId,
      deliveryRole: deliveryRoleId,
      trail: trailId,
      alarmTopic: alarmTopicId,
    },
    kmsKeyRef,
    alarmTopicRef,
    outputs,
  }
}
