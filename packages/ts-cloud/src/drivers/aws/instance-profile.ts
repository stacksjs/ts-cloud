/**
 * The IAM role and instance profile a lightweight AWS box runs as.
 *
 * Deploys reach the box over SSM Run Command and the box pulls its releases
 * from the project's staging bucket, so it needs an instance profile granting
 * the SSM agent's core permissions and read access to that bucket. Without
 * one the first deploy fails until somebody builds IAM resources by hand.
 *
 * The profile ts-cloud creates is least-privilege: the AWS-managed
 * `AmazonSSMManagedInstanceCore` policy plus one inline policy limited to this
 * project's own bucket prefixes (release staging, and the backup prefix when
 * scheduled backups go to AWS S3). It is tagged so teardown removes only what
 * ts-cloud created. A configured `compute.server.iamInstanceProfile` is used
 * unchanged and nothing is created.
 */
import type { CloudConfig } from '@ts-cloud/core'
import type { IAMClient } from '../../aws/iam'
import { awsErrorIs, awsResourceTags, matchesAwsProjectTags, projectResourceTags } from './provision'
import { awsStagingBucketName } from './staging-bucket'

export const SSM_CORE_POLICY_ARN = 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore'
export const BOX_INLINE_POLICY_NAME = 'ts-cloud-box'

/** The IAM calls the box profile needs, so tests can supply a fake. */
export type BoxIamApi = Pick<IAMClient,
  | 'getRole' | 'createRole' | 'attachRolePolicy' | 'putRolePolicy' | 'listRoleTags'
  | 'getInstanceProfile' | 'createInstanceProfile' | 'addRoleToInstanceProfile' | 'listInstanceProfilesForRole'
  | 'removeRoleFromInstanceProfile' | 'deleteInstanceProfile' | 'detachRolePolicy' | 'deleteRolePolicy' | 'deleteRole'>

/** Name of the role and instance profile ts-cloud creates for a project's box. */
export function awsBoxRoleName(slug: string, environment: string): string {
  return `${slug}-${environment}-box`.slice(0, 64)
}

interface PolicyStatement {
  Sid: string
  Effect: 'Allow'
  Action: string | string[]
  Resource: string | string[]
  Condition?: Record<string, Record<string, string[]>>
}

/**
 * The inline policy for the box: nothing outside this project's own bucket
 * prefixes. Release staging is read-only (the box only ever downloads), and a
 * backup destination on AWS S3 gets read/write/list on its prefix alone.
 */
export function buildBoxInlinePolicy(config: CloudConfig, environment: string): { Version: '2012-10-17', Statement: PolicyStatement[] } {
  const staging = awsStagingBucketName(config.project.slug, environment)
  const statements: PolicyStatement[] = [
    {
      Sid: 'ReleaseStagingRead',
      Effect: 'Allow',
      Action: 's3:GetObject',
      // Releases, and a first-boot script too large for user data.
      Resource: [`arn:aws:s3:::${staging}/releases/*`, `arn:aws:s3:::${staging}/bootstrap/*`],
    },
  ]
  const backups = config.infrastructure?.compute?.backups
  // A backup destination with its own endpoint (Hetzner, R2) or its own keys
  // does not use the instance's credentials.
  if (backups?.enabled && backups.bucket && !backups.endpoint && !backups.credentials) {
    const prefix = (backups.prefix || 'db-backups').replace(/^\/+|\/+$/g, '')
    statements.push(
      {
        Sid: 'BackupList',
        Effect: 'Allow',
        Action: 's3:ListBucket',
        Resource: `arn:aws:s3:::${backups.bucket}`,
        Condition: { StringLike: { 's3:prefix': [prefix, `${prefix}/*`] } },
      },
      {
        Sid: 'BackupObjects',
        Effect: 'Allow',
        Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        Resource: `arn:aws:s3:::${backups.bucket}/${prefix}/*`,
      },
    )
  }
  return { Version: '2012-10-17', Statement: statements }
}

