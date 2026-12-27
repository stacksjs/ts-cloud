import type { GcpClientOptions } from '../gcp/client'
import type { ObjectStorageConfig, ObjectStorageProvider } from './index'
import { GcsClient } from '../gcp/gcs'
import { createObjectStorageClient, resolveObjectStorage } from './index'

export interface UnifiedBucketSummary {
  name: string
  provider: ObjectStorageProvider
  region: string
  createdAt?: string
  storageClass?: string
}

export interface UnifiedObjectSummary {
  key: string
  size: number
  etag?: string
  contentType?: string
  lastModified?: string
  storageClass?: string
}

export interface UnifiedListObjectsPage {
  objects: UnifiedObjectSummary[]
  prefixes: string[]
  nextCursor?: string
}

export interface UnifiedObjectBytes {
  body: Uint8Array
  contentType?: string
  contentLength?: number
  etag?: string
}

export interface UnifiedObjectRange {
  body: Uint8Array
  contentType?: string
  contentRange?: string
  totalSize?: number
  etag?: string
}

export interface ObjectStorageAdapterConfig extends ObjectStorageConfig {
  /** Native GCP options when `provider === 'gcp'` without S3 HMAC keys. */
  gcp?: GcpClientOptions
}

export interface ObjectStorageAdapter {
  readonly provider: ObjectStorageProvider
  readonly region: string
  listBuckets: () => Promise<UnifiedBucketSummary[]>
  createBucket: (bucket: string, options?: { region?: string }) => Promise<void>
  deleteBucket: (bucket: string) => Promise<void>
  listObjects: (options: { bucket: string, prefix?: string, delimiter?: string, maxKeys?: number, cursor?: string }) => Promise<UnifiedListObjectsPage>
  headObject: (bucket: string, key: string) => Promise<UnifiedObjectSummary | null>
  getObjectBytes: (bucket: string, key: string) => Promise<UnifiedObjectBytes>
  getObjectRange: (bucket: string, key: string, start: number, end: number) => Promise<UnifiedObjectRange>
  putObject: (options: { bucket: string, key: string, body: Uint8Array | string, contentType?: string, cacheControl?: string, metadata?: Record<string, string> }) => Promise<void>
  copyObject: (options: { sourceBucket: string, sourceKey: string, destinationBucket: string, destinationKey: string }) => Promise<void>
  deleteObject: (bucket: string, key: string) => Promise<void>
  deleteObjects: (bucket: string, keys: string[]) => Promise<void>
  getSignedUrl: (options: { bucket: string, key: string, method?: 'GET' | 'PUT' | 'HEAD' | 'DELETE', expiresInSeconds?: number, contentType?: string }) => Promise<string>
}

/**
 * Create a normalized multi-cloud object storage adapter across AWS S3,
 * Google Cloud Storage (native JSON API or HMAC S3 interop), Hetzner Object Storage,
 * Cloudflare R2, Backblaze B2, DigitalOcean Spaces, Wasabi, and custom S3 endpoints.
 */
