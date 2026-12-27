import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import type { CloudflareRule } from '../dns/cloudflare'
import { CloudflareProvider, hostsInExpression, mergeManagedRules } from '../dns/cloudflare'
import { edgeCertificateCovers, reconcileCloudflareCdn, universalSslCovers, waitForEdgeCertificate } from './cloudflare'
import { resolveCloudflareCdnPlan, resolveZoneApex } from './cloudflare-plan'
import { buildOriginGuardRule, buildStaticSiteCacheRules, hostCondition } from './cloudflare-rules'
import { STATIC_SITE_ZONE_SETTINGS, toCloudflareZoneSettings } from './cloudflare-settings'

/**
 * A stand-in for the Cloudflare API.
 *
 * Records every request so a test can assert on the exact payload — which is
 * the point for `proxied`, where the bug worth guarding against is a field that
 * is silently absent rather than wrong.
 */
function mockCloudflare(handlers: Record<string, (body: any) => any>) {
  const calls: Array<{ method: string, path: string, body: any }> = []

  const fetchMock = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const path = String(url).replace('https://api.cloudflare.com/client/v4', '')
    const method = init?.method || 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })

    // Longest key first: `/zones/zone-1` is a prefix of `/zones/zone-1/dns_records`,
    // so a first-match lookup would answer record queries with the zone object.
    const request = `${method} ${path}`
    const key = Object.keys(handlers)
      .sort((a, b) => b.length - a.length)
      .find(k => request.startsWith(k))
    const result = key ? handlers[key](body) : null

    return new Response(JSON.stringify({ success: true, errors: [], messages: [], result }), {
      headers: { 'content-type': 'application/json' },
    })
  }

  return { calls, fetchMock }
}

async function withFetch<T>(fetchMock: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = fetchMock as typeof fetch
  try {
    return await run()
  }
  finally {
    globalThis.fetch = original
  }
}

describe('CloudflareProvider proxied records', () => {
  it('sends proxied:true when creating a record through the CDN', async () => {
    const { calls, fetchMock } = mockCloudflare({
      'GET /zones/zone-1': () => ({ id: 'zone-1', name: 'example.com' }),
      'POST /zones/zone-1/dns_records': () => ({ id: 'rec-1' }),
    })

    const provider = new CloudflareProvider('token', { zoneId: 'zone-1' })
    const result = await withFetch(fetchMock as any, () =>
      provider.createRecord('example.com', { name: 'example.com', type: 'A', content: '1.2.3.4', proxied: true }))

    expect(result.success).toBe(true)
    const post = calls.find(c => c.method === 'POST')
    expect(post?.body.proxied).toBe(true)
    // A proxied record is served from the edge, so Cloudflare only accepts the
    // automatic TTL (1) — sending anything else is rejected outright.
    expect(post?.body.ttl).toBe(1)
  })

  it('preserves an existing proxy state when the upsert does not mention it', async () => {
    // This is the regression that matters most: every deploy re-upserts the
    // box's address records, and Cloudflare's record update is a full PUT whose
    // default for `proxied` is false. Losing the flag here silently drops the
    // CDN and exposes the origin IP while the site keeps loading.
    const { calls, fetchMock } = mockCloudflare({
      'GET /zones/zone-1': () => ({ id: 'zone-1', name: 'example.com' }),
      'GET /zones/zone-1/dns_records': () => [
        { id: 'rec-1', name: 'example.com', type: 'A', content: '1.1.1.1', proxied: true, ttl: 1 },
      ],
      'PUT /zones/zone-1/dns_records/rec-1': () => ({ id: 'rec-1' }),
    })

    const provider = new CloudflareProvider('token', { zoneId: 'zone-1' })
    await withFetch(fetchMock as any, () =>
      provider.upsertRecord('example.com', { name: 'example.com', type: 'A', content: '5.6.7.8', ttl: 300 }))

    const put = calls.find(c => c.method === 'PUT')
    expect(put?.body.proxied).toBe(true)
    expect(put?.body.content).toBe('5.6.7.8')
  })

  it('honours an explicit proxied:false over the existing state', async () => {
    const { calls, fetchMock } = mockCloudflare({
      'GET /zones/zone-1': () => ({ id: 'zone-1', name: 'example.com' }),
      'GET /zones/zone-1/dns_records': () => [
        { id: 'rec-1', name: 'example.com', type: 'A', content: '1.1.1.1', proxied: true, ttl: 1 },
      ],
      'PUT /zones/zone-1/dns_records/rec-1': () => ({ id: 'rec-1' }),
    })

    const provider = new CloudflareProvider('token', { zoneId: 'zone-1' })
    await withFetch(fetchMock as any, () =>
      provider.upsertRecord('example.com', { name: 'example.com', type: 'A', content: '1.1.1.1', proxied: false }))

    expect(calls.find(c => c.method === 'PUT')?.body.proxied).toBe(false)
  })

  it('never sends proxied for a record type Cloudflare cannot proxy', async () => {
    const { calls, fetchMock } = mockCloudflare({
      'GET /zones/zone-1': () => ({ id: 'zone-1', name: 'example.com' }),
      'POST /zones/zone-1/dns_records': () => ({ id: 'rec-1' }),
    })

    const provider = new CloudflareProvider('token', { zoneId: 'zone-1' })
    await withFetch(fetchMock as any, () =>
      provider.createRecord('example.com', { name: 'example.com', type: 'TXT', content: 'v=spf1 -all', proxied: true }))

    expect(calls.find(c => c.method === 'POST')?.body).not.toHaveProperty('proxied')
  })

  it('uses the configured zone id instead of listing zones by name', async () => {
    // A token scoped to one zone cannot read the account-level zone listing, so
    // the by-name lookup returns empty and every call fails with "Zone not
    // found". Going straight to the id is what makes a narrow token usable.
    const { calls, fetchMock } = mockCloudflare({
      'GET /zones/zone-1': () => ({ id: 'zone-1', name: 'example.co.uk' }),
      'POST /zones/zone-1/dns_records': () => ({ id: 'rec-1' }),
    })

    const provider = new CloudflareProvider('token', { zoneId: 'zone-1' })
    await withFetch(fetchMock as any, () =>
      provider.createRecord('www.example.co.uk', { name: 'www.example.co.uk', type: 'A', content: '1.2.3.4' }))

    expect(calls.some(c => c.path.startsWith('/zones?name='))).toBe(false)
    // The zone's real name also fixes record naming for a multi-label suffix,
    // which the last-two-labels guess gets wrong.
    expect(calls.find(c => c.method === 'POST')?.body.name).toBe('www.example.co.uk')
  })
})

