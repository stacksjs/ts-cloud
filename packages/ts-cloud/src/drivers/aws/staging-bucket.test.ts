import type { StagingBucketApi } from './staging-bucket'
import { describe, expect, it } from 'bun:test'
import { withS3Checksum } from '../../aws/client'
import { ensureStagingBucket } from './staging-bucket'

function fakeS3(opts: { exists?: boolean, failOn?: keyof StagingBucketApi, policy?: object } = {}) {
  const calls: string[] = []
  const policies: Array<[string, unknown]> = []
  const step = (name: keyof StagingBucketApi) => async (...args: unknown[]): Promise<any> => {
    calls.push(name)
    if (opts.failOn === name)
      throw new Error(`${name} failed`)
    if (name === 'putBucketPolicy')
      policies.push([args[0] as string, args[1]])
    if (name === 'getBucketPolicy')
      return opts.policy ?? null
    return name === 'headBucket' ? { exists: !!opts.exists } : undefined
  }
  const s3 = Object.fromEntries((['headBucket', 'createBucket', 'putPublicAccessBlock', 'putBucketEncryption', 'putBucketTagging', 'putBucketLifecycleConfiguration', 'getBucketPolicy', 'putBucketPolicy', 'putObject', 'deleteBucket'] as const).map(n => [n, step(n)])) as unknown as StagingBucketApi
  return { s3, calls, policies }
}

const tlsOnly = {
  Sid: 'DenyInsecureTransport',
  Effect: 'Deny',
  Principal: '*',
  Action: 's3:*',
  Resource: ['arn:aws:s3:::app-production-deploy', 'arn:aws:s3:::app-production-deploy/*'],
  Condition: { Bool: { 'aws:SecureTransport': 'false' } },
}

describe('ensureStagingBucket', () => {
  it('tags a new bucket before configuring it', async () => {
    const { s3, calls } = fakeS3()
    await ensureStagingBucket(s3, 'app', 'production')
    expect(calls).toEqual(['headBucket', 'createBucket', 'putBucketTagging', 'putPublicAccessBlock', 'putBucketEncryption', 'getBucketPolicy', 'putBucketPolicy', 'putBucketLifecycleConfiguration'])
  })

  it('makes the bucket refuse requests without TLS', async () => {
    const { s3, policies } = fakeS3()
    await ensureStagingBucket(s3, 'app', 'production')
    expect(policies).toEqual([['app-production-deploy', { Version: '2012-10-17', Statement: [tlsOnly] }]])
  })

  it('adds the deny to an existing bucket\'s policy, keeping what it holds', async () => {
    const mine = { Sid: 'Mine', Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::123456789012:role/ci' }, Action: 's3:GetObject', Resource: 'arn:aws:s3:::app-production-deploy/*' }
    const { s3, policies } = fakeS3({ exists: true, policy: { Version: '2012-10-17', Statement: [mine] } })
    await ensureStagingBucket(s3, 'app', 'production')
    expect(policies).toEqual([['app-production-deploy', { Version: '2012-10-17', Statement: [mine, tlsOnly] }]])
  })

  it('does not rewrite a policy that already carries the deny', async () => {
    const { s3, calls } = fakeS3({ exists: true, policy: { Version: '2012-10-17', Statement: [tlsOnly] } })
    await ensureStagingBucket(s3, 'app', 'production')
    expect(calls).toContain('getBucketPolicy')
    expect(calls).not.toContain('putBucketPolicy')
  })

  it('stops, naming the permissions it needs, when the policy cannot be written', async () => {
    const { s3 } = fakeS3({ exists: true, failOn: 'putBucketPolicy' })
    await expect(ensureStagingBucket(s3, 'app', 'production')).rejects.toThrow('Could not make the bucket app-production-deploy refuse requests made without TLS: putBucketPolicy failed. The deploying credentials need s3:GetBucketPolicy and s3:PutBucketPolicy on it.')
  })

  it('removes a bucket it created when configuring it fails', async () => {
    const { s3, calls } = fakeS3({ failOn: 'putBucketTagging' })
    await expect(ensureStagingBucket(s3, 'app', 'production')).rejects.toThrow('putBucketTagging failed')
    expect(calls.at(-1)).toBe('deleteBucket')
  })

  it('never removes a bucket that already existed', async () => {
    const { s3, calls } = fakeS3({ exists: true, failOn: 'putBucketLifecycleConfiguration' })
    await expect(ensureStagingBucket(s3, 'app', 'production')).rejects.toThrow()
    expect(calls).not.toContain('deleteBucket')
  })
})

describe('withS3Checksum', () => {
  const base = { service: 's3', region: 'us-east-1', method: 'PUT' as const, path: '/b', queryParams: { tagging: '' }, body: '<Tagging/>' }

  it('adds Content-MD5 to an S3 write with a body', () => {
    expect(withS3Checksum(base).headers?.['Content-MD5']).toBe('5MKq9Afjj8VFAV5vB64atA==')
  })

  it('keeps a checksum the caller sent, and leaves other requests alone', () => {
    expect(withS3Checksum({ ...base, headers: { 'x-amz-checksum-sha256': 'x' } }).headers).toEqual({ 'x-amz-checksum-sha256': 'x' })
    expect(withS3Checksum({ ...base, headers: { 'content-md5': 'y' } }).headers).toEqual({ 'content-md5': 'y' })
    expect(withS3Checksum({ ...base, method: 'GET' as any }).headers).toBeUndefined()
    expect(withS3Checksum({ ...base, service: 'ec2' }).headers).toBeUndefined()
  })
})
