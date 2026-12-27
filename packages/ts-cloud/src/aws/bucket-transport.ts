/**
 * TLS-only buckets for the deployers that call S3 directly
 * (stacksjs/stacks#3624). A stack's buckets get the deny from
 * `requireTlsOnBuckets` in the template; a bucket a deployer creates itself
 * has no template, so its policy is converged here.
 */
import type { S3Client } from './s3'
import { withTlsOnly } from '@ts-cloud/core'

/** The S3 calls it needs, so tests can supply a fake. */
export type BucketPolicyApi = Pick<S3Client, 'getBucketPolicy' | 'putBucketPolicy'>

/**
 * Make sure the bucket's policy denies every request made without TLS.
 * Statements the policy already has are kept, and a policy that already
 * carries the deny is left alone, so it is safe to call on every deploy.
 *
 * @returns whether the policy had to be written.
 * @throws when the policy cannot be read or written, naming the permissions
 *   the deploying credentials need: a bucket that silently stayed open to
 *   plain HTTP would be worse than a deploy that stops and says why.
 */
export async function ensureBucketRequiresTls(s3: BucketPolicyApi, bucket: string): Promise<boolean> {
  try {
    const existing = await s3.getBucketPolicy(bucket)
    const policy = withTlsOnly(existing, bucket)
    if (existing && JSON.stringify(existing) === JSON.stringify(policy))
      return false
    await s3.putBucketPolicy(bucket, policy)
    return true
  }
  catch (error) {
    throw new Error(`Could not make the bucket ${bucket} refuse requests made without TLS: ${error instanceof Error ? error.message : String(error)}. The deploying credentials need s3:GetBucketPolicy and s3:PutBucketPolicy on it.`)
  }
}