describe('managed ruleset writes', () => {
  it('preserves rules it does not own when replacing its own', async () => {
    // Cloudflare only exposes a whole-list PUT for a phase entrypoint, so a
    // naive write deletes every rule a human added in the dashboard.
    const { calls, fetchMock } = mockCloudflare({
      'GET /zones/zone-1': () => ({ id: 'zone-1', name: 'example.com' }),
      'GET /zones/zone-1/rulesets/phases/http_request_cache_settings/entrypoint': () => ({
        id: 'rs-1',
        name: 'entry',
        kind: 'zone',
        phase: 'http_request_cache_settings',
        rules: [
          { id: 'r1', action: 'set_cache_settings', expression: '(http.host eq "other.com")', description: 'hand written' },
          { id: 'r2', action: 'set_cache_settings', expression: '(http.host eq "example.com")', description: '[ts-cloud] cache documents' },
        ],
      }),
      'PUT /zones/zone-1/rulesets/phases/http_request_cache_settings/entrypoint': () => ({ id: 'rs-1' }),
    })

    const provider = new CloudflareProvider('token', { zoneId: 'zone-1' })
    await withFetch(fetchMock as any, () =>
      provider.putManagedPhaseRules('example.com', 'http_request_cache_settings', [
        { action: 'set_cache_settings', expression: '(http.host eq "example.com")', description: 'cache documents' },
      ]))

    const put = calls.find(c => c.method === 'PUT')
    const descriptions = put?.body.rules.map((r: any) => r.description)
    expect(descriptions).toEqual(['hand written', '[ts-cloud] cache documents'])
    // Server-assigned ids must not be echoed back; the PUT defines a fresh list.
    expect(put?.body.rules.every((r: any) => r.id === undefined)).toBe(true)
  })
})

