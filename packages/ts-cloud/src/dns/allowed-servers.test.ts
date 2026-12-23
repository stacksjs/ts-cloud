import { afterEach, describe, expect, it } from 'bun:test'
import { CloudflareProvider, parseAccessRuleAddress } from './cloudflare'
import { applyDeclaredZoneSettings } from './delegate-from-config'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

interface Rule { id: string, mode: string, notes?: string, configuration: { target: string, value: string }, scope?: { type: string } }

const rule = (id: string, value: string, notes = '[ts-cloud] allowed server', extra: Partial<Rule> = {}): Rule =>
  ({ id, mode: 'whitelist', notes, configuration: { target: 'ip', value }, scope: { type: 'zone' }, ...extra })

/** A zone holding `initial` IP Access rules, `perPage` to a page. */
function zone(initial: Rule[], perPage = 100) {
  const rules = [...initial]
  const writes: string[] = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const json = (result: unknown, info?: unknown) => new Response(JSON.stringify({ success: true, errors: [], messages: [], result, result_info: info }))
    if (url.pathname.endsWith('/zones')) return json([{ id: 'zone-1', name: 'example.com', status: 'active' }])
    if (!url.pathname.includes('/firewall/access_rules/rules')) return json([])
    if (method === 'POST') {
      const body = JSON.parse(String(init?.body))
      writes.push(`add ${body.mode} ${body.configuration.target} ${body.configuration.value} ${body.notes}`)
      rules.push({ id: `new-${rules.length}`, scope: { type: 'zone' }, ...body })
      return json({})
    }
    if (method === 'DELETE') {
      const id = url.pathname.split('/').pop()!
      writes.push(`remove ${id}`)
      rules.splice(rules.findIndex(r => r.id === id), 1)
      return json({ id })
    }
    const page = Number(url.searchParams.get('page') ?? 1)
    return json(rules.slice((page - 1) * perPage, page * perPage), { page, total_pages: Math.max(1, Math.ceil(rules.length / perPage)) })
  }) as typeof fetch
  return { writes }
}

const apply = (servers: Parameters<CloudflareProvider['applyAllowedServers']>[1]) => new CloudflareProvider('token').applyAllowedServers('example.com', servers)

describe('applyAllowedServers', () => {
  it('allows each server once, with its note, and is quiet the next time', async () => {
    const { writes } = zone([])
    const servers = [{ address: '192.0.2.1', note: 'CI runner' }, '2001:db8::1', '198.51.100.0/24']
    expect((await apply(servers)).failed).toEqual([])
    expect(writes).toEqual([
      'add whitelist ip 192.0.2.1 [ts-cloud] CI runner',
      'add whitelist ip6 2001:db8::1 [ts-cloud] allowed server',
      'add whitelist ip_range 198.51.100.0/24 [ts-cloud] allowed server',
    ])
    expect(await apply(servers)).toEqual({ changed: [], failed: [] })
    expect(writes).toHaveLength(3)
  })

  it('knows an IPv6 address Cloudflare writes out in full', async () => {
    const { writes } = zone([rule('a', '2001:0db8:0000:0000:0000:0000:0000:0001')])
    expect(await apply(['2001:db8::1'])).toEqual({ changed: [], failed: [] })
    expect(writes).toEqual([])
  })

  it('withdraws only its own dropped rules, on any page, and never one made by hand', async () => {
    const { writes } = zone([
      rule('hand', '192.0.2.8', 'office'),
      rule('blocked', '192.0.2.7', '[ts-cloud] x', { mode: 'block' }),
      rule('account', '192.0.2.6', '[ts-cloud] x', { scope: { type: 'organization' } }),
      rule('dropped', '192.0.2.5'),
    ], 2)
    expect((await apply([])).changed).toEqual([{ id: 'allowed server 192.0.2.5', from: 'allowed', to: 'checked' }])
    expect(writes).toEqual(['remove dropped'])
  })

  it('reports an address blocked by hand instead of overruling it', async () => {
    const { writes } = zone([rule('b', '192.0.2.1', 'abuse', { mode: 'block' })])
    expect((await apply(['192.0.2.1'])).failed[0]!.error).toContain('already has a \'block\' rule')
    expect(writes).toEqual([])
  })

  it('withdraws nothing while an entry is mistyped', async () => {
    const { writes } = zone([rule('a', '192.0.2.1')])
    const { failed } = await apply(['192.0.2.l', '192.0.2.2'])
    expect(failed.map(f => f.id)).toEqual(['allowed server 192.0.2.l'])
    expect(writes).toEqual(['add whitelist ip 192.0.2.2 [ts-cloud] allowed server'])
  })

  it('refuses the ranges Cloudflare does', () => {
    for (const bad of ['192.0.2.0/25', '0.0.0.0/0', '2001:db8::/56', 'example.com', '192.0.2.0/24/1', '']) expect(parseAccessRuleAddress(bad)).toBeNull()
    expect(parseAccessRuleAddress('2001:DB8::/32')).toEqual({ target: 'ip_range', value: '2001:db8::/32' })
  })
})

describe('dns.zone.allowedServers', () => {
  const declared = (zoneConfig: object) => applyDeclaredZoneSettings({ provider: 'cloudflare', domain: 'example.com', zone: zoneConfig }, { credentials: { cloudflareApiToken: 'token' } })

  it('is applied by a deploy even as the only setting, and left alone when not declared', async () => {
    const { writes } = zone([rule('a', '192.0.2.5')])
    expect((await declared({ allowedServers: ['192.0.2.5', '192.0.2.6'] })).status).toBe('applied')
    expect(writes).toEqual(['add whitelist ip 192.0.2.6 [ts-cloud] allowed server'])
    await declared({ tieredCache: 'smart' })
    expect(writes).toHaveLength(1)
  })
})
