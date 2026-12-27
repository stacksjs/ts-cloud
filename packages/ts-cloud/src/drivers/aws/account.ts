/**
 * The AWS account side of a project that does not own its box: buckets,
 * IAM identities, budgets and alarms, declared in `cloud.config.ts` and
 * converged by `cloud account:apply` (and by a Stacks deploy).
 *
 * The lightweight AWS driver reconciles budgets and alarms while it
 * provisions the box it owns, and CloudFormation creates `infrastructure.storage`
 * buckets. Neither runs for a project deployed over SSH, which includes every
 * tenant on a shared host (`cloud.attachTo`), so those projects had no way to
 * declare their own buckets, least-privilege keys, budgets or alarms. This
 * module is that way:
 *
 * - **Buckets** (`infrastructure.storage`, S3 entries): created in their region
 *   when missing; every public-access block on; SSE-S3 (or SSE-KMS); versioning
 *   and lifecycle rules as declared; requests without TLS refused; tagged.
 * - **Alarms** (`compute.monitoring.alarms`): on the EC2 instance behind the
 *   SSH host, found by its address. A box the project does not own gets no
 *   recover action.
 * - **Budgets** (`infrastructure.budget`, `infrastructure.budgets`), as on the
 *   AWS driver, with `notify.alarmTopic` reaching the alarm topic.
 * - **Identities** (`infrastructure.identities`): only with `identities: true`,
 *   which needs credentials allowed to manage IAM. Each is an IAM user
 *   `<slug>-<name>` under the path `/ts-cloud/<slug>/` with one inline policy.
 *   A deploy never converges them, so a deploy key cannot widen its own rights.
 *
 * Nothing is deleted except what ts-cloud named for this project and config no
 * longer declares (budgets, alarms). Buckets and IAM users are never removed:
 * a stale identity is reported for a person to delete.
 */
import type { CloudConfig, IamPolicyStatement, IdentityConfig, ServerAlarmsConfig, StorageItemConfig } from '@ts-cloud/core'
import type { BudgetsClient } from '../../aws/budgets'
import type { CloudWatchClient } from '../../aws/cloudwatch'
import type { EC2Client } from '../../aws/ec2'
import type { IAMClient } from '../../aws/iam'
import type { S3Client } from '../../aws/s3'
import type { SNSClient } from '../../aws/sns'
import type { ResolvedJobMachine } from './job-machine'
import { ensureBucketRequiresTls } from '../../aws/bucket-transport'
import { alarmTopicName, boxAlarmPrefix, buildBoxAlarms, ensureAlarmTopic, reconcileBoxAlarms } from './alarms'
import { reconcileAwsBudget, reconcileNamedAwsBudgets } from './budget'
import { awsErrorIs, awsResourceTags, projectResourceTags } from './provision'

/**
 * The inline policy name earlier ts-cloud versions gave identities. Identities
 * now carry a customer-managed policy (IAM caps a user's inline policies at
 * 2,048 characters in all, too little for a scoped launcher); a leftover
 * inline policy of this name is removed.
 */
export const IDENTITY_POLICY = 'ts-cloud-identity'

/** IAM's size limit for a customer-managed policy document. */
const MANAGED_POLICY_LIMIT = 6144

type S3Api = Pick<S3Client,
  | 'headBucket' | 'createBucket' | 'putPublicAccessBlock' | 'putBucketEncryption' | 'putBucketVersioning'
  | 'putBucketLifecycleConfiguration' | 'putBucketTagging' | 'getBucketPolicy' | 'putBucketPolicy'>

/** The AWS calls account:apply makes, injectable for tests. */
export interface AccountApi {
  accountId: () => Promise<string>
  s3: (region: string) => S3Api
  ec2: (region: string) => Pick<EC2Client, 'describeInstances'>
  cloudwatch: (region: string) => Pick<CloudWatchClient, 'describeAlarms' | 'putMetricAlarm' | 'deleteAlarms'>
  sns: (region: string) => Pick<SNSClient, 'createTopic' | 'listSubscriptionsByTopic' | 'subscribe' | 'getTopicAttributes' | 'setTopicAttributes'>
  budgets: Pick<BudgetsClient,
    | 'describeBudget' | 'describeBudgets' | 'createBudget' | 'updateBudget' | 'deleteBudget' | 'describeNotificationsForBudget'
    | 'describeSubscribersForNotification' | 'createNotification' | 'deleteNotification' | 'isCostAllocationTagActive' | 'activateCostAllocationTags'>
  iam: Pick<IAMClient,
    | 'getUser' | 'createUser' | 'listUserPolicies' | 'deleteUserPolicy' | 'listAccessKeys' | 'createAccessKey' | 'deleteAccessKey' | 'listUsers'
    | 'createPolicy' | 'getPolicy' | 'getPolicyVersion' | 'listPolicyVersions' | 'createPolicyVersion' | 'deletePolicyVersion'
    | 'attachUserPolicy' | 'detachUserPolicy' | 'listAttachedUserPolicies'>
}

