import { afterEach, describe, expect, it } from 'bun:test'
import type { DnsRecordResult } from '../../src/dns/types'
import { PorkbunProvider } from '../../src/dns/porkbun'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('PorkbunProvider retries', () => {
  it('times out a stalled request and retries it', async () => {
    let calls = 0
    globalThis.fetch = Object.assign(
      async (...args: Parameters<typeof fetch>) => {
        calls += 1
        if (calls > 1) {
          return Response.json({
            status: 'SUCCESS',
            records: [],
          })
        }

        const signal = args[1]?.signal
        await new Promise((resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
        throw new Error('unreachable')
      },
      { preconnect: originalFetch.preconnect },
    )

    const result = await new PorkbunProvider('api-key', 'secret-key', 5).listRecords('example.com')
    expect(result.success).toBe(true)
    expect(calls).toBe(2)
  })

  it('retries transient API failures before returning records', async () => {
    let calls = 0
    globalThis.fetch = Object.assign(
      async (..._args: Parameters<typeof fetch>) => {
        calls += 1
        if (calls === 1) {
          return new Response('temporarily unavailable', {
            status: 503,
            headers: { 'retry-after': '0' },
          })
        }
        return Response.json({
          status: 'SUCCESS',
          records: [{ id: '1', name: 'www.example.com', type: 'A', content: '192.0.2.1', ttl: '600' }],
        })
      },
      { preconnect: originalFetch.preconnect },
    )

    const result = await new PorkbunProvider('api-key', 'secret-key').listRecords('example.com')
    expect(result.success).toBe(true)
    expect(result.records).toHaveLength(1)
    expect(calls).toBe(2)
  })

  it('deletes a listed record directly by its Porkbun id', async () => {
    const requests: string[] = []
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        requests.push(String(input))
        return Response.json({ status: 'SUCCESS' })
      },
      { preconnect: originalFetch.preconnect },
    )

    const result = await new PorkbunProvider('api-key', 'secret-key').deleteRecord('example.com', {
      id: '12345',
      name: 'www.example.com',
      type: 'A',
      content: '192.0.2.1',
    } as DnsRecordResult)

    expect(result.success).toBe(true)
    expect(requests).toEqual(['https://api.porkbun.com/api/json/v3/dns/delete/example.com/12345'])
  })

  it('does not retry permanent authorization failures', async () => {
    let calls = 0
    globalThis.fetch = Object.assign(
      async (..._args: Parameters<typeof fetch>) => {
        calls += 1
        return new Response('forbidden', { status: 403 })
      },
      { preconnect: originalFetch.preconnect },
    )

    const result = await new PorkbunProvider('api-key', 'secret-key').listRecords('example.com')
    expect(result.success).toBe(false)
    expect(result.message).toContain('403')
    expect(calls).toBe(1)
  })
})

