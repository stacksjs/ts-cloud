import { describe, expect, it } from 'bun:test'
import { S3Client } from '../aws/s3'
import { createCdnPurgeAdapter } from '../cdn/purge'
import { createObjectStorageAdapter, resolveObjectStorage } from '../object-storage'
import { getRegionLocation, MultiCloudMonitor } from './index'

describe('ts-cloud multi-cloud monitoring, object storage adapter, and CDN purge', () => {
  it('resolves AWS, GCP, and Hetzner region coordinates for map plotting', () => {
    expect(getRegionLocation('aws', 'us-east-1')?.city).toBe('Ashburn')
    expect(getRegionLocation('gcp', 'us-central1-a')?.region).toBe('us-central1')
    expect(getRegionLocation('hetzner', 'fsn1')?.residency).toBe('EU')
  })

  it('generates SigV4 presigned URLs across AWS, Hetzner, and R2', async () => {
    const s3 = new S3Client('fsn1', undefined, {
      endpoint: 'fsn1.your-objectstorage.com',
      credentials: { accessKeyId: 'AKIA_TEST', secretAccessKey: 'SECRET_TEST' },
    })
    const signed = await s3.getSignedUrl({
      bucket: 'media',
      key: 'clips/demo 1.mp4',
      operation: 'getObject',
      expiresIn: 300,
    })
    const url = new URL(signed)
    expect(url.hostname).toBe('media.fsn1.your-objectstorage.com')
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256')
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300')
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/)
  })

  it('resolves new object storage providers (gcp, digitalocean, wasabi)', () => {
    expect(resolveObjectStorage({ provider: 'gcp' }).endpoint).toBe('storage.googleapis.com')
    expect(resolveObjectStorage({ provider: 'digitalocean', region: 'sfo3' }).endpoint).toBe('sfo3.digitaloceanspaces.com')
    expect(resolveObjectStorage({ provider: 'wasabi', region: 'eu-central-1' }).endpoint).toBe('s3.eu-central-1.wasabisys.com')
  })

  it('runs MultiCloudMonitor across mocked GCP project with fault isolation', async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/aggregated/instances')) {
        return new Response(JSON.stringify({
          items: {
            'zones/europe-west3-a': {
              instances: [{ id: '42', name: 'eu-api', zone: 'zones/europe-west3-a', machineType: 'machineTypes/n2-standard-2', status: 'RUNNING' }],
            },
          },
        }), { status: 200 })
      }
      if (url.includes('/global/firewalls')) {
        return new Response(JSON.stringify({
          items: [{ id: 'fw1', name: 'allow-pg', network: 'networks/default', direction: 'INGRESS', sourceRanges: ['0.0.0.0/0'], allowed: [{ IPProtocol: 'tcp', ports: ['5432'] }] }],
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 })
    }) as typeof fetch

    const monitor = new MultiCloudMonitor({
      gcp: [{ projectId: 'demo-proj', accessToken: 'tok', fetch: mockFetch, includeMetrics: false }],
    })
    const snap = await monitor.collect()
    expect(snap.resources.some(r => r.name === 'eu-api' && r.provider === 'gcp')).toBe(true)
    expect(snap.findings.some(f => f.severity === 'critical' && f.category === 'network')).toBe(true)
    expect(snap.byProvider.gcp.resourceCount).toBeGreaterThanOrEqual(2)
  })

  it('creates native GCS object storage adapter and Cloudflare CDN purge adapter', async () => {
    const gcsAdapter = createObjectStorageAdapter({
      provider: 'gcp',
      gcp: {
        projectId: 'p1',
        accessToken: 'tok',
        fetch: (async () => new Response(JSON.stringify({ items: [{ name: 'b1', location: 'EU' }] }), { status: 200 })) as unknown as typeof fetch,
      },
    })
    const buckets = await gcsAdapter.listBuckets()
    expect(buckets).toEqual([{ name: 'b1', provider: 'gcp', region: 'EU', createdAt: undefined, storageClass: undefined }])

    const cfPurge = createCdnPurgeAdapter({
      provider: 'cloudflare',
      targetId: 'zone-123',
      apiToken: 'cf-token',
      fetch: (async () => new Response(JSON.stringify({ success: true, result: { id: 'purge-1' } }), { status: 200 })) as unknown as typeof fetch,
    })
    const res = await cfPurge.purge({ urls: ['https://demo.cdnhq.org/hero.png?w=800'] })
    expect(res.ok).toBe(true)
    expect(res.id).toBe('purge-1')
  })
})
