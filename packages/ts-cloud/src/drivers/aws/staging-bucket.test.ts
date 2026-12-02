import type { StagingBucketApi } from './staging-bucket'
import { describe, expect, it } from 'bun:test'
import { withS3Checksum } from '../../aws/client'
import { ensureStagingBucket } from './staging-bucket'

function fakeS3(opts: { exists?: boolean, failOn?: keyof StagingBucketApi } = {}) {
  const calls: string[] = []
  const step = (name: keyof StagingBucketApi) => async (..._args: unknown[]): Promise<any> => {
    calls.push(name)
    if (opts.failOn === name)
      throw new Error(`${name} failed`)
    return name === 'headBucket' ? { exists: !!opts.exists } : undefined
  }
  const s3 = Object.fromEntries((['headBucket', 'createBucket', 'putPublicAccessBlock', 'putBucketEncryption', 'putBucketTagging', 'putBucketLifecycleConfiguration', 'putObject', 'deleteBucket'] as const).map(n => [n, step(n)])) as unknown as StagingBucketApi
  return { s3, calls }
}

describe('ensureStagingBucket', () => {
  it('tags a new bucket before configuring it', async () => {
    const { s3, calls } = fakeS3()
    await ensureStagingBucket(s3, 'app', 'production')
    expect(calls).toEqual(['headBucket', 'createBucket', 'putBucketTagging', 'putPublicAccessBlock', 'putBucketEncryption', 'putBucketLifecycleConfiguration'])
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