/**
 * A run that failed part of the way. Its `result` holds what was done before,
 * above all any access key already created: IAM returns a secret only once,
 * so the caller must still store those keys.
 */
export class AccountApplyError extends Error {
  override name = 'AccountApplyError'
  constructor(message: string, readonly result: AccountApplyResult, options?: { cause?: unknown }) {
    super(message, options)
  }
}

/** IAM tag values allow letters, digits, spaces and `_.:/=+-@`, at most 256 characters. */
export function iamTagValue(value: string): string {
  return value.replace(/[^\p{L}\p{Z}\p{N}_.:/=+\-@]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 256)
}

export interface AccountApplyOptions {
  environment: string
  /**
   * The SSH host's address, to find the EC2 instance alarms watch. Without it
   * (or when it is not an instance in the project's region) alarms are skipped
   * with a warning.
   */
  hostAddress?: string
  /** Converge `infrastructure.identities` too. Needs IAM rights; never part of a deploy. */
  identities?: boolean
  /** Identity names whose access key is replaced. */
  rotate?: readonly string[]
  /** May a new access key be created? False when nowhere was given to put its secret. */
  canStoreKeys?: boolean
  /** Report what would change, change nothing. */
  dryRun?: boolean
  log?: (line: string) => void
  warn?: (line: string) => void
}

export interface IdentityKey {
  identity: string
  user: string
  accessKeyId: string
  secretAccessKey: string
}

export interface AccountApplyResult {
  changes: string[]
  warnings: string[]
  /** Access keys created by this run, to be stored by the caller and never logged. */
  keys: IdentityKey[]
  /** The alarm topic, when alarms notify one. */
  alarmTopicArn?: string
}

/** True when config declares anything this module converges. */
export function hasAccountDeclarations(config: CloudConfig, options: { identities?: boolean } = {}): boolean {
  const infra = config.infrastructure
  return Boolean(
    s3StorageEntries(config).length
    || infra?.budget
    || Object.keys(infra?.budgets ?? {}).length
    || serverAlarms(config)
    || (options.identities && Object.keys(infra?.identities ?? {}).length),
  )
}

/** `compute.monitoring.alarms`, when monitoring is an object that declares them. */
function serverAlarms(config: CloudConfig): ServerAlarmsConfig | undefined {
  const monitoring = config.infrastructure?.compute?.monitoring
  return typeof monitoring === 'object' && monitoring ? monitoring.alarms : undefined
}

/** `<slug>-<name>`, within IAM's 64-character limit for user names. */
export function identityUserName(slug: string, name: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(name)) throw new Error(`infrastructure.identities: ${name} must be letters, digits and dashes`)
  const user = `${slug}-${name}`
  if (user.length > 64) throw new Error(`The IAM user name ${user} is longer than IAM's 64 characters`)
  return user
}

/** The IAM path every identity of a project lives under, so stale ones can be found. */
export function identityPath(slug: string): string {
  return `/ts-cloud/${slug}/`
}

/** The policy document of an identity. Validated, so a typo fails before IAM sees it. */
export function identityPolicy(name: string, identity: IdentityConfig): { Version: '2012-10-17', Statement: IamPolicyStatement[] } {
  if (!identity.statements?.length) throw new Error(`infrastructure.identities.${name} has no statements`)
  for (const [i, statement] of identity.statements.entries()) {
    const at = `infrastructure.identities.${name}.statements[${i}]`
    if (statement.Effect !== 'Allow' && statement.Effect !== 'Deny') throw new Error(`${at}.Effect must be Allow or Deny`)
    const actions = [statement.Action].flat()
    if (!actions.length || actions.some(a => typeof a !== 'string' || !/^[a-z0-9-]+:[A-Za-z0-9*]+$/.test(a)))
      throw new Error(`${at}.Action must be service:Action names`)
    if (statement.Effect === 'Allow' && actions.some(a => a === '*' || a.endsWith(':*')) && [statement.Resource].flat().includes('*'))
      throw new Error(`${at} allows every action of a service on every resource; name the actions and resources`)
    if (![statement.Resource].flat().length) throw new Error(`${at}.Resource is empty`)
  }
  const document = { Version: '2012-10-17' as const, Statement: identity.statements }
  if (JSON.stringify(document).length > MANAGED_POLICY_LIMIT)
    throw new Error(`infrastructure.identities.${name}: the policy is longer than the ${MANAGED_POLICY_LIMIT} characters IAM allows a managed policy`)
  return document
}