export function createObjectStorageAdapter(config: ObjectStorageAdapterConfig = {}): ObjectStorageAdapter {
  const provider = config.provider || 'aws'

  if (provider === 'gcp' && !config.credentials?.accessKeyId) {
    const gcs = new GcsClient(config.gcp || {})
    const defaultRegion = config.region || 'us-central1'

    return {
      provider: 'gcp',
      region: defaultRegion,
      async listBuckets() {
        const buckets = await gcs.listBuckets(config.gcp?.projectId)
        return buckets.map(b => ({
          name: b.name,
          provider: 'gcp',
          region: b.location || defaultRegion,
          createdAt: b.timeCreated,
          storageClass: b.storageClass,
        }))
      },
      async createBucket(bucket, opts) {
        await gcs.createBucket(bucket, { location: opts?.region || defaultRegion, projectId: config.gcp?.projectId })
      },
      async deleteBucket(bucket) {
        await gcs.deleteBucket(bucket)
      },
      async listObjects(opts) {
        const page = await gcs.listObjectsPage({
          bucket: opts.bucket,
          prefix: opts.prefix,
          delimiter: opts.delimiter,
          maxResults: opts.maxKeys,
          pageToken: opts.cursor,
        })
        return {
          objects: page.objects.map(o => ({
            key: o.name,
            size: o.size,
            etag: o.etag,
            contentType: o.contentType,
            lastModified: o.updated || o.timeCreated,
            storageClass: o.storageClass,
          })),
          prefixes: page.prefixes,
          nextCursor: page.nextPageToken,
        }
      },
      async headObject(bucket, key) {
        const obj = await gcs.headObject(bucket, key)
        if (!obj) return null
        return {
          key: obj.name,
          size: obj.size,
          etag: obj.etag,
          contentType: obj.contentType,
          lastModified: obj.updated || obj.timeCreated,
          storageClass: obj.storageClass,
        }
      },
      getObjectBytes: (bucket, key) => gcs.getObjectBytes(bucket, key),
      getObjectRange: (bucket, key, start, end) => gcs.getObjectRange(bucket, key, start, end),
      async putObject(opts) {
        await gcs.putObject(opts)
      },
      async copyObject(opts) {
        await gcs.copyObject(opts)
      },
      deleteObject: (bucket, key) => gcs.deleteObject(bucket, key),
      async deleteObjects(bucket, keys) {
        const { failed } = await gcs.deleteObjects(bucket, keys)
        if (failed.length > 0)
          throw new Error(`GCS did not delete ${failed.length} of ${keys.length} object(s) in ${bucket}: ${failed.slice(0, 5).map(({ key, error }) => `${key} (${error})`).join(', ')}`)
      },
      getSignedUrl: async opts => gcs.getSignedUrl(opts),
    }
  }

  const resolved = resolveObjectStorage(config)
  const s3 = createObjectStorageClient(config)

  return {
    provider: resolved.provider,
    region: resolved.region,
    async listBuckets() {
      const res = await s3.listBuckets()
      return (res.Buckets || []).map(b => ({
        name: b.Name,
        provider: resolved.provider,
        region: resolved.region,
        createdAt: b.CreationDate,
      }))
    },
    async createBucket(bucket) {
      await s3.createBucket(bucket)
    },
    async deleteBucket(bucket) {
      await s3.deleteBucket(bucket)
    },
    async listObjects(opts) {
      const items = await s3.list({
        bucket: opts.bucket,
        prefix: opts.prefix,
        maxKeys: opts.maxKeys,
      })
      const prefixSet = new Set<string>()
      const objects: UnifiedObjectSummary[] = []
      const basePrefix = opts.prefix || ''

      for (const item of items) {
        if (opts.delimiter) {
          const rest = item.Key.startsWith(basePrefix) ? item.Key.slice(basePrefix.length) : item.Key
          const idx = rest.indexOf(opts.delimiter)
          if (idx >= 0) {
            prefixSet.add(`${basePrefix}${rest.slice(0, idx + opts.delimiter.length)}`)
            continue
          }
        }
        objects.push({
          key: item.Key,
          size: item.Size,
          etag: item.ETag,
          lastModified: item.LastModified,
        })
      }

      return {
        objects,
        prefixes: [...prefixSet].sort(),
      }
    },
    async headObject(bucket, key) {
      try {
        const head = await s3.headObject(bucket, key)
        if (!head) return null
        return {
          key,
          size: head.ContentLength ?? 0,
          etag: head.ETag,
          contentType: head.ContentType,
          lastModified: head.LastModified,
        }
      }
      catch {
        return null
      }
    },
    getObjectBytes: (bucket, key) => s3.getObjectBytes(bucket, key),
    getObjectRange: (bucket, key, start, end) => s3.getObjectRange(bucket, key, start, end),
    async putObject(opts) {
      await s3.putObject({
        bucket: opts.bucket,
        key: opts.key,
        body: typeof opts.body === 'string' ? opts.body : Buffer.from(opts.body),
        contentType: opts.contentType,
        cacheControl: opts.cacheControl,
        metadata: opts.metadata,
      })
    },
    async copyObject(opts) {
      await s3.copyObject(opts)
    },
    deleteObject: (bucket, key) => s3.deleteObject(bucket, key),
    async deleteObjects(bucket, keys) {
      await s3.deleteObjects(bucket, keys)
    },
    getSignedUrl: opts => s3.getSignedUrl({
      bucket: opts.bucket,
      key: opts.key,
      expiresIn: opts.expiresInSeconds,
      operation: opts.method === 'PUT' ? 'putObject' : 'getObject',
    }),
  }
}
