/**
 * Application Load Balancer hardening (stacksjs/stacks#3622):
 * - Regional AWS WAFv2 Web ACL with AWSManagedRulesCommonRuleSet attached
 *   directly to the ALB via AWS::WAFv2::WebACLAssociation.
 * - S3 bucket policy statements allowing Elastic Load Balancing to deliver
 *   ALB access logs into an SSE-S3 bucket (regional ELB account ID for
 *   pre-August-2022 AWS regions, `logdelivery.elasticloadbalancing.amazonaws.com`
 *   for newer regions).
 */
import type { CloudFormationResource, WAFv2WebACLAssociation } from '@ts-cloud/aws-types'
import type { EnvironmentType, WafConfig } from '../types'
import type { BucketArn } from './bucket-transport'
import { Security } from './security'

/**
 * Official AWS Elastic Load Balancing service account IDs for Regions launched
 * before August 2022. Regions launched from August 2022 onward use the
 * `logdelivery.elasticloadbalancing.amazonaws.com` service principal instead.
 */
export const ELB_ACCESS_LOG_ACCOUNT_IDS: Readonly<Record<string, string>> = {
  'us-east-1': '127311923021',
  'us-east-2': '033677994240',
  'us-west-1': '027434742980',
  'us-west-2': '797873946194',
  'af-south-1': '098369216593',
  'ap-east-1': '754344448648',
  'ap-south-1': '718504428378',
  'ap-northeast-1': '582318560864',
  'ap-northeast-2': '600734575887',
  'ap-northeast-3': '383597477331',
  'ap-southeast-1': '114774131450',
  'ap-southeast-2': '783225319266',
  'ap-southeast-3': '589379963580',
  'ca-central-1': '985666609251',
  'eu-central-1': '054676820928',
  'eu-west-1': '156460612806',
  'eu-west-2': '652711504416',
  'eu-south-1': '635631232127',
  'eu-west-3': '009996457667',
  'eu-north-1': '897822967062',
  'me-south-1': '076674570225',
  'sa-east-1': '507241528517',
  'us-gov-west-1': '048591011584',
  'us-gov-east-1': '190560391635',
  'cn-north-1': '638102146993',
  'cn-northwest-1': '037604701340',
}

export const ALB_ACCESS_LOGS_POLICY_SID = 'AllowELBAccessLogs'

function awsPartitionForRegion(region: string): 'aws' | 'aws-us-gov' | 'aws-cn' {
  if (region.startsWith('us-gov-')) return 'aws-us-gov'
  if (region.startsWith('cn-')) return 'aws-cn'
  return 'aws'
}

/** Normalize an S3 key prefix by trimming leading/trailing slashes. */
export function normalizeAlbLogPrefix(prefix: string | undefined): string {
  if (prefix === undefined) return 'alb'
  return prefix.replace(/^\/+|\/+$/g, '')
}

export interface AlbAccessLogPolicyOptions {
  /** Target S3 bucket ARN (literal or CloudFormation expression like `{ 'Fn::GetAtt': [id, 'Arn'] }`). */
  bucketArn: BucketArn
  /** AWS region where the ALB and logs bucket live. */
  region: string
  /** Optional prefix configured in `access_logs.s3.prefix` (empty string means bucket root). */
  prefix?: string
}

/**
 * Bucket policy statement granting Elastic Load Balancing `s3:PutObject`
 * permission to write ALB access logs under `<prefix>/AWSLogs/<account-id>/*`.
 */
export function albAccessLogPolicyStatements(options: AlbAccessLogPolicyOptions): Array<Record<string, unknown>> {
  const cleanPrefix = options.prefix === undefined ? '' : options.prefix.replace(/^\/+|\/+$/g, '')
  const parts: unknown[] = [options.bucketArn]
  if (cleanPrefix) {
    parts.push(`/${cleanPrefix}`)
  }
  parts.push('/AWSLogs/', { Ref: 'AWS::AccountId' }, '/*')
  const resourceArn = { 'Fn::Join': ['', parts] }

  const elbAccountId = ELB_ACCESS_LOG_ACCOUNT_IDS[options.region]
  if (elbAccountId) {
    const partition = awsPartitionForRegion(options.region)
    return [
      {
        Sid: ALB_ACCESS_LOGS_POLICY_SID,
        Effect: 'Allow',
        Principal: { AWS: `arn:${partition}:iam::${elbAccountId}:root` },
        Action: 's3:PutObject',
        Resource: resourceArn,
      },
    ]
  }

  return [
    {
      Sid: ALB_ACCESS_LOGS_POLICY_SID,
      Effect: 'Allow',
      Principal: { Service: 'logdelivery.elasticloadbalancing.amazonaws.com' },
      Action: 's3:PutObject',
      Resource: resourceArn,
    },
  ]
}

export interface BuildAlbWafOptions {
  slug: string
  environment: EnvironmentType
  albLogicalId: string
  config?: WafConfig
}

export interface BuiltAlbWaf {
  resources: Record<string, CloudFormationResource>
  outputs: Record<string, { Description: string, Value: unknown, Export?: { Name: unknown } }>
  logicalIds: {
    webAcl: string
    association: string
    ipSet?: string
  }
}