describe('PorkbunProvider address records with an existing alias', () => {
  /**
   * Fake Porkbun that reproduces the real behaviour: `/dns/create` for an
   * address record is accepted and reported SUCCESS, but the record is only
   * actually stored when no ALIAS/CNAME occupies that name.
   */
  function fakePorkbun(initial: DnsRecordResult[]) {
    const zone = [...initial]
    let nextId = 100
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request, init?: RequestInit) => {
        const path = String(url)
        const body = init?.body ? JSON.parse(String(init.body)) : {}
        if (path.includes('/dns/retrieve/'))
          return Response.json({ status: 'SUCCESS', records: zone })
        if (path.includes('/dns/edit/')) {
          const id = path.split('/').pop()!
          const index = zone.findIndex(r => r.id === id)
          expect(index).toBeGreaterThanOrEqual(0)
          zone[index] = { ...zone[index]!, type: body.type, content: body.content, ttl: Number(body.ttl) }
          return Response.json({ status: 'SUCCESS' })
        }
        if (path.includes('/dns/create/')) {
          const name = body.name ? `${body.name}.example.com` : 'example.com'
          const blocked = zone.some(r => (r.type === 'ALIAS' || r.type === 'CNAME') && r.name === name)
          // SUCCESS either way — the silent discard is the whole bug.
          if (!blocked)
            zone.push({ id: String(nextId++), name, type: body.type, content: body.content } as DnsRecordResult)
          return Response.json({ status: 'SUCCESS', id: nextId })
        }
        return Response.json({ status: 'SUCCESS' })
      },
      { preconnect: originalFetch.preconnect },
    )
    return zone
  }

  it('changes the parking ALIAS to an apex A record using the same ID', async () => {
    const zone = fakePorkbun([
      { id: '1', name: 'example.com', type: 'ALIAS', content: 'pixie.porkbun.com' } as DnsRecordResult,
      { id: '2', name: 'example.com', type: 'MX', content: 'mail.example.com' } as DnsRecordResult,
    ])

    const result = await new PorkbunProvider('k', 's', 5)
      .upsertRecord('example.com', { name: 'example.com', type: 'A', content: '178.105.248.188', ttl: 300 })

    expect(result.success).toBe(true)
    expect(result.id).toBe('1')
    expect(zone.some(r => r.id === '1' && r.type === 'A' && r.content === '178.105.248.188')).toBe(true)
    // The conflicting ALIAS is gone; unrelated records are untouched.
    expect(zone.some(r => r.type === 'ALIAS')).toBe(false)
    expect(zone.some(r => r.type === 'MX')).toBe(true)
  })

  it('reports failure instead of success when the record did not persist', async () => {
    // The provider can acknowledge a write while leaving the old record.
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request) => {
        const path = String(url)
        if (path.includes('/dns/retrieve/')) {
          return Response.json({
            status: 'SUCCESS',
            records: [{ id: '1', name: 'example.com', type: 'ALIAS', content: 'pixie.porkbun.com' }],
          })
        }
        return Response.json({ status: 'SUCCESS', id: 9 })
      },
      { preconnect: originalFetch.preconnect },
    )

    const result = await new PorkbunProvider('k', 's', 5)
      .upsertRecord('example.com', { name: 'example.com', type: 'A', content: '1.2.3.4', ttl: 300 })

    expect(result.success).toBe(false)
    expect(result.message).toMatch(/ALIAS|no A record/i)
  })

  it('preserves the ALIAS if Porkbun rejects the replacement address', async () => {
    const alias = { id: '1', name: 'example.com', type: 'ALIAS', content: 'pixie.porkbun.com', ttl: '600' }
    const zone = [alias]
    const writes: string[] = []
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request) => {
        const path = new URL(String(url)).pathname
        if (path.endsWith('/dns/retrieve/example.com'))
          return Response.json({ status: 'SUCCESS', records: zone })
        writes.push(path)
        if (path.endsWith('/dns/delete/example.com/1')) {
          zone.splice(0, 1)
          return Response.json({ status: 'SUCCESS' })
        }
        return Response.json({ status: 'ERROR', message: 'Invalid IP address' }, { status: 400 })
      },
      { preconnect: originalFetch.preconnect },
    )

    const result = await new PorkbunProvider('k', 's', 5)
      .upsertRecord('example.com', { name: 'example.com', type: 'A', content: '192.0.2.12' })

    expect(result.success).toBe(false)
    expect(zone).toEqual([alias])
    expect(writes).toEqual(['/api/json/v3/dns/edit/example.com/1'])
  })

  it('requires registrar readback after replacing an alias', async () => {
    const alias = { id: '1', name: 'example.com', type: 'ALIAS', content: 'pixie.porkbun.com', ttl: '600' }
    let edited = false
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request) => {
        const path = new URL(String(url)).pathname
        if (path.endsWith('/dns/retrieve/example.com')) {
          return edited
            ? Response.json({ status: 'ERROR', message: 'Lookup refused' }, { status: 400 })
            : Response.json({ status: 'SUCCESS', records: [alias] })
        }
        expect(path).toBe('/api/json/v3/dns/edit/example.com/1')
        edited = true
        return Response.json({ status: 'SUCCESS' })
      },
      { preconnect: originalFetch.preconnect },
    )

    const result = await new PorkbunProvider('k', 's', 5)
      .upsertRecord('example.com', { name: 'example.com', type: 'A', content: '192.0.2.12' })

    expect(result.success).toBe(false)
    expect(result.message).toContain('after alias replacement')
  })

  it('changes a CNAME to AAAA without changing its ID or a wildcard', async () => {
    const wildcard = { id: '2', name: '*.example.com', type: 'CNAME', content: 'pixie.porkbun.com' } as const
    const zone = fakePorkbun([
      { id: '1', name: 'www.example.com', type: 'CNAME', content: 'example.com' },
      wildcard,
    ])

    const result = await new PorkbunProvider('k', 's', 5)
      .createRecord('example.com', { name: 'www.example.com', type: 'AAAA', content: '2001:db8::12' })

    expect(result.success).toBe(true)
    expect(result.id).toBe('1')
    expect(zone).toEqual([
      { id: '1', name: 'www.example.com', type: 'AAAA', content: '2001:db8::12', ttl: 600 },
      wildcard,
    ])
  })

  it('leaves a CNAME alone when writing an unrelated TXT record', async () => {
    const zone = fakePorkbun([
      { id: '1', name: 'www.example.com', type: 'CNAME', content: 'example.com' } as DnsRecordResult,
    ])

    await new PorkbunProvider('k', 's', 5)
      .upsertRecord('example.com', { name: 'example.com', type: 'TXT', content: 'v=spf1 -all', ttl: 300 })

    expect(zone.some(r => r.type === 'CNAME')).toBe(true)
  })
})

