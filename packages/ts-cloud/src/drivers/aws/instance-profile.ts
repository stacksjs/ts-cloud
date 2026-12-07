/**
 * The IAM role and instance profile a lightweight AWS box runs as.
 *
 * Deploys reach the box over SSM Run Command and the box pulls its releases
 * from the project's staging bucket, so it needs an instance profile granting
 * the SSM agent's core permissions and read access to that bucket. Without
 * one the first deploy fails until somebody builds IAM resources by hand.
 *
 * The profile ts-cloud creates is least-privilege: the AWS-managed policy for
 * the Systems Manager agent plus one inline policy limited to this project's
 * own bucket prefixes (release staging, and the backup prefix when scheduled
 * backups go to AWS S3). It is tagged so teardown removes only what ts-cloud
 * created. A configured `compute.server.iamInstanceProfile` is used unchanged
 * and nothing is created.
 *
 * The agent's policy is `AmazonSSMManagedEC2InstanceDefaultPolicy`. The role
 * used to carry `AmazonSSMManagedInstanceCore`, which is the same policy with
 * `ssm:GetParameter` and `ssm:GetParameters` on every parameter in the
 * account added, so a box could read every other project's parameters
 * (stacksjs/stacks#3624). A role made before the change has that policy taken
 * off when a box is next launched under it: a first box, or a replacement.
 * The role of a box that is already running is not touched by a deploy.
 */
import type { CloudConfig, IAMPolicyStatement } from '@ts-cloud/core'
import type { IAMClient } from '../../aws/iam'
import { backupStatements, SSM_AGENT_POLICY_ARN } from '@ts-cloud/core'
import { awsErrorIs, awsResourceTags, matchesAwsProjectTags, projectResourceTags } from './provision'
import { awsStagingBucketName } from './staging-bucket'

/** The agent policy a box role carried before, kept by name so it can be taken off. */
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

/**
 * The inline policy for the box: nothing outside this project's own bucket
 * prefixes. Release staging is read-only (the box only ever downloads), and a
 * backup destination on AWS S3 gets read/write/list on its prefix alone.
 */
export function buildBoxInlinePolicy(config: CloudConfig, environment: string): { Version: '2012-10-17', Statement: IAMPolicyStatement[] } {
  const staging = awsStagingBucketName(config.project.slug, environment)
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'ReleaseStagingRead',
        Effect: 'Allow',
        Action: 's3:GetObject',
        // Releases, and a first-boot script too large for user data.
        Resource: [`arn:aws:s3:::${staging}/releases/*`, `arn:aws:s3:::${staging}/bootstrap/*`],
      },
      // A backup destination with its own endpoint (Hetzner, R2) or its own
      // keys does not use the instance's credentials, and adds nothing here.
      ...backupStatements(config.infrastructure?.compute?.backups),
    ],
  }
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
  // The new policy goes on before the old one comes off, so the agent is
  // never without its permissions and a deploy in flight keeps its channel.
  await iam.attachRolePolicy({ RoleName: name, PolicyArn: SSM_AGENT_POLICY_ARN })
  if (roleExists) await detachFormerAgentPolicy(iam, name)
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
 * Take the former agent policy off a role that still carries it. A role
 * without it is as it should be. Any other failure stops the deploy: going on
 * would leave the box able to read every parameter in the account, and say
 * nothing about it.
 */
async function detachFormerAgentPolicy(iam: Pick<BoxIamApi, 'detachRolePolicy'>, role: string): Promise<void> {
  try {
    await iam.detachRolePolicy({ RoleName: role, PolicyArn: SSM_CORE_POLICY_ARN })
  }
  catch (error) {
    if (awsErrorIs(error, 'NoSuchEntity')) return
    throw new Error(`Could not take AmazonSSMManagedInstanceCore off the role ${role}: ${error instanceof Error ? error.message : String(error)}. The deploying credentials need iam:DetachRolePolicy on it.`)
  }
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
  // Both agent policies: a role that was never converged again still has the
  // former one, and a role with any managed policy attached cannot be deleted.
  await iam.detachRolePolicy({ RoleName: name, PolicyArn: SSM_AGENT_POLICY_ARN }).catch(ignoreMissing)
  await iam.detachRolePolicy({ RoleName: name, PolicyArn: SSM_CORE_POLICY_ARN }).catch(ignoreMissing)
  await iam.deleteRolePolicy({ RoleName: name, PolicyName: BOX_INLINE_POLICY_NAME }).catch(ignoreMissing)
  await iam.deleteRole({ RoleName: name }).catch(ignoreMissing)
  return [`instance profile ${name}`, `IAM role ${name}`]
}
