/**
 * AWS VPC Flow Logs to KMS-encrypted CloudWatch Logs (stacksjs/stacks#3621).
 *
 * Emits an AWS::EC2::FlowLog attached to the stack VPC, a KMS-encrypted
 * retained CloudWatch Logs group, a least-privilege IAM delivery role, and
 * a rotating retained KMS key when the stack does not already provide one.
 */
import type { CloudFormationResource } from '@ts-cloud/aws-types'
import type { EnvironmentType, VpcFlowLogsConfig } from '../types'
import { generateLogicalId } from '../resource-naming'
import { VALID_CLOUDWATCH_LOG_RETENTION_DAYS } from './cloudtrail'
import { KMS_KEY_ARN } from './storage'

export const VALID_VPC_FLOW_LOG_TRAFFIC_TYPES: ReadonlySet<string> = new Set([
  'ALL',
  'ACCEPT',
  'REJECT',
])

export const VALID_VPC_FLOW_LOG_INTERVALS: ReadonlySet<number> = new Set([60, 600])

export interface BuildVpcFlowLogsOptions {
  slug: string
  environment: EnvironmentType
  vpcLogicalId: string
  config: VpcFlowLogsConfig
  /** Reuse an in-stack or external KMS key reference instead of creating a new key. */
  sharedKmsKeyRef?: string | Record<string, unknown>
}

export interface BuiltVpcFlowLogsStack {
  resources: Record<string, CloudFormationResource>
  logicalIds: {
    kmsKey?: string
    kmsAlias?: string
    logGroup: string
    deliveryRole: string
    flowLog: string
  }
  kmsKeyRef: string | Record<string, unknown>
  outputs: Record<string, { Value: unknown, Description: string }>
}

/** Resolve the CloudWatch Logs group name for VPC flow logs. */
export function resolveVpcFlowLogGroupName(slug: string, environment: EnvironmentType, config: VpcFlowLogsConfig): string {
  return config.logGroupName || `/aws/vpc/flow-logs/${slug}-${environment}`
}

/**
 * Build CloudFormation resources for VPC Flow Logs delivered to KMS-encrypted
 * CloudWatch Logs with a least-privilege IAM role.
 */