/** The customer-managed policy of an identity: `ts-cloud-<slug>-<name>`. */
export function identityPolicyName(slug: string, name: string): string {
  const policy = `ts-cloud-${slug}-${name}`
  if (policy.length > 128) throw new Error(`The IAM policy name ${policy} is longer than IAM's 128 characters`)
  return policy
}

/** Two policy documents say the same thing (IAM returns its copy URL-encoded). */
function samePolicy(stored: string | undefined, wanted: string): boolean {
  if (!stored) return false
  let text = stored
  try { text = decodeURIComponent(stored) }
  catch {}
  try { return JSON.stringify(JSON.parse(text)) === JSON.stringify(JSON.parse(wanted)) }
  catch { return false }
}

/**
 * Converge an identity's managed policy to `document`, returning its ARN and
 * whether it changed. A changed document becomes a new default version; IAM
 * keeps five versions, so the oldest non-default one goes first when full.
 */
async function convergeManagedPolicy(
  iam: AccountApi['iam'],
  arn: string,
  create: { PolicyName: string, Path: string, Description: string, Tags: Array<{ Key: string, Value: string }> },
  document: string,
): Promise<'created' | 'updated' | 'unchanged'> {
  let policy
  try { policy = await iam.getPolicy({ PolicyArn: arn }) }
  catch (error) {
    if (!awsErrorIs(error, 'NoSuchEntity')) throw error
    await iam.createPolicy({ ...create, PolicyDocument: document })
    return 'created'
  }
  if (policy.DefaultVersionId) {
    const current = await iam.getPolicyVersion({ PolicyArn: arn, VersionId: policy.DefaultVersionId })
    if (samePolicy(current.Document, document)) return 'unchanged'
  }
  const versions = (await iam.listPolicyVersions({ PolicyArn: arn })).Versions ?? []
  if (versions.length >= 5) {
    const oldest = versions
      .filter(v => !v.IsDefaultVersion)
      .sort((a, b) => String(a.CreateDate ?? '').localeCompare(String(b.CreateDate ?? '')))[0]
    if (oldest) await iam.deletePolicyVersion({ PolicyArn: arn, VersionId: oldest.VersionId })
  }
  await iam.createPolicyVersion({ PolicyArn: arn, PolicyDocument: document, SetAsDefault: true })
  return 'updated'
}

/** The S3 entries of `infrastructure.storage` (not EFS), with their bucket names and regions. */
export function s3StorageEntries(config: CloudConfig, environment = 'production'): Array<{ key: string, bucket: string, region: string, item: StorageItemConfig }> {
  const storage = config.infrastructure?.storage ?? {}
  return Object.entries(storage)
    .filter(([, item]) => item && item.type !== 'efs')
    .map(([key, item]) => ({
      key,
      bucket: item.bucket ?? `${config.project.slug}-${environment}-${key}`,
      region: item.region ?? config.project.region ?? 'us-east-1',
      item,
    }))
}

/** Read access to a bucket, or one prefix of it. */
export function s3ReadStatements(bucket: string, prefix = ''): IamPolicyStatement[] {
  const objects = `arn:aws:s3:::${bucket}/${prefix}*`
  return [
    { Effect: 'Allow', Action: 's3:ListBucket', Resource: `arn:aws:s3:::${bucket}`, ...(prefix ? { Condition: { StringLike: { 's3:prefix': [`${prefix}*`] } } } : {}) },
    { Effect: 'Allow', Action: 's3:GetObject', Resource: objects },
  ]
}

