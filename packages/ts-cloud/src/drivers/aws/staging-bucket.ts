/**
 * The release staging bucket of a lightweight AWS box.
 *
 * Every site deploy uploads its release tarball to S3 and has the box pull it
 * over SSM with its instance profile, so no long-lived credentials ever sit on
 * the box. The CloudFormation path declares this bucket in its stack; the
 * lightweight path has no stack, so the driver creates the same bucket (same
 * name, same settings) itself: private, encrypted, TLS-only, tagged for the
 * project, with old release archives expiring.
 */
import type { S3Client } from '../../aws/s3'
import { resolveDeployBucketName } from '@ts-cloud/core'
import { ensureBucketRequiresTls } from '../../aws/bucket-transport'
import { awsErrorIs, awsResourceTags } from './provision'

/** The S3 calls staging needs, so tests can supply a fake. */
export type StagingBucketApi = Pick<S3Client,
  'headBucket' | 'createBucket' | 'putPublicAccessBlock' | 'putBucketEncryption' | 'putBucketTagging' | 'putBucketLifecycleConfiguration' | 'getBucketPolicy' | 'putBucketPolicy' | 'putObject' | 'deleteBucket'>

/** Release archives older than this are expired; a rollback uses the copy already on the box. */
export const STAGING_RELEASE_EXPIRY_DAYS = 7

/** The staging bucket's name: the one the CloudFormation path gives it. */
export function awsStagingBucketName(slug: string, environment: string): string {
  return resolveDeployBucketName(slug, environment as 'production')
}

/** Lifecycle rules for the staging bucket's prefixes. */
export function stagingLifecycleRules(): Parameters<S3Client['putBucketLifecycleConfiguration']>[1] {
  return [
    { ID: 'expire-old-releases', Status: 'Enabled', Filter: { Prefix: 'releases/' }, Expiration: { Days: STAGING_RELEASE_EXPIRY_DAYS } },
    // First-boot scripts too large for user data; only read while a box boots.
    { ID: 'expire-old-bootstraps', Status: 'Enabled', Filter: { Prefix: 'bootstrap/' }, Expiration: { Days: STAGING_RELEASE_EXPIRY_DAYS } },
  ]
}

/**
 * Create the staging bucket if it is missing and converge its settings.
 * Idempotent: an existing bucket of ours is reused, and re-applying the
 * settings is what makes a changed expiry reach it.
 */
export async function ensureStagingBucket(s3: StagingBucketApi, slug: string, environment: string, extraTags: Record<string, string> = {}): Promise<string> {
  const bucket = awsStagingBucketName(slug, environment)
  let exists: boolean
  try {
    exists = (await s3.headBucket(bucket)).exists
  }
  catch (error) {
    if ((error as { statusCode?: number }).statusCode === 403 || awsErrorIs(error, 'AccessDenied', 'Forbidden'))
      throw new Error(`The release staging bucket ${bucket} exists but this account cannot read it (it may belong to another AWS account). Bucket names are global; rename the project slug or delete the other bucket.`)
    throw error
  }
  let created = false
  if (!exists) {
    try {
      await s3.createBucket(bucket)
      created = true
    }
    catch (error) {
      if (awsErrorIs(error, 'BucketAlreadyOwnedByYou')) {
        // Created by a concurrent provision: fine, converge it below.
      }
      else if (awsErrorIs(error, 'BucketAlreadyExists')) {
        throw new Error(`Cannot create the release staging bucket ${bucket}: the name is taken by another AWS account. Bucket names are global; rename the project slug.`)
      }
      else {
        throw new Error(`Cannot create the release staging bucket ${bucket}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  try {
    // Tags first: if a later step fails, the bucket is at least identifiable as ours.
    await s3.putBucketTagging(bucket, awsResourceTags(slug, environment, 'deploy', extraTags))
    await s3.putPublicAccessBlock(bucket, { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true })
    await s3.putBucketEncryption(bucket, 'AES256')
    await ensureBucketRequiresTls(s3, bucket)
    await s3.putBucketLifecycleConfiguration(bucket, stagingLifecycleRules())
  }
  catch (error) {
    // A bucket this call created and could not configure is removed again, so a
    // failed provision never leaves an empty, unconfigured bucket behind.
    if (created) {
      try {
        await s3.deleteBucket(bucket)
      }
      catch (cleanup) {
        throw new Error(`Configuring the new staging bucket ${bucket} failed (${error instanceof Error ? error.message : String(error)}), and removing it failed too (${cleanup instanceof Error ? cleanup.message : String(cleanup)}); delete it by hand.`)
      }
    }
    throw error
  }
  return bucket
}
