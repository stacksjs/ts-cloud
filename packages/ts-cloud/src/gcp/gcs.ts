import type { GcpClient, GcpClientOptions } from './client'
import { createGcsV4SignedUrl } from './auth'
import { GcpClient as Client } from './client'

const GCS_API_BASE = 'https://storage.googleapis.com/storage/v1'
const GCS_UPLOAD_BASE = 'https://storage.googleapis.com/upload/storage/v1'

export interface GcsBucket {
  name: string
  location: string
  locationType?: string
  storageClass?: string
  timeCreated?: string
  updated?: string
  versioning?: { enabled?: boolean }
  iamConfiguration?: {
    uniformBucketLevelAccess?: { enabled?: boolean }
    publicAccessPrevention?: string
  }
  cors?: Array<{
    origin?: string[]
    method?: string[]
    responseHeader?: string[]
    maxAgeSeconds?: number
  }>
  lifecycle?: { rule?: unknown[] }
  labels?: Record<string, string>
}

export interface GcsObject {
  name: string
  bucket: string
  size: number
  contentType?: string
  etag?: string
  md5Hash?: string
  crc32c?: string
  storageClass?: string
  cacheControl?: string
  timeCreated?: string
  updated?: string
  generation?: string
  metadata?: Record<string, string>
}

export interface GcsListObjectsResult {
  objects: GcsObject[]
  prefixes: string[]
  nextPageToken?: string
}

function mapObject(item: any): GcsObject {
  return {
    name: String(item.name || ''),
    bucket: String(item.bucket || ''),
    size: Number(item.size || 0),
    contentType: item.contentType,
    etag: item.etag,
    md5Hash: item.md5Hash,
    crc32c: item.crc32c,
    storageClass: item.storageClass,
    cacheControl: item.cacheControl,
    timeCreated: item.timeCreated,
    updated: item.updated,
    generation: item.generation,
    metadata: item.metadata,
  }
}

export class GcsClient {
  private readonly client: GcpClient

  constructor(clientOrOptions: GcpClient | GcpClientOptions = {}) {
    this.client = clientOrOptions instanceof Client ? clientOrOptions : new Client(clientOrOptions)
  }

  async listBuckets(projectId: string = this.client.projectId): Promise<GcsBucket[]> {
    return this.client.paginate<GcsBucket>(`${GCS_API_BASE}/b`, 'items', {
      query: { project: projectId },
    })
  }

  async getBucket(bucket: string): Promise<GcsBucket> {
    return this.client.requestJson<GcsBucket>(`${GCS_API_BASE}/b/${encodeURIComponent(bucket)}`)
  }

  async createBucket(
    bucket: string,
    options: { location?: string, storageClass?: string, projectId?: string, uniformBucketLevelAccess?: boolean } = {},
  ): Promise<GcsBucket> {
    return this.client.requestJson<GcsBucket>(`${GCS_API_BASE}/b`, {
      method: 'POST',
      query: { project: options.projectId || this.client.projectId },
      body: {
        name: bucket,
        location: options.location || 'US',
        storageClass: options.storageClass || 'STANDARD',
        iamConfiguration: {
          uniformBucketLevelAccess: { enabled: options.uniformBucketLevelAccess ?? true },
        },
      },
    })
  }

  async deleteBucket(bucket: string): Promise<void> {
    await this.client.requestRaw(`${GCS_API_BASE}/b/${encodeURIComponent(bucket)}`, { method: 'DELETE' })
  }

  async listObjectsPage(options: {
    bucket: string
    prefix?: string
    delimiter?: string
    maxResults?: number
    pageToken?: string
  }): Promise<GcsListObjectsResult> {
    const data = await this.client.requestJson<{
      items?: any[]
      prefixes?: string[]
      nextPageToken?: string
    }>(`${GCS_API_BASE}/b/${encodeURIComponent(options.bucket)}/o`, {
      query: {
        prefix: options.prefix,
        delimiter: options.delimiter,
        maxResults: options.maxResults,
        pageToken: options.pageToken,
      },
    })

    return {
      objects: (data.items || []).map(mapObject),
      prefixes: data.prefixes || [],
      nextPageToken: data.nextPageToken,
    }
  }

  async headObject(bucket: string, key: string): Promise<GcsObject | null> {
    try {
      const data = await this.client.requestJson<any>(
        `${GCS_API_BASE}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}`,
      )
      return mapObject(data)
    }
    catch (err: any) {
      if (err?.status === 404) return null
      throw err
    }
  }

  async getObjectBytes(
    bucket: string,
    key: string,
  ): Promise<{ body: Uint8Array, contentType?: string, contentLength?: number, etag?: string }> {
    const response = await this.client.requestRaw(
      `${GCS_API_BASE}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}`,
      { query: { alt: 'media' } },
    )
    const buffer = await response.arrayBuffer()
    const contentLengthHeader = response.headers.get('content-length')
    return {
      body: new Uint8Array(buffer),
      contentType: response.headers.get('content-type') ?? undefined,
      contentLength: contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : buffer.byteLength,
      etag: response.headers.get('etag') ?? undefined,
    }
  }