/** Read, write and delete under one prefix of a bucket (and list it). */
export function s3ReadWriteStatements(bucket: string, prefix = ''): IamPolicyStatement[] {
  const [list] = s3ReadStatements(bucket, prefix)
  return [
    list!,
    { Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload', 's3:ListMultipartUploadParts'], Resource: `arn:aws:s3:::${bucket}/${prefix}*` },
  ]
}

/**
 * Everything a deploy calls when it converges this project's account-level
 * declarations (buckets, box alarms and their topic, budgets), and nothing
 * else: give it to the identity that deploys, so its rights follow the config.
 * Identities are never part of it, so a deploy cannot widen its own rights.
 */
export function accountReconcileStatements(config: CloudConfig, environment = 'production', accountId = '*'): IamPolicyStatement[] {
  const slug = config.project.slug
  const region = config.project.region ?? 'us-east-1'
  const statements: IamPolicyStatement[] = []
  const buckets = s3StorageEntries(config, environment).map(entry => `arn:aws:s3:::${entry.bucket}`)
  if (buckets.length) {
    statements.push({
      Sid: 'AccountBuckets',
      Effect: 'Allow',
      Action: [
        's3:ListBucket', 's3:CreateBucket', 's3:PutBucketPublicAccessBlock', 's3:PutEncryptionConfiguration', 's3:PutBucketVersioning',
        's3:PutLifecycleConfiguration', 's3:PutBucketTagging', 's3:GetBucketPolicy', 's3:PutBucketPolicy',
      ],
      Resource: buckets,
    })
  }
  if (serverAlarms(config)) {
    statements.push(
      { Sid: 'AccountFindHost', Effect: 'Allow', Action: ['ec2:DescribeInstances', 'cloudwatch:DescribeAlarms'], Resource: '*' },
      {
        Sid: 'AccountAlarms',
        Effect: 'Allow',
        Action: ['cloudwatch:PutMetricAlarm', 'cloudwatch:DeleteAlarms', 'cloudwatch:TagResource'],
        Resource: `arn:aws:cloudwatch:${region}:${accountId}:alarm:${boxAlarmPrefix(slug, environment)}*`,
      },
      {
        Sid: 'AccountAlarmTopic',
        Effect: 'Allow',
        Action: ['sns:CreateTopic', 'sns:TagResource', 'sns:ListSubscriptionsByTopic', 'sns:Subscribe', 'sns:GetTopicAttributes', 'sns:SetTopicAttributes'],
        Resource: `arn:aws:sns:${region}:${accountId}:${alarmTopicName(slug, environment)}`,
      },
    )
  }
  const infra = config.infrastructure
  if (infra?.budget || Object.keys(infra?.budgets ?? {}).length) {
    statements.push(
      { Sid: 'AccountReadBudgets', Effect: 'Allow', Action: ['budgets:ViewBudget', 'ce:ListCostAllocationTags'], Resource: '*' },
      { Sid: 'AccountBudgets', Effect: 'Allow', Action: ['budgets:ModifyBudget'], Resource: `arn:aws:budgets::${accountId}:budget/ts-cloud-${slug}*` },
    )
  }
  return statements
}

/**
 * Everything the launcher of a job machine (`job:run`, `job:reap`, the app's
 * own scheduled launches) calls in EC2 and SSM, limited to the job's region
 * and to resources tagged for the project. The artifact bucket is not here:
 * the launcher reaches it with the job's writer key.
 */
export function jobLauncherStatements(job: Pick<ResolvedJobMachine, 'project' | 'region'>, accountId = '*'): IamPolicyStatement[] {
  const arn = (type: string): string => `arn:aws:ec2:${job.region}:${accountId}:${type}/*`
  const tagged = { StringEquals: { 'aws:ResourceTag/Project': job.project } }
  const tagging = { StringEquals: { 'aws:RequestTag/Project': job.project } }
  return [
    // Describe* has no resource-level permissions.
    { Sid: 'JobDescribe', Effect: 'Allow', Action: ['ec2:DescribeInstances', 'ec2:DescribeSecurityGroups', 'ec2:DescribeKeyPairs', 'ec2:DescribeImages'], Resource: '*', Condition: { StringEquals: { 'aws:RequestedRegion': job.region } } },
    { Sid: 'JobImage', Effect: 'Allow', Action: 'ssm:GetParameter', Resource: `arn:aws:ssm:${job.region}::parameter/aws/service/canonical/*` },
    // Created resources must carry the project tag...
    { Sid: 'JobCreateTagged', Effect: 'Allow', Action: ['ec2:RunInstances', 'ec2:CreateSecurityGroup', 'ec2:ImportKeyPair'], Resource: [arn('instance'), arn('volume'), arn('security-group'), arn('key-pair')], Condition: tagging },
    // ...and are tagged as they are created, by no other call.
    { Sid: 'JobTagOnCreate', Effect: 'Allow', Action: 'ec2:CreateTags', Resource: [arn('instance'), arn('volume'), arn('security-group'), arn('key-pair')], Condition: { StringEquals: { 'ec2:CreateAction': ['RunInstances', 'CreateSecurityGroup', 'ImportKeyPair'] } } },
    // What a launch uses without creating: the image, the default VPC's subnet and its new interface.
    // A spot launch is also a spot-instances-request, which carries no tags of its own.
    { Sid: 'JobLaunchUses', Effect: 'Allow', Action: ['ec2:RunInstances', 'ec2:CreateSecurityGroup'], Resource: [`arn:aws:ec2:${job.region}::image/*`, arn('subnet'), arn('network-interface'), arn('vpc'), arn('spot-instances-request')] },
    // A launch names the run's own (tagged) group and key pair.
    { Sid: 'JobLaunchTaggedInputs', Effect: 'Allow', Action: 'ec2:RunInstances', Resource: [arn('security-group'), arn('key-pair')], Condition: tagged },
    { Sid: 'JobManageTagged', Effect: 'Allow', Action: ['ec2:AuthorizeSecurityGroupIngress', 'ec2:DeleteSecurityGroup', 'ec2:TerminateInstances', 'ec2:DeleteKeyPair'], Resource: [arn('instance'), arn('security-group'), arn('key-pair')], Condition: tagged },
  ]
}

function lifecycleRules(key: string, item: StorageItemConfig): Parameters<S3Client['putBucketLifecycleConfiguration']>[1] {
  return (item.lifecycleRules ?? []).map((rule, i) => {
    const id = rule.id ?? `${key}-${i + 1}`
    const transitions = (rule.transitions ?? []).map((t) => {
      if (!t.storageClass || !(Number(t.days) >= 0)) throw new Error(`infrastructure.storage.${key}.lifecycleRules ${id}: a transition needs days and storageClass`)
      return { Days: t.days!, StorageClass: t.storageClass }
    })
    for (const t of transitions) {
      if (rule.expirationDays !== undefined && t.Days >= rule.expirationDays)
        throw new Error(`infrastructure.storage.${key}.lifecycleRules ${id}: the transition at ${t.Days} days is not before expiry at ${rule.expirationDays}`)
    }
    return {
      ID: id,
      Status: rule.enabled === false ? 'Disabled' as const : 'Enabled' as const,
      Filter: { Prefix: rule.prefix ?? '' },
      ...(rule.expirationDays ? { Expiration: { Days: rule.expirationDays } } : {}),
      ...(transitions.length ? { Transitions: transitions } : {}),
      ...(rule.noncurrentVersionExpirationDays ? { NoncurrentVersionExpiration: { NoncurrentDays: rule.noncurrentVersionExpirationDays } } : {}),
      ...(rule.abortIncompleteMultipartUploadDays ? { AbortIncompleteMultipartUpload: { DaysAfterInitiation: rule.abortIncompleteMultipartUploadDays } } : {}),
    }
  })
}

async function applyBuckets(api: AccountApi, config: CloudConfig, environment: string, options: AccountApplyOptions, result: AccountApplyResult): Promise<void> {
  const slug = config.project.slug
  for (const { key, bucket, region, item } of s3StorageEntries(config, environment)) {
    if (item.public) throw new Error(`infrastructure.storage.${key}: a public bucket is served through CloudFront and is not reconciled by account:apply`)
    if (item.policy?.length) result.warnings.push(`infrastructure.storage.${key}.policy is applied by CloudFormation only; account:apply adds just the TLS-only deny`)
    const rules = lifecycleRules(key, item)
    const tags = awsResourceTags(slug, environment, 'storage', projectResourceTags(config))
    if (options.dryRun) {
      result.changes.push(`bucket ${bucket} (${region}): private, encrypted${item.versioning ? ', versioned' : ''}, TLS only${rules.length ? `, ${rules.length} lifecycle rule(s)` : ''}`)
      continue
    }
    const s3 = api.s3(region)
    let head: { exists: boolean, region?: string }
    try { head = await s3.headBucket(bucket) }
    catch (error) {
      if (awsErrorIs(error, 'Forbidden', 'AccessDenied') || (error as { statusCode?: number })?.statusCode === 403)
        throw new Error(`The bucket ${bucket} exists but these credentials cannot reach it: it belongs to another account, or the credentials lack s3 rights on it`)
      throw error
    }
    if (head.exists && head.region && head.region !== region)
      throw new Error(`The bucket ${bucket} is in ${head.region}, but infrastructure.storage.${key} says ${region}`)
    if (!head.exists) {
      await s3.createBucket(bucket)
      result.changes.push(`created bucket ${bucket} in ${region}`)
    }
    await s3.putPublicAccessBlock(bucket, { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true })
    const kms = item.encryption === 'kms'
    await s3.putBucketEncryption(bucket, kms ? 'aws:kms' : 'AES256', kms ? item.kmsKeyArn : undefined)
    if (item.versioning !== undefined) await s3.putBucketVersioning(bucket, item.versioning ? 'Enabled' : 'Suspended')
    if (rules.length) await s3.putBucketLifecycleConfiguration(bucket, rules)
    await s3.putBucketTagging(bucket, tags)
    if (await ensureBucketRequiresTls(s3, bucket)) result.changes.push(`bucket ${bucket} now refuses requests without TLS`)
    result.changes.push(`bucket ${bucket}: private, ${kms ? 'SSE-KMS' : 'SSE-S3'}${item.versioning ? ', versioned' : ''}${rules.length ? `, ${rules.length} lifecycle rule(s)` : ''}`)
  }
}

/** The EC2 instance an SSH host address belongs to, in the project's region. */
async function findHostInstance(api: AccountApi, region: string, address: string): Promise<{ id: string, tags: Array<{ Key?: string, Value?: string }> } | null> {
  const ec2 = api.ec2(region)
  for (const name of ['ip-address', 'network-interface.addresses.association.public-ip', 'private-ip-address']) {
    const found = (await ec2.describeInstances({ Filters: [{ Name: name, Values: [address] }, { Name: 'instance-state-name', Values: ['pending', 'running', 'stopping', 'stopped'] }] }))
      .Reservations?.flatMap(r => r.Instances ?? []) ?? []
    const instance = found[0]
    if (instance?.InstanceId) return { id: instance.InstanceId, tags: instance.Tags ?? [] }
  }
  return null
}

async function applyAlarms(api: AccountApi, config: CloudConfig, environment: string, options: AccountApplyOptions, result: AccountApplyResult, needsTopicForBudgets: boolean): Promise<void> {
  const slug = config.project.slug
  const alarms = serverAlarms(config)
  const region = config.project.region ?? 'us-east-1'
  if (!alarms) {
    if (needsTopicForBudgets) throw new Error('A budget asks for notify.alarmTopic, but compute.monitoring.alarms is not declared')
    if (!options.dryRun) {
      const removed = await reconcileBoxAlarms(api.cloudwatch(region), slug, environment, [])
      result.changes.push(...removed.deleted.map(name => `deleted alarm ${name}`))
    }
    return
  }
  const extraTags = projectResourceTags(config)
  if (options.dryRun) {
    result.changes.push(`alarm topic ${alarmTopicName(slug, environment)}${alarms.notify?.endpoints?.length ? ` with ${alarms.notify.endpoints.length} HTTPS endpoint(s)` : ''}`)
  }
  else {
    result.alarmTopicArn = await ensureAlarmTopic(api.sns(region), slug, environment, alarms.notify, extraTags, { allowBudgets: needsTopicForBudgets })
  }
  if (!options.hostAddress) {
    result.warnings.push('compute.monitoring.alarms: no host address to find the instance by; box alarms skipped')
    return
  }
  const instance = await findHostInstance(api, region, options.hostAddress)
  if (!instance) {
    result.warnings.push(`compute.monitoring.alarms: ${options.hostAddress} is not an EC2 instance in ${region}; box alarms skipped`)
    return
  }
  const owns = instance.tags.some(t => t.Key === 'Project' && t.Value === slug)
  const desired = buildBoxAlarms({ slug, environment, region, instanceId: instance.id, alarms, topicArn: result.alarmTopicArn, extraTags, ownsInstance: owns })
  if (options.dryRun) {
    result.changes.push(...desired.map(a => `alarm ${a.AlarmName} on ${instance.id}${owns ? '' : ' (shared host: notify only)'}`))
    return
  }
  const { put, deleted } = await reconcileBoxAlarms(api.cloudwatch(region), slug, environment, desired)
  result.changes.push(...put.map(name => `alarm ${name} on ${instance.id}${owns ? '' : ' (shared host: notify only)'}`), ...deleted.map(name => `deleted alarm ${name}`))
}

async function applyBudgets(api: AccountApi, config: CloudConfig, options: AccountApplyOptions, result: AccountApplyResult): Promise<void> {
  const warn = (line: string): void => { result.warnings.push(line) }
  if (options.dryRun) {
    const infra = config.infrastructure
    if (infra?.budget) result.changes.push(`budget ts-cloud-${config.project.slug}: ${infra.budget.monthly} ${infra.budget.currency ?? 'USD'} a month`)
    for (const [name, b] of Object.entries(infra?.budgets ?? {}))
      result.changes.push(`budget ts-cloud-${config.project.slug}.${name}: ${b.monthly} ${b.currency ?? 'USD'} a month${b.regions?.length ? ` in ${b.regions.join(', ')}` : ''}`)
    return
  }
  const accountId = await api.accountId()
  result.changes.push(...await reconcileAwsBudget(api.budgets, accountId, config, warn, { alarmTopicArn: result.alarmTopicArn }))
  result.changes.push(...await reconcileNamedAwsBudgets(api.budgets, accountId, config, warn, { alarmTopicArn: result.alarmTopicArn }))
}

async function applyIdentities(api: AccountApi, config: CloudConfig, options: AccountApplyOptions, result: AccountApplyResult): Promise<void> {
  const slug = config.project.slug
  const declared = config.infrastructure?.identities ?? {}
  const path = identityPath(slug)
  const rotate = new Set(options.rotate ?? [])
  for (const name of rotate) {
    if (!declared[name]) throw new Error(`--rotate ${name}: infrastructure.identities has no ${name}`)
  }

  // Budgets can filter on Project only once it is an active cost-allocation tag.
  if (options.dryRun) result.changes.push('activate the Project cost-allocation tag if it is not active')
  else if (!await api.budgets.isCostAllocationTagActive('Project').catch(() => false)) {
    try {
      await api.budgets.activateCostAllocationTags(['Project'])
      result.changes.push('activated the Project cost-allocation tag (budgets filter on it once billing data catches up, within a day)')
    }
    catch (error) {
      result.warnings.push(`Could not activate the Project cost-allocation tag: ${(error as Error).message}`)
    }
  }

  // Every identity is checked before IAM is touched, so a mistake in the
  // second cannot leave the first half made.
  const documents = Object.fromEntries(Object.entries(declared).map(([name, identity]) => {
    identityUserName(slug, name)
    identityPolicyName(slug, name)
    return [name, JSON.stringify(identityPolicy(name, identity))]
  }))

  for (const [name, identity] of Object.entries(declared)) {
    const user = identityUserName(slug, name)
    const policy = documents[name]!
    if (options.dryRun) {
      result.changes.push(`identity ${user}: ${identity.statements.length} statement(s)${rotate.has(name) ? ', new access key' : ''}`)
      continue
    }
    let created = false
    try { await api.iam.getUser({ UserName: user }) }
    catch (error) {
      if (!awsErrorIs(error, 'NoSuchEntity')) throw error
      await api.iam.createUser({
        UserName: user,
        Path: path,
        Tags: [
          { Key: 'Project', Value: slug },
          { Key: 'ManagedBy', Value: 'ts-cloud' },
          { Key: 'ts-cloud:identity', Value: name },
          ...(identity.description ? [{ Key: 'ts-cloud:purpose', Value: iamTagValue(identity.description) }] : []),
        ],
      })
      created = true
      result.changes.push(`created IAM user ${user}`)
    }
    const policyName = identityPolicyName(slug, name)
    const policyArn = `arn:aws:iam::${await api.accountId()}:policy${path}${policyName}`
    const outcome = await convergeManagedPolicy(api.iam, policyArn, {
      PolicyName: policyName,
      Path: path,
      Description: `What ${user} may do, declared in infrastructure.identities.${name}`.slice(0, 1000),
      Tags: [{ Key: 'Project', Value: slug }, { Key: 'ManagedBy', Value: 'ts-cloud' }, { Key: 'ts-cloud:identity', Value: name }],
    }, policy)
    if (outcome !== 'unchanged') result.changes.push(`${outcome} policy ${policyName} (${identity.statements.length} statement(s))`)

    // The declared statements are all it may do: its own policy is the only
    // one attached, and no inline policy is left.
    const attached = (await api.iam.listAttachedUserPolicies({ UserName: user })).AttachedPolicies ?? []
    if (!attached.some(p => p.PolicyArn === policyArn)) {
      await api.iam.attachUserPolicy({ UserName: user, PolicyArn: policyArn })
      result.changes.push(`attached ${policyName} to ${user}`)
    }
    for (const other of attached.filter(p => p.PolicyArn !== policyArn)) {
      await api.iam.detachUserPolicy({ UserName: user, PolicyArn: other.PolicyArn })
      result.changes.push(`detached ${other.PolicyName} from ${user}`)
    }
    const inline = (await api.iam.listUserPolicies({ UserName: user })).PolicyNames ?? []
    for (const other of inline) {
      await api.iam.deleteUserPolicy({ UserName: user, PolicyName: other })
      result.changes.push(`removed inline policy ${other} from ${user}`)
    }

    const existing = (await api.iam.listAccessKeys({ UserName: user })).AccessKeyMetadata.map(k => k.AccessKeyId)
    if (created || !existing.length || rotate.has(name)) {
      if (options.canStoreKeys === false)
        throw new Error(`${user} needs a new access key, and its secret is shown only once: pass --credentials-out <file> (or - for stdout)`)
      const removed: string[] = []
      if (existing.length >= 2) {
        await api.iam.deleteAccessKey({ UserName: user, AccessKeyId: existing[0]! })
        removed.push(existing[0]!)
      }
      const key = (await api.iam.createAccessKey({ UserName: user })).AccessKey
      if (!key.AccessKeyId || !key.SecretAccessKey) throw new Error(`IAM created an access key for ${user} but did not return its secret`)
      result.keys.push({ identity: name, user, accessKeyId: key.AccessKeyId, secretAccessKey: key.SecretAccessKey })
      result.changes.push(`new access key for ${user}`)
      // The previous key is left active on rotation: the caller deletes it
      // once the new one is stored and in use (`cloud account:apply` says how).
      if (rotate.has(name) && existing.filter(id => !removed.includes(id)).length)
        result.warnings.push(`${user} still has its previous access key ${existing.filter(id => !removed.includes(id)).join(', ')}: delete it once the new key is deployed`)
    }
  }

  const listed = await api.iam.listUsers({ PathPrefix: path })
  const wanted = new Set(Object.keys(declared).map(name => identityUserName(slug, name)))
  for (const stale of (listed.Users ?? []).map(u => u.UserName).filter((u): u is string => !!u && !wanted.has(u)))
    result.warnings.push(`IAM user ${stale} is no longer declared in infrastructure.identities; delete it once nothing uses its key`)
}

/**
 * Converge the account-level declarations of a project. Budgets, alarms and
 * buckets every time; identities only with `identities: true`.
 */
export async function applyAwsAccount(api: AccountApi, config: CloudConfig, options: AccountApplyOptions): Promise<AccountApplyResult> {
  const result: AccountApplyResult = { changes: [], warnings: [], keys: [] }
  const environment = options.environment
  const budgets = [config.infrastructure?.budget, ...Object.values(config.infrastructure?.budgets ?? {})].filter(Boolean)
  const needsTopicForBudgets = budgets.some(b => b!.notify?.alarmTopic)

  try {
    if (options.identities) await applyIdentities(api, config, options, result)
    await applyBuckets(api, config, environment, options, result)
    await applyAlarms(api, config, environment, options, result, needsTopicForBudgets)
    await applyBudgets(api, config, options, result)
  }
  catch (error) {
    for (const line of result.changes) options.log?.(line)
    for (const line of result.warnings) options.warn?.(line)
    throw new AccountApplyError((error as Error).message ?? String(error), result, { cause: error })
  }

  for (const line of result.changes) options.log?.(line)
  for (const line of result.warnings) options.warn?.(line)
  return result
}

/** The real clients, from the ambient AWS credentials. */
export async function awsAccountApi(): Promise<AccountApi> {
  const [{ S3Client }, { EC2Client }, { CloudWatchClient }, { SNSClient }, { BudgetsClient }, { IAMClient }, { STSClient }] = await Promise.all([
    import('../../aws/s3'),
    import('../../aws/ec2'),
    import('../../aws/cloudwatch'),
    import('../../aws/sns'),
    import('../../aws/budgets'),
    import('../../aws/iam'),
    import('../../aws/sts'),
  ])
  let accountId: string | undefined
  return {
    accountId: async () => {
      accountId ??= (await new STSClient('us-east-1').getCallerIdentity()).Account
      if (!accountId) throw new Error('Could not read the AWS account id')
      return accountId
    },
    s3: region => new S3Client(region),
    ec2: region => new EC2Client(region),
    cloudwatch: region => new CloudWatchClient(region),
    sns: region => new SNSClient(region),
    budgets: new BudgetsClient(),
    iam: new IAMClient('us-east-1'),
  }
}

/** Converge with the ambient credentials: what `cloud account:apply` and a Stacks deploy call. */
export async function reconcileAwsAccount(config: CloudConfig, options: AccountApplyOptions): Promise<AccountApplyResult> {
  return applyAwsAccount(await awsAccountApi(), config, options)
}
