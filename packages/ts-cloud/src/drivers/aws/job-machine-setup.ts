/**
 * `job:setup`: provision what a job machine writes to, so a project can go
 * from a `jobMachines` declaration to a first `job:run` without hand-made
 * AWS resources.
 *
 * - **The artifact bucket**, created in `artifact.region` when it does not
 *   exist, private (every public-access block on), encrypted with SSE-S3 by
 *   default, and refusing requests made without TLS. A bucket that exists
 *   and that these credentials cannot reach belongs to someone else (bucket
 *   names are global), and setup stops instead of writing next to it.
 * - **A writer identity**: an IAM user, `<project>-job-<name>`, tagged with
 *   the project, whose only permission is reading, writing, listing and
 *   deleting objects in that bucket. Its access key is what the job's
 *   `artifact.accessKeyIdEnv` and `artifact.secretAccessKeyEnv` name: the
 *   launcher uses it to write the run's status and the machine uses it to
 *   upload. The project's deploy credentials never go to the machine.
 *
 * Every step is converged, so running setup again changes nothing. A key is
 * created only when the user has none, or with `rotate`, which replaces the
 * old ones once the new one exists. The secret is returned to the caller,
 * never logged: the command writes it where it is told to.
 *
 * S3-compatible destinations (`artifact.endpoint`, such as Cloudflare R2) are
 * provisioned in that provider, not here.
 */
import type { IAMClient } from '../../aws/iam'
import type { S3Client } from '../../aws/s3'
import type { ResolvedJobMachine } from './job-machine'
import { ensureBucketRequiresTls } from '../../aws/bucket-transport'
import { awsErrorIs } from './provision'

/** The AWS calls setup makes, so each branch is testable with fakes. */
export interface JobSetupApi {
  s3: Pick<S3Client, 'headBucket' | 'createBucket' | 'putPublicAccessBlock' | 'putBucketEncryption' | 'getBucketPolicy' | 'putBucketPolicy'>
  iam: Pick<IAMClient, 'getUser' | 'createUser' | 'putUserPolicy' | 'listAccessKeys' | 'createAccessKey' | 'deleteAccessKey'>
}

export interface JobWriterKey {
  accessKeyId: string
  secretAccessKey: string
}

export interface JobSetupResult {
  bucket: string
  /** Whether the bucket was created by this run. */
  createdBucket: boolean
  /** Whether the bucket's policy had to gain the TLS-only deny. */
  tlsPolicyWritten: boolean
  user: string
  createdUser: boolean
  /** The key created by this run; null when the user already had one and `rotate` was not asked. */
  key: JobWriterKey | null
  /** Access key ids removed by `rotate`. */
  deletedKeys: string[]
}

export const JOB_WRITER_POLICY = 'ts-cloud-job-artifacts'

/** `<project>-job-<name>`, within IAM's 64-character limit for user names. */
export function jobWriterUserName(job: Pick<ResolvedJobMachine, 'project' | 'name'>): string {
  const name = `${job.project}-job-${job.name}`
  if (name.length > 64)
    throw new Error(`The writer user name ${name} is longer than IAM's 64 characters; shorten the project slug or the job name`)
  return name
}