  async getObjectRange(
    bucket: string,
    key: string,
    start: number,
    end: number,
  ): Promise<{ body: Uint8Array, contentType?: string, contentRange?: string, totalSize?: number, etag?: string }> {
    const response = await this.client.requestRaw(
      `${GCS_API_BASE}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}`,
      {
        query: { alt: 'media' },
        headers: { Range: `bytes=${Math.max(0, Math.floor(start))}-${Math.max(0, Math.floor(end))}` },
      },
    )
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

  async getObjectStream(
    bucket: string,
    key: string,
    range?: { start: number, end?: number },
  ): Promise<{ body: ReadableStream<Uint8Array>, contentLength?: number, contentType?: string, etag?: string }> {
    const headers: Record<string, string> = {}
    if (range) {
      headers.Range = range.end !== undefined
        ? `bytes=${Math.max(0, Math.floor(range.start))}-${Math.max(0, Math.floor(range.end))}`
        : `bytes=${Math.max(0, Math.floor(range.start))}-`
    }
    const response = await this.client.requestRaw(
      `${GCS_API_BASE}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}`,
      { query: { alt: 'media' }, headers },
    )
    if (!response.body) {
      throw new Error(`GCS stream response had no body for ${bucket}/${key}`)
    }
    const len = response.headers.get('content-length')
    return {
      body: response.body,
      contentLength: len ? Number.parseInt(len, 10) : undefined,
      contentType: response.headers.get('content-type') ?? undefined,
      etag: response.headers.get('etag') ?? undefined,
    }
  }

  async putObject(options: {
    bucket: string
    key: string
    body: Uint8Array | string
    contentType?: string
    cacheControl?: string
    metadata?: Record<string, string>
  }): Promise<GcsObject> {
    const payload = typeof options.body === 'string' ? new TextEncoder().encode(options.body) : options.body
    const headers: Record<string, string> = {
      'content-type': options.contentType || 'application/octet-stream',
    }
    if (options.cacheControl) {
      headers['cache-control'] = options.cacheControl
    }

    const uploaded = await this.client.requestJson<any>(
      `${GCS_UPLOAD_BASE}/b/${encodeURIComponent(options.bucket)}/o`,
      {
        method: 'POST',
        query: {
          uploadType: 'media',
          name: options.key,
        },
        headers,
        rawBody: payload,
      },
    )

    if ((options.metadata && Object.keys(options.metadata).length > 0) || options.cacheControl) {
      const patched = await this.client.requestJson<any>(
        `${GCS_API_BASE}/b/${encodeURIComponent(options.bucket)}/o/${encodeURIComponent(options.key)}`,
        {
          method: 'PATCH',
          body: {
            ...(options.cacheControl ? { cacheControl: options.cacheControl } : {}),
            ...(options.metadata ? { metadata: options.metadata } : {}),
          },
        },
      )
      return mapObject(patched)
    }

    return mapObject(uploaded)
  }

  async copyObject(options: {
    sourceBucket: string
    sourceKey: string
    destinationBucket: string
    destinationKey: string
  }): Promise<GcsObject> {
    const data = await this.client.requestJson<any>(
      `${GCS_API_BASE}/b/${encodeURIComponent(options.sourceBucket)}/o/${encodeURIComponent(options.sourceKey)}/copyTo/b/${encodeURIComponent(options.destinationBucket)}/o/${encodeURIComponent(options.destinationKey)}`,
      { method: 'POST', body: {} },
    )
    return mapObject(data)
  }

  async deleteObject(bucket: string, key: string): Promise<void> {
    await this.client.requestRaw(
      `${GCS_API_BASE}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}`,
      { method: 'DELETE' },
    )
  }

  async deleteObjects(bucket: string, keys: string[]): Promise<{ deleted: string[], failed: Array<{ key: string, error: string }> }> {
    const deleted: string[] = []
    const failed: Array<{ key: string, error: string }> = []
    for (const key of keys) {
      try {
        await this.deleteObject(bucket, key)
        deleted.push(key)
      }
      catch (err: any) {
        failed.push({ key, error: err?.message || String(err) })
      }
    }
    return { deleted, failed }
  }

  async getBucketIamPolicy(bucket: string): Promise<{ bindings?: Array<{ role: string, members: string[] }> }> {
    return this.client.requestJson(`${GCS_API_BASE}/b/${encodeURIComponent(bucket)}/iam`)
  }

  async updateBucketCors(bucket: string, cors: GcsBucket['cors']): Promise<GcsBucket> {
    return this.client.requestJson<GcsBucket>(`${GCS_API_BASE}/b/${encodeURIComponent(bucket)}`, {
      method: 'PATCH',
      body: { cors: cors || [] },
    })
  }

  async updateBucketLifecycle(bucket: string, lifecycle: GcsBucket['lifecycle']): Promise<GcsBucket> {
    return this.client.requestJson<GcsBucket>(`${GCS_API_BASE}/b/${encodeURIComponent(bucket)}`, {
      method: 'PATCH',
      body: { lifecycle: lifecycle || { rule: [] } },
    })
  }

  getSignedUrl(options: {
    bucket: string
    key: string
    method?: 'GET' | 'PUT' | 'HEAD' | 'DELETE'
    expiresInSeconds?: number
    contentType?: string
  }): string {
    const sa = this.client.getServiceAccountKey()
    if (!sa) {
      throw new Error('GCS V4 signed URLs require a service account key with private_key')
    }
    return createGcsV4SignedUrl({
      bucket: options.bucket,
      object: options.key,
      method: options.method,
      expiresInSeconds: options.expiresInSeconds,
      contentType: options.contentType,
      credentials: sa,
    })
  }
}
