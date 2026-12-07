/**
 * TLS-only policy on the buckets the deployers create themselves
 * (stacksjs/stacks#3624). Every S3 call here goes to a fake: nothing in this
 * file may reach AWS.
 */
import type { BucketPolicyApi } from './bucket-transport'
import { describe, expect, it } from 'bun:test'
import { ensureBucketRequiresTls } from './bucket-transport'

const denyFor = (bucket: string) => ({
  Sid: 'DenyInsecureTransport',
  Effect: 'Deny',
  Principal: '*',
  Action: 's3:*',
  Resource: [`arn:aws:s3:::${bucket}`, `arn:aws:s3:::${bucket}/*`],
  Condition: { Bool: { 'aws:SecureTransport': 'false' } },
})

/** A bucket policy store: what S3 holds, and every write made to it. */
function fakePolicies(held: object | null, fail: { get?: Error, put?: Error } = {}) {
  const puts: Array<[string, unknown]> = []
  const s3: BucketPolicyApi = {
    getBucketPolicy: async () => {
      if (fail.get) throw fail.get
      return held
    },
    putBucketPolicy: async (bucket, policy) => {
      if (fail.put) throw fail.put
      puts.push([bucket, policy])
    },
  }
  return { s3, puts }
}

describe('ensureBucketRequiresTls', () => {
  it('writes a policy of the one statement to a bucket that has none', async () => {
    const { s3, puts } = fakePolicies(null)
    expect(await ensureBucketRequiresTls(s3, 'app-artifacts')).toBe(true)
    expect(puts).toEqual([['app-artifacts', { Version: '2012-10-17', Statement: [denyFor('app-artifacts')] }]])
  })

  it('adds the statement to the policy the bucket has, keeping the rest of it', async () => {
    const grant = { Sid: 'AllowCloudFrontFailoverRead', Effect: 'Allow', Principal: { Service: 'cloudfront.amazonaws.com' }, Action: 's3:GetObject', Resource: 'arn:aws:s3:::replica/*' }
    const { s3, puts } = fakePolicies({ Version: '2012-10-17', Id: 'kept', Statement: [grant] })
    expect(await ensureBucketRequiresTls(s3, 'replica')).toBe(true)
    expect(puts).toEqual([['replica', { Version: '2012-10-17', Id: 'kept', Statement: [grant, denyFor('replica')] }]])
  })

  it('writes nothing when the policy already carries the statement', async () => {
    const { s3, puts } = fakePolicies({ Version: '2012-10-17', Statement: [{ Sid: 'Mine' }, denyFor('replica')] })
    expect(await ensureBucketRequiresTls(s3, 'replica')).toBe(false)
    expect(puts).toEqual([])
  })

  it('replaces a copy of the statement written for another bucket name', async () => {
    const { s3, puts } = fakePolicies({ Version: '2012-10-17', Statement: [denyFor('old-name')] })
    expect(await ensureBucketRequiresTls(s3, 'new-name')).toBe(true)
    expect(puts).toEqual([['new-name', { Version: '2012-10-17', Statement: [denyFor('new-name')] }]])
  })

  it('never writes over a policy it could not read', async () => {
    // Treating a failed read as "no policy" would replace whatever the bucket holds.
    const { s3, puts } = fakePolicies({ Version: '2012-10-17', Statement: [{ Sid: 'Mine' }] }, { get: new Error('Failed to get bucket policy: 403 AccessDenied') })
    await expect(ensureBucketRequiresTls(s3, 'app-artifacts')).rejects.toThrow(
      'Could not make the bucket app-artifacts refuse requests made without TLS: Failed to get bucket policy: 403 AccessDenied. The deploying credentials need s3:GetBucketPolicy and s3:PutBucketPolicy on it.',
    )
    expect(puts).toEqual([])
  })

  it('stops, naming the permissions it needs, when the policy cannot be written', async () => {
    const { s3 } = fakePolicies(null, { put: new Error('Failed to put bucket policy: 403 AccessDenied') })
    await expect(ensureBucketRequiresTls(s3, 'app-artifacts')).rejects.toThrow(
      'Could not make the bucket app-artifacts refuse requests made without TLS: Failed to put bucket policy: 403 AccessDenied. The deploying credentials need s3:GetBucketPolicy and s3:PutBucketPolicy on it.',
    )
  })
})