describe('PorkbunProvider upsert of a subdomain record', () => {
  /**
   * Fake Porkbun with the two behaviours that made every mail deploy warn:
   * `retrieveByNameType` only sees records at the apex, and `/dns/create` for a
   * record that already exists answers 400 with the reason in the body.
   */
  function fakePorkbun(initial: DnsRecordResult[]) {
    const zone = [...initial]
    const writes: string[] = []
    let nextId = 100
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request, init?: RequestInit) => {
        const path = String(url)
        const body = init?.body ? JSON.parse(String(init.body)) : {}
        if (path.includes('/dns/retrieveByNameType/')) {
          const type = path.split('/').pop()
          return Response.json({ status: 'SUCCESS', records: zone.filter(r => r.type === type && r.name === 'example.com') })
        }
        if (path.includes('/dns/retrieve/'))
          return Response.json({ status: 'SUCCESS', records: zone })
        if (path.includes('/dns/create/')) {
          writes.push('create')
          const name = body.name ? `${body.name}.example.com` : 'example.com'
          if (zone.some(r => r.name === name && r.type === body.type && r.content === body.content))
            return Response.json({ status: 'ERROR', message: 'Could not add DNS record: record already exists' }, { status: 400, statusText: 'Bad Request' })
          zone.push({ id: String(nextId++), name, type: body.type, content: body.content, ttl: Number(body.ttl) } as DnsRecordResult)
          return Response.json({ status: 'SUCCESS', id: nextId })
        }
        if (path.includes('/dns/edit/')) {
          writes.push('edit')
          const record = zone.find(r => r.id === path.split('/').pop())
          if (record)
            record.content = body.content
          return Response.json({ status: 'SUCCESS' })
        }
        return Response.json({ status: 'SUCCESS' })
      },
      { preconnect: originalFetch.preconnect },
    )
    return { zone, writes }
  }

  it('leaves an identical subdomain record alone instead of re-creating it', async () => {
    const { writes } = fakePorkbun([
      { id: '7', name: 'mail.example.com', type: 'A', content: '178.105.248.188', ttl: 600 } as DnsRecordResult,
    ])

    const result = await new PorkbunProvider('k', 's', 5)
      .upsertRecord('example.com', { name: 'mail.example.com', type: 'A', content: '178.105.248.188', ttl: 600 })

    expect(result.success).toBe(true)
    expect(writes).toEqual([])
  })

  it('edits a subdomain record that points somewhere else', async () => {
    const { zone, writes } = fakePorkbun([
      { id: '7', name: 'mail.example.com', type: 'A', content: '192.0.2.1', ttl: 600 } as DnsRecordResult,
    ])

    const result = await new PorkbunProvider('k', 's', 5)
      .upsertRecord('example.com', { name: 'mail.example.com', type: 'A', content: '178.105.248.188', ttl: 600 })

    expect(result.success).toBe(true)
    expect(writes).toEqual(['edit'])
    expect(zone.filter(r => r.name === 'mail.example.com')).toHaveLength(1)
    expect(zone.find(r => r.id === '7')?.content).toBe('178.105.248.188')
  })

  it('creates the subdomain record when there is none', async () => {
    const { zone, writes } = fakePorkbun([])

    const result = await new PorkbunProvider('k', 's', 5)
      .upsertRecord('example.com', { name: 'mail.example.com', type: 'A', content: '178.105.248.188', ttl: 600 })

    expect(result.success).toBe(true)
    expect(writes).toEqual(['create'])
    expect(zone.some(r => r.name === 'mail.example.com' && r.content === '178.105.248.188')).toBe(true)
  })

  it('reports Porkbun\'s reason for a refused request, not only the status', async () => {
    fakePorkbun([
      { id: '7', name: 'mail.example.com', type: 'A', content: '178.105.248.188', ttl: 600 } as DnsRecordResult,
    ])

    const result = await new PorkbunProvider('k', 's', 5)
      .createRecord('example.com', { name: 'mail.example.com', type: 'A', content: '178.105.248.188', ttl: 600 })

    expect(result.success).toBe(false)
    expect(result.message).toContain('400 Bad Request: Could not add DNS record: record already exists')
  })
})
