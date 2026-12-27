import * as crypto from 'node:crypto'
import { describe, expect, it } from 'bun:test'
import { createGcsV4SignedUrl, createServiceAccountJwt } from './auth'
import { GcpClient } from './client'
import { GcpComputeClient } from './compute'
import { GcsClient } from './gcs'
import { GcpMonitoringClient } from './monitoring'

const { privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})

const testSa = {
  project_id: 'stacks-prod',
  private_key_id: 'key-123',
  private_key: privateKey,
  client_email: 'monitor@stacks-prod.iam.gserviceaccount.com',
}

describe('ts-cloud GCP client', () => {
  it('signs valid RS256 service account JWT assertions', () => {
    const jwt = createServiceAccountJwt(testSa, { nowSeconds: 1_700_000_000, ttlSeconds: 600 })
    const parts = jwt.split('.')
    expect(parts.length).toBe(3)
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    expect(header.alg).toBe('RS256')
    expect(header.kid).toBe('key-123')
    expect(payload.iss).toBe(testSa.client_email)
    expect(payload.exp - payload.iat).toBe(600)
  })

  it('generates GCS V4 signed URLs with GOOG4-RSA-SHA256', () => {
    const url = createGcsV4SignedUrl({
      bucket: 'stacks-media',
      object: 'photos/hero shot.png',
      method: 'GET',
      expiresInSeconds: 900,
      credentials: testSa,
      now: new Date('2026-12-16T00:00:00.000Z'),
    })
    const parsed = new URL(url)
    expect(parsed.hostname).toBe('storage.googleapis.com')
    expect(parsed.pathname).toBe('/stacks-media/photos/hero%20shot.png')
    expect(parsed.searchParams.get('X-Goog-Algorithm')).toBe('GOOG4-RSA-SHA256')
    expect(parsed.searchParams.get('X-Goog-Expires')).toBe('900')
    expect(parsed.searchParams.get('X-Goog-Signature')).toMatch(/^[a-f0-9]+$/)
  })

  it('lists Compute Engine instances and GCS objects via mocked fetch', async () => {
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/aggregated/instances')) {
        return new Response(JSON.stringify({
          items: {
            'zones/us-central1-a': {
              instances: [
                {
                  id: '9001',
                  name: 'web-gcp-1',
                  zone: 'https://www.googleapis.com/compute/v1/projects/stacks-prod/zones/us-central1-a',
                  machineType: 'https://www.googleapis.com/compute/v1/projects/stacks-prod/zones/us-central1-a/machineTypes/e2-standard-4',
                  status: 'RUNNING',
                  networkInterfaces: [{ networkIP: '10.128.0.2', accessConfigs: [{ natIP: '34.120.1.5' }] }],
                  labels: { env: 'prod' },
                },
              ],
            },
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/storage/v1/b/media-bucket/o?')) {
        return new Response(JSON.stringify({
          items: [{ name: 'hero.webp', bucket: 'media-bucket', size: '42000', contentType: 'image/webp', etag: '"abc"' }],
          prefixes: ['avatars/'],
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/storage/v1/b/media-bucket/o/video.mp4')) {
        const range = (init?.headers as Record<string, string>)?.Range
        expect(range).toBe('bytes=0-15')
        return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
          status: 206,
          headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-7/1024', etag: '"vid"' },
        })
      }
      if (url.includes('/timeSeries')) {
        return new Response(JSON.stringify({
          timeSeries: [{
            metric: { type: 'compute.googleapis.com/instance/cpu/utilization' },
            resource: { type: 'gce_instance', labels: { instance_id: '9001' } },
            points: [{ interval: { endTime: '2026-12-16T00:05:00Z' }, value: { doubleValue: 0.42 } }],
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('{}', { status: 200 })
    }) as typeof fetch

    const client = new GcpClient({ projectId: 'stacks-prod', accessToken: 'test-token', fetch: mockFetch })
    const compute = new GcpComputeClient(client)
    const instances = await compute.listInstances()
    expect(instances.length).toBe(1)
    expect(instances[0].name).toBe('web-gcp-1')
    expect(instances[0].region).toBe('us-central1')
    expect(instances[0].machineType).toBe('e2-standard-4')
    expect(instances[0].externalIp).toBe('34.120.1.5')

    const gcs = new GcsClient(client)
    const listed = await gcs.listObjectsPage({ bucket: 'media-bucket', delimiter: '/' })
    expect(listed.objects[0].name).toBe('hero.webp')
    expect(listed.prefixes).toEqual(['avatars/'])

    const range = await gcs.getObjectRange('media-bucket', 'video.mp4', 0, 15)
    expect(range.totalSize).toBe(1024)
    expect(range.body.byteLength).toBe(8)

    const mon = new GcpMonitoringClient(client)
    const series = await mon.getComputeCpuUtilization({
      startTime: '2026-12-16T00:00:00Z',
      endTime: '2026-12-16T00:10:00Z',
    })
    expect(series.length).toBe(1)
    expect(series[0].points[0].value).toBe(0.42)
  })
})
