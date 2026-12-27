import { describe, expect, it } from 'bun:test'
import { CloudflareFailure, fakeCloudflare } from '../r2/test-fetch'
import { KV_BULK_LIMIT, KvApiError, KvProvider } from './provider'

const ACCOUNT = 'acc123'
const BASE = `/accounts/${ACCOUNT}/storage/kv`

function provider(routes: Record<string, unknown>) {
  const fake = fakeCloudflare(routes)
  return { kv: new KvProvider({ apiToken: 'tok', accountId: ACCOUNT, fetch: fake.fetch }), ...fake }
}

describe('KvProvider', () => {
  it('refuses to start without a token or account', () => {
    expect(() => new KvProvider({ apiToken: '', accountId: ACCOUNT })).toThrow('API token')
    expect(() => new KvProvider({ apiToken: 'tok', accountId: '' })).toThrow('account id')
  })

  describe('namespaces', () => {
    it('finds an existing namespace by title without writing', async () => {
      const { kv, calls, writes } = provider({
        [`GET ${BASE}/namespaces`]: [{ id: 'ns1', title: 'other' }, { id: 'ns2', title: 'mapshq-keys' }],
      })

      const { namespace, created } = await kv.ensureNamespace('mapshq-keys')

      expect(created).toBe(false)
      expect(namespace).toEqual({ id: 'ns2', title: 'mapshq-keys' })
      expect(writes()).toEqual([])
      expect(calls[0]!.headers.authorization).toBe('Bearer tok')
    })

    it('creates a missing namespace', async () => {
      const { kv, writes } = provider({
        [`GET ${BASE}/namespaces`]: [],
        [`POST ${BASE}/namespaces`]: ({ body }: { body: { title: string } }) => ({ id: 'new', title: body.title }),
      })

      const { namespace, created } = await kv.ensureNamespace('mapshq-keys')

      expect(created).toBe(true)
      expect(namespace).toEqual({ id: 'new', title: 'mapshq-keys' })
      expect(writes()[0]!.body).toEqual({ title: 'mapshq-keys' })
    })

    it('only reports a missing namespace in a dry run', async () => {
      const { kv, writes } = provider({ [`GET ${BASE}/namespaces`]: [] })
      expect(await kv.ensureNamespace('mapshq-keys', { dryRun: true })).toEqual({ namespace: null, created: true })
      expect(writes()).toEqual([])
    })

    it('reads every page of namespaces', async () => {
      const first = Array.from({ length: 1000 }, (_, i) => ({ id: `ns${i}`, title: `t${i}` }))
      const { kv, calls } = provider({
        [`GET ${BASE}/namespaces`]: ({ query }: { query: URLSearchParams }) =>
          query.get('page') === '1' ? first : [{ id: 'last', title: 'wanted' }],
      })

      expect((await kv.findNamespace('wanted'))?.id).toBe('last')
      expect(calls.map(call => call.query.get('page'))).toEqual(['1', '2'])
    })
  })

  describe('keys', () => {
    it('follows the key cursor and passes the prefix', async () => {
      const fake = fakeCloudflare({})
      const kv = new KvProvider({
        apiToken: 'tok',
        accountId: ACCOUNT,
        fetch: async (input) => {
          const url = new URL(input)
          fake.calls.push({ method: 'GET', path: url.pathname, query: url.searchParams, headers: {}, body: undefined })
          const second = url.searchParams.get('cursor') === 'c1'
          return Response.json({
            success: true,
            errors: [],
            messages: [],
            result: second ? [{ name: 'k:2' }] : [{ name: 'k:1', expiration: 99 }],
            result_info: { cursor: second ? '' : 'c1' },
          })
        },
      })

      const keys = await kv.listKeys('ns', { prefix: 'k:' })

      expect(keys).toEqual([{ name: 'k:1', expiration: 99 }, { name: 'k:2' }])
      expect(fake.calls).toHaveLength(2)
      expect(fake.calls[0]!.query.get('prefix')).toBe('k:')
      expect(fake.calls[1]!.query.get('cursor')).toBe('c1')
    })

    it('reads a raw value and answers null for a missing key', async () => {
      const kv = new KvProvider({
        apiToken: 'tok',
        accountId: ACCOUNT,
        fetch: async (input) => {
          if (input.endsWith('/values/present'))
            return new Response('{"active":true}')
          return Response.json({ success: false, errors: [{ code: 10009, message: 'key not found' }], messages: [], result: null }, { status: 404 })
        },
      })

      expect(await kv.getValue('ns', 'present')).toBe('{"active":true}')
      expect(await kv.getValue('ns', 'absent')).toBeNull()
    })

    it('throws when the namespace itself is missing', async () => {
      const kv = new KvProvider({
        apiToken: 'tok',
        accountId: ACCOUNT,
        fetch: async () => Response.json({ success: false, errors: [{ code: 10013, message: 'namespace not found' }], messages: [], result: null }, { status: 404 }),
      })
      await expect(kv.getValue('gone', 'k')).rejects.toBeInstanceOf(KvApiError)
    })
  })

  describe('bulk writes', () => {
    it('sends Cloudflare field names and chunks at the bulk limit', async () => {
      const { kv, writes } = provider({
        [`PUT ${BASE}/namespaces/ns/bulk`]: ({ body }: { body: unknown[] }) => ({ successful_key_count: body.length, unsuccessful_keys: [] }),
      })
      const entries = Array.from({ length: KV_BULK_LIMIT + 2 }, (_, i) => ({ key: `k${i}`, value: 'v' }))
      entries[0] = { key: 'k0', value: 'v', expirationTtl: 120, metadata: { a: 1 } } as typeof entries[0]

      expect(await kv.putMany('ns', entries)).toBe(KV_BULK_LIMIT + 2)
      expect(writes()).toHaveLength(2)
      expect(writes()[0]!.body).toHaveLength(KV_BULK_LIMIT)
      expect(writes()[1]!.body).toHaveLength(2)
      expect(writes()[0]!.body[0]).toEqual({ key: 'k0', value: 'v', expiration_ttl: 120, metadata: { a: 1 } })
      expect(writes()[0]!.body[1]).toEqual({ key: 'k1', value: 'v' })
    })

    it('throws when Cloudflare refuses some pairs', async () => {
      const { kv } = provider({
        [`PUT ${BASE}/namespaces/ns/bulk`]: { successful_key_count: 1, unsuccessful_keys: ['bad'] },
      })
      await expect(kv.putMany('ns', [{ key: 'ok', value: '1' }, { key: 'bad', value: '2' }])).rejects.toThrow('refused 1 of 2 pairs: bad')
    })

    it('rejects an invalid key before sending anything', async () => {
      const { kv, calls } = provider({})
      await expect(kv.putMany('ns', [{ key: 'x'.repeat(513), value: '' }])).rejects.toThrow('longer than 512 bytes')
      await expect(kv.deleteMany('ns', ['..'])).rejects.toThrow('not allowed')
      expect(calls).toEqual([])
    })

    it('deletes in bulk through the bulk delete endpoint', async () => {
      const { kv, writes } = provider({
        [`POST ${BASE}/namespaces/ns/bulk/delete`]: { successful_key_count: 2, unsuccessful_keys: [] },
      })
      expect(await kv.deleteMany('ns', ['a', 'b'])).toBe(2)
      expect(writes()[0]!.body).toEqual(['a', 'b'])
    })

    it('does nothing for an empty batch', async () => {
      const { kv, calls } = provider({})
      expect(await kv.putMany('ns', [])).toBe(0)
      expect(await kv.deleteMany('ns', [])).toBe(0)
      expect(calls).toEqual([])
    })

    it('surfaces Cloudflare errors with their codes', async () => {
      const { kv } = provider({
        [`PUT ${BASE}/namespaces/ns/bulk`]: new CloudflareFailure(403, [{ code: 10000, message: 'Authentication error' }]),
      })
      const error = await kv.putValue('ns', 'k', 'v').catch(e => e)
      expect(error).toBeInstanceOf(KvApiError)
      expect(error.hasCode(10000)).toBe(true)
      expect(error.message).toContain('Authentication error')
    })
  })
})