const OPTIONAL_MANAGED_RULES: Readonly<Record<string, { name: string, vendorName: string, ruleName: string }>> = {
  knownbadinputs: { name: 'AWSKnownBadInputs', ...Security.ManagedRuleGroups.KnownBadInputs },
  sqlinjection: { name: 'AWSSQLi', ...Security.ManagedRuleGroups.SqlDatabase },
  sqli: { name: 'AWSSQLi', ...Security.ManagedRuleGroups.SqlDatabase },
  ipreputation: { name: 'AWSIPReputationList', ...Security.ManagedRuleGroups.AmazonIpReputation },
  anonymousip: { name: 'AWSAnonymousIPList', ...Security.ManagedRuleGroups.AnonymousIpList },
  linux: { name: 'AWSLinuxOS', ...Security.ManagedRuleGroups.LinuxOS },
  posix: { name: 'AWSPosixOS', ...Security.ManagedRuleGroups.PosixOS },
  unix: { name: 'AWSPosixOS', ...Security.ManagedRuleGroups.PosixOS },
  botcontrol: { name: 'AWSBotControl', ...Security.ManagedRuleGroups.BotControl },
}

/**
 * Build a regional `AWS::WAFv2::WebACL` (with `AWSManagedRulesCommonRuleSet`
 * enabled by default) and an `AWS::WAFv2::WebACLAssociation` bound to an ALB.
 */
export function buildAlbWafResources(options: BuildAlbWafOptions): BuiltAlbWaf {
  const { slug, environment, albLogicalId, config = {} } = options
  const overrideAction = config.mode === 'count' ? 'count' : 'none'

  let { webAcl, logicalId: webAclLogicalId } = Security.createFirewall({
    slug: `${slug}-alb`,
    environment,
    scope: 'REGIONAL',
    defaultAction: 'allow',
  })

  const resources: Record<string, CloudFormationResource> = {}
  let ipSetLogicalId: string | undefined
  let priority = 10

  // Always include the AWS Managed Core Rule Set.
  webAcl = Security.addManagedRules(webAcl, {
    name: 'AWSCoreRuleSet',
    priority,
    ...Security.ManagedRuleGroups.CoreRuleSet,
    excludedRules: config.excludedRules,
    overrideAction,
  })
  priority += 10

  const addedManaged = new Set<string>(['AWSManagedRulesCommonRuleSet'])
  for (const rawRule of config.rules ?? []) {
    const key = rawRule.toLowerCase().replace(/[^a-z0-9]/g, '')
    if (key === 'common' || key === 'core' || key === 'coreruleset') continue
    const managed = OPTIONAL_MANAGED_RULES[key]
    if (!managed || addedManaged.has(managed.ruleName)) continue
    addedManaged.add(managed.ruleName)
    webAcl = Security.addManagedRules(webAcl, {
      name: managed.name,
      priority,
      vendorName: managed.vendorName,
      ruleName: managed.ruleName,
      overrideAction,
    })
    priority += 10
  }

  if (typeof config.rateLimit === 'number' && Number.isFinite(config.rateLimit) && config.rateLimit > 0) {
    webAcl = Security.setRateLimit(webAcl, {
      name: 'RateLimitRule',
      priority,
      // AWS WAFv2 requires a minimum limit of 100 requests per 5-minute window.
      requestsPerWindow: Math.max(100, Math.round(config.rateLimit)),
    })
    priority += 10
  }

  if (Array.isArray(config.blockCountries) && config.blockCountries.length > 0) {
    webAcl = Security.blockCountries(webAcl, {
      name: 'GeoBlockRule',
      priority,
      countryCodes: config.blockCountries,
    })
    priority += 10
  }

  if (Array.isArray(config.blockIps) && config.blockIps.length > 0) {
    const blocked = Security.blockIpAddresses(
      webAcl,
      {
        name: 'IpBlockRule',
        priority,
        ipAddresses: config.blockIps,
      },
      `${slug}-alb`,
      environment,
    )
    webAcl = blocked.webAcl
    ipSetLogicalId = blocked.ipSetLogicalId
    resources[blocked.ipSetLogicalId] = blocked.ipSet
  }

  resources[webAclLogicalId] = webAcl

  const associationLogicalId = `${webAclLogicalId}Association`
  const association: WAFv2WebACLAssociation = {
    Type: 'AWS::WAFv2::WebACLAssociation',
    Properties: {
      ResourceArn: { Ref: albLogicalId },
      WebACLArn: { 'Fn::GetAtt': [webAclLogicalId, 'Arn'] },
    },
    DependsOn: [webAclLogicalId, albLogicalId],
  }
  resources[associationLogicalId] = association

  const outputs: BuiltAlbWaf['outputs'] = {
    AlbWebACLArn: {
      Description: 'Regional AWS WAFv2 Web ACL ARN associated with the Application Load Balancer',
      Value: { 'Fn::GetAtt': [webAclLogicalId, 'Arn'] },
      Export: { Name: { 'Fn::Sub': '${AWS::StackName}-alb-waf-arn' } },
    },
  }

  return {
    resources,
    outputs,
    logicalIds: {
      webAcl: webAclLogicalId,
      association: associationLogicalId,
      ...(ipSetLogicalId ? { ipSet: ipSetLogicalId } : {}),
    },
  }
}