describe('managed ruleset writes on a shared zone', () => {
  it('replaces only the managed rules for its own hosts', async () => {
    // stacksjs.com carries many tenants' sites, each deploying separately and
    // each writing [ts-cloud] rules. One tenant's deploy used to delete them all.
    const { calls, fetchMock } = mockCloudflare({
      'GET /zones/zone-1': () => ({ id: 'zone-1', name: 'example.com' }),
      'GET /zones/zone-1/rulesets/phases/http_request_cache_settings/entrypoint': () => ({
        id: 'rs-1',
        name: 'entry',
        kind: 'zone',
        phase: 'http_request_cache_settings',
        rules: [
          { id: 'a', action: 'set_cache_settings', expression: '(http.host eq "other.example.com")', description: '[ts-cloud] cache documents' },
          { id: 'b', action: 'set_cache_settings', expression: '(http.host in {"x.example.com" "mine.example.com"})', description: '[ts-cloud] cache documents' },
          { id: 'c', action: 'set_cache_settings', expression: '(http.host eq "mine.example.com")', description: '[ts-cloud] cache documents' },
          { id: 'd', action: 'set_cache_settings', expression: '(http.host eq "mine.example.com")', description: 'hand written' },
        ],
      }),
      'PUT /zones/zone-1/rulesets/phases/http_request_cache_settings/entrypoint': () => ({ id: 'rs-1' }),
    })

    const provider = new CloudflareProvider('token', { zoneId: 'zone-1' })
    await withFetch(fetchMock as any, () =>
      provider.putManagedPhaseRules('example.com', 'http_request_cache_settings', [
        { action: 'set_cache_settings', expression: '(http.host eq "mine.example.com")', description: 'bypass documents' },
      ]))

    const put = calls.find(c => c.method === 'PUT')
    const kept = put?.body.rules.map((r: any) => `${r.description} ${r.expression}`)
    expect(kept).toEqual([
      '[ts-cloud] cache documents (http.host eq "other.example.com")',
      // A rule shared with another host keeps that host. This used to drop the
      // whole rule, taking x.example.com's caching with it.
      '[ts-cloud] cache documents (http.host eq "x.example.com")',
      'hand written (http.host eq "mine.example.com")',
      '[ts-cloud] bypass documents (http.host eq "mine.example.com")',
    ])
  })
})

describe('managed rules on a zone near its rule limit', () => {
  // What putManagedPhaseRules sends: the builder's rules under the managed prefix.
  const managed = (hosts: string[], settings: Parameters<typeof buildStaticSiteCacheRules>[1] = {}): CloudflareRule[] =>
    buildStaticSiteCacheRules(hosts, settings).map(rule => ({ ...rule, description: `[ts-cloud] ${rule.description}` }))
  const deploy = (zone: CloudflareRule[], hosts: string[], settings?: Parameters<typeof buildStaticSiteCacheRules>[1]) =>
    mergeManagedRules(zone, managed(hosts, settings))
  const hostsOf = (zone: CloudflareRule[]) => zone.map(rule => hostsInExpression(rule.expression))

  const MARIO = { documentEdgeTtl: 300, bypassPaths: ['/api/', '/_stacks/'] }
  const SMAKELO = { documentEdgeTtl: 0 }

  it('stores tenants with the same settings once, with both hosts', () => {
    let zone = deploy([], ['marioadrion.example.com'], MARIO)
    zone = deploy(zone, ['uplink.example.com'], MARIO)

    expect(zone).toHaveLength(3)
    expect(hostsOf(zone)).toEqual(Array.from({ length: 3 }, () => ['marioadrion.example.com', 'uplink.example.com']))
  })

  it('keeps the stacksjs.com zone under 10 rules with a fourth tenant', () => {
    // The zone as it was: three tenants, three rules each. The fourth deploy
    // wanted 12 and Cloudflare refused all of them ("12 out of 10").
    let zone = deploy([], ['trifitla.example.com', 'trifit.example.com'])
    zone = deploy(zone, ['smakelo.example.com'], SMAKELO)
    zone = deploy(zone, ['marioadrion.example.com'], MARIO)
    const before = zone.length
    // 7, not 9: trifitla and smakelo share default bypass and asset rules too.
    expect(before).toBeLessThan(9)

    zone = deploy(zone, ['uplink.example.com'], MARIO)
    expect(zone).toHaveLength(before)
  })

  it('is idempotent: redeploying changes nothing', () => {
    const once = deploy(deploy([], ['marioadrion.example.com'], MARIO), ['uplink.example.com'], MARIO)
    expect(deploy(once, ['uplink.example.com'], MARIO)).toEqual(once)
    expect(deploy(once, ['marioadrion.example.com'], MARIO)).toHaveLength(3)
  })

  it('splits a tenant back out when its settings change, leaving the other intact', () => {
    let zone = deploy(deploy([], ['marioadrion.example.com'], MARIO), ['uplink.example.com'], MARIO)
    zone = deploy(zone, ['marioadrion.example.com'], { ...MARIO, documentEdgeTtl: 60 })

    // Bypass and asset rules are still identical and still shared; the
    // document rule now differs, so each tenant has its own.
    expect(zone).toHaveLength(4)
    const documents = zone.filter(rule => rule.description === '[ts-cloud] cache documents')
    expect(documents.map(rule => [hostsInExpression(rule.expression), (rule.action_parameters as any).edge_ttl.default])).toEqual([
      [['uplink.example.com'], 300],
      [['marioadrion.example.com'], 60],
    ])
  })

  it('never merges into a rule it does not manage', () => {
    const handWritten = { ...managed(['other.example.com'], MARIO)[0]!, description: 'bypass cache' }
    const zone = deploy([handWritten], ['uplink.example.com'], MARIO)
    expect(hostsOf(zone)[0]).toEqual(['other.example.com'])
    expect(zone).toHaveLength(4)
  })
})

