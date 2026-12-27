/**
 * AWS S3 Operations
 * Direct API calls without AWS CLI dependency
 */
import * as crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { AWSClient, resolveS3Endpoint } from './client'
import { resolveCredentials } from './credentials'
import { isTrue } from './xml-result'

/**
 * Convert binary data to a fetch-compatible body.
 * Workaround for TypeScript 5.7+ generic ArrayBuffer types
 * where Buffer/Uint8Array are not directly assignable to BodyInit.
 */
/** The slowest upload a deadline still waits for: 32 KiB a second, a poor mobile uplink. */
const SLOWEST_UPLOAD_BYTES_PER_SECOND = 32 * 1024

/**
 * How long an upload of this many bytes may take.
 *
 * A fixed minute is a deadline for the request and says nothing about the
 * body: a 7 MB object over a 150 KB/s uplink needs most of that minute to
 * leave the machine, so an ordinary home connection to a distant region timed
 * out on a healthy transfer. The body's own time, at the slowest rate worth
 * waiting for, is added on top of the base, so a stalled upload still ends.
 */
export function uploadDeadlineMs(bytes: number, baseMs = 60_000): number {
  return baseMs + Math.ceil(Math.max(0, bytes) / SLOWEST_UPLOAD_BYTES_PER_SECOND) * 1000
}

function bodyBytes(body: string | Buffer | Uint8Array): number {
  return typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength
}

function toFetchBody(data: Uint8Array | Buffer): ArrayBuffer {
  const { buffer, byteOffset, byteLength } = data
  if (buffer instanceof ArrayBuffer) {
    return buffer.slice(byteOffset, byteOffset + byteLength)
  }
  // SharedArrayBuffer fallback: copy into a new ArrayBuffer
  const copy = new ArrayBuffer(byteLength)
  new Uint8Array(copy).set(new Uint8Array(data))
  return copy
}

/**
 * Read a single-root XML response through its root element.
 *
 * AWSClient.parseXmlResponse strips the single root, so a `GET ?cors` yields
 * the *contents* of `<CORSConfiguration>`, and reading `result.CORSConfiguration`
 * returned undefined for every configured bucket. The wrapped form is kept as
 * a fallback in case the parser stops unwrapping, and the root's own `xmlns`
 * attribute is dropped because it is parser residue, not configuration.
 */
function unwrapRoot(result: any, root: string): any {
  const body = result?.[root] ?? result
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return body
  }
  const rest = { ...body }
  delete rest['@_xmlns']
  return rest
}

export interface S3SyncOptions {
  source: string
  bucket: string
  prefix?: string
  delete?: boolean
  acl?: 'private' | 'public-read' | 'public-read-write' | 'authenticated-read'
  cacheControl?: string
  contentType?: string
  metadata?: Record<string, string>
  exclude?: string[]
  include?: string[]
  dryRun?: boolean
}

export interface S3CopyOptions {
  source: string
  bucket: string
  key: string
  acl?: 'private' | 'public-read' | 'public-read-write' | 'authenticated-read'
  cacheControl?: string
  contentType?: string
  metadata?: Record<string, string>
}

export interface S3ListOptions {
  bucket: string
  prefix?: string
  maxKeys?: number
}

export interface S3Object {
  Key: string
  LastModified: string
  Size: number
  ETag?: string
}

/**
 * Options for configuring an {@link S3Client} against AWS S3 or an
 * S3-compatible provider (Backblaze B2, Hetzner Object Storage).
 */
export interface S3ClientOptions {
  /** AWS region used for signing. Defaults to `us-east-1`. */
  region?: string
  /** Named AWS credential profile. */
  profile?: string
  /**
   * HTTP(S) endpoint origin or host for S3-compatible providers, e.g.
   * `https://<account>.r2.cloudflarestorage.com` or `fsn1.your-objectstorage.com`.
   */
  endpoint?: string
  /** Force path-style addressing instead of virtual-hosted. Defaults to virtual-hosted. */
  forcePathStyle?: boolean
  /**
   * Explicit credentials. When set, these take precedence over profile/env
   * resolution — used by S3-compatible providers whose keys live in
   * provider-specific env vars rather than the AWS chain.
   */
  credentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }
}

/**
 * S3 client using direct API calls
 */