/** Objects in the artifact bucket, and listing it: nothing else. */
export function jobWriterPolicy(bucket: string): object {
  return {
    Version: '2012-10-17',
    Statement: [
      { Sid: 'ListArtifactBucket', Effect: 'Allow', Action: ['s3:ListBucket', 's3:GetBucketLocation'], Resource: `arn:aws:s3:::${bucket}` },
      { Sid: 'ReadWriteArtifacts', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload', 's3:ListMultipartUploadParts'], Resource: `arn:aws:s3:::${bucket}/*` },
    ],
  }
}

/** What setup will do, for `--dry-run`. */
export function planJobSetup(job: ResolvedJobMachine): string[] {
  const user = jobWriterUserName(job)
  return [
    `create the bucket ${job.artifact.bucket} in ${job.artifact.region} if it does not exist`,
    `block public access to ${job.artifact.bucket}, encrypt it with SSE-S3 and refuse requests without TLS`,
    `create the IAM user ${user} if it does not exist, tagged for ${job.project}`,
    `allow ${user} to read, write, list and delete objects in ${job.artifact.bucket}, and nothing else`,
    `create an access key for ${user} if it has none, for $${job.artifact.accessKeyIdEnv} and $${job.artifact.secretAccessKeyEnv}`,
  ]
}

async function ensureBucket(api: JobSetupApi, job: ResolvedJobMachine): Promise<boolean> {
  const { bucket, region } = job.artifact
  let head: { exists: boolean, region?: string }
  try {
    head = await api.s3.headBucket(bucket)
  }
  catch (error) {
    if (awsErrorIs(error, 'Forbidden', 'AccessDenied') || (error as { statusCode?: number })?.statusCode === 403)
      throw new Error(`The bucket ${bucket} exists but these credentials cannot reach it, so it belongs to another account (bucket names are global). Choose another artifact.bucket.`)
    throw error
  }
  if (head.exists) {
    if (head.region && head.region !== region)
      throw new Error(`The bucket ${bucket} is in ${head.region}, but jobMachines.${job.name}.artifact.region says ${region}`)
    return false
  }
  await api.s3.createBucket(bucket)
  return true
}

async function ensureUser(api: JobSetupApi, job: ResolvedJobMachine, user: string): Promise<boolean> {
  try {
    await api.iam.getUser({ UserName: user })
    return false
  }
  catch (error) {
    if (!awsErrorIs(error, 'NoSuchEntity')) throw error
  }
  const tags = [
    { Key: 'ts-cloud:project', Value: job.project },
    { Key: 'ts-cloud:job', Value: job.name },
    ...Object.entries(job.extraTags).map(([Key, Value]) => ({ Key, Value })),
  ]
  await api.iam.createUser({ UserName: user, Tags: tags })
  return true
}

/** Converge the job's artifact bucket and writer identity. */
export async function setupJobMachine(api: JobSetupApi, job: ResolvedJobMachine, options: { rotate?: boolean, canStoreKey?: boolean } = {}): Promise<JobSetupResult> {
  if (job.artifact.endpoint !== `https://s3.${job.artifact.region}.amazonaws.com`)
    throw new Error(`jobMachines.${job.name} writes to ${job.artifact.endpoint}; job:setup provisions AWS S3 only, so create that bucket and its key with the provider`)
  const { bucket } = job.artifact
  const user = jobWriterUserName(job)

  const createdBucket = await ensureBucket(api, job)
  await api.s3.putPublicAccessBlock(bucket, { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true })
  await api.s3.putBucketEncryption(bucket, 'AES256')
  const tlsPolicyWritten = await ensureBucketRequiresTls(api.s3, bucket)

  const createdUser = await ensureUser(api, job, user)
  await api.iam.putUserPolicy({ UserName: user, PolicyName: JOB_WRITER_POLICY, PolicyDocument: JSON.stringify(jobWriterPolicy(bucket)) })

  const existing = (await api.iam.listAccessKeys({ UserName: user })).AccessKeyMetadata.map(key => key.AccessKeyId)
  let key: JobWriterKey | null = null
  const deletedKeys: string[] = []
  if (!existing.length || options.rotate) {
    // A secret IAM shows once and nobody keeps is a key to rotate away later.
    if (options.canStoreKey === false)
      throw new Error(`${user} needs a new access key, and its secret is shown only once: pass --credentials-out <file> (or - for stdout) to receive it`)
    // IAM allows two keys a user: make room for the new one first, keeping the newest.
    if (existing.length >= 2) {
      await api.iam.deleteAccessKey({ UserName: user, AccessKeyId: existing[0]! })
      deletedKeys.push(existing[0]!)
    }
    const created = (await api.iam.createAccessKey({ UserName: user })).AccessKey
    if (!created.AccessKeyId || !created.SecretAccessKey)
      throw new Error(`IAM created an access key for ${user} but did not return its secret`)
    key = { accessKeyId: created.AccessKeyId, secretAccessKey: created.SecretAccessKey }
    for (const id of existing.filter(id => !deletedKeys.includes(id))) {
      await api.iam.deleteAccessKey({ UserName: user, AccessKeyId: id })
      deletedKeys.push(id)
    }
  }
  return { bucket, createdBucket, tlsPolicyWritten, user, createdUser, key, deletedKeys }
}

/** The real clients: S3 in the bucket's region, IAM (global) through us-east-1. */
export async function awsJobSetupApi(job: ResolvedJobMachine): Promise<JobSetupApi> {
  const [{ S3Client }, { IAMClient }] = await Promise.all([import('../../aws/s3'), import('../../aws/iam')])
  return { s3: new S3Client(job.artifact.region), iam: new IAMClient('us-east-1') }
}