describe('documents with a zero edge TTL', () => {
  it('bypass the edge rather than caching for zero seconds', () => {
    // A cacheable response loses its Set-Cookie at Cloudflare, so a zero TTL
    // written as cache: true silently broke every CSRF-protected form.
    const rules = buildStaticSiteCacheRules(['example.com'], { documentEdgeTtl: 0 })
    const documents = rules.find(r => r.description === 'bypass documents')
    expect(documents?.action_parameters).toEqual({ cache: false })
    expect(rules.some(r => r.description === 'cache documents')).toBe(false)
  })
})

describe('cache rules', () => {
  it('emits bypass, asset and document rules', () => {
    const rules = buildStaticSiteCacheRules(['example.com'], { bypassPaths: ['/api'] })
    expect(rules.map(r => r.description)).toEqual([
      'bypass cache',
      'cache fingerprinted assets',
      'cache documents',
    ])
  })

  it('bypasses requests that ask the same url for a different body', () => {
    // An SPA router fetches the url the browser would navigate to and asks for
    // a fragment of it with a header. The edge keys on the url alone and ignores
    // `Vary` on anything but `Accept-Encoding`, so caching this stores whichever
    // representation arrives first and serves it to everyone — and a stored
    // fragment is a headless, unstyled page for every visitor until it expires.
    const rules = buildStaticSiteCacheRules(['example.com'])
    const bypass = rules.find(r => r.description === 'bypass cache')!

    expect(bypass.expression).toContain('any(http.request.headers["x-stx-router"][*] == "true")')
    expect(bypass.action_parameters).toEqual({ cache: false })
  })

  it('keeps those requests out of the caching rules as well', () => {
    // The rules are mutually exclusive by construction, not by order: a document
    // rule that still matched the fragment request would re-cache it.
    const rules = buildStaticSiteCacheRules(['example.com'])
    for (const description of ['cache fingerprinted assets', 'cache documents']) {
      const rule = rules.find(r => r.description === description)!
      expect(rule.expression).toContain('not (any(http.request.headers["x-stx-router"][*] == "true"))')
    }
  })

  it('emits the bypass rule even with no bypassPaths', () => {
    // The renegotiating headers are reason enough on their own.
    const rules = buildStaticSiteCacheRules(['example.com'])
    expect(rules.map(r => r.description)).toEqual([
      'bypass cache',
      'cache fingerprinted assets',
      'cache documents',
    ])
  })

  it('matches a bare header by presence when no value is named', () => {
    const rules = buildStaticSiteCacheRules(['example.com'], {
      negotiatedRequestHeaders: [{ name: 'X-Custom-Fragment' }],
    })
    const bypass = rules.find(r => r.description === 'bypass cache')!

    expect(bypass.expression).toContain('len(http.request.headers["x-custom-fragment"]) > 0')
  })

  it('lets a site with no client router opt out entirely', () => {
    const rules = buildStaticSiteCacheRules(['example.com'], { negotiatedRequestHeaders: [] })
    expect(rules.map(r => r.description)).toEqual([
      'cache fingerprinted assets',
      'cache documents',
    ])
  })

  it('keeps the document rule from matching assets', () => {
    // Cloudflare applies EVERY matching rule in this phase and lets a later one
    // override an earlier one, so a bare `http.host eq …` catch-all silently
    // re-caches `.js`/`.css` with the HTML browser TTL and undoes the asset
    // rule. The rules must therefore be mutually exclusive by construction.
    const rules = buildStaticSiteCacheRules(['example.com'])
    const documents = rules.find(r => r.description === 'cache documents')!
    expect(documents.expression).toContain('not lower(http.request.uri.path.extension) in')
  })

  it('excludes bypassed paths from both caching rules', () => {
    // The negation carries every bypass reason — paths and renegotiating
    // headers alike — so assert the path is inside it rather than that it is
    // the whole of it.
    const rules = buildStaticSiteCacheRules(['example.com'], { bypassPaths: ['/api'] })
    for (const description of ['cache fingerprinted assets', 'cache documents']) {
      const rule = rules.find(r => r.description === description)!
      expect(rule.expression).toContain('and not (starts_with(http.request.uri.path, "/api")')
    }
  })

  it('excludes bypassed paths from both caching rules when they are the only reason', () => {
    const rules = buildStaticSiteCacheRules(['example.com'], {
      bypassPaths: ['/api'],
      negotiatedRequestHeaders: [],
    })
    for (const description of ['cache fingerprinted assets', 'cache documents']) {
      const rule = rules.find(r => r.description === description)!
      expect(rule.expression).toContain('not (starts_with(http.request.uri.path, "/api"))')
    }
  })

  it('scopes every rule to the fronted hosts', () => {
    // A zone can serve names that have nothing to do with this deploy; an
    // unscoped catch-all would start caching someone else's dynamic responses.
    const rules = buildStaticSiteCacheRules(['example.com', 'www.example.com'])
    expect(rules.every(r => r.expression.includes('http.host in {"example.com" "www.example.com"}'))).toBe(true)
  })

  it('caches documents for less time than fingerprinted assets', () => {
    const rules = buildStaticSiteCacheRules(['example.com'])
    const assets = rules.find(r => r.description === 'cache fingerprinted assets')
    const documents = rules.find(r => r.description === 'cache documents')
    const edgeTtl = (rule: any) => rule.action_parameters.edge_ttl.default
    expect(edgeTtl(assets)).toBeGreaterThan(edgeTtl(documents))
  })

  it('leaves an asset\'s browser lifetime to the origin', () => {
    // The rule matches by extension, and `/favicon.svg` has the same extension
    // as `/app.4f2a9c.svg`. A year forced onto both kept a redesigned favicon,
    // touch icon and social image out of every returning visitor's browser
    // after the deploy that replaced them, where no purge can reach. The origin
    // already tells the two apart, so its header is the one that goes out.
    const assets = buildStaticSiteCacheRules(['example.com']).find(r => r.description === 'cache fingerprinted assets')!
    expect((assets.action_parameters as any).browser_ttl).toEqual({ mode: 'respect_origin' })
  })

  it('still holds assets at the edge, where a deploy can purge them', () => {
    const assets = buildStaticSiteCacheRules(['example.com']).find(r => r.description === 'cache fingerprinted assets')!
    expect((assets.action_parameters as any).edge_ttl).toMatchObject({ mode: 'override_origin', default: 2_592_000 })
  })

  it('holds no error answer, of an asset or a document', () => {
    for (const description of ['cache fingerprinted assets', 'cache documents']) {
      const rule = buildStaticSiteCacheRules(['example.com']).find(r => r.description === description)!
      expect((rule.action_parameters as any).edge_ttl.status_code_ttl).toEqual([{ status_code_range: { from: 400 }, value: -1 }])
    }
  })

  it('forces a browser lifetime onto assets only when one is configured', () => {
    const assets = buildStaticSiteCacheRules(['example.com'], { assetBrowserTtl: 86_400 })
      .find(r => r.description === 'cache fingerprinted assets')!
    expect((assets.action_parameters as any).browser_ttl).toEqual({ mode: 'override_origin', default: 86_400 })
  })

  it('produces nothing when disabled', () => {
    expect(buildStaticSiteCacheRules(['example.com'], { enabled: false })).toEqual([])
  })

  it('quotes a single host with eq rather than a set', () => {
    expect(hostCondition(['example.com'])).toBe('http.host eq "example.com"')
  })
})