export class S3Client {
  private client: AWSClient
  private region: string
  private explicitProfile?: string
  private endpoint?: string
  private endpointProtocol: 'http' | 'https' = 'https'
  private forcePathStyle?: boolean
  private explicitCredentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }

  constructor(region?: string, profile?: string, options?: S3ClientOptions)
  constructor(options?: S3ClientOptions)
  constructor(regionOrOptions: string | S3ClientOptions = 'us-east-1', profile?: string, options?: S3ClientOptions) {
    const resolvedOptions = typeof regionOrOptions === 'string' ? options : regionOrOptions
    const region = typeof regionOrOptions === 'string' ? regionOrOptions : (regionOrOptions.region ?? 'us-east-1')
    const resolvedProfile = typeof regionOrOptions === 'string' ? profile : regionOrOptions.profile
    const endpoint = resolvedOptions?.endpoint
      ? resolveS3Endpoint({ region, path: '/', endpoint: resolvedOptions.endpoint })
      : undefined
    this.region = region
    this.explicitProfile = resolvedProfile
    this.endpoint = endpoint?.host
    this.endpointProtocol = endpoint?.protocol ?? 'https'
    this.forcePathStyle = resolvedOptions?.forcePathStyle
    this.explicitCredentials = resolvedOptions?.credentials
    // Pass the profile through config (NOT a pre-resolved Promise: resolveCredentials
    // is async, so handing it to AWSClient as `credentials` broke signing — the
    // explicit profile was effectively ignored / could surface InvalidAccessKeyId).
    this.client = new AWSClient(resolvedOptions?.credentials, {
      profile: resolvedProfile,
      endpoint: resolvedOptions?.endpoint,
      forcePathStyle: resolvedOptions?.forcePathStyle,
    })
  }

  /**
   * Get credentials (used by presigned URL / bucket-policy paths that bypass AWSClient.request).
   * Explicit credentials win; otherwise honors the same explicit-vs-implicit profile
   * semantics as the constructor.
   */
  private getCredentials(): { accessKeyId: string; secretAccessKey: string; sessionToken?: string } {
    if (this.explicitCredentials?.accessKeyId && this.explicitCredentials.secretAccessKey) {
      return this.explicitCredentials
    }
    const creds = resolveCredentials(this.explicitProfile)
    if (creds.accessKeyId && creds.secretAccessKey) {
      return creds
    }
    throw new Error(
      'S3 credentials not found. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (or pass explicit credentials/profile), or configure ~/.aws/credentials.',
    )
  }

  /** Base S3 endpoint host (no bucket): the provider endpoint or AWS default. */
  private s3BaseHost(): string {
    return this.endpoint || `s3.${this.region}.amazonaws.com`
  }

  /**
   * Virtual-hosted-style host for a bucket. In path-style mode the bucket lives
   * in the request path instead, so this returns the bare base host.
   */
  private s3VirtualHost(bucket: string): string {
    return this.forcePathStyle ? this.s3BaseHost() : `${bucket}.${this.s3BaseHost()}`
  }

  private objectPath(bucket: string, encodedKey: string): string {
    return this.forcePathStyle ? `/${bucket}/${encodedKey}` : `/${encodedKey}`
  }

  private objectUrl(bucket: string, encodedKey: string): string {
    return `${this.endpointProtocol}://${this.s3VirtualHost(bucket)}${this.objectPath(bucket, encodedKey)}`
  }

  /**
   * List all S3 buckets in the account
   */
  async listBuckets(): Promise<{ Buckets: Array<{ Name: string; CreationDate?: string }> }> {
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: '/',
    })

    const buckets: Array<{ Name: string; CreationDate?: string }> = []
    // AWSClient.parseXmlResponse strips the single-root wrapper, so what we get
    // is the *contents* of <ListAllMyBucketsResult>. Keep the wrapped lookup as
    // a fallback in case that behavior changes.
    const root = result?.ListAllMyBucketsResult ?? result
    const bucketList = root?.Buckets?.Bucket

    if (bucketList) {
      const list = Array.isArray(bucketList) ? bucketList : [bucketList]
      for (const b of list) {
        buckets.push({
          Name: b.Name,
          CreationDate: b.CreationDate,
        })
      }
    }

    return { Buckets: buckets }
  }

  /**
   * Create an S3 bucket
   */
  async createBucket(bucket: string, options?: { acl?: string }): Promise<void> {
    const headers: Record<string, string> = {}
    if (options?.acl) {
      headers['x-amz-acl'] = options.acl
    }

    // For us-east-1, don't include LocationConstraint.
    // For other AWS regions, include it in the body. S3-compatible providers
    // (Backblaze B2, Hetzner) encode the region in the endpoint and reject the
    // AWS LocationConstraint body, so skip it whenever a custom endpoint is set.
    let body: string | undefined
    if (this.region !== 'us-east-1' && !this.endpoint) {
      body = `<?xml version="1.0" encoding="UTF-8"?>
<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <LocationConstraint>${this.region}</LocationConstraint>
</CreateBucketConfiguration>`
      headers['Content-Type'] = 'application/xml'
    }

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      headers,
      body,
    })
  }

  /**
   * Delete an S3 bucket (must be empty)
   */
  async deleteBucket(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
    })
  }

  /**
   * Empty and delete an S3 bucket
   */
  async emptyAndDeleteBucket(bucket: string): Promise<void> {
    // First list and delete all objects
    let hasMore = true
    while (hasMore) {
      const objects = await this.listAllObjects({ bucket })
      if (objects.length === 0) {
        hasMore = false
        break
      }

      // Delete in batches of 1000 (S3 limit)
      const keys = objects.map((obj) => obj.Key)
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000)
        await this.deleteObjects(bucket, batch)
      }
    }

    // Now delete the bucket
    await this.deleteBucket(bucket)
  }

  /**
   * List all objects in a bucket (handles pagination)
   */
  async listAllObjects(options: S3ListOptions): Promise<S3Object[]> {
    const allObjects: S3Object[] = []
    let continuationToken: string | undefined

    do {
      const params: Record<string, any> = {
        'list-type': '2',
        'max-keys': '1000',
      }

      if (options.prefix) {
        params.prefix = options.prefix
      }

      if (continuationToken) {
        params['continuation-token'] = continuationToken
      }

      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${options.bucket}`,
        queryParams: params,
      })

      // parseXmlResponse strips the <ListBucketResult> wrapper; fall back to
      // the wrapped form for safety if that ever changes.
      const root = result?.ListBucketResult ?? result
      const contents = root?.Contents
      if (contents) {
        const list = Array.isArray(contents) ? contents : [contents]
        for (const obj of list) {
          allObjects.push({
            Key: obj.Key,
            LastModified: obj.LastModified || '',
            Size: Number.parseInt(obj.Size || '0'),
            ETag: obj.ETag,
          })
        }
      }

      // Check for more results
      const isTruncated = root?.IsTruncated
      continuationToken = isTruncated === 'true' || isTruncated === true ? root?.NextContinuationToken : undefined
    } while (continuationToken)

    return allObjects
  }

  /**
   * List objects in S3 bucket
   */
  async list(options: S3ListOptions): Promise<S3Object[]> {
    // Use path-style URL without query params for simpler signing
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${options.bucket}`,
    })

    // Parse S3 XML response. parseXmlResponse strips the <ListBucketResult>
    // root wrapper; fall back to the wrapped form for safety.
    const objects: S3Object[] = []
    const root = result?.ListBucketResult ?? result
    const contents = root?.Contents
    if (contents) {
      const items = Array.isArray(contents) ? contents : [contents]
      for (const item of items) {
        // Filter by prefix if specified
        if (options.prefix && !item.Key?.startsWith(options.prefix)) {
          continue
        }
        objects.push({
          Key: item.Key || '',
          LastModified: item.LastModified || '',
          Size: Number.parseInt(item.Size || '0'),
          ETag: item.ETag,
        })
        // Respect maxKeys
        if (options.maxKeys && objects.length >= options.maxKeys) {
          break
        }
      }
    }

    return objects
  }

  /**
   * Put object to S3 bucket
   */
  async putObject(options: {
    bucket: string
    key: string
    body: string | Buffer | Uint8Array
    acl?: string
    cacheControl?: string
    contentType?: string
    metadata?: Record<string, string>
    /** Object tags (`x-amz-tagging`). */
    tags?: Record<string, string>
  }): Promise<void> {
    const headers: Record<string, string> = {}

    if (options.tags && Object.keys(options.tags).length)
      headers['x-amz-tagging'] = new URLSearchParams(options.tags).toString()

    if (options.acl) {
      headers['x-amz-acl'] = options.acl
    }

    if (options.cacheControl) {
      headers['Cache-Control'] = options.cacheControl
    }

    if (options.contentType) {
      headers['Content-Type'] = options.contentType
    }

    if (options.metadata) {
      for (const [key, value] of Object.entries(options.metadata)) {
        headers[`x-amz-meta-${key}`] = value
      }
    }

    // URI-encode the key once for use as both the request path and the SigV4
    // canonical URI across both upload branches (binary fast-path and the
    // string body via AWSClient.request). Strict S3 backends (Hetzner/Ceph)
    // canonicalize `+` to `%2B` server-side, so an unencoded key with reserved
    // chars (e.g. SemVer build metadata `0.17.0-dev.131+abc`) yields
    // SignatureDoesNotMatch. Preserve `/` as the path separator.
    const encodedKey = options.key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/')

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${encodedKey}`,
      bucket: options.bucket, // Use virtual-hosted style
      headers,
      body: options.body,
      timeoutMs: uploadDeadlineMs(bodyBytes(options.body)),
    })
  }

  /**
   * Get object from S3 bucket
   * Returns raw content as string (not parsed as XML)
   */
  async getObject(bucket: string, key: string): Promise<string> {
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/')
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${encodedKey}`,
      bucket,
      rawResponse: true,
    })

    return result
  }

  /** Binary download with backpressure; only 404 means absent to callers. */
  async getObjectStream(bucket: string, key: string): Promise<{ body: ReadableStream<Uint8Array>, contentLength?: number, contentType?: string }> {
    const response: Response = await this.client.request({ service: 's3', region: this.region, method: 'GET',
      path: '/' + key.split('/').map(segment => encodeURIComponent(segment)).join('/'), bucket, streamResponse: true })
    if (!response.body) throw new Error('Object response has no body')
    return { body: response.body, contentLength: response.headers.has('content-length') ? Number(response.headers.get('content-length')) : undefined,
      contentType: response.headers.get('content-type') ?? undefined }
  }

  /** Upload an unknown-length stream with at most two bounded multipart parts in flight. */
  async putObjectStream(options: { bucket: string, key: string, body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>, contentType?: string, metadata?: Record<string, string> }): Promise<{ bytes: number }> {
    const partSize = 16 * 1024 * 1024
    const parts: Array<{ PartNumber: number, ETag: string }> = []
    const inFlight = new Map<number, Promise<{ number: number, etag?: string, error?: unknown }>>()
    let nextPart = 1
    const drainOne = async (): Promise<void> => {
      const result = await Promise.race(inFlight.values())
      inFlight.delete(result.number)
      if ('error' in result) throw result.error
      parts.push({ PartNumber: result.number, ETag: result.etag! })
    }
    let uploadId: string | undefined
    let bytes = 0
    let used = 0
    const streamToken = crypto.randomUUID()
    const buffer = new Uint8Array(partSize)
    const send = async (): Promise<void> => {
      if (!used) return
      if (!uploadId) {
        const upload = await this.createMultipartUpload(options.bucket, options.key, { ...options, metadata: { ...options.metadata, 'ts-cloud-stream-token': streamToken } })
        if (!upload.UploadId) throw new Error('Multipart initiation returned no upload id')
        uploadId = upload.UploadId
      }
      if (nextPart > 10_000) throw new Error('Object exceeds the multipart part limit')
      if (inFlight.size >= 2) await drainOne()
      const number = nextPart++
      const payload = buffer.slice(0, used); used = 0
      // Retain settled failures until drained; no rejection may escape while
      // the source iterator or another part is still making progress.
      inFlight.set(number, this.uploadPart(options.bucket, options.key, uploadId, number, payload)
        .then(part => { if (!part.ETag) throw new Error('Multipart part returned no ETag'); return { number, etag: part.ETag } })
        .catch(error => ({ number, error })))
    }
    try {
      for await (const chunk of options.body) {
        bytes += chunk.byteLength
        let offset = 0
        while (offset < chunk.byteLength) {
          const count = Math.min(partSize - used, chunk.byteLength - offset)
          buffer.set(chunk.subarray(offset, offset + count), used); used += count; offset += count
          if (used === partSize) await send()
        }
      }
      // Small streams fit the existing bounded buffer and need one PUT, not
      // a multipart transaction whose completion can still be processing.
      if (!uploadId) await this.putObject({ ...options, body: buffer.subarray(0, used) })
      else {
        await send()
        while (inFlight.size) await drainOne()
        try { await this.completeMultipartUpload(options.bucket, options.key, uploadId, parts) }
        catch (error) {
          if (!await this.committedStream(options.bucket, options.key, streamToken, bytes, error)) throw error
        }
      }
      return { bytes }
    } catch (error) {
      await Promise.allSettled(inFlight.values())
      if (uploadId) await this.abortMultipartUpload(options.bucket, options.key, uploadId).catch(() => undefined)
      throw error
    }
  }

  private sleep(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)) }

  /** A lost completion response is success only for this exact upload attempt. */
  private async committedStream(bucket: string, key: string, token: string, bytes: number, error: unknown): Promise<boolean> {
    const failure = error as { code?: string, statusCode?: number, name?: string }
    if (!(Number(failure.statusCode) >= 500 || ['InternalError', 'NoSuchUpload', 'RequestTimeout'].includes(failure.code || '') || ['TimeoutError', 'AbortError', 'TypeError'].includes(failure.name || ''))) return false
    const deadline = Date.now() + 120_000
    for (let attempt = 0; attempt < 60 && Date.now() < deadline; attempt++) {
      const object = await this.headObject(bucket, key)
      if (object?.Metadata?.['ts-cloud-stream-token'] === token && object.ContentLength === bytes) return true
      await this.sleep(2000)
    }
    return false
  }

  /**
   * Get object as raw bytes (binary-safe).
   *
   * {@link getObject} decodes the response as UTF-8 text, which corrupts binary
   * payloads (images, archives, mail attachments). This issues a SigV4-signed
   * GET and reads the body via `arrayBuffer()`, preserving every byte. It also
   * returns the `content-type` header so a copy can faithfully reproduce it.
   *
   * Works against any S3-compatible provider (AWS, Backblaze, Hetzner) — it
   * signs against the same virtual-hosted/path-style host the client is
   * configured for.
   */
  async getObjectBytes(
    bucket: string,
    key: string,
  ): Promise<{ body: Uint8Array; contentType?: string; contentLength?: number; etag?: string }> {
    const { accessKeyId, secretAccessKey, sessionToken } = this.getCredentials()
    const host = this.s3VirtualHost(bucket)
    // In path-style mode the bucket lives in the path; in virtual-hosted mode the
    // host already carries it. Mirror putObject's encoding so reserved chars survive.
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/')
    const canonicalUri = this.objectPath(bucket, encodedKey)
    const url = this.objectUrl(bucket, encodedKey)

    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '')
    const payloadHash = crypto.createHash('sha256').update('').digest('hex')

    const requestHeaders: Record<string, string> = {
      host: host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
    }
    if (sessionToken) {
      requestHeaders['x-amz-security-token'] = sessionToken
    }

    const canonicalHeaders = Object.keys(requestHeaders)
      .sort()
      .map((k) => `${k.toLowerCase()}:${requestHeaders[k].trim()}\n`)
      .join('')
    const signedHeaders = Object.keys(requestHeaders)
      .sort()
      .map((k) => k.toLowerCase())
      .join(';')

    const canonicalRequest = ['GET', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')

    const algorithm = 'AWS4-HMAC-SHA256'
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`
    const stringToSign = [
      algorithm,
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n')

    const kDate = crypto.createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(this.region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update('s3').digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    const authorizationHeader = `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const response = await fetch(url, {
      method: 'GET',
      headers: { ...requestHeaders, Authorization: authorizationHeader },
    })

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`S3 GET failed: ${response.status} ${errorText}`)
    }

    const buffer = await response.arrayBuffer()
    const contentLengthHeader = response.headers.get('content-length')
    return {
      body: new Uint8Array(buffer),
      contentType: response.headers.get('content-type') ?? undefined,
      contentLength: contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : undefined,
      etag: response.headers.get('etag') ?? undefined,
    }
  }

  /**
   * Fetch a byte range of an object via SigV4-signed HTTP Range request.
   * Ideal for streaming media playback and container header/moov inspection.
   */
  async getObjectRange(
    bucket: string,
    key: string,
    start: number,
    end: number,
  ): Promise<{ body: Uint8Array; contentType?: string; contentRange?: string; totalSize?: number; etag?: string }> {
    const { accessKeyId, secretAccessKey, sessionToken } = this.getCredentials()
    const host = this.s3VirtualHost(bucket)
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/')
    const canonicalUri = this.objectPath(bucket, encodedKey)
    const url = this.objectUrl(bucket, encodedKey)
    const rangeHeader = `bytes=${Math.max(0, Math.floor(start))}-${Math.max(0, Math.floor(end))}`

    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '')
    const payloadHash = crypto.createHash('sha256').update('').digest('hex')

    const requestHeaders: Record<string, string> = {
      host,
      range: rangeHeader,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
    }
    if (sessionToken) {
      requestHeaders['x-amz-security-token'] = sessionToken
    }

    const canonicalHeaders = Object.keys(requestHeaders)
      .sort()
      .map((k) => `${k.toLowerCase()}:${requestHeaders[k].trim()}\n`)
      .join('')
    const signedHeaders = Object.keys(requestHeaders)
      .sort()
      .map((k) => k.toLowerCase())
      .join(';')

    const canonicalRequest = ['GET', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
    const algorithm = 'AWS4-HMAC-SHA256'
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`
    const stringToSign = [
      algorithm,
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n')

    const kDate = crypto.createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(this.region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update('s3').digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    const authorizationHeader = `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const response = await fetch(url, {
      method: 'GET',
      headers: { ...requestHeaders, Authorization: authorizationHeader },
    })

    if (!response.ok && response.status !== 206) {
      const errorText = await response.text()
      throw new Error(`S3 Range GET failed: ${response.status} ${errorText}`)
    }

    const buffer = await response.arrayBuffer()
    const contentRange = response.headers.get('content-range') ?? undefined
    let totalSize: number | undefined
    if (contentRange) {
      const match = contentRange.match(/\/(\d+)$/)
      if (match) totalSize = Number.parseInt(match[1], 10)
    }

    return {
      body: new Uint8Array(buffer),
      contentType: response.headers.get('content-type') ?? undefined,
      contentRange,
      totalSize,
      etag: response.headers.get('etag') ?? undefined,
    }
  }

  /**
   * Copy object within S3 (server-side copy)
   */
  async copyObject(options: {
    sourceBucket: string
    sourceKey: string
    destinationBucket: string
    destinationKey: string
    contentType?: string
    metadata?: Record<string, string>
    metadataDirective?: 'COPY' | 'REPLACE'
  }): Promise<void> {
    // Both keys are URI-encoded per segment, as putObject does: the copy source
    // header must be URL-encoded, and the request path doubles as the SigV4
    // canonical URI.
    const encode = (key: string) =>
      key
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/')
    const headers: Record<string, string> = {
      'x-amz-copy-source': `/${options.sourceBucket}/${encode(options.sourceKey)}`,
    }

    if (options.metadataDirective) {
      headers['x-amz-metadata-directive'] = options.metadataDirective
    }

    if (options.contentType) {
      headers['Content-Type'] = options.contentType
    }

    if (options.metadata) {
      for (const [key, value] of Object.entries(options.metadata)) {
        headers[`x-amz-meta-${key}`] = value
      }
    }

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${options.destinationBucket}/${encode(options.destinationKey)}`,
      headers,
    })
  }

  /**
   * Delete object from S3
   */
  async deleteObject(bucket: string, key: string): Promise<void> {
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/')
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${encodedKey}`,
      bucket,
    })
  }

  private escapeXml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
  }

  /**
   * Delete any number of objects from S3, in requests of 1,000 keys.
   *
   * S3 answers 200 for a request it could only partly carry out and lists the
   * keys it refused in the body, so those are read and thrown: a delete that
   * left objects behind used to look like one that removed them all.
   */
  async deleteObjects(bucket: string, keys: string[]): Promise<void> {
    const refused: Array<{ key: string; code: string; message: string }> = []

    for (let offset = 0; offset < keys.length; offset += 1000) {
      const batch = keys.slice(offset, offset + 1000)
      const deleteXml = `<?xml version="1.0" encoding="UTF-8"?>
<Delete>
  <Quiet>true</Quiet>
  ${batch.map((key) => `<Object><Key>${this.escapeXml(key)}</Key></Object>`).join('\n  ')}
</Delete>`

      // S3 DeleteObjects requires Content-MD5 header
      const contentMd5 = crypto.createHash('md5').update(deleteXml).digest('base64')

      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'POST',
        path: `/${bucket}`,
        queryParams: { delete: '' },
        body: deleteXml,
        headers: {
          'Content-Type': 'application/xml',
          'Content-MD5': contentMd5,
        },
      })

      // parseXmlResponse strips the <DeleteResult> wrapper, and a single
      // <Error> is an object rather than a list.
      const errors = (result?.DeleteResult ?? result)?.Error
      for (const error of errors ? [errors].flat() : [])
        refused.push({ key: String(error.Key), code: String(error.Code), message: String(error.Message ?? '') })
    }

    if (refused.length > 0) {
      const shown = refused.slice(0, 5).map((error) => `${error.key} (${error.code})`).join(', ')
      const more = refused.length > 5 ? ` and ${refused.length - 5} more` : ''
      throw Object.assign(new Error(`S3 did not delete ${refused.length} of ${keys.length} object(s) in ${bucket}: ${shown}${more}`), {
        code: refused[0]!.code,
        errors: refused,
      })
    }
  }

  /**
   * Check if bucket exists
   */
  async bucketExists(bucket: string): Promise<boolean> {
    try {
      await this.client.request({
        service: 's3',
        region: this.region,
        method: 'HEAD',
        path: `/${bucket}`,
      })
      return true
    } catch {
      return false
    }
  }

  /**
   * Copy file to S3
   */
  async copy(options: S3CopyOptions): Promise<void> {
    // Read file and upload
    const fileContent = readFileSync(options.source)

    await this.putObject({
      bucket: options.bucket,
      key: options.key,
      body: fileContent,
      acl: options.acl,
      cacheControl: options.cacheControl,
      contentType: options.contentType,
      metadata: options.metadata,
    })
  }

  /**
   * Sync local directory to S3 bucket
   * Note: This is a simplified version. For production use, implement proper sync logic
   */
  async sync(options: S3SyncOptions): Promise<void> {
    const files = await this.listFilesRecursive(options.source)

    for (const file of files) {
      // Skip excluded files
      if (options.exclude && options.exclude.some((pattern) => file.includes(pattern))) {
        continue
      }

      // Check included files
      if (options.include && !options.include.some((pattern) => file.includes(pattern))) {
        continue
      }

      const relativePath = file.substring(options.source.length + 1)
      const s3Key = options.prefix ? `${options.prefix}/${relativePath}` : relativePath

      if (!options.dryRun) {
        const fileContent = readFileSync(file)

        await this.putObject({
          bucket: options.bucket,
          key: s3Key,
          body: fileContent,
          acl: options.acl,
          cacheControl: options.cacheControl,
          contentType: options.contentType,
          metadata: options.metadata,
        })
      }
    }
  }

  /**
   * Delete object from S3 (alias for deleteObject)
   */
  async delete(bucket: string, key: string): Promise<void> {
    await this.deleteObject(bucket, key)
  }

  /**
   * Delete all objects in a prefix
   */
  async deletePrefix(bucket: string, prefix: string): Promise<void> {
    const objects = await this.list({ bucket, prefix })
    const keys = objects.map((obj) => obj.Key)

    if (keys.length > 0) {
      await this.deleteObjects(bucket, keys)
    }
  }

  /**
   * Get bucket size
   */
  async getBucketSize(bucket: string, prefix?: string): Promise<number> {
    const objects = await this.list({ bucket, prefix })
    return objects.reduce((total, obj) => total + obj.Size, 0)
  }

  /**
   * List files recursively in a directory
   */
  private async listFilesRecursive(dir: string): Promise<string[]> {
    const files: string[] = []
    const entries = await readdir(dir, { withFileTypes: true })

    for (const entry of entries) {
      const fullPath = join(dir, entry.name)

      if (entry.isDirectory()) {
        const subFiles = await this.listFilesRecursive(fullPath)
        files.push(...subFiles)
      } else {
        files.push(fullPath)
      }
    }

    return files
  }

  /**
   * Put bucket policy for an S3 bucket
   * Uses path-style URLs to avoid redirect issues
   */
  async putBucketPolicy(bucket: string, policy: object | string): Promise<void> {
    const { accessKeyId, secretAccessKey, sessionToken } = this.getCredentials()
    const host = this.s3BaseHost()
    const policyString = typeof policy === 'string' ? policy : JSON.stringify(policy)

    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '')

    const payloadHash = crypto.createHash('sha256').update(policyString).digest('hex')

    // Use path-style URL: s3.region.amazonaws.com/bucket?policy
    const canonicalUri = '/' + bucket
    const canonicalQuerystring = 'policy='

    const requestHeaders: Record<string, string> = {
      host: host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      'content-type': 'application/json',
    }

    if (sessionToken) {
      requestHeaders['x-amz-security-token'] = sessionToken
    }

    const canonicalHeaders = Object.keys(requestHeaders)
      .sort()
      .map((key) => `${key.toLowerCase()}:${requestHeaders[key].trim()}\n`)
      .join('')

    const signedHeaders = Object.keys(requestHeaders)
      .sort()
      .map((key) => key.toLowerCase())
      .join(';')

    const canonicalRequest = [
      'PUT',
      canonicalUri,
      canonicalQuerystring,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n')

    const algorithm = 'AWS4-HMAC-SHA256'
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`
    const stringToSign = [
      algorithm,
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n')

    const kDate = crypto
      .createHmac('sha256', 'AWS4' + secretAccessKey)
      .update(dateStamp)
      .digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(this.region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update('s3').digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    const authHeader = `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const url = `${this.endpointProtocol}://${host}${canonicalUri}?${canonicalQuerystring}`

    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        ...requestHeaders,
        Authorization: authHeader,
      },
      body: policyString,
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Failed to put bucket policy: ${response.status} ${text}`)
    }
  }

  /**
   * Get bucket policy for an S3 bucket
   * Uses path-style URLs to avoid redirect issues
   */
  async getBucketPolicy(bucket: string): Promise<object | null> {
    const { accessKeyId, secretAccessKey, sessionToken } = this.getCredentials()
    const host = this.s3BaseHost()

    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '')

    const payloadHash = crypto.createHash('sha256').update('').digest('hex')

    // Use path-style URL: s3.region.amazonaws.com/bucket?policy
    const canonicalUri = '/' + bucket
    const canonicalQuerystring = 'policy='

    const requestHeaders: Record<string, string> = {
      host: host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
    }

    if (sessionToken) {
      requestHeaders['x-amz-security-token'] = sessionToken
    }

    const canonicalHeaders = Object.keys(requestHeaders)
      .sort()
      .map((key) => `${key.toLowerCase()}:${requestHeaders[key].trim()}\n`)
      .join('')

    const signedHeaders = Object.keys(requestHeaders)
      .sort()
      .map((key) => key.toLowerCase())
      .join(';')

    const canonicalRequest = [
      'GET',
      canonicalUri,
      canonicalQuerystring,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n')

    const algorithm = 'AWS4-HMAC-SHA256'
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`
    const stringToSign = [
      algorithm,
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n')

    const kDate = crypto
      .createHmac('sha256', 'AWS4' + secretAccessKey)
      .update(dateStamp)
      .digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(this.region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update('s3').digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    const authHeader = `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const url = `${this.endpointProtocol}://${host}${canonicalUri}?${canonicalQuerystring}`

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        ...requestHeaders,
        Authorization: authHeader,
      },
    })

    if (response.status === 404) {
      return null
    }

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Failed to get bucket policy: ${response.status} ${text}`)
    }

    const text = await response.text()
    return JSON.parse(text)
  }

  /**
   * Delete bucket policy
   */
  async deleteBucketPolicy(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
      queryParams: { policy: '' },
    })
  }

  /**
   * Head bucket - check if bucket exists and you have access
   */
  async headBucket(bucket: string): Promise<{ exists: boolean; region?: string }> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'HEAD',
        path: `/${bucket}`,
        returnHeaders: true,
      })
      return { exists: true, region: result?.headers?.['x-amz-bucket-region'] }
    } catch (e: any) {
      if (e.statusCode === 404) {
        return { exists: false }
      }
      throw e
    }
  }

  /**
   * Head object - get object metadata without downloading.
   * Bulk transfers may select a longer bounded budget for slow cold-object lookups.
   */
  async headObject(
    bucket: string,
    key: string,
    options: { timeoutMs?: number } = {},
  ): Promise<{
    ContentLength?: number
    ContentType?: string
    ETag?: string
    LastModified?: string
    Metadata?: Record<string, string>
  } | null> {
    const timeoutMs = options.timeoutMs ?? 30_000
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 0xFFFF_FFFF)
      throw new Error('S3 metadata timeout must be a positive finite millisecond budget')
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'HEAD',
        path: `/${bucket}/${key.split('/').map(segment => encodeURIComponent(segment)).join('/')}`,
        returnHeaders: true,
        timeoutMs,
      })
      return {
        ContentLength: result?.headers?.['content-length'] ? parseInt(result.headers['content-length']) : undefined,
        ContentType: result?.headers?.['content-type'],
        ETag: result?.headers?.['etag'],
        LastModified: result?.headers?.['last-modified'],
        Metadata: Object.fromEntries(Object.entries(result?.headers ?? {}).filter(([key]) => key.startsWith('x-amz-meta-')).map(([key, value]) => [key.slice(11), String(value)])),
      }
    } catch (e: any) {
      if (e.statusCode === 404) {
        return null
      }
      throw e
    }
  }

  /**
   * Get object as Buffer
   */
  async getObjectBuffer(bucket: string, key: string): Promise<Buffer> {
    const content = await this.getObjectBytes(bucket, key)
    return Buffer.from(content.body)
  }

  /**
   * Get object as JSON
   */
  async getObjectJson<T = any>(bucket: string, key: string): Promise<T> {
    const content = await this.getObject(bucket, key)
    return JSON.parse(content)
  }

  /**
   * Put JSON object
   */
  async putObjectJson(
    bucket: string,
    key: string,
    data: any,
    options?: {
      acl?: string
      cacheControl?: string
      metadata?: Record<string, string>
    },
  ): Promise<void> {
    await this.putObject({
      bucket,
      key,
      body: JSON.stringify(data),
      contentType: 'application/json',
      ...options,
    })
  }

  /**
   * Get bucket versioning configuration
   */
  async getBucketVersioning(bucket: string): Promise<{ Status?: 'Enabled' | 'Suspended' }> {
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${bucket}`,
      queryParams: { versioning: '' },
    })
    // parseXmlResponse strips the single <VersioningConfiguration> root, so the
    // status is usually at the top level; keep the wrapped form as a fallback.
    return {
      Status: (result?.VersioningConfiguration ?? result)?.Status,
    }
  }

  /**
   * Put bucket versioning configuration
   */
  async putBucketVersioning(bucket: string, status: 'Enabled' | 'Suspended'): Promise<void> {
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Status>${status}</Status>
</VersioningConfiguration>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { versioning: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Get bucket lifecycle configuration
   */
  async getBucketLifecycleConfiguration(bucket: string): Promise<any> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${bucket}`,
        queryParams: { lifecycle: '' },
      })
      return unwrapRoot(result, 'LifecycleConfiguration')
    } catch (e: any) {
      if (e.statusCode === 404) {
        return null
      }
      throw e
    }
  }

  /**
   * Put bucket lifecycle configuration
   */
  async putBucketLifecycleConfiguration(
    bucket: string,
    rules: Array<{
      ID: string
      Status: 'Enabled' | 'Disabled'
      Filter?: { Prefix?: string }
      Expiration?: { Days?: number; Date?: string }
      Transitions?: Array<{ Days?: number; StorageClass: string }>
      NoncurrentVersionExpiration?: { NoncurrentDays: number }
      AbortIncompleteMultipartUpload?: { DaysAfterInitiation: number }
    }>,
  ): Promise<void> {
    const rulesXml = rules
      .map((rule) => {
        let ruleXml = `<Rule><ID>${this.escapeXml(rule.ID)}</ID><Status>${this.escapeXml(rule.Status)}</Status>`

        if (rule.Filter) {
          ruleXml += `<Filter><Prefix>${this.escapeXml(rule.Filter.Prefix || '')}</Prefix></Filter>`
        } else {
          ruleXml += '<Filter><Prefix></Prefix></Filter>'
        }

        if (rule.Expiration) {
          if (rule.Expiration.Days) {
            ruleXml += `<Expiration><Days>${rule.Expiration.Days}</Days></Expiration>`
          } else if (rule.Expiration.Date) {
            ruleXml += `<Expiration><Date>${this.escapeXml(rule.Expiration.Date)}</Date></Expiration>`
          }
        }

        if (rule.Transitions) {
          for (const t of rule.Transitions) {
            ruleXml += `<Transition><Days>${t.Days}</Days><StorageClass>${this.escapeXml(t.StorageClass)}</StorageClass></Transition>`
          }
        }

        if (rule.NoncurrentVersionExpiration) {
          ruleXml += `<NoncurrentVersionExpiration><NoncurrentDays>${rule.NoncurrentVersionExpiration.NoncurrentDays}</NoncurrentDays></NoncurrentVersionExpiration>`
        }

        if (rule.AbortIncompleteMultipartUpload) {
          ruleXml += `<AbortIncompleteMultipartUpload><DaysAfterInitiation>${rule.AbortIncompleteMultipartUpload.DaysAfterInitiation}</DaysAfterInitiation></AbortIncompleteMultipartUpload>`
        }

        ruleXml += '</Rule>'
        return ruleXml
      })
      .join('')

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<LifecycleConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  ${rulesXml}
</LifecycleConfiguration>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { lifecycle: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Delete bucket lifecycle configuration
   */
  async deleteBucketLifecycleConfiguration(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
      queryParams: { lifecycle: '' },
    })
  }

  /**
   * Get bucket CORS configuration
   */
  async getBucketCors(bucket: string): Promise<any> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${bucket}`,
        queryParams: { cors: '' },
      })
      return unwrapRoot(result, 'CORSConfiguration')
    } catch (e: any) {
      if (e.statusCode === 404) {
        return null
      }
      throw e
    }
  }

  /**
   * Put bucket CORS configuration
   */
  async putBucketCors(
    bucket: string,
    rules: Array<{
      AllowedOrigins: string[]
      AllowedMethods: string[]
      AllowedHeaders?: string[]
      ExposeHeaders?: string[]
      MaxAgeSeconds?: number
    }>,
  ): Promise<void> {
    const rulesXml = rules
      .map((rule) => {
        let ruleXml = '<CORSRule>'
        for (const origin of rule.AllowedOrigins) {
          ruleXml += `<AllowedOrigin>${this.escapeXml(origin)}</AllowedOrigin>`
        }
        for (const method of rule.AllowedMethods) {
          ruleXml += `<AllowedMethod>${this.escapeXml(method)}</AllowedMethod>`
        }
        if (rule.AllowedHeaders) {
          for (const header of rule.AllowedHeaders) {
            ruleXml += `<AllowedHeader>${this.escapeXml(header)}</AllowedHeader>`
          }
        }
        if (rule.ExposeHeaders) {
          for (const header of rule.ExposeHeaders) {
            ruleXml += `<ExposeHeader>${this.escapeXml(header)}</ExposeHeader>`
          }
        }
        if (rule.MaxAgeSeconds) {
          ruleXml += `<MaxAgeSeconds>${rule.MaxAgeSeconds}</MaxAgeSeconds>`
        }
        ruleXml += '</CORSRule>'
        return ruleXml
      })
      .join('')

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<CORSConfiguration>
  ${rulesXml}
</CORSConfiguration>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { cors: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Delete bucket CORS configuration
   */
  async deleteBucketCors(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
      queryParams: { cors: '' },
    })
  }

  /**
   * Get bucket encryption configuration
   */
  async getBucketEncryption(bucket: string): Promise<any> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${bucket}`,
        queryParams: { encryption: '' },
      })
      return unwrapRoot(result, 'ServerSideEncryptionConfiguration')
    } catch (e: any) {
      if (e.statusCode === 404) {
        return null
      }
      throw e
    }
  }

  /**
   * Put bucket encryption configuration
   */
  async putBucketEncryption(bucket: string, sseAlgorithm: 'AES256' | 'aws:kms', kmsKeyId?: string): Promise<void> {
    let ruleXml = `<ApplyServerSideEncryptionByDefault><SSEAlgorithm>${sseAlgorithm}</SSEAlgorithm>`
    if (kmsKeyId) {
      ruleXml += `<KMSMasterKeyID>${this.escapeXml(kmsKeyId)}</KMSMasterKeyID>`
    }
    ruleXml += '</ApplyServerSideEncryptionByDefault>'

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<ServerSideEncryptionConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Rule>${ruleXml}</Rule>
</ServerSideEncryptionConfiguration>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { encryption: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Delete bucket encryption configuration
   */
  async deleteBucketEncryption(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
      queryParams: { encryption: '' },
    })
  }

  /**
   * Get bucket tagging
   */
  async getBucketTagging(bucket: string): Promise<Array<{ Key: string; Value: string }>> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${bucket}`,
        queryParams: { tagging: '' },
      })
      const tagSet = result?.Tagging?.TagSet?.Tag
      if (!tagSet) return []
      return Array.isArray(tagSet) ? tagSet : [tagSet]
    } catch (e: any) {
      if (e.statusCode === 404) {
        return []
      }
      throw e
    }
  }

  /**
   * Put bucket tagging
   */
  async putBucketTagging(bucket: string, tags: Array<{ Key: string; Value: string }>): Promise<void> {
    const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    const tagsXml = tags.map((t) => `<Tag><Key>${esc(t.Key)}</Key><Value>${esc(t.Value)}</Value></Tag>`).join('')

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<Tagging>
  <TagSet>${tagsXml}</TagSet>
</Tagging>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { tagging: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Delete bucket tagging
   */
  async deleteBucketTagging(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
      queryParams: { tagging: '' },
    })
  }

  /**
   * Get object tagging
   */
  async getObjectTagging(bucket: string, key: string): Promise<Array<{ Key: string; Value: string }>> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${bucket}/${key}`,
        queryParams: { tagging: '' },
      })
      const tagSet = result?.Tagging?.TagSet?.Tag
      if (!tagSet) return []
      return Array.isArray(tagSet) ? tagSet : [tagSet]
    } catch (e: any) {
      if (e.statusCode === 404) {
        return []
      }
      throw e
    }
  }

  /**
   * Put object tagging
   */
  async putObjectTagging(bucket: string, key: string, tags: Array<{ Key: string; Value: string }>): Promise<void> {
    const tagsXml = tags.map((t) => `<Tag><Key>${t.Key}</Key><Value>${t.Value}</Value></Tag>`).join('')

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<Tagging>
  <TagSet>${tagsXml}</TagSet>
</Tagging>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}/${key}`,
      queryParams: { tagging: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Delete object tagging
   */
  async deleteObjectTagging(bucket: string, key: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}/${key}`,
      queryParams: { tagging: '' },
    })
  }

  /**
   * Get bucket ACL
   */
  async getBucketAcl(bucket: string): Promise<any> {
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${bucket}`,
      queryParams: { acl: '' },
    })
    return unwrapRoot(result, 'AccessControlPolicy')
  }

  /**
   * Put bucket ACL (canned ACL)
   */
  async putBucketAcl(
    bucket: string,
    acl: 'private' | 'public-read' | 'public-read-write' | 'authenticated-read',
  ): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { acl: '' },
      headers: { 'x-amz-acl': acl },
    })
  }

  /**
   * Get object ACL
   */
  async getObjectAcl(bucket: string, key: string): Promise<any> {
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${bucket}/${key}`,
      queryParams: { acl: '' },
    })
    return unwrapRoot(result, 'AccessControlPolicy')
  }

  /**
   * Put object ACL (canned ACL)
   */
  async putObjectAcl(
    bucket: string,
    key: string,
    acl: 'private' | 'public-read' | 'public-read-write' | 'authenticated-read',
  ): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}/${key}`,
      queryParams: { acl: '' },
      headers: { 'x-amz-acl': acl },
    })
  }

  /**
   * Get bucket location
   */
  async getBucketLocation(bucket: string): Promise<string> {
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${bucket}`,
      queryParams: { location: '' },
    })
    // The region is the root element's text: a bare string, or `#text` beside
    // the xmlns attribute. An empty <LocationConstraint/> means us-east-1.
    const root = unwrapRoot(result, 'LocationConstraint')
    const location = typeof root === 'string' ? root : root?.['#text']
    return location || 'us-east-1'
  }

  /**
   * Get bucket logging configuration
   */
  async getBucketLogging(bucket: string): Promise<any> {
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${bucket}`,
      queryParams: { logging: '' },
    })
    return unwrapRoot(result, 'BucketLoggingStatus')
  }

  /**
   * Put bucket logging configuration
   */
  async putBucketLogging(bucket: string, targetBucket: string, targetPrefix: string): Promise<void> {
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<BucketLoggingStatus xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <LoggingEnabled>
    <TargetBucket>${targetBucket}</TargetBucket>
    <TargetPrefix>${targetPrefix}</TargetPrefix>
  </LoggingEnabled>
</BucketLoggingStatus>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { logging: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Get bucket notification configuration
   */
  async getBucketNotificationConfiguration(bucket: string): Promise<any> {
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${bucket}`,
      queryParams: { notification: '' },
    })
    return unwrapRoot(result, 'NotificationConfiguration')
  }

  /**
   * Put bucket notification configuration
   */
  async putBucketNotificationConfiguration(
    bucket: string,
    config: {
      LambdaFunctionConfigurations?: Array<{
        Id?: string
        LambdaFunctionArn: string
        Events: string[]
        Filter?: { Key?: { FilterRules: Array<{ Name: string; Value: string }> } }
      }>
      TopicConfigurations?: Array<{
        Id?: string
        TopicArn: string
        Events: string[]
        Filter?: { Key?: { FilterRules: Array<{ Name: string; Value: string }> } }
      }>
      QueueConfigurations?: Array<{
        Id?: string
        QueueArn: string
        Events: string[]
        Filter?: { Key?: { FilterRules: Array<{ Name: string; Value: string }> } }
      }>
    },
  ): Promise<void> {
    let configXml = ''

    if (config.LambdaFunctionConfigurations) {
      for (const c of config.LambdaFunctionConfigurations) {
        configXml += '<CloudFunctionConfiguration>'
        if (c.Id) configXml += `<Id>${c.Id}</Id>`
        configXml += `<CloudFunction>${c.LambdaFunctionArn}</CloudFunction>`
        for (const event of c.Events) {
          configXml += `<Event>${event}</Event>`
        }
        if (c.Filter?.Key?.FilterRules) {
          configXml += '<Filter><S3Key>'
          for (const rule of c.Filter.Key.FilterRules) {
            configXml += `<FilterRule><Name>${rule.Name}</Name><Value>${rule.Value}</Value></FilterRule>`
          }
          configXml += '</S3Key></Filter>'
        }
        configXml += '</CloudFunctionConfiguration>'
      }
    }

    if (config.TopicConfigurations) {
      for (const c of config.TopicConfigurations) {
        configXml += '<TopicConfiguration>'
        if (c.Id) configXml += `<Id>${c.Id}</Id>`
        configXml += `<Topic>${c.TopicArn}</Topic>`
        for (const event of c.Events) {
          configXml += `<Event>${event}</Event>`
        }
        configXml += '</TopicConfiguration>'
      }
    }

    if (config.QueueConfigurations) {
      for (const c of config.QueueConfigurations) {
        configXml += '<QueueConfiguration>'
        if (c.Id) configXml += `<Id>${c.Id}</Id>`
        configXml += `<Queue>${c.QueueArn}</Queue>`
        for (const event of c.Events) {
          configXml += `<Event>${event}</Event>`
        }
        configXml += '</QueueConfiguration>'
      }
    }

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<NotificationConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  ${configXml}
</NotificationConfiguration>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { notification: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Get bucket website configuration
   */
  async getBucketWebsite(bucket: string): Promise<any> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${bucket}`,
        queryParams: { website: '' },
      })
      return unwrapRoot(result, 'WebsiteConfiguration')
    } catch (e: any) {
      if (e.statusCode === 404) {
        return null
      }
      throw e
    }
  }

  /**
   * Put bucket website configuration
   */
  async putBucketWebsite(
    bucket: string,
    config: {
      IndexDocument: string
      ErrorDocument?: string
      RedirectAllRequestsTo?: { HostName: string; Protocol?: string }
    },
  ): Promise<void> {
    let configXml = ''

    if (config.RedirectAllRequestsTo) {
      configXml = `<RedirectAllRequestsTo>
        <HostName>${config.RedirectAllRequestsTo.HostName}</HostName>
        ${config.RedirectAllRequestsTo.Protocol ? `<Protocol>${config.RedirectAllRequestsTo.Protocol}</Protocol>` : ''}
      </RedirectAllRequestsTo>`
    } else {
      configXml = `<IndexDocument><Suffix>${config.IndexDocument}</Suffix></IndexDocument>`
      if (config.ErrorDocument) {
        configXml += `<ErrorDocument><Key>${config.ErrorDocument}</Key></ErrorDocument>`
      }
    }

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<WebsiteConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  ${configXml}
</WebsiteConfiguration>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { website: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Delete bucket website configuration
   */
  async deleteBucketWebsite(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
      queryParams: { website: '' },
    })
  }

  /**
   * Get bucket replication configuration
   */
  async getBucketReplication(bucket: string): Promise<any> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${bucket}`,
        queryParams: { replication: '' },
      })
      return unwrapRoot(result, 'ReplicationConfiguration')
    } catch (e: any) {
      if (e.statusCode === 404) {
        return null
      }
      throw e
    }
  }

  /**
   * Delete bucket replication configuration
   */
  async deleteBucketReplication(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
      queryParams: { replication: '' },
    })
  }

  /**
   * Get public access block configuration
   */
  async getPublicAccessBlock(bucket: string): Promise<any> {
    try {
      const result = await this.client.request({
        service: 's3',
        region: this.region,
        method: 'GET',
        path: `/${bucket}`,
        queryParams: { publicAccessBlock: '' },
      })
      return unwrapRoot(result, 'PublicAccessBlockConfiguration')
    } catch (e: any) {
      if (e.statusCode === 404) {
        return null
      }
      throw e
    }
  }

  /**
   * Put public access block configuration
   */
  async putPublicAccessBlock(
    bucket: string,
    config: {
      BlockPublicAcls?: boolean
      IgnorePublicAcls?: boolean
      BlockPublicPolicy?: boolean
      RestrictPublicBuckets?: boolean
    },
  ): Promise<void> {
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<PublicAccessBlockConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <BlockPublicAcls>${config.BlockPublicAcls ?? true}</BlockPublicAcls>
  <IgnorePublicAcls>${config.IgnorePublicAcls ?? true}</IgnorePublicAcls>
  <BlockPublicPolicy>${config.BlockPublicPolicy ?? true}</BlockPublicPolicy>
  <RestrictPublicBuckets>${config.RestrictPublicBuckets ?? true}</RestrictPublicBuckets>
</PublicAccessBlockConfiguration>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'PUT',
      path: `/${bucket}`,
      queryParams: { publicAccessBlock: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Delete public access block configuration
   */
  async deletePublicAccessBlock(bucket: string): Promise<void> {
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${bucket}`,
      queryParams: { publicAccessBlock: '' },
    })
  }

  /**
   * Generate a presigned URL for GET
   */
  generatePresignedGetUrl(bucket: string, key: string, expiresInSeconds: number = 3600): string {
    const { accessKeyId, secretAccessKey } = this.getCredentials()
    const host = this.s3VirtualHost(bucket)
    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '')
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`
    const credential = `${accessKeyId}/${credentialScope}`
    // Encode the key consistently in the signed canonical URI and the returned
    // URL so reserved chars like `+` survive strict S3 backends (see putObject).
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/')

    const queryParams = new URLSearchParams({
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': credential,
      'X-Amz-Date': amzDate,
      'X-Amz-Expires': expiresInSeconds.toString(),
      'X-Amz-SignedHeaders': 'host',
    })

    const canonicalRequest = [
      'GET',
      this.objectPath(bucket, encodedKey),
      queryParams.toString(),
      `host:${host}\n`,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n')

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n')

    const kDate = crypto.createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(this.region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update('s3').digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    queryParams.append('X-Amz-Signature', signature)

    return `${this.endpointProtocol}://${host}${this.objectPath(bucket, encodedKey)}?${queryParams.toString()}`
  }

  /**
   * Generate a presigned URL for PUT
   */
  generatePresignedPutUrl(bucket: string, key: string, contentType: string, expiresInSeconds: number = 3600): string {
    const { accessKeyId, secretAccessKey, sessionToken } = this.getCredentials()
    const host = this.s3VirtualHost(bucket)
    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '')
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`
    const credential = `${accessKeyId}/${credentialScope}`
    const encodeRfc3986 = (str: string) =>
      encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    const encodedKey = key
      .split('/')
      .map((seg) => encodeRfc3986(seg))
      .join('/')

    const params: Record<string, string> = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': credential,
      'X-Amz-Date': amzDate,
      'X-Amz-Expires': expiresInSeconds.toString(),
      'X-Amz-SignedHeaders': 'content-type;host',
    }
    if (sessionToken) {
      params['X-Amz-Security-Token'] = sessionToken
    }

    const canonicalQueryString = Object.keys(params)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(params[k])}`)
      .join('&')

    const canonicalRequest = [
      'PUT',
      this.objectPath(bucket, encodedKey),
      canonicalQueryString,
      `content-type:${contentType.trim()}\nhost:${host}\n`,
      'content-type;host',
      'UNSIGNED-PAYLOAD',
    ].join('\n')

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n')

    const kDate = crypto.createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(this.region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update('s3').digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    return `${this.endpointProtocol}://${host}${this.objectPath(bucket, encodedKey)}?${canonicalQueryString}&X-Amz-Signature=${signature}`
  }

  /**
   * Initiate multipart upload
   */
  async createMultipartUpload(
    bucket: string,
    key: string,
    options?: {
      contentType?: string
      metadata?: Record<string, string>
    },
  ): Promise<{ UploadId: string }> {
    const headers: Record<string, string> = {}
    if (options?.contentType) {
      headers['Content-Type'] = options.contentType
    }
    if (options?.metadata) {
      for (const [k, v] of Object.entries(options.metadata)) {
        headers[`x-amz-meta-${k}`] = v
      }
    }

    const encodedKey = key
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')

    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'POST',
      path: `/${encodedKey}`,
      bucket,
      queryParams: { uploads: '' },
      headers,
    })

    // Some S3-compatible endpoints (Hetzner/Ceph RGW among them) return the
    // initiate response without the envelope element, so the fields sit at the
    // top level. Unwrapping only the envelope yielded `UploadId: undefined`,
    // and every subsequent UploadPart then 404'd with NoSuchUpload — a failure
    // that only shows up on files large enough to go multipart. Same
    // `?? result` fallback the list operations above already use.
    const root = result?.InitiateMultipartUploadResult ?? result
    return { UploadId: root?.UploadId }
  }

  /**
   * Upload a part in multipart upload
   */
  async uploadPart(
    bucket: string,
    key: string,
    uploadId: string,
    partNumber: number,
    body: Uint8Array | Buffer,
  ): Promise<{ ETag: string }> {
    const encodedKey = key.split('/').map(segment => encodeURIComponent(segment)).join('/')
    // A part is replayable. Use the same signer, parsed errors, retry policy and
    // provider Retry-After handling as every other request in this client.
    const result = await this.client.request({
      service: 's3', region: this.region, method: 'PUT', bucket,
      path: `/${encodedKey}`,
      queryParams: { partNumber: String(partNumber), uploadId },
      headers: { 'Content-Type': 'application/octet-stream' },
      body, returnHeaders: true, timeoutMs: uploadDeadlineMs(body.byteLength),
    })
    return { ETag: result?.headers?.etag || '' }
  }

  /**
   * Complete multipart upload
   */
  async completeMultipartUpload(
    bucket: string,
    key: string,
    uploadId: string,
    parts: Array<{ PartNumber: number; ETag: string }>,
  ): Promise<void> {
    const encodedKey = key
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')
    const partsXml = parts
      .sort((a, b) => a.PartNumber - b.PartNumber)
      .map((p) => `<Part><PartNumber>${p.PartNumber}</PartNumber><ETag>${p.ETag}</ETag></Part>`)
      .join('')

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'POST',
      path: `/${encodedKey}`,
      bucket,
      queryParams: { uploadId },
      headers: { 'Content-Type': 'application/xml' },
      body,
      timeoutMs: 120_000,
    })
  }

  /**
   * Abort multipart upload
   */
  async abortMultipartUpload(bucket: string, key: string, uploadId: string): Promise<void> {
    const encodedKey = key
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')
    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'DELETE',
      path: `/${encodedKey}`,
      bucket,
      queryParams: { uploadId },
    })
  }

  /**
   * List multipart uploads
   */
  async listMultipartUploads(bucket: string): Promise<Array<{ Key: string; UploadId: string; Initiated: string }>> {
    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: '/',
      bucket,
      queryParams: { uploads: '' },
    })

    const uploads = (result?.ListMultipartUploadsResult ?? result)?.Upload
    if (!uploads) return []
    const list = Array.isArray(uploads) ? uploads : [uploads]
    return list.map((u: any) => ({
      Key: u.Key,
      UploadId: u.UploadId,
      Initiated: u.Initiated,
    }))
  }

  /**
   * Restore object from Glacier
   */
  async restoreObject(
    bucket: string,
    key: string,
    days: number,
    tier: 'Standard' | 'Bulk' | 'Expedited' = 'Standard',
  ): Promise<void> {
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<RestoreRequest>
  <Days>${days}</Days>
  <GlacierJobParameters>
    <Tier>${tier}</Tier>
  </GlacierJobParameters>
</RestoreRequest>`

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'POST',
      path: `/${bucket}/${key}`,
      queryParams: { restore: '' },
      headers: { 'Content-Type': 'application/xml' },
      body,
    })
  }

  /**
   * Select object content (S3 Select)
   */
  async selectObjectContent(
    bucket: string,
    key: string,
    expression: string,
    inputFormat: 'CSV' | 'JSON' | 'Parquet',
    outputFormat: 'CSV' | 'JSON' = 'JSON',
  ): Promise<string> {
    let inputSerialization = ''
    if (inputFormat === 'CSV') {
      inputSerialization = '<CSV><FileHeaderInfo>USE</FileHeaderInfo></CSV>'
    } else if (inputFormat === 'JSON') {
      inputSerialization = '<JSON><Type>DOCUMENT</Type></JSON>'
    } else {
      inputSerialization = '<Parquet/>'
    }

    let outputSerialization = ''
    if (outputFormat === 'CSV') {
      outputSerialization = '<CSV/>'
    } else {
      outputSerialization = '<JSON/>'
    }

    const body = `<?xml version="1.0" encoding="UTF-8"?>
<SelectObjectContentRequest>
  <Expression>${expression}</Expression>
  <ExpressionType>SQL</ExpressionType>
  <InputSerialization>${inputSerialization}</InputSerialization>
  <OutputSerialization>${outputSerialization}</OutputSerialization>
</SelectObjectContentRequest>`

    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'POST',
      path: `/${bucket}/${key}`,
      queryParams: { select: '', 'select-type': '2' },
      headers: { 'Content-Type': 'application/xml' },
      body,
      rawResponse: true,
    })

    return result
  }

  /**
   * Generate a presigned URL for S3 object access
   * Allows temporary access to private objects without authentication
   */
  async getSignedUrl(options: {
    bucket: string
    key: string
    expiresIn?: number
    operation?: 'getObject' | 'putObject'
  }): Promise<string> {
    const { bucket, key, expiresIn = 3600, operation = 'getObject' } = options
    const { accessKeyId, secretAccessKey, sessionToken } = this.getCredentials()

    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '')

    const host = this.s3VirtualHost(bucket)
    const method = operation === 'putObject' ? 'PUT' : 'GET'
    const algorithm = 'AWS4-HMAC-SHA256'
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`
    const credential = `${accessKeyId}/${credentialScope}`

    // Build query parameters
    const queryParams: Record<string, string> = {
      'X-Amz-Algorithm': algorithm,
      'X-Amz-Credential': credential,
      'X-Amz-Date': amzDate,
      'X-Amz-Expires': expiresIn.toString(),
      'X-Amz-SignedHeaders': 'host',
    }

    if (sessionToken) {
      queryParams['X-Amz-Security-Token'] = sessionToken
    }

    // Sort and encode query string
    const sortedParams = Object.keys(queryParams).sort()
    const canonicalQuerystring = sortedParams
      .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(queryParams[k])}`)
      .join('&')

    // Canonical request — encode the key so reserved chars like `+` survive
    // strict S3 backends; the URL below reuses this same encoded path (see putObject).
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/')
    const canonicalUri = this.objectPath(bucket, encodedKey)
    const canonicalHeaders = `host:${host}\n`
    const signedHeaders = 'host'
    const payloadHash = 'UNSIGNED-PAYLOAD'

    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQuerystring,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n')

    // String to sign
    const stringToSign = [
      algorithm,
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n')

    // Calculate signature
    const kDate = crypto.createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(this.region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update('s3').digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    // Build presigned URL
    const presignedUrl = `${this.endpointProtocol}://${host}${canonicalUri}?${canonicalQuerystring}&X-Amz-Signature=${signature}`

    return presignedUrl
  }

  /**
   * List objects in a bucket with pagination support.
   *
   * With a `delimiter` (almost always `'/'`), S3 lists one level: the objects
   * directly under `prefix`, plus each deeper "folder" once, as a common
   * prefix. Without one there was no way to ask for that, so a caller wanting
   * one directory got every object beneath it.
   */
  async listObjects(options: {
    bucket: string
    prefix?: string
    delimiter?: string
    maxKeys?: number
    continuationToken?: string
  }): Promise<{
    objects: S3Object[]
    /** The "folders" below `prefix`, each ending in the delimiter. Empty without one. */
    commonPrefixes: string[]
    nextContinuationToken?: string
  }> {
    const { bucket, prefix, delimiter, maxKeys = 1000, continuationToken } = options

    // Build query parameters for ListObjectsV2
    const queryParams: Record<string, string> = {
      'list-type': '2',
      'max-keys': maxKeys.toString(),
    }

    if (prefix) queryParams.prefix = prefix
    if (delimiter) queryParams.delimiter = delimiter
    if (continuationToken) queryParams['continuation-token'] = continuationToken

    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${bucket}`,
      queryParams,
    })

    // Parse S3 XML response. parseXmlResponse strips the <ListBucketResult>
    // root wrapper; fall back to the wrapped form for safety.
    const objects: S3Object[] = []
    const listResult = result?.ListBucketResult ?? result

    if (listResult?.Contents) {
      const items = Array.isArray(listResult.Contents) ? listResult.Contents : [listResult.Contents]
      for (const item of items) {
        objects.push({
          Key: String(item.Key ?? ''),
          LastModified: item.LastModified || '',
          Size: Number.parseInt(item.Size || '0'),
          ETag: item.ETag,
        })
      }
    }

    // One <CommonPrefixes><Prefix>…</Prefix></CommonPrefixes> per folder: an
    // object for one, an array for several.
    const commonPrefixes: string[] = []
    if (listResult?.CommonPrefixes) {
      const entries = Array.isArray(listResult.CommonPrefixes) ? listResult.CommonPrefixes : [listResult.CommonPrefixes]
      for (const entry of entries) {
        if (entry?.Prefix !== undefined && entry.Prefix !== '')
          commonPrefixes.push(String(entry.Prefix))
      }
    }

    return {
      objects,
      commonPrefixes,
      nextContinuationToken: listResult?.NextContinuationToken,
    }
  }

  /**
   * Empty a bucket by deleting all objects (required before bucket deletion)
   */
  async emptyBucket(bucket: string): Promise<{ deletedCount: number }> {
    let deletedCount = 0

    // List all objects in the bucket (handles pagination internally)
    const objects = await this.listAllObjects({ bucket })

    if (objects.length > 0) {
      // Delete objects in batches of 1000
      for (let i = 0; i < objects.length; i += 1000) {
        const batch = objects.slice(i, i + 1000)
        const keys = batch.map((obj: S3Object) => obj.Key)
        await this.deleteObjects(bucket, keys)
        deletedCount += keys.length
      }
    }

    // Also delete any object versions if versioning is enabled
    try {
      let keyMarker: string | undefined
      let versionIdMarker: string | undefined

      do {
        const versionsResult = await this.listObjectVersions({
          bucket,
          keyMarker,
          versionIdMarker,
          maxKeys: 1000,
        })

        const versionsToDelete: Array<{ Key: string; VersionId?: string }> = []

        if (versionsResult.versions) {
          for (const version of versionsResult.versions) {
            versionsToDelete.push({ Key: version.Key, VersionId: version.VersionId })
          }
        }

        if (versionsResult.deleteMarkers) {
          for (const marker of versionsResult.deleteMarkers) {
            versionsToDelete.push({ Key: marker.Key, VersionId: marker.VersionId })
          }
        }

        if (versionsToDelete.length > 0) {
          await this.deleteObjectVersions(bucket, versionsToDelete)
          deletedCount += versionsToDelete.length
        }

        keyMarker = versionsResult.nextKeyMarker
        versionIdMarker = versionsResult.nextVersionIdMarker
      } while (keyMarker)
    } catch {
      // Versioning might not be enabled, ignore errors
    }

    return { deletedCount }
  }

  /**
   * List object versions in a bucket
   */
  async listObjectVersions(options: {
    bucket: string
    prefix?: string
    keyMarker?: string
    versionIdMarker?: string
    maxKeys?: number
  }): Promise<{
    versions: Array<{ Key: string; VersionId: string; IsLatest: boolean }>
    deleteMarkers: Array<{ Key: string; VersionId: string; IsLatest: boolean }>
    nextKeyMarker?: string
    nextVersionIdMarker?: string
  }> {
    const { bucket, prefix, keyMarker, versionIdMarker, maxKeys = 1000 } = options

    const queryParams: Record<string, string> = {
      versions: '',
      'max-keys': maxKeys.toString(),
    }

    if (prefix) queryParams.prefix = prefix
    if (keyMarker) queryParams['key-marker'] = keyMarker
    if (versionIdMarker) queryParams['version-id-marker'] = versionIdMarker

    const result = await this.client.request({
      service: 's3',
      region: this.region,
      method: 'GET',
      path: `/${bucket}`,
      queryParams,
    })

    const versions: Array<{ Key: string; VersionId: string; IsLatest: boolean }> = []
    const deleteMarkers: Array<{ Key: string; VersionId: string; IsLatest: boolean }> = []

    // Parse versions
    if (result.Version) {
      const versionList = Array.isArray(result.Version) ? result.Version : [result.Version]
      for (const v of versionList) {
        versions.push({
          Key: v.Key,
          VersionId: v.VersionId,
          IsLatest: isTrue(v.IsLatest),
        })
      }
    }

    // Parse delete markers
    if (result.DeleteMarker) {
      const markerList = Array.isArray(result.DeleteMarker) ? result.DeleteMarker : [result.DeleteMarker]
      for (const m of markerList) {
        deleteMarkers.push({
          Key: m.Key,
          VersionId: m.VersionId,
          IsLatest: isTrue(m.IsLatest),
        })
      }
    }

    return {
      versions,
      deleteMarkers,
      nextKeyMarker: result.NextKeyMarker,
      nextVersionIdMarker: result.NextVersionIdMarker,
    }
  }

  /**
   * Delete specific object versions
   */
  async deleteObjectVersions(bucket: string, objects: Array<{ Key: string; VersionId?: string }>): Promise<void> {
    const deleteXml = `<?xml version="1.0" encoding="UTF-8"?>
<Delete>
  <Quiet>true</Quiet>
  ${objects.map((obj) => `<Object><Key>${this.escapeXml(obj.Key)}</Key>${obj.VersionId ? `<VersionId>${this.escapeXml(obj.VersionId)}</VersionId>` : ''}</Object>`).join('\n  ')}
</Delete>`

    const contentMd5 = crypto.createHash('md5').update(deleteXml).digest('base64')

    await this.client.request({
      service: 's3',
      region: this.region,
      method: 'POST',
      path: `/${bucket}`,
      queryParams: { delete: '' },
      body: deleteXml,
      headers: {
        'Content-Type': 'application/xml',
        'Content-MD5': contentMd5,
      },
    })
  }
}