export interface EnsureBoxProfileResult {
  /** Instance profile name to launch with. */
  name: string
  /** Whether this call created the profile (and the caller should allow for IAM propagation). */
  created: boolean
}

/**
 * Create, or reuse and re-converge, the role and instance profile for a box.
 * Idempotent: an existing role keeps its name and gets the current policies.
 */
export async function ensureBoxInstanceProfile(iam: BoxIamApi, config: CloudConfig, environment: string): Promise<EnsureBoxProfileResult> {
  const slug = config.project.slug
  const name = awsBoxRoleName(slug, environment)
  const tags = awsResourceTags(slug, environment, 'app', projectResourceTags(config))

  let roleExists = true
  try {
    await iam.getRole({ RoleName: name })
  }
  catch (error) {
    if (!awsErrorIs(error, 'NoSuchEntity')) throw error
    roleExists = false
  }
  if (roleExists) {
    // Never adopt a same-named role that another project owns.
    const { Tags } = await iam.listRoleTags({ RoleName: name })
    if (Tags.some(tag => tag.Key === 'Project') && !matchesAwsProjectTags(Tags, slug, environment))
      throw new Error(`IAM role ${name} belongs to another project; set compute.server.iamInstanceProfile to use a profile of your own`)
  }
  else {
    await iam.createRole({
      RoleName: name,
      Description: `ts-cloud box for ${slug}/${environment}`,
      AssumeRolePolicyDocument: JSON.stringify({
        Version: '2012-10-17',
        Statement: [{ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' }],
      }),
      Tags: tags,
    })
  }
  await iam.attachRolePolicy({ RoleName: name, PolicyArn: SSM_CORE_POLICY_ARN })
  await iam.putRolePolicy({ RoleName: name, PolicyName: BOX_INLINE_POLICY_NAME, PolicyDocument: JSON.stringify(buildBoxInlinePolicy(config, environment)) })

  let created = false
  try {
    await iam.getInstanceProfile({ InstanceProfileName: name })
  }
  catch (error) {
    if (!awsErrorIs(error, 'NoSuchEntity')) throw error
    await iam.createInstanceProfile({ InstanceProfileName: name, Tags: tags })
    created = true
  }
  const { InstanceProfiles } = await iam.listInstanceProfilesForRole({ RoleName: name })
  if (!InstanceProfiles.some(profile => profile.InstanceProfileName === name)) {
    await iam.addRoleToInstanceProfile({ InstanceProfileName: name, RoleName: name })
    created = true
  }
  return { name, created }
}

/**
 * Remove the role and instance profile ts-cloud created for a box. A role not
 * tagged as ts-cloud's for this project is left alone, and a missing one is
 * not an error.
 */
export async function removeBoxInstanceProfile(iam: BoxIamApi, slug: string, environment: string): Promise<string[]> {
  const name = awsBoxRoleName(slug, environment)
  let tags: { Key: string; Value: string }[]
  try {
    tags = (await iam.listRoleTags({ RoleName: name })).Tags
  }
  catch (error) {
    if (awsErrorIs(error, 'NoSuchEntity')) return []
    throw error
  }
  if (!matchesAwsProjectTags(tags, slug, environment) || !tags.some(tag => tag.Key === 'ManagedBy' && tag.Value === 'ts-cloud'))
    return []

  const ignoreMissing = (error: unknown): void => {
    if (!awsErrorIs(error, 'NoSuchEntity')) throw error
  }
  await iam.removeRoleFromInstanceProfile({ InstanceProfileName: name, RoleName: name }).catch(ignoreMissing)
  await iam.deleteInstanceProfile({ InstanceProfileName: name }).catch(ignoreMissing)
  await iam.detachRolePolicy({ RoleName: name, PolicyArn: SSM_CORE_POLICY_ARN }).catch(ignoreMissing)
  await iam.deleteRolePolicy({ RoleName: name, PolicyName: BOX_INLINE_POLICY_NAME }).catch(ignoreMissing)
  await iam.deleteRole({ RoleName: name }).catch(ignoreMissing)
  return [`instance profile ${name}`, `IAM role ${name}`]
}