describe('origin guard rule', () => {
  it('sets the secret header for the fronted hosts', () => {
    const [rule] = buildOriginGuardRule(['example.com'], 'X-Origin-Verify', 's3cret')
    expect(rule.action).toBe('rewrite')
    expect((rule.action_parameters as any).headers['X-Origin-Verify']).toEqual({ operation: 'set', value: 's3cret' })
  })

  it('produces nothing without a secret', () => {
    expect(buildOriginGuardRule(['example.com'], 'X-Origin-Verify', '')).toEqual([])
  })
})

describe('zone settings mapping', () => {
  it('translates booleans to Cloudflare on/off and nests HSTS', () => {
    const mapped = toCloudflareZoneSettings({
      ssl: 'strict',
      alwaysUseHttps: true,
      brotli: false,
      hsts: { enabled: true, maxAge: 60 },
    })

    expect(mapped.ssl).toBe('strict')
    expect(mapped.always_use_https).toBe('on')
    expect(mapped.brotli).toBe('off')
    expect(mapped.security_header).toEqual({
      strict_transport_security: {
        enabled: true,
        max_age: 60,
        include_subdomains: false,
        preload: false,
        nosniff: true,
      },
    })
  })

  it('omits every setting the config does not name', () => {
    // A reconcile must not reset settings the zone holds for other reasons.
    expect(Object.keys(toCloudflareZoneSettings({ brotli: true }))).toEqual(['brotli'])
  })

  it('defaults a static site to a verified origin hop', () => {
    // `flexible` sends plaintext to the origin and loops against a gateway that
    // redirects HTTP to HTTPS; `full` accepts any certificate at all.
    expect(STATIC_SITE_ZONE_SETTINGS.ssl).toBe('strict')
  })
})