export function buildVpcFlowLogsStack(options: BuildVpcFlowLogsOptions): BuiltVpcFlowLogsStack {
  const { slug, environment, vpcLogicalId, config } = options
  const trafficType = config.trafficType ?? 'ALL'
  const logRetentionDays = config.logRetentionDays ?? 365
  const maxAggregationInterval = config.maxAggregationInterval ?? 600
  const retain = config.retain !== false
  const logGroupName = resolveVpcFlowLogGroupName(slug, environment, config)

  if (!VALID_VPC_FLOW_LOG_TRAFFIC_TYPES.has(trafficType)) {
    throw new Error(
      `infrastructure.network.flowLogs.trafficType must be ALL, ACCEPT, or REJECT, got ${JSON.stringify(trafficType)}.`,
    )
  }

  if (!VALID_CLOUDWATCH_LOG_RETENTION_DAYS.has(logRetentionDays)) {
    throw new Error(
      `infrastructure.network.flowLogs.logRetentionDays must be a valid CloudWatch Logs retention period (e.g. 90, 365, 2192, 2557), got ${logRetentionDays}.`,
    )
  }

  if (!VALID_VPC_FLOW_LOG_INTERVALS.has(maxAggregationInterval)) {
    throw new Error(
      `infrastructure.network.flowLogs.maxAggregationInterval must be 60 or 600, got ${maxAggregationInterval}.`,
    )
  }

  if (config.kmsKeyArn !== undefined && !KMS_KEY_ARN.test(config.kmsKeyArn)) {
    throw new Error(
      `infrastructure.network.flowLogs.kmsKeyArn must be a KMS key ARN (arn:aws:kms:<region>:<account>:key/<id>), got ${JSON.stringify(config.kmsKeyArn)}.`,
    )
  }

  const resources: Record<string, CloudFormationResource> = {}
  const outputs: Record<string, { Value: unknown, Description: string }> = {}
  const retentionPolicy = retain
    ? { DeletionPolicy: 'Retain' as const, UpdateReplacePolicy: 'Retain' as const }
    : {}

  const logGroupArnSub = { 'Fn::Sub': `arn:\${AWS::Partition}:logs:\${AWS::Region}:\${AWS::AccountId}:log-group:${logGroupName}` }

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
    kmsKeyId = generateLogicalId(`${slug}-${environment}-vpc-flow-logs-kms`)
    kmsAliasId = generateLogicalId(`${slug}-${environment}-vpc-flow-logs-kms-alias`)
    kmsKeyRef = { 'Fn::GetAtt': [kmsKeyId, 'Arn'] }

    resources[kmsKeyId] = {
      Type: 'AWS::KMS::Key',
      ...retentionPolicy,
      Properties: {
        Description: `VPC Flow Logs encryption key for ${slug} (${environment})`,
        Enabled: true,
        EnableKeyRotation: true,
        KeySpec: 'SYMMETRIC_DEFAULT',
        KeyUsage: 'ENCRYPT_DECRYPT',
        KeyPolicy: {
          Version: '2012-10-17',
          Statement: [
            {
              Sid: 'EnableRootPermissions',
              Effect: 'Allow',
              Principal: { AWS: { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:root' } },
              Action: 'kms:*',
              Resource: '*',
            },
            {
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
                  'kms:EncryptionContext:aws:logs:arn': logGroupArnSub,
                },
              },
            },
          ],
        },
      },
    }

    resources[kmsAliasId] = {
      Type: 'AWS::KMS::Alias',
      Properties: {
        AliasName: `alias/${slug}-${environment}-vpc-flow-logs`,
        TargetKeyId: { Ref: kmsKeyId },
      },
    }
  }

  // 2. CloudWatch Logs group (KMS-encrypted, retained)
  const logGroupId = generateLogicalId(`${slug}-${environment}-vpc-flow-logs-group`)
  resources[logGroupId] = {
    Type: 'AWS::Logs::LogGroup',
    ...retentionPolicy,
    Properties: {
      LogGroupName: logGroupName,
      RetentionInDays: logRetentionDays,
      KmsKeyId: kmsKeyRef,
    },
  }

  // 3. Least-privilege IAM role for VPC Flow Logs delivery
  const deliveryRoleId = generateLogicalId(`${slug}-${environment}-vpc-flow-logs-role`)
  resources[deliveryRoleId] = {
    Type: 'AWS::IAM::Role',
    Properties: {
      RoleName: `${slug}-${environment}-vpc-flow-logs-role`,
      AssumeRolePolicyDocument: {
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: { Service: 'vpc-flow-logs.amazonaws.com' },
            Action: 'sts:AssumeRole',
            Condition: {
              StringEquals: {
                'aws:SourceAccount': { Ref: 'AWS::AccountId' },
              },
              ArnLike: {
                'aws:SourceArn': { 'Fn::Sub': 'arn:${AWS::Partition}:ec2:${AWS::Region}:${AWS::AccountId}:*' },
              },
            },
          },
        ],
      },
      Policies: [
        {
          PolicyName: `${slug}-${environment}-vpc-flow-logs-delivery`,
          PolicyDocument: {
            Version: '2012-10-17',
            Statement: [
              {
                Sid: 'AllowVpcFlowLogsDelivery',
                Effect: 'Allow',
                Action: [
                  'logs:CreateLogGroup',
                  'logs:CreateLogStream',
                  'logs:PutLogEvents',
                  'logs:DescribeLogGroups',
                  'logs:DescribeLogStreams',
                ],
                Resource: { 'Fn::GetAtt': [logGroupId, 'Arn'] },
              },
            ],
          },
        },
      ],
    },
  }

  // 4. VPC FlowLog resource
  const flowLogId = generateLogicalId(`${slug}-${environment}-vpc-flow-log`)
  resources[flowLogId] = {
    Type: 'AWS::EC2::FlowLog',
    DependsOn: [logGroupId, deliveryRoleId],
    Properties: {
      ResourceId: { Ref: vpcLogicalId },
      ResourceType: 'VPC',
      TrafficType: trafficType,
      LogDestinationType: 'cloud-watch-logs',
      LogGroupName: { Ref: logGroupId },
      DeliverLogsPermissionArn: { 'Fn::GetAtt': [deliveryRoleId, 'Arn'] },
      MaxAggregationInterval: maxAggregationInterval,
      Tags: [
        { Key: 'Name', Value: `${slug}-${environment}-vpc-flow-logs` },
        { Key: 'Environment', Value: environment },
      ],
    },
  }

  outputs.VpcFlowLogId = {
    Value: { Ref: flowLogId },
    Description: 'VPC Flow Log ID',
  }
  outputs.VpcFlowLogGroup = {
    Value: { Ref: logGroupId },
    Description: 'CloudWatch Logs group receiving VPC flow logs',
  }

  return {
    resources,
    logicalIds: {
      kmsKey: kmsKeyId,
      kmsAlias: kmsAliasId,
      logGroup: logGroupId,
      deliveryRole: deliveryRoleId,
      flowLog: flowLogId,
    },
    kmsKeyRef,
    outputs,
  }
}