describe('resolveCloudflareCdnPlan', () => {
  const base = (cdn: any): CloudConfig =>
    ({
      project: { name: 'redline', slug: 'redline' },
      infrastructure: { compute: { mode: 'server', proxy: { engine: 'rpx', cdn } }, dns: { domain: 'example.com' } },
      sites: { main: { domain: 'example.com', deploy: 'server', root: 'dist' } },
    }) as unknown as CloudConfig

  const env = (values: Record<string, string>) => (key: string) => values[key]

  it('produces no plan when the CDN is not Cloudflare', () => {
    const { plan, errors } = resolveCloudflareCdnPlan(base({ provider: 'cloudfront', frontedHosts: ['example.com'] }), {
      env: env({ CLOUDFLARE_API_TOKEN: 'token' }),
    })
    expect(plan).toBeNull()
    expect(errors).toEqual([])
  })

  it('defaults fronted hosts to every hostname the gateway answers for', () => {
    const { plan } = resolveCloudflareCdnPlan(base({ provider: 'cloudflare', frontedHosts: [] }), {
      env: env({ CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ZONE_ID: 'zone-1' }),
    })
    expect(plan?.hosts.sort()).toEqual(['example.com', 'www.example.com'])
    expect(plan?.zone).toBe('example.com')
    expect(plan?.zoneId).toBe('zone-1')
    expect(plan?.proxied).toBe(true)
  })

  it('reports a missing token instead of planning a reconcile that cannot run', () => {
    const { plan, errors } = resolveCloudflareCdnPlan(base({ provider: 'cloudflare', frontedHosts: ['example.com'] }), {
      env: env({}),
    })
    expect(plan).toBeNull()
    expect(errors[0]).toContain('CLOUDFLARE_API_TOKEN')
  })

  it('flags an originDomain as meaningless for Cloudflare', () => {
    // CloudFront needs one because a distribution fronting its own alias loops.
    // Cloudflare reads the origin out of the record it proxies, so a separate
    // public origin hostname only offers a way around the edge.
    const { errors } = resolveCloudflareCdnPlan(
      base({ provider: 'cloudflare', frontedHosts: ['example.com'], originDomain: 'origin.example.com' }),
      { env: env({ CLOUDFLARE_API_TOKEN: 'token' }) },
    )
    expect(errors.some(e => e.includes('originDomain'))).toBe(true)
  })

  it('refuses to plan across two zones', () => {
    const { plan, errors } = resolveCloudflareCdnPlan(
      base({ provider: 'cloudflare', frontedHosts: ['example.com', 'other.org'] }),
      { env: env({ CLOUDFLARE_API_TOKEN: 'token' }) },
    )
    expect(plan).toBeNull()
    expect(errors.some(e => e.includes('more than one zone'))).toBe(true)
  })

  it('carries the gateway secret into an origin guard', () => {
    const { plan } = resolveCloudflareCdnPlan(
      base({ provider: 'cloudflare', frontedHosts: ['example.com'], secret: 's3cret' }),
      { env: env({ CLOUDFLARE_API_TOKEN: 'token' }) },
    )
    expect(plan?.originGuard).toEqual({ header: 'X-Origin-Verify', value: 's3cret' })
  })
})

describe('resolveZoneApex', () => {
  it('prefers the configured domain over the last-two-labels guess', () => {
    expect(resolveZoneApex('www.example.co.uk', 'example.co.uk')).toBe('example.co.uk')
    expect(resolveZoneApex('www.example.co.uk')).toBe('co.uk')
  })
})

describe('edgeCertificateCovers', () => {
  it('matches an exact hostname', () => {
    expect(edgeCertificateCovers(['example.com'], 'example.com')).toBe(true)
  })

  it('matches one label under a wildcard', () => {
    expect(edgeCertificateCovers(['*.example.com'], 'www.example.com')).toBe(true)
  })

  it('does NOT match two labels under a wildcard', () => {
    // The rule that takes sites down: Universal SSL issues the apex plus a
    // single wildcard, so a three-label host is never covered by it. Proxying
    // it anyway fails the TLS handshake outright.
    expect(edgeCertificateCovers(['*.example.com'], 'www.app.example.com')).toBe(false)
  })

  it('does not let a wildcard cover the apex it belongs to', () => {
    expect(edgeCertificateCovers(['*.example.com'], 'example.com')).toBe(false)
  })

  it('treats an empty certificate list as covering nothing', () => {
    expect(edgeCertificateCovers([], 'example.com')).toBe(false)
  })

  it('ignores trailing dots and case', () => {
    expect(edgeCertificateCovers(['*.Example.com.'], 'WWW.example.com')).toBe(true)
  })

  it('does not match a different zone that shares a suffix', () => {
    expect(edgeCertificateCovers(['*.example.com'], 'www.notexample.com')).toBe(false)
  })
})

describe('email obfuscation', () => {
  it('is disabled by default, because it rewrites the origin\'s HTML', () => {
    // Cloudflare enables this on new zones. It turns `mailto:` links into
    // script-decoded spans, so a contact link stops working wherever the
    // script does not run — and every check that does not execute JavaScript
    // still reports the page as fine.
    expect(STATIC_SITE_ZONE_SETTINGS.emailObfuscation).toBe(false)
  })

  it('maps to the setting id Cloudflare expects', () => {
    expect(toCloudflareZoneSettings({ emailObfuscation: false }).email_obfuscation).toBe('off')
    expect(toCloudflareZoneSettings({ emailObfuscation: true }).email_obfuscation).toBe('on')
  })

  it('is left alone when not specified', () => {
    expect(toCloudflareZoneSettings({}).email_obfuscation).toBeUndefined()
  })
})

describe('waiting for the edge certificate', () => {
  /** A zone that activates, then is certified, as the clock moves. */
  function zoneThat(steps: { activeAt: number, certifiedAt: number }) {
    const clock = { at: 0 }
    const asked: number[] = []
    const provider = {
      listEdgeCertificateHosts: async () => (clock.at >= steps.certifiedAt ? ['example.com', '*.example.com'] : []),
      getZoneDetails: async () => ({ id: 'zone-1', name: 'example.com', status: clock.at >= steps.activeAt ? 'active' : 'pending', nameServers: ['a.ns.cloudflare.com', 'b.ns.cloudflare.com'], paused: false }),
      requestActivationCheck: async () => {
        asked.push(clock.at)
        return true
      },
    }
    const said: string[] = []
    const wait = (timeoutMs: number, whilePending = true) => ({
      timeoutMs,
      whilePending,
      intervalMs: 20_000,
      onProgress: (message: string) => said.push(message),
      sleep: async (ms: number) => { clock.at += ms },
      now: () => clock.at,
    })
    return { provider, clock, asked, said, wait }
  }

  it('says which names Universal SSL can ever cover', () => {
    expect(universalSslCovers('example.com', 'example.com')).toBe(true)
    expect(universalSslCovers('example.com', 'www.example.com')).toBe(true)
    expect(universalSslCovers('example.com', 'a.b.example.com')).toBe(false)
    expect(universalSslCovers('example.com', 'other.org')).toBe(false)
  })

  it('waits through pending and issuance, then answers what is covered', async () => {
    const z = zoneThat({ activeAt: 90_000, certifiedAt: 200_000 })
    const covered = await waitForEdgeCertificate({ provider: z.provider, zone: 'example.com', hosts: ['example.com', 'www.example.com'], wait: z.wait(20 * 60_000) })
    expect(covered).toEqual(['example.com', '*.example.com'])
    expect(z.clock.at).toBe(200_000)
    // Said once for each thing waited on, not once a look.
    expect(z.said).toHaveLength(2)
    expect(z.said[0]).toContain('is pending at Cloudflare')
    expect(z.said[1]).toContain('waiting for its edge certificate')
    // Asked to look at the nameservers again a minute apart, and only while pending.
    expect(z.asked).toEqual([0, 60_000])
  })

  it('gives up at the deadline with what is covered then', async () => {
    const z = zoneThat({ activeAt: 0, certifiedAt: Number.POSITIVE_INFINITY })
    const covered = await waitForEdgeCertificate({ provider: z.provider, zone: 'example.com', hosts: ['example.com'], wait: z.wait(60_000) })
    expect(covered).toEqual([])
    expect(z.clock.at).toBe(60_000)
  })

  it('does not wait on a pending zone unless told its nameservers were moved', async () => {
    const z = zoneThat({ activeAt: Number.POSITIVE_INFINITY, certifiedAt: Number.POSITIVE_INFINITY })
    const covered = await waitForEdgeCertificate({ provider: z.provider, zone: 'example.com', hosts: ['example.com'], wait: z.wait(20 * 60_000, false) })
    expect(covered).toEqual([])
    expect(z.clock.at).toBe(0)
    expect(z.asked).toEqual([])
    expect(z.said[0]).toContain('not waiting for a certificate')
  })

  it('does not wait for a name no Universal SSL certificate will cover', async () => {
    const z = zoneThat({ activeAt: 0, certifiedAt: 0 })
    const covered = await waitForEdgeCertificate({ provider: z.provider, zone: 'example.com', hosts: ['a.b.example.com'], wait: z.wait(20 * 60_000) })
    expect(covered).toEqual(['example.com', '*.example.com'])
    expect(z.clock.at).toBe(0)
  })

  it('answers null at once when coverage cannot be read', async () => {
    const z = zoneThat({ activeAt: 0, certifiedAt: 0 })
    const provider = { ...z.provider, listEdgeCertificateHosts: async () => null }
    expect(await waitForEdgeCertificate({ provider, zone: 'example.com', hosts: ['example.com'], wait: z.wait(60_000) })).toBeNull()
    expect(z.clock.at).toBe(0)
  })

  it('a plan waits twenty minutes unless the config says otherwise', () => {
    const config = (cloudflare: Record<string, unknown>): CloudConfig => ({
      project: { name: 'x', slug: 'x', region: 'us-east-1' },
      infrastructure: { dns: { domain: 'example.com' }, compute: { proxy: { cdn: { provider: 'cloudflare', frontedHosts: ['example.com'], cloudflare } } } },
    } as unknown as CloudConfig)
    const env = (key: string): string | undefined => (key === 'CLOUDFLARE_API_TOKEN' ? 'token' : undefined)
    expect(resolveCloudflareCdnPlan(config({}), { env }).plan?.edgeWaitMs).toBe(20 * 60_000)
    expect(resolveCloudflareCdnPlan(config({ edgeWaitMinutes: 0 }), { env }).plan?.edgeWaitMs).toBe(0)
    expect(resolveCloudflareCdnPlan(config({ edgeWaitMinutes: 5 }), { env }).plan?.edgeWaitMs).toBe(5 * 60_000)
  })
})

describe('a proxied host that moves to a server without IPv6', () => {
  it('stops sending traffic to the old server\'s AAAA', async () => {
    const records = [
      { name: 'app.example.com', type: 'A', content: '192.0.2.1' },
      { name: 'app.example.com', type: 'AAAA', content: '2001:db8::1' },
    ]
    const provider = {
      listRecords: async () => ({ success: true, records: [...records] }),
      upsertRecord: async (_zone: string, r: { content: string }) => {
        records[0]!.content = r.content
        return { success: true }
      },
      deleteRecord: async (_zone: string, r: { content: string }) => {
        records.splice(records.findIndex(x => x.content === r.content), 1)
        return { success: true }
      },
      applyZoneSettings: async () => ({ changed: [], failed: [] }),
      putManagedPhaseRules: async () => ({ success: true }),
    } as unknown as CloudflareProvider
    const report = await reconcileCloudflareCdn({ provider, zone: 'example.com', hosts: ['app.example.com'], ipv4: '192.0.2.9', purge: false, skipOriginProbe: true, skipEdgeCertificateCheck: true })
    expect(records).toEqual([{ name: 'app.example.com', type: 'A', content: '192.0.2.9' }])
    expect(report.warnings).toHaveLength(1)
    expect(report.warnings[0]).toContain('removed the previous server\'s AAAA 2001:db8::1')
  })
})
