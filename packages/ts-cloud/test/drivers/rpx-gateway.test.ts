import type { CdnFrontConfig, ComputeProxyConfig, SiteConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUDFLARE_IP_RANGES } from '../../src/cdn/cloudflare-ips'
import {
  buildCertManagementCommands,
  buildRpxConfig,
  buildRpxFragmentRefreshScript,
  buildRpxLbConfig,
  buildRpxProvisionScript,
  buildRpxUpgradeScript,
  certDomainsForConfig,
  DEFAULT_ACME_WEBROOT,
  deriveRouteId,
  gatewayHostnames,
  mergeRpxFragments,
  normalizeRoutePath,
  normalizeSiteRedirect,
  renderRpxAssembler,
  renderRpxLauncher,
  resolveRouteAuth,
  RPX_LAUNCHER_PATH,
  RPX_SERVICE_NAME,
  RPX_SITES_DIR,
  resolveWildcardDnsCredentials,
  usesRpxProxy,
  WILDCARD_DNS_CREDENTIALS_DIR,
  wildcardCertLines,
  wildcardDnsCredentialsPath,
} from '../../src/drivers/shared/rpx-gateway'

const rpxProxy: ComputeProxyConfig = { engine: 'rpx' }

// A stacksjs.com-style multi-site config: an app (server-app) under /api, a
// docs static site under /docs, and a public static site at the root, all on
// one domain — plus a second domain and a bucket site that must be ignored.
const sites: Record<string, SiteConfig> = {
  main: {
    domain: 'stacksjs.com',
    path: '/api',
    root: '.output',
    start: 'bun run server.ts',
    port: 3000,
  },
  docs: {
    domain: 'stacksjs.com',
    path: '/docs',
    deploy: 'server',
    root: 'docs/dist',
  },
  public: {
    domain: 'stacksjs.com',
    deploy: 'server',
    root: 'public',
  },
  app2: {
    domain: 'app.other.com',
    root: '.output',
    start: 'bun run app.ts',
    port: 4000,
  },
  marketing: {
    domain: 'marketing.example.com',
    root: 'dist',
    // no start, no deploy → bucket → ignored by the gateway.
  },
}

describe('normalizeRoutePath', () => {
  it('maps root/empty to undefined and normalizes others', () => {
    expect(normalizeRoutePath(undefined)).toBeUndefined()
    expect(normalizeRoutePath('/')).toBeUndefined()
    expect(normalizeRoutePath('api')).toBe('/api')
    expect(normalizeRoutePath('/docs/')).toBe('/docs')
  })
})

describe('deriveRouteId', () => {
  it('folds the path into the id so same-host routes do not collide', () => {
    expect(deriveRouteId('stacksjs.com')).toBe('stacksjs.com')
    expect(deriveRouteId('stacksjs.com', '/api')).toBe('stacksjs.com-api')
    expect(deriveRouteId('stacksjs.com', '/docs')).toBe('stacksjs.com-docs')
  })
})

describe('buildRpxConfig', () => {
  it('maps a multi-site domain into app + static routes by path', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })

    const stacks = config.proxies.filter((r) => r.to === 'stacksjs.com')
    expect(stacks).toHaveLength(3)

    const api = stacks.find((r) => r.path === '/api')!
    expect(api.from).toBe('localhost:3000')
    expect(api.static).toBeUndefined()

    const docs = stacks.find((r) => r.path === '/docs')!
    expect(docs.static).toMatchObject({ dir: '/var/www/app-docs/current' })
    expect(docs.from).toBeUndefined()
    expect(docs.cleanUrls).toBe(true)

    const root = stacks.find((r) => r.path === undefined)!
    expect(root.static).toMatchObject({ dir: '/var/www/app-public/current' })
  })

  it('nests spa + pathRewriteStyle inside the static object (rpx ignores them at the route level)', () => {
    // Regression: rpx's resolveStaticRoute reads `spa`/`pathRewriteStyle` ONLY
    // from the object form of `static`; a bare string forces `spa:false`, which
    // 404s every SPA deep link. A server-static SPA must therefore emit
    // `static: { dir, spa: true, ... }`, not a string with sibling `spa`.
    const spaSites: Record<string, SiteConfig> = {
      app: { domain: 'everything.stacksjs.com', deploy: 'server', root: 'dist', spa: true },
      flat: { domain: 'flat.example.com', deploy: 'server', root: 'dist', pathRewriteStyle: 'flat' },
    }
    const config = buildRpxConfig(spaSites, { proxy: rpxProxy })

    const app = config.proxies.find((r) => r.to === 'everything.stacksjs.com')!
    expect(app.static).toMatchObject({ spa: true, pathRewriteStyle: 'directory' })
    expect(typeof app.static).toBe('object')

    const flat = config.proxies.find((r) => r.to === 'flat.example.com')!
    expect(flat.static).toMatchObject({ spa: false, pathRewriteStyle: 'flat' })
    expect(flat.cleanUrls).toBe(false)
  })

  it('groups routes by domain, most-specific path first', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const stacks = config.proxies.filter((r) => r.to === 'stacksjs.com')
    // /api and /docs (len 4) before the root default (undefined).
    expect(stacks[stacks.length - 1].path).toBeUndefined()
  })

  it('includes a second domain and excludes bucket sites', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    expect(config.proxies.some((r) => r.to === 'app.other.com' && r.from === 'localhost:4000')).toBe(true)
    expect(config.proxies.some((r) => r.to === 'marketing.example.com')).toBe(false)
  })

  it('points TLS at the default certs dir and disables hosts management', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    expect(config.productionCerts.certsDir).toBe('/etc/rpx/certs')
    expect(config.productionCerts.certsDirServerNames?.sort()).toEqual([
      'app.other.com',
      'stacksjs.com',
      'www.stacksjs.com',
    ])
    expect(config.https).toBe(true)
    expect(config.hostsManagement).toBe(false)
    expect(config.onDemandTls).toBeUndefined()
  })

  it('honors a custom certs dir and enables on-demand TLS with domain allowlist', () => {
    const proxy: ComputeProxyConfig = {
      engine: 'rpx',
      certsDir: '/etc/bun-gateway/certs',
      onDemandTls: true,
      onDemandTlsEmail: 'ops@stacksjs.com',
    }
    const config = buildRpxConfig(sites, { proxy })
    expect(config.productionCerts.certsDir).toBe('/etc/bun-gateway/certs')
    expect(config.onDemandTls?.enabled).toBe(true)
    expect(config.onDemandTls?.email).toBe('ops@stacksjs.com')
    // stacksjs.com is an apex domain, so its auto-added www redirect (see the
    // 'auto-adds a www redirect' tests below) is on the allowlist too —
    // app.other.com isn't apex (3 labels), so it gets no www counterpart.
    expect(config.onDemandTls?.allowedSuffixes.sort()).toEqual(['app.other.com', 'stacksjs.com', 'www.stacksjs.com'])
    expect(config.onDemandTls?.certsDir).toBe('/etc/bun-gateway/certs')
    // Emitted explicitly, never left undefined: tlsx picks the production ACME
    // directory only on an explicit `false` and otherwise issues staging certs
    // that chain to an untrusted root while reporting success.
    expect(config.onDemandTls?.staging).toBe(false)
  })

  it('emits staging: true only when explicitly opted in', () => {
    const config = buildRpxConfig(sites, {
      proxy: { engine: 'rpx', onDemandTls: true, onDemandTlsStaging: true },
    })
    expect(config.onDemandTls?.staging).toBe(true)
  })

  it('mergeRpxFragments lets production win a staging disagreement', () => {
    const frag = (domain: string, staging: boolean) =>
      buildRpxConfig({ main: { domain, start: 'x', port: 3000 } }, {
        proxy: { engine: 'rpx', onDemandTls: true, onDemandTlsStaging: staging },
      })

    // A tenant that wants a real cert must not be handed a staging one just
    // because a co-tenant on the same box is only smoke-testing its wiring.
    expect(mergeRpxFragments([frag('a.com', true), frag('b.com', false)]).onDemandTls?.staging).toBe(false)
    expect(mergeRpxFragments([frag('a.com', true), frag('b.com', true)]).onDemandTls?.staging).toBe(true)

    // A fragment written before the flag existed counts as production.
    const legacy = frag('c.com', true)
    delete (legacy.onDemandTls as { staging?: boolean }).staging
    expect(mergeRpxFragments([legacy]).onDemandTls?.staging).toBe(false)
  })

  it('enables origin lockdown from proxy.cdn when a secret is set', () => {
    const proxy: ComputeProxyConfig = {
      engine: 'rpx',
      cdn: {
        originDomain: 'origin.stacksjs.com',
        frontedHosts: ['stacksjs.com', 'www.stacksjs.com', 'origin.stacksjs.com'],
        secret: 'shh',
      },
    }
    const config = buildRpxConfig(sites, { proxy })
    expect(config.originGuard?.header).toBe('X-Origin-Verify')
    expect(config.originGuard?.value).toBe('shh')
    expect(config.originGuard?.hosts).toContain('origin.stacksjs.com')
    // appears in the rendered launcher so startProxies applies it
    expect(renderRpxLauncher(config)).toContain('originGuard')
  })

  it('omits origin lockdown when cdn has no secret', () => {
    const proxy: ComputeProxyConfig = {
      engine: 'rpx',
      cdn: { originDomain: 'origin.x.com', frontedHosts: ['x.com'] },
    }
    expect(buildRpxConfig(sites, { proxy }).originGuard).toBeUndefined()
  })

  describe('proxy.cdn.trustedProxies', () => {
    const fronted: Record<string, SiteConfig> = {
      app: { domain: 'example.com', root: '.', start: 'bun run server.ts', port: 3000, aliases: ['example.org', '*.example.com'] },
      docs: { domain: 'example.com', path: '/docs', deploy: 'server', root: 'dist' },
      pool: { domain: 'pool.example.com', proxyTo: '127.0.0.1:7700' },
      old: { domain: 'old.example.com', redirect: 'https://example.com' },
    }
    const build = (cdn: CdnFrontConfig, from = fronted) => buildRpxConfig(from, { proxy: { engine: 'rpx', cdn }, slug: 'demo' })
    const trusting = (cdn: CdnFrontConfig, from = fronted) =>
      build(cdn, from).proxies.filter(route => route.trustedProxies).map(route => route.to).sort()

    it('trusts Cloudflare on every proxied route, aliases included', () => {
      const cdn: CdnFrontConfig = { provider: 'cloudflare' }
      expect(trusting(cdn)).toEqual(['*.example.com', 'example.com', 'example.org', 'pool.example.com'])
      // Static and redirect routes have no upstream to tell.
      expect(build(cdn).proxies.filter(route => route.trustedProxies && (route.static || route.redirect))).toEqual([])
      expect(build(cdn).proxies.find(route => route.to === 'pool.example.com')?.trustedProxies).toEqual({
        header: 'CF-Connecting-IP',
        ranges: [...CLOUDFLARE_IP_RANGES],
      })
    })

    it('covers only the frontedHosts when they are listed', () => {
      const only = (...frontedHosts: string[]) => trusting({ provider: 'cloudflare', trustedProxies: true, frontedHosts })
      expect(only('Pool.example.com')).toEqual(['*.example.com', 'pool.example.com'])
      expect(only('example.org')).toEqual(['example.org'])
      expect(only('*.example.com')).toEqual(['*.example.com', 'pool.example.com'])
      expect(only('elsewhere.net')).toEqual([])
    })

    it('takes an explicit header and ranges for another CDN', () => {
      const config = build({ provider: 'cloudfront', trustedProxies: { header: ' X-Client ', ranges: [' 192.0.2.0/24', '2001:db8::1'] } })
      expect(config.proxies.find(route => route.to === 'pool.example.com')?.trustedProxies)
        .toEqual({ header: 'X-Client', ranges: ['192.0.2.0/24', '2001:db8::1'] })
    })

    it('covers a load-balanced route', () => {
      const config = buildRpxLbConfig(fronted, [{ privateIp: '10.0.0.2' }, { privateIp: '10.0.0.3' }] as Parameters<typeof buildRpxLbConfig>[1], {
        proxy: { engine: 'rpx', cdn: { provider: 'cloudflare', trustedProxies: true } },
      })
      const route = config.proxies.find(entry => entry.to === 'example.com' && entry.from)
      expect(route?.from).toEqual(['10.0.0.2:3000', '10.0.0.3:3000'])
      expect(route?.trustedProxies?.header).toBe('CF-Connecting-IP')
    })

    it('refuses what would stop the gateway', () => {
      const ranges = (...list: unknown[]) => () => build({ trustedProxies: { header: 'X-Client', ranges: list as string[] } })
      for (const bad of ['10.0.0.0/33', '2001:db8::/129', '10.0.0.0/', '10.0.0.0/8/8', '10.0.0', 'cloudflare', 'fe80::1%eth0', '', 7, null])
        expect(ranges('192.0.2.1', bad)).toThrow('is not an IP address or CIDR range')
      expect(ranges()).toThrow('at least one')
      for (const header of ['', 'X Client', 'X-Client:', 'X-Client\r\nX-Other'])
        expect(() => build({ trustedProxies: { header, ranges: ['192.0.2.1'] } })).toThrow('.header must name')
      expect(() => build({ trustedProxies: 'yes' as unknown as true })).toThrow('must be true or')
    })

    it('has a short form for Cloudflare only', () => {
      expect(() => build({ trustedProxies: true })).toThrow("needs provider: 'cloudflare'")
      expect(() => build({ provider: 'cloudfront', trustedProxies: true })).toThrow("needs provider: 'cloudflare'")
    })

    it('is on for Cloudflare alone, and can be turned off', () => {
      expect(JSON.stringify(build({ provider: 'cloudflare' }))).toBe(JSON.stringify(build({ provider: 'cloudflare', trustedProxies: true })))
      expect(trusting({ provider: 'cloudflare', trustedProxies: false })).toEqual([])
      expect(trusting({ provider: 'cloudfront' })).toEqual([])
      expect(trusting({})).toEqual([])
    })

    it('says so when the gateway is too old for it', async () => {
      const root = await mkdtemp(join(tmpdir(), 'rpx-old-'))
      const notice = async (version: string, cdn: CdnFrontConfig) => {
        await mkdir(join(root, 'node_modules/@stacksjs/rpx'), { recursive: true })
        await writeFile(join(root, 'node_modules/@stacksjs/rpx/package.json'), JSON.stringify({ name: '@stacksjs/rpx', version }, null, 2))
        const script = buildRpxFragmentRefreshScript({ config: build(cdn), slug: 'demo' })
        const from = script.findIndex(line => line.startsWith('__tsc_rpx_version='))
        if (from < 0) return undefined
        const child = Bun.spawn(['bash', '-c', ['set -euo pipefail', ...script.slice(from)].join('\n').replaceAll('/opt/rpx-gateway', root)], { stdout: 'pipe' })
        const said = await new Response(child.stdout).text()
        expect(await child.exited).toBe(0)
        return said.trim()
      }
      try {
        expect(await notice('0.11.65', { provider: 'cloudflare' })).toMatch(/^\[ts-cloud\] the gateway runs rpx 0\.11\.65, .*cloud gateway:upgrade$/)
        for (const version of ['0.11.68', '0.11.70', '0.12.0']) expect(await notice(version, { provider: 'cloudflare' })).toBe('')
        expect(await notice('0.11.65', { provider: 'cloudflare', trustedProxies: false })).toBeUndefined()
      }
      finally { await rm(root, { recursive: true, force: true }) }
      for (const tenant of [true, false])
        expect(buildRpxProvisionScript({ proxy: rpxProxy, config: build({ provider: 'cloudflare' }), slug: 'demo', tenant }).join('\n')).toContain('cloud gateway:upgrade')
    })

    it('changes nothing when it is off', () => {
      const cdn: CdnFrontConfig = { provider: 'cloudflare', secret: 'shh', trustedProxies: false }
      const pool = { pool: fronted.pool! }
      expect(JSON.stringify(build(cdn, pool))).toBe(
        '{"proxies":[{"to":"pool.example.com","from":"127.0.0.1:7700","id":"pool.example.com"}],'
        + '"productionCerts":{"certsDir":"/etc/rpx/certs","certsDirServerNames":["pool.example.com"]},'
        + '"https":true,"hostsManagement":false,"cleanup":{"hosts":false,"certs":false},'
        + '"originGuard":{"header":"X-Origin-Verify","value":"shh","hosts":["pool.example.com"]}}',
      )
      // Turned on, the routes gain the one key and nothing else moves.
      const on = build({ ...cdn, trustedProxies: true })
      for (const route of on.proxies) delete route.trustedProxies
      expect(JSON.stringify(on)).toBe(JSON.stringify(build(cdn)))
    })

    it('reaches rpx through the fragment merge', () => {
      const merged = mergeRpxFragments([build({ provider: 'cloudflare', trustedProxies: true }), build({}, { other: { domain: 'other.net', proxyTo: '127.0.0.1:9' } })])
      expect(merged.proxies.find(route => route.to === 'pool.example.com')?.trustedProxies?.ranges).toContain('173.245.48.0/20')
      expect(merged.proxies.find(route => route.to === 'other.net')).not.toHaveProperty('trustedProxies')
    })
  })

  it('skips a server-app without a port (not routable)', () => {
    const config = buildRpxConfig(
      {
        noport: { domain: 'x.com', root: '.output', start: 'bun run s.ts' },
      },
      { proxy: rpxProxy },
    )
    expect(config.proxies).toHaveLength(0)
  })

  it('respects a custom wwwRoot for static routes', () => {
    const config = buildRpxConfig(
      {
        docs: { domain: 'd.com', deploy: 'server', root: 'dist' },
      },
      { proxy: rpxProxy, wwwRoot: '/srv/sites' },
    )
    expect(config.proxies[0].static).toMatchObject({ dir: '/srv/sites/app-docs/current' })
  })

  it('maps a redirect site to a redirect route (no upstream, no static)', () => {
    const config = buildRpxConfig(
      {
        altApex: { domain: 'very-good-adblock.org', redirect: 'https://verygoodadblock.org' },
        altWww: {
          domain: 'www.very-good-adblock.org',
          redirect: { to: 'https://verygoodadblock.org', status: 308, preservePath: false },
        },
      },
      { proxy: { engine: 'rpx', onDemandTls: true, onDemandTlsEmail: 'hello@stacksjs.com' } },
    )

    const apex = config.proxies.find((r) => r.to === 'very-good-adblock.org')!
    expect(apex.redirect).toEqual({ to: 'https://verygoodadblock.org' })
    expect(apex.from).toBeUndefined()
    expect(apex.static).toBeUndefined()
    expect(apex.id).toBe('very-good-adblock.org')

    const www = config.proxies.find((r) => r.to === 'www.very-good-adblock.org')!
    expect(www.redirect).toEqual({ to: 'https://verygoodadblock.org', status: 308, preservePath: false })

    // Redirect domains still get a cert via the on-demand allowlist.
    expect(config.onDemandTls?.allowedSuffixes).toContain('very-good-adblock.org')
    expect(config.onDemandTls?.allowedSuffixes).toContain('www.very-good-adblock.org')
  })

  describe('auto-adds a www redirect', () => {
    it('adds www.<domain> -> https://<domain> for an apex domain with no explicit www route', () => {
      const config = buildRpxConfig(
        {
          main: { domain: 'example.com', deploy: 'server', root: 'dist' },
        },
        { proxy: rpxProxy },
      )

      const www = config.proxies.find((r) => r.to === 'www.example.com')!
      expect(www).toBeDefined()
      expect(www.redirect).toEqual({ to: 'https://example.com' })
      expect(www.from).toBeUndefined()
      expect(www.static).toBeUndefined()
    })

    it('does not add a www route for a non-apex domain', () => {
      const config = buildRpxConfig(
        {
          app: { domain: 'app.other.com', root: '.output', start: 'bun run app.ts', port: 4000 },
        },
        { proxy: rpxProxy },
      )
      expect(config.proxies.some((r) => r.to.startsWith('www.'))).toBe(false)
    })

    it('does not duplicate an explicit www route already declared by another site', () => {
      const config = buildRpxConfig(
        {
          main: { domain: 'example.com', deploy: 'server', root: 'dist' },
          wwwRedirect: { domain: 'www.example.com', redirect: { to: 'https://example.com', status: 308 } },
        },
        { proxy: rpxProxy },
      )

      const wwwRoutes = config.proxies.filter((r) => r.to === 'www.example.com')
      expect(wwwRoutes).toHaveLength(1)
      // The explicit site's own redirect config wins, untouched.
      expect(wwwRoutes[0].redirect).toEqual({ to: 'https://example.com', status: 308 })
    })

    it('skips an already-www domain (no www.www.<domain>)', () => {
      const config = buildRpxConfig(
        {
          site: { domain: 'www.example.com', deploy: 'server', root: 'dist' },
        },
        { proxy: rpxProxy },
      )
      expect(config.proxies.some((r) => r.to.startsWith('www.www.'))).toBe(false)
    })

    it('is opted out with proxy.autoWww: false', () => {
      const config = buildRpxConfig(
        {
          main: { domain: 'example.com', deploy: 'server', root: 'dist' },
        },
        { proxy: { engine: 'rpx', autoWww: false } },
      )
      expect(config.proxies.some((r) => r.to === 'www.example.com')).toBe(false)
    })

    it('includes the auto-added www domain in the on-demand TLS allowlist', () => {
      const config = buildRpxConfig(
        {
          main: { domain: 'example.com', deploy: 'server', root: 'dist' },
        },
        { proxy: { engine: 'rpx', onDemandTls: true } },
      )
      expect(config.onDemandTls?.allowedSuffixes.sort()).toEqual(['example.com', 'www.example.com'])
    })
  })
})

describe('buildRpxLbConfig', () => {
  it('produces byte-for-byte the same output as buildRpxConfig for a single-box call site', () => {
    // The existing single-box call site (buildRpxConfig with no app boxes) must
    // remain completely unchanged — this pins that guarantee.
    const single = buildRpxConfig(sites, { proxy: rpxProxy })
    const viaLb = buildRpxLbConfig(sites, [], { proxy: rpxProxy })
    expect(viaLb).toEqual(single)
  })

  it('resolves a server-app route to an array of host:port, one per app box (private IP preferred)', () => {
    const appBoxes = [
      { privateIp: '10.0.0.2', publicIp: '203.0.113.2' },
      { privateIp: '10.0.0.3', publicIp: '203.0.113.3' },
    ]
    const config = buildRpxLbConfig(sites, appBoxes, { proxy: rpxProxy })

    const api = config.proxies.find((r) => r.to === 'stacksjs.com' && r.path === '/api')!
    expect(api.from).toEqual(['10.0.0.2:3000', '10.0.0.3:3000'])

    const app2 = config.proxies.find((r) => r.to === 'app.other.com')!
    expect(app2.from).toEqual(['10.0.0.2:4000', '10.0.0.3:4000'])
  })

  it('falls back to an app box public IP when it has no private IP', () => {
    const appBoxes = [
      { privateIp: '10.0.0.2', publicIp: '203.0.113.2' },
      { publicIp: '203.0.113.9' }, // no private IP — e.g. network attach failed
    ]
    const config = buildRpxLbConfig(sites, appBoxes, { proxy: rpxProxy })
    const api = config.proxies.find((r) => r.to === 'stacksjs.com' && r.path === '/api')!
    expect(api.from).toEqual(['10.0.0.2:3000', '203.0.113.9:3000'])
  })

  it('leaves server-static and redirect routes unaffected (no from array)', () => {
    const appBoxes = [{ privateIp: '10.0.0.2' }]
    const config = buildRpxLbConfig(sites, appBoxes, { proxy: rpxProxy })
    const docs = config.proxies.find((r) => r.to === 'stacksjs.com' && r.path === '/docs')!
    expect(docs.static).toMatchObject({ dir: '/var/www/app-docs/current' })
    expect(docs.from).toBeUndefined()
  })

  it('passes through an optional loadBalancer strategy/health-check tuning onto multi-upstream routes only', () => {
    const proxy: ComputeProxyConfig = {
      engine: 'rpx',
      loadBalancer: { strategy: 'least-connections', healthCheck: { path: '/healthz', interval: 5 } },
    }
    const appBoxes = [{ privateIp: '10.0.0.2' }, { privateIp: '10.0.0.3' }]
    const config = buildRpxLbConfig(sites, appBoxes, { proxy })
    const api = config.proxies.find((r) => r.to === 'stacksjs.com' && r.path === '/api')!
    expect(api.loadBalancer).toEqual({ strategy: 'least-connections', healthCheck: { path: '/healthz', interval: 5 } })

    // A single-upstream (single-box) route never carries loadBalancer tuning.
    const single = buildRpxConfig(sites, { proxy })
    expect(single.proxies.find((r) => r.to === 'stacksjs.com' && r.path === '/api')!.loadBalancer).toBeUndefined()
  })

  it('skips a server-app without a port, same as buildRpxConfig', () => {
    const config = buildRpxLbConfig(
      {
        noport: { domain: 'x.com', root: '.output', start: 'bun run s.ts' },
      },
      [{ privateIp: '10.0.0.2' }],
      { proxy: rpxProxy },
    )
    expect(config.proxies).toHaveLength(0)
  })
})

describe('normalizeSiteRedirect', () => {
  it('wraps a string shorthand and omits unset fields', () => {
    expect(normalizeSiteRedirect('https://example.com')).toEqual({ to: 'https://example.com' })
  })

  it('keeps explicit status and preservePath', () => {
    expect(normalizeSiteRedirect({ to: 'https://example.com', status: 302, preservePath: false })).toEqual({
      to: 'https://example.com',
      status: 302,
      preservePath: false,
    })
  })
})

describe('resolveRouteAuth', () => {
  it('maps an enabled auth block, defaulting the username', () => {
    expect(resolveRouteAuth({ domain: 'd', root: '.', auth: { password: 'pw' } } as SiteConfig)).toEqual({
      username: 'admin',
      password: 'pw',
    })
    expect(
      resolveRouteAuth({
        domain: 'd',
        root: '.',
        auth: { username: 'ops', password: 'pw', realm: 'Cockpit' },
      } as SiteConfig),
    ).toEqual({ username: 'ops', password: 'pw', realm: 'Cockpit' })
  })

  it('returns undefined for public sites, disabled auth, or a missing password', () => {
    expect(resolveRouteAuth({ domain: 'd', root: '.' } as SiteConfig)).toBeUndefined()
    expect(
      resolveRouteAuth({
        domain: 'd',
        root: '.',
        auth: { enabled: false, username: 'a', password: 'p' },
      } as SiteConfig),
    ).toBeUndefined()
    expect(resolveRouteAuth({ domain: 'd', root: '.', auth: { username: 'a' } } as SiteConfig)).toBeUndefined()
  })
})

describe('buildRpxConfig auth (dashboard protection)', () => {
  it('gates a protected static site (e.g. the management dashboard) behind Basic auth', () => {
    const config = buildRpxConfig(
      {
        dashboard: {
          domain: 'dashboard.acme.com',
          deploy: 'server',
          type: 'static',
          root: 'ui/dist',
          auth: { username: 'admin', password: 's3cret', realm: 'ts-cloud' },
        },
      } as Record<string, SiteConfig>,
      { proxy: rpxProxy },
    )

    const route = config.proxies.find((r) => r.to === 'dashboard.acme.com')!
    expect(route.static).toMatchObject({ dir: '/var/www/app-dashboard/current' })
    expect(route.auth).toEqual({ username: 'admin', password: 's3cret', realm: 'ts-cloud' })
    // The credentials must survive serialization into the launcher.
    expect(renderRpxLauncher(config)).toContain('"password": "s3cret"')
  })

  it('gates a protected server-app route too', () => {
    const config = buildRpxConfig(
      {
        admin: {
          domain: 'admin.acme.com',
          root: '.',
          start: 'bun run server.ts',
          port: 9000,
          auth: { password: 'pw' },
        },
      } as Record<string, SiteConfig>,
      { proxy: rpxProxy },
    )
    const route = config.proxies.find((r) => r.to === 'admin.acme.com')!
    expect(route.from).toBe('localhost:9000')
    expect(route.auth).toEqual({ username: 'admin', password: 'pw' })
  })

  it('leaves public sites without an auth field', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    expect(config.proxies.every((r) => r.auth === undefined)).toBe(true)
  })
})

describe('renderRpxLauncher', () => {
  it('emits a runnable launcher that imports startProxies', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const launcher = renderRpxLauncher(config)
    expect(launcher).toContain(`import { startProxies } from '@stacksjs/rpx'`)
    expect(launcher).toContain('startProxies(')
    expect(launcher).toContain('"to": "stacksjs.com"')
  })

  // A production TLS failure looked like "nothing happens" because the gateway
  // ran without verbose and rpx's issuance diagnostics never reached the
  // journal. ts-cloud-installed gateways default verbose ON (env can opt out).
  it('defaults verbose on, with an RPX_VERBOSE=false escape hatch', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const launcher = renderRpxLauncher(config)
    expect(launcher).toContain(`verbose: process.env.RPX_VERBOSE !== 'false'`)
  })
})

describe('buildRpxProvisionScript', () => {
  it('installs rpx, writes the launcher + unit, and starts the gateway', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const script = buildRpxProvisionScript({ proxy: rpxProxy, config }).join('\n')

    expect(script).toContain('bun add @stacksjs/rpx@latest')
    expect(script).toContain(`mkdir -p /etc/rpx /etc/rpx/sites.d /etc/rpx/certs`)
    // Registry: this app's fragment + the stable assembler launcher, both written
    // atomically (temp + rename) so a concurrent assembler read can't see a
    // half-written file.
    expect(script).toContain(`mktemp "${RPX_SITES_DIR}/app.json.XXXXXX"`)
    expect(script).toContain(`mv -f "$__tsc_tmp" ${RPX_SITES_DIR}/app.json`)
    expect(script).toContain(`mv -f "$__tsc_tmp" ${RPX_LAUNCHER_PATH}`)
    expect(script).toContain('rpx gateway assembler')
    expect(script).toContain('/opt/rpx-gateway')
    expect(script).toContain('ln -sfn /opt/rpx-gateway/node_modules /etc/rpx/node_modules')
    // rpx's optional malware scanner is not on the host, so the bundler must not look for it.
    expect(script).toContain('bun build --production --compile --external @zig-utils/anti-virus --outfile /etc/rpx/gateway.next /etc/rpx/gateway.ts')
    expect(script).toContain('ExecStart=/etc/rpx/gateway')
    expect(script).toContain('Environment=APP_ENV=production')
    expect(script).toContain('Environment=NODE_ENV=production')
    expect(script).toContain(`/etc/systemd/system/${RPX_SERVICE_NAME}`)
    expect(script).toContain('WorkingDirectory=/opt/rpx-gateway')
    expect(script).toContain('AmbientCapabilities=CAP_NET_BIND_SERVICE')
    expect(script).toContain('systemctl disable --now bun-gateway.service')
    expect(script).toContain('systemctl disable --now bun-gateway-renew.timer bun-gateway-renew.service')
    expect(script).toContain('systemctl disable --now ts-cloud-nginx.service')
    expect(script).toContain('rpx-cert-renew-*.timer')
    expect(script).toContain('[ -f "/etc/rpx/sites.d/$tenant.json" ] && continue')
    expect(script).toContain(`systemctl enable ${RPX_SERVICE_NAME}`)
    expect(script).toContain(`systemctl restart ${RPX_SERVICE_NAME}`)
  })

  it('pins the rpx version when provided', () => {
    const config = buildRpxConfig(sites, { proxy: { engine: 'rpx', version: '0.12.0' } })
    const script = buildRpxProvisionScript({ proxy: { engine: 'rpx', version: '0.12.0' }, config }).join('\n')
    expect(script).toContain('bun add @stacksjs/rpx@0.12.0')
  })

  it('preserves the live dashboard route during an app-only gateway reload', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const script = buildRpxProvisionScript({
      proxy: rpxProxy,
      config,
      preserveManagementDashboardRoutes: true,
    }).join('\n')

    expect(script).toContain(`mktemp "${RPX_SITES_DIR}/app.json.candidate.XXXXXX"`)
    expect(script).toContain('TS_CLOUD_RPX_CURRENT_FRAGMENT=/etc/rpx/sites.d/app.json')
    expect(script).toContain('current.proxies.filter(isDashboard)')
    expect(script).toContain('candidate.proxies = [...next, ...retained]')
    expect(script.indexOf('candidate.proxies = [...next, ...retained]')).toBeLessThan(
      script.indexOf(`mv -f "$__tsc_fragment_candidate" ${RPX_SITES_DIR}/app.json`),
    )
  })

  // Regression: a non-atomic `cat > sites.d/<slug>.json` truncates then streams,
  // so an overlapping deploy's assembler read can catch a half-written fragment,
  // fail to parse it, and drop that host from the routing table (→ transient
  // 404). Every file write must go temp → rename instead.
  it('writes every gateway file atomically (temp + rename), never streaming into the live path', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const lines = buildRpxProvisionScript({ proxy: rpxProxy, config })
    const script = lines.join('\n')

    // No `cat >` ever targets a real /etc/rpx path directly — only the temp var.
    const directWrites = lines.filter((l) => /^cat > (?!"\$__tsc_tmp")/.test(l.trim()))
    expect(directWrites).toEqual([])

    // The fragment + the launcher each land via an atomic rename from the temp.
    expect(script).toContain(`mv -f "$__tsc_tmp" ${RPX_SITES_DIR}/app.json`)
    expect(script).toContain(`mv -f "$__tsc_tmp" ${RPX_LAUNCHER_PATH}`)

    // The temp name is derived from the target + a mktemp suffix, so it never
    // ends in `.json` — the assembler's `*.json` filter ignores it mid-write.
    expect(script).toContain(`mktemp "${RPX_SITES_DIR}/app.json.XXXXXX"`)

    // The launcher must be renamed into place BEFORE the gateway is (re)started,
    // or the restart reads a stale/absent launcher.
    expect(script.lastIndexOf(`mv -f "$__tsc_tmp" ${RPX_LAUNCHER_PATH}`)).toBeLessThan(
      script.indexOf(`\nsystemctl restart ${RPX_SERVICE_NAME}`),
    )
  })

  // The generated assembler must announce a dropped host instead of silently
  // skipping a malformed fragment (which used to 404 a whole app quietly).
  it('generates an assembler that logs, not hides, a malformed fragment', () => {
    const assembler = renderRpxAssembler()
    expect(assembler).toContain('console.error')
    expect(assembler).toContain('SKIPPING malformed fragment')
  })

  it('generates an assembler that reports duplicate route ownership', () => {
    const assembler = renderRpxAssembler()
    expect(assembler).toContain('const owners = new Map()')
    expect(assembler).toContain('duplicate route')
    expect(assembler).toContain('first declared by')
  })

  // A production gateway must bound stalled upstreams, or rpx's per-upstream
  // connection pool leaks slots until the gateway wedges (the outage this fixes).
  it('bounds stalled upstreams with a default upstream timeout', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const script = buildRpxProvisionScript({ proxy: rpxProxy, config }).join('\n')
    expect(script).toContain('Environment=RPX_UPSTREAM_TIMEOUT=60')
    // The env must land inside the unit, before Restart= — i.e. in [Service].
    expect(script.indexOf('RPX_UPSTREAM_TIMEOUT')).toBeLessThan(script.indexOf('Restart=always'))
    // No max-conns override unless asked for.
    expect(script).not.toContain('RPX_MAX_UPSTREAM_CONNS')
  })

  it('honors a custom upstream timeout, including 0 to disable', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const t30 = buildRpxProvisionScript({ proxy: { engine: 'rpx', upstreamTimeout: 30 }, config }).join('\n')
    expect(t30).toContain('Environment=RPX_UPSTREAM_TIMEOUT=30')
    expect(t30).not.toContain('RPX_UPSTREAM_TIMEOUT=60')

    const off = buildRpxProvisionScript({ proxy: { engine: 'rpx', upstreamTimeout: 0 }, config }).join('\n')
    expect(off).toContain('Environment=RPX_UPSTREAM_TIMEOUT=0')
  })

  it('passes through a max-upstream-conns override when set', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const script = buildRpxProvisionScript({ proxy: { engine: 'rpx', maxUpstreamConns: 512 }, config }).join('\n')
    expect(script).toContain('Environment=RPX_MAX_UPSTREAM_CONNS=512')
    expect(script.indexOf('RPX_MAX_UPSTREAM_CONNS')).toBeLessThan(script.indexOf('Restart=always'))
  })

  it.each([
    { enabled: undefined, expected: '0' },
    { enabled: false, expected: '0' },
    { enabled: true, expected: '1' },
  ])('declares the owner HTTP/2 policy in the managed unit ($enabled)', ({ enabled, expected }) => {
    const proxy: ComputeProxyConfig = { engine: 'rpx', ...(enabled === undefined ? {} : { http2: enabled }) }
    const config = buildRpxConfig(sites, { proxy })
    const script = buildRpxProvisionScript({ proxy, config }).join('\n')
    // Explicit 0 on omission/false also disables a previously enabled gateway
    // on normal redeploy. The setting belongs in [Service], not a route file.
    expect(script.match(/^Environment=RPX_HTTP2=.*$/gm)).toEqual([`Environment=RPX_HTTP2=${expected}`])
    expect(script.indexOf('Environment=RPX_HTTP2=')).toBeGreaterThan(script.indexOf('[Service]'))
    expect(script.indexOf('Environment=RPX_HTTP2=')).toBeLessThan(script.indexOf('Restart=always'))
  })

  it('outranks the work it serves when the box is contended', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const script = buildRpxProvisionScript({ proxy: rpxProxy, config }).join('\n')

    // Every tenant is served through this process, so it cannot sit at the
    // default weight of 100 alongside batch work. Where it does, a saturating
    // background job slows every site on the host at once — a scheduling
    // problem that presents as a network one.
    expect(script).toContain('CPUWeight=500')
    expect(script).toContain('IOWeight=500')
  })

  it('contains gateway memory spikes inside the rpx cgroup', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const defaults = buildRpxProvisionScript({ proxy: rpxProxy, config }).join('\n')
    expect(defaults).toContain('MemoryAccounting=true')
    expect(defaults).toContain('MemoryHigh=512M')
    expect(defaults).toContain('MemoryMax=768M')
    expect(defaults).toContain('OOMPolicy=stop')

    const custom = buildRpxProvisionScript({
      proxy: { engine: 'rpx', memoryHigh: '640M', memoryMax: '896M' },
      config,
    }).join('\n')
    expect(custom).toContain('MemoryHigh=640M')
    expect(custom).toContain('MemoryMax=896M')
    // Swap is bounded too, or the gateway's ceilings would not bind.
    expect(defaults).toContain('MemorySwapMax=512M')
    const noSwap = buildRpxProvisionScript({ proxy: { engine: 'rpx', memorySwapMax: '0' }, config }).join('\n')
    expect(noSwap).toContain('MemorySwapMax=0')
  })

  // A failed `bun add` must never gut the live gateway: the install is staged
  // in a sibling dir and swapped in only on success (two atomic renames). The
  // old wipe-then-install flow left the box uninstallable on a registry hiccup,
  // so the next gateway restart (cert renewal, reboot) crashed the proxy.
  it('stages the rpx install and swaps it in only after a successful add', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const script = buildRpxProvisionScript({ proxy: rpxProxy, config }).join('\n')

    expect(script).toContain('(cd /opt/rpx-gateway.next && /usr/local/bin/bun add @stacksjs/rpx@latest)')
    expect(script).toContain('mv /opt/rpx-gateway /opt/rpx-gateway.prev')
    expect(script).toContain('mv /opt/rpx-gateway.next /opt/rpx-gateway')
    // The live install is never wiped before the add.
    expect(script).not.toContain('rm -rf /opt/rpx-gateway/node_modules')
    // The add strictly precedes the swap…
    expect(script.indexOf('bun add @stacksjs/rpx@latest')).toBeLessThan(
      script.indexOf('mv /opt/rpx-gateway /opt/rpx-gateway.prev'),
    )
    // …and stale staging dirs from an interrupted prior run are cleaned first.
    expect(script.indexOf('rm -rf /opt/rpx-gateway.next /opt/rpx-gateway.prev')).toBeLessThan(
      script.indexOf('bun add @stacksjs/rpx@latest'),
    )
  })
})

// A shared box has one gateway, and it belongs to whoever owns the machine.
// An attached tenant used to run the full provisioning script, so ITS
// `proxy.version` reinstalled and recompiled the gateway for everyone: one
// tenant pinned 0.11.45 and rolled an eight-tenant box back from 0.11.52 twice
// in one evening.
describe('buildRpxProvisionScript for an attached tenant', () => {
  const tenantScript = (proxy: ComputeProxyConfig = rpxProxy): string =>
    buildRpxProvisionScript({ proxy, config: buildRpxConfig(sites, { proxy }), slug: 'wildloop', tenant: true }).join('\n')

  it('never touches the shared rpx install, launcher, binary or unit', () => {
    const script = tenantScript({ engine: 'rpx', version: '0.11.45' })

    expect(script).not.toContain('bun add @stacksjs/rpx')
    expect(script).not.toContain('0.11.45')
    expect(script).not.toContain('--compile')
    expect(script).not.toContain(RPX_LAUNCHER_PATH)
    expect(script).not.toContain(`/etc/systemd/system/${RPX_SERVICE_NAME}`)
    expect(script).not.toContain('systemctl daemon-reload')
    expect(script).not.toContain(`mv ${'/opt/rpx-gateway'} /opt/rpx-gateway.prev`)
  })

  it.each([true, false])('cannot change the shared HTTP/2 policy ($enabled)', (http2) => {
    const script = tenantScript({ engine: 'rpx', http2 })
    expect(script).not.toContain('RPX_HTTP2')
    expect(script).not.toContain(`/etc/systemd/system/${RPX_SERVICE_NAME}`)
    expect(script).not.toContain('systemctl daemon-reload')
  })

  it('writes its own fragment and restarts the gateway so its routes go live', () => {
    const script = tenantScript()

    expect(script).toContain(`mktemp "${RPX_SITES_DIR}/wildloop.json.XXXXXX"`)
    expect(script).toContain(`mv -f "$__tsc_tmp" ${RPX_SITES_DIR}/wildloop.json`)
    expect(script).toContain(`systemctl restart ${RPX_SERVICE_NAME}`)
  })

  // The gateway is shared, and its unit frees :80/:443 before it starts, so a
  // restart is a hard second of downtime for every tenant on the box. A
  // redeploy that ships identical routes must not buy that for nothing.
  it('only restarts the shared gateway when this tenant changed its routes', () => {
    const script = tenantScript()

    expect(script).toContain(`__tsc_rpx_before="$(sha256sum ${RPX_SITES_DIR}/wildloop.json 2>/dev/null | cut -d' ' -f1 || true)"`)
    expect(script).toContain(`__tsc_rpx_after="$(sha256sum ${RPX_SITES_DIR}/wildloop.json 2>/dev/null | cut -d' ' -f1 || true)"`)
    expect(script).toContain('elif [ "$__tsc_rpx_before" = "$__tsc_rpx_after" ]; then')

    // One for a dead gateway, one for a change it cannot take live. Both sit
    // inside a guard, never on their own line.
    const restartLines = script.split('\n').filter(line => line.includes(`systemctl restart ${RPX_SERVICE_NAME}`))
    expect(restartLines).toHaveLength(2)
    expect(restartLines.every(line => line.startsWith('  '))).toBe(true)
  })

  // An unchanged fragment must never be a reason to leave a dead gateway dead.
  it('restarts anyway when the gateway is not currently serving', () => {
    const script = tenantScript()

    expect(script).toContain(`if ! systemctl is-active --quiet ${RPX_SERVICE_NAME}; then\n  systemctl restart ${RPX_SERVICE_NAME}`)
  })

  it('fails loudly when the owner has not provisioned a gateway yet', () => {
    const script = tenantScript()

    expect(script).toContain('if [ ! -x /etc/rpx/gateway ] || [ ! -d /opt/rpx-gateway/node_modules/@stacksjs/rpx ]; then')
    expect(script).toContain('deploy the owning project first')
    expect(script).toContain('exit 1')
  })

  it('still installs its own certificate renewal, without adding tlsx to the shared install', () => {
    const proxy: ComputeProxyConfig = { engine: 'rpx', onDemandTls: true, onDemandTlsEmail: 'hello@stacksjs.com' }
    const script = tenantScript(proxy)

    expect(script).toContain('rpx-cert-renew-wildloop.timer')
    expect(script).toContain('acme:issue')
    expect(script).not.toContain('bun add @stacksjs/tlsx')
  })

  it('leaves the owner path provisioning exactly as before', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const owner = buildRpxProvisionScript({ proxy: rpxProxy, config, slug: 'stacks' }).join('\n')

    expect(owner).toContain('bun add @stacksjs/rpx@latest')
    expect(owner).toContain('--compile')
    expect(owner).toContain(`/etc/systemd/system/${RPX_SERVICE_NAME}`)
  })
})

// tlsx is a separate package with its own release line. Installing it at the
// rpx version worked only while that was `latest`; a pinned rpx asked for a
// tlsx release that has never existed, and `|| true` hid the failure, leaving
// the box with no ACME client.
describe('tlsx version is independent of the rpx version', () => {
  const tlsProxy: ComputeProxyConfig = { engine: 'rpx', onDemandTls: true, version: '0.11.45' }

  it('installs tlsx@latest even when rpx is pinned', () => {
    const joined = buildCertManagementCommands({ proxy: tlsProxy, config: buildRpxConfig(sites, { proxy: tlsProxy }) }).join('\n')
    expect(joined).toContain('bun add @stacksjs/tlsx@latest')
    expect(joined).not.toContain('@stacksjs/tlsx@0.11.45')
  })

  it('honors an explicit tlsxVersion', () => {
    const proxy: ComputeProxyConfig = { ...tlsProxy, tlsxVersion: '0.13.19' }
    const joined = buildCertManagementCommands({ proxy, config: buildRpxConfig(sites, { proxy }) }).join('\n')
    expect(joined).toContain('bun add @stacksjs/tlsx@0.13.19')
  })
})

describe('buildRpxFragmentRefreshScript', () => {
  it('keeps a serving gateway up when the routes are identical', () => {
    const directory = mkdtempSync(join(tmpdir(), 'rpx-refresh-'))
    const gatewayCommand = `
systemctl() {
  case "$1" in
    is-active) test "$GATEWAY_ACTIVE" = yes ;;
    restart) printf 'restarted gateway\\n' ;;
    *) return 2 ;;
  esac
}
flock() { :; }
`
    function refresh(port: number, active = true) {
      const config = buildRpxConfig({ ...sites, main: { ...sites.main, port } }, { proxy: rpxProxy })
      const commands = buildRpxFragmentRefreshScript({ config, slug: 'my-app' }).join('\n').replaceAll(RPX_SITES_DIR, directory).replaceAll('/etc/rpx', directory)
      const outcome = Bun.spawnSync(['bash', '-c', gatewayCommand + commands], {
        env: { ...process.env, GATEWAY_ACTIVE: active ? 'yes' : 'no' },
        stderr: 'pipe',
        stdout: 'pipe',
      })
      expect(outcome.exitCode, outcome.stderr.toString()).toBe(0)
      return outcome.stdout.toString()
    }

    try {
      expect(refresh(3000)).toContain('restarted gateway')
      expect(refresh(3000)).not.toContain('restarted gateway')
      expect(refresh(3001)).toContain('restarted gateway')
      expect(refresh(3001, false)).toContain('restarted gateway')
    }
    finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('rewrites only this app fragment (atomically, root-only) and restarts the gateway', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const lines = buildRpxFragmentRefreshScript({ config, slug: 'my-app' })
    const script = lines.join('\n')

    // The fragment lands via the same atomic temp + rename the provision script
    // uses, at the same path, with the same root-only perms (it carries secrets).
    expect(script).toContain(`mktemp "${RPX_SITES_DIR}/my-app.json.XXXXXX"`)
    expect(script).toContain(`mv -f "$__tsc_tmp" ${RPX_SITES_DIR}/my-app.json`)
    expect(script).toContain(`chmod 0600 ${RPX_SITES_DIR}/my-app.json`)
    expect(script).toContain('"slug": "my-app"')
    expect(script).toContain('"to": "stacksjs.com"')
    // The restart re-runs the assembler, which re-merges every fragment.
    expect(script).toContain(`systemctl restart ${RPX_SERVICE_NAME}`)

    // A refresh — NOT a re-provision: no rpx/tlsx install, no launcher or unit
    // rewrite, no cert machinery, no enable.
    expect(script).not.toContain('bun add')
    expect(script).not.toContain(RPX_LAUNCHER_PATH)
    expect(script).not.toContain(`/etc/systemd/system/${RPX_SERVICE_NAME}`)
    expect(script).not.toContain(`systemctl enable ${RPX_SERVICE_NAME}`)
    expect(script).not.toContain('tlsx')
  })

  it('can preserve the running dashboard route on a fleet fragment refresh', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const script = buildRpxFragmentRefreshScript({
      config,
      slug: 'my-app',
      preserveManagementDashboardRoutes: true,
    }).join('\n')

    expect(script).toContain('TS_CLOUD_RPX_CURRENT_FRAGMENT=/etc/rpx/sites.d/my-app.json')
    expect(script).toContain('current.proxies.filter(isDashboard)')
    expect(script).toContain('candidate.proxies = [...next, ...retained]')
  })

  it('defaults the fragment slug to app and carries multi-upstream LB routes verbatim', () => {
    const config = buildRpxLbConfig(
      sites,
      [
        { privateIp: '10.0.0.11', publicIp: '203.0.113.11' },
        { privateIp: '10.0.0.12', publicIp: '203.0.113.12' },
      ],
      { proxy: rpxProxy, slug: 'my-app' },
    )
    const script = buildRpxFragmentRefreshScript({ config }).join('\n')

    expect(script).toContain(`mv -f "$__tsc_tmp" ${RPX_SITES_DIR}/app.json`)
    // Every app-box upstream survives the round trip — this is the content a
    // fleet LB refresh exists to deliver.
    expect(script).toContain('10.0.0.11:3000')
    expect(script).toContain('10.0.0.12:3000')
    expect(script).not.toContain('localhost:3000')
  })
})

describe('managed TLS (acmeChallengeWebroot + cert renewal)', () => {
  const tlsProxy: ComputeProxyConfig = { engine: 'rpx', onDemandTls: true, onDemandTlsEmail: 'hello@stacksjs.com' }

  it('sets acmeChallengeWebroot in the config only when onDemandTls is enabled', () => {
    expect(buildRpxConfig(sites, { proxy: tlsProxy }).acmeChallengeWebroot).toBe(DEFAULT_ACME_WEBROOT)
    expect(buildRpxConfig(sites, { proxy: rpxProxy }).acmeChallengeWebroot).toBeUndefined()
  })

  it('honors a custom acmeWebroot', () => {
    const config = buildRpxConfig(sites, { proxy: { engine: 'rpx', onDemandTls: true, acmeWebroot: '/srv/acme' } })
    expect(config.acmeChallengeWebroot).toBe('/srv/acme')
  })

  it('certDomainsForConfig returns the routable FQDNs, skipping wildcards/host:port', () => {
    const config = buildRpxConfig(
      {
        app: { domain: 'app.example.com', root: '.out', start: 'bun run x', port: 3000 },
        site: { domain: 'example.com', deploy: 'server', root: 'dist' },
        alt: { domain: 'alt.example.com', redirect: 'https://example.com' },
      },
      { proxy: tlsProxy },
    )
    const domains = certDomainsForConfig(config)
    expect(domains).toContain('app.example.com')
    expect(domains).toContain('example.com')
    expect(domains).toContain('alt.example.com')
  })

  it('emits cert issuance + renewal timer when managed TLS is on', () => {
    const config = buildRpxConfig(sites, { proxy: tlsProxy })
    const cmds = buildCertManagementCommands({ proxy: tlsProxy, config })
    const joined = cmds.join('\n')
    expect(joined).toContain('@stacksjs/tlsx')
    expect(joined).toContain('acme:issue')
    expect(joined).toContain('acme:renew')
    expect(joined).toContain('--webroot')
    expect(joined).toContain(DEFAULT_ACME_WEBROOT)
    expect(joined).toContain('while ! dns_resolves "$d"')
    // The readiness check must consult PUBLIC resolvers, because Let's Encrypt
    // validates from its own — gating on the box's resolver made a new record
    // unissuable for as long as the host provider cached the zone's previous
    // negative answer. `getent` survives only as the last-resort fallback.
    expect(joined).toContain("DNS_RESOLVERS='1.1.1.1 8.8.8.8'")
    expect(joined).toContain('for ns in $DNS_RESOLVERS')
    expect(joined).toContain('getent ahosts "$d" >/dev/null 2>&1')
    expect(joined.indexOf('for ns in $DNS_RESOLVERS')).toBeLessThan(joined.indexOf('getent ahosts "$d"'))
    expect(joined).toContain("DNS_ATTEMPTS='24'")
    expect(joined).toContain("DNS_DELAY_SECONDS='5'")
    expect(joined.indexOf('wait_for_dns "$d"')).toBeLessThan(joined.indexOf('$TLSX acme:issue'))
    expect(joined).toContain(`[ -s "$CERTS/$d.crt" ] && systemctl restart ${RPX_SERVICE_NAME}`)
    expect(joined.indexOf(`systemctl restart ${RPX_SERVICE_NAME}`)).toBeLessThan(joined.indexOf('acme:renew'))
    // Per-app renewal units (slug defaults to 'app').
    expect(joined).toContain('rpx-cert-renew-app.timer')
    expect(joined).toContain('hello@stacksjs.com')
    // The full provision script wires it in AFTER the gateway is (re)started.
    const script = buildRpxProvisionScript({ proxy: tlsProxy, config }).join('\n')
    expect(script.indexOf(`systemctl restart ${RPX_SERVICE_NAME}`)).toBeLessThan(script.indexOf('acme:renew'))
  })

  // Every restart takes every site on the box offline for a moment, so the
  // script itself is run here with stand-ins for tlsx, bun and systemctl.
  function runRenewal(setup: (certs: string) => void, tlsx: string): number {
    const dir = mkdtempSync(join(tmpdir(), 'rpx-renew-'))
    try {
      const certs = join(dir, 'certs')
      mkdirSync(certs)
      setup(certs)
      const cmds = buildCertManagementCommands({ proxy: tlsProxy, config: buildRpxConfig({ web: { domain: 'a.com', root: '.out', start: 'bun run a', port: 3000 } }, { proxy: tlsProxy }) })
      const lines = cmds.join('\n').split('\n')
      const script = lines.slice(lines.indexOf('#!/bin/sh'), lines.indexOf('TS_CLOUD_RENEW_EOF')).join('\n')
        .replace(/^CERTS=.*$/m, `CERTS='${certs}'`)
        .replace(/^TLSX=.*$/m, 'TLSX=tlsx')
        .replace(/^BUN=.*$/m, 'BUN=true')
      const log = join(dir, 'restarts')
      writeFileSync(log, '')
      const stubs = `systemctl() { echo "$@" >> '${log}'; }\nsha256sum() { cksum; }\ntlsx() {\n${tlsx}\n}\n`
      const result = Bun.spawnSync(['sh', '-c', stubs + script], { stdout: 'pipe', stderr: 'pipe' })
      expect(result.exitCode).toBe(0)
      return readFileSync(log, 'utf8').split('\n').filter(line => line === `restart ${RPX_SERVICE_NAME}`).length
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  const issue = 'if [ "$1" = acme:issue ]; then echo new > "$CERTS/$3.crt"; echo chain > "$CERTS/$3.chain.crt"; fi'

  it('restarts the gateway once for a new certificate, not twice', () => {
    // www.a.com has its certificate already, so only a.com is issued.
    expect(runRenewal(certs => writeFileSync(join(certs, 'www.a.com.crt'), 'old'), issue)).toBe(1)
  })

  it('restarts the gateway once for a renewed certificate, and not at all when nothing changed', () => {
    const existing = (certs: string) => ['a.com', 'www.a.com'].forEach(name => writeFileSync(join(certs, `${name}.crt`), 'old'))
    expect(runRenewal(existing, 'if [ "$1" = acme:renew ]; then echo renewed > "$CERTS/a.com.crt"; fi')).toBe(1)
    expect(runRenewal(existing, ':')).toBe(0)
  })

  it('puts the start limit where systemd reads it, and waits only for ports it had to clear', () => {
    const lines = buildRpxProvisionScript({ proxy: rpxProxy, config: buildRpxConfig(sites, { proxy: rpxProxy }) }).join('\n').split('\n')
    const unit = lines.slice(lines.indexOf('Description=rpx reverse-proxy gateway (managed by ts-cloud)'))
    const service = unit.indexOf('[Service]')
    expect(unit.slice(0, service)).toContain('StartLimitIntervalSec=120')
    expect(unit.slice(0, service)).toContain('StartLimitBurst=5')
    expect(unit.slice(service).join('\n')).not.toContain('StartLimit')

    const pre = /^ExecStartPre=\/bin\/sh -c '(.*)'$/.exec(unit.find(line => line.startsWith('ExecStartPre='))!)![1]
    const run = (fuser: number) => Bun.spawnSync(['sh', '-c', `fuser() { return ${fuser}; }; sleep() { echo waited; }; ${pre}`])
    expect(run(1).stdout.toString()).toBe('')
    expect(run(1).exitCode).toBe(0)
    expect(run(0).stdout.toString()).toBe('waited\n')
  })

  it('is a no-op without onDemandTls (no cert machinery in the script)', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    expect(buildCertManagementCommands({ proxy: rpxProxy, config })).toEqual([])
    expect(buildRpxProvisionScript({ proxy: rpxProxy, config }).join('\n')).not.toContain('acme:renew')
  })
})

describe('per-app gateway registry (independent deploys)', () => {
  const appA = buildRpxConfig(
    {
      web: { domain: 'a.com', root: '.out', start: 'bun run a', port: 3000 },
    },
    { proxy: { engine: 'rpx', onDemandTls: true, onDemandTlsEmail: 'a@a.com' } },
  )
  const appB = buildRpxConfig(
    {
      site: { domain: 'b.com', deploy: 'server', root: 'dist' },
    },
    { proxy: { engine: 'rpx', onDemandTls: true, onDemandTlsEmail: 'b@b.com' } },
  )

  it('writes only THIS app fragment + the assembler — not a full config launcher', () => {
    const script = buildRpxProvisionScript({
      proxy: { engine: 'rpx', onDemandTls: true },
      config: appA,
      slug: 'app-a',
    }).join('\n')
    expect(script).toContain(`mv -f "$__tsc_tmp" ${RPX_SITES_DIR}/app-a.json`)
    expect(script).toContain('"slug": "app-a"')
    expect(script).toContain('"to": "a.com"')
    // The launcher is the stable assembler, not app-a's baked-in config.
    expect(script).toContain('rpx gateway assembler')
    expect(script).not.toContain('"to": "b.com"')
    // Per-app cert renewal unit named for this slug only.
    expect(script).toContain('rpx-cert-renew-app-a.timer')
  })

  it('keeps a held tenant out of an owner suffix while allowing live siblings', () => {
    const proxy = { engine: 'rpx', onDemandTls: true } as const
    const site = (domain: string) => ({ web: { domain, port: 3000, root: '.output', start: 'bun api.ts' } })
    const owner = buildRpxConfig(site('example.com'), { proxy })
    const tenant = buildRpxConfig(site('held.example.com'), { proxy, holdPublicTls: true })
    const live = buildRpxConfig(site('live.example.com'), { proxy })
    const merged = mergeRpxFragments([owner, tenant, live])
    expect(merged.productionCerts.certsDirServerNames).toContain('held.example.com')
    const policy = merged.onDemandTls
    expect(policy?.allowedSuffixes).toEqual([])
    expect(policy?.ask?.('held.example.com')).toBe(false)
    expect(policy?.ask?.('example.com')).toBe(true)
    expect(policy?.ask?.('live.example.com')).toBe(true)
    const released = mergeRpxFragments([owner, buildRpxConfig(site('held.example.com'), { proxy }), live])
    expect(released.onDemandTls?.allowedSuffixes).toContain('held.example.com')
  })

  it('assembles real held fragments into the native rpx ask policy and restores approval on release', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpx-held-assembler-'))
    try {
      const proxy = { engine: 'rpx', onDemandTls: true } as const
      const site = (domain: string) => ({ web: { domain, port: 3000, root: '.output', start: 'bun api.ts' } })
      const script = renderRpxAssembler(dir, undefined, join(dir, 'status')).replace("import { startProxies } from '@stacksjs/rpx'", `
const startProxies = config => {
  const tls = config.onDemandTls
  const hosts = ['example.com', 'held.example.com', 'live.example.com']
  const allowed = hosts.map(host => tls.ask
    ? tls.ask(host)
    : tls.allowedSuffixes.some(suffix => host === suffix || host.endsWith('.' + suffix)))
  console.log(JSON.stringify({ allowed, certHosts: config.productionCerts.certsDirServerNames }))
}
`)
      const assembler = join(dir, 'assembler.ts')
      await Bun.write(assembler, script)
      for (const [slug, domain, held] of [['owner', 'example.com', false], ['tenant', 'held.example.com', true], ['live', 'live.example.com', false]] as const) {
        const config = buildRpxConfig(site(domain), { proxy, holdPublicTls: held })
        const json = buildRpxFragmentRefreshScript({ config, slug }).find(line => line.startsWith('{\n'))!
        await Bun.write(join(dir, `${slug}.json`), json)
      }
      const run = () => {
        const result = Bun.spawnSync([process.execPath, assembler])
        expect(result.stderr.toString()).toBe('')
        expect(result.exitCode).toBe(0)
        return JSON.parse(result.stdout.toString())
      }
      const held = run()
      expect(held.allowed).toEqual([true, false, true])
      expect(held.certHosts).toContain('held.example.com')
      const released = buildRpxConfig(site('held.example.com'), { proxy })
      const json = buildRpxFragmentRefreshScript({ config: released, slug: 'tenant' }).find(line => line.startsWith('{\n'))!
      await Bun.write(join(dir, 'tenant.json'), json)
      expect(run().allowed).toEqual([true, true, true])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses an overlapping owner on legacy gateways until the compiled binary has a valid capability proof', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpx-held-legacy-'))
    try {
      const sitesDir = join(dir, 'sites.d')
      mkdirSync(sitesDir)
      const proxy = { engine: 'rpx', onDemandTls: true } as const
      const held = buildRpxConfig({ web: { domain: 'held.example.com', port: 3000, root: '.output', start: 'bun api.ts' } }, { proxy, holdPublicTls: true })
      const lines = buildRpxFragmentRefreshScript({ config: held, slug: 'tenant' })
      const guardIndex = lines.findIndex(line => line.startsWith('if ! sha256sum'))
      const writeIndex = lines.findIndex(line => line.includes('tenant.json.XXXXXX'))
      expect(guardIndex).toBeGreaterThan(0)
      expect(guardIndex).toBeLessThan(writeIndex)
      const guard = lines.slice(guardIndex, guardIndex + 3).join('\n')
        .replaceAll('/etc/rpx', dir)
        .replace("'/usr/local/bin/bun'", JSON.stringify(process.execPath))
      const run = () => Bun.spawnSync(['bash', '-c', guard], { stdout: 'pipe', stderr: 'pipe' })
      const owner = join(sitesDir, 'owner.json')
      await Bun.write(owner, JSON.stringify({ onDemandTls: { allowedSuffixes: ['outside.example.net'] } }))
      expect(run().exitCode).toBe(0)
      await Bun.write(owner, JSON.stringify({ onDemandTls: { allowedSuffixes: ['example.com'] } }))
      const legacy = run()
      expect(legacy.exitCode).toBe(1)
      expect(legacy.stderr.toString()).toContain('Upgrade the owning gateway first')
      const binary = join(dir, 'gateway')
      const proof = join(dir, 'public-tls-hold.sha256')
      const bytes = 'compiled policy fixture'
      const digest = new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
      await Bun.write(binary, bytes)
      await Bun.write(proof, `${digest}  ${binary}\n`)
      expect(run().exitCode).toBe(0)
      await Bun.write(binary, 'legacy binary')
      expect(run().exitCode).toBe(1)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('mergeRpxFragments composes two apps without dropping either app routes', () => {
    const merged = mergeRpxFragments([appA, appB])
    const hosts = merged.proxies.map((p) => p.to)
    expect(hosts).toContain('a.com')
    expect(hosts).toContain('b.com')
    expect(merged.onDemandTls?.allowedSuffixes).toContain('a.com')
    expect(merged.onDemandTls?.allowedSuffixes).toContain('b.com')
    expect(merged.productionCerts.certsDirServerNames).toContain('a.com')
    expect(merged.productionCerts.certsDirServerNames).toContain('b.com')
  })

  it('mergeRpxFragments dedupes routes by id (first writer wins)', () => {
    const dupe = buildRpxConfig(
      { web: { domain: 'a.com', root: '.out', start: 'bun run a2', port: 3000 } },
      { proxy: { engine: 'rpx' } },
    )
    const merged = mergeRpxFragments([appA, dupe])
    expect(merged.proxies.filter((p) => p.to === 'a.com')).toHaveLength(1)
  })

  it('renderRpxAssembler reads the sites dir and starts the merged config', () => {
    const asm = renderRpxAssembler()
    expect(asm).toContain('readdirSync')
    expect(asm).toContain(RPX_SITES_DIR)
    expect(asm).toContain('startProxies(config)')
    expect(asm).toContain('certsDirServerNames')
    // Resilient: a malformed fragment is skipped (not fatal), but the skip is
    // logged loud rather than swallowed silently.
    expect(asm).toContain('continue')
    expect(asm).toContain('SKIPPING malformed fragment')
  })

  // The assembler is the /etc/rpx/gateway.ts every ts-cloud box runs. Without
  // verbose, rpx's tlsx on-demand issuance diagnostics (refused/failed/adopted)
  // never reach the systemd journal — a production TLS failure looked like
  // "nothing happens". Default verbose ON, with an env escape hatch.
  it('renderRpxAssembler defaults verbose on, with an RPX_VERBOSE=false escape hatch', () => {
    const asm = renderRpxAssembler()
    expect(asm).toContain(`verbose: process.env.RPX_VERBOSE !== 'false'`)
    // The verbose flag lands inside the config passed to startProxies.
    expect(asm.indexOf('verbose:')).toBeLessThan(asm.indexOf('startProxies(config)'))
  })

  it('the provisioned gateway launcher (/etc/rpx/gateway.ts) carries the verbose default', () => {
    const config = buildRpxConfig(sites, { proxy: rpxProxy })
    const script = buildRpxProvisionScript({ proxy: rpxProxy, config }).join('\n')
    expect(script).toContain(`verbose: process.env.RPX_VERBOSE !== 'false'`)
    // Written as part of the launcher heredoc, before the unit starts it.
    expect(script.indexOf(`verbose: process.env.RPX_VERBOSE !== 'false'`)).toBeLessThan(
      script.indexOf(`\nsystemctl restart ${RPX_SERVICE_NAME}`),
    )
  })
})

describe('buildRpxLbConfig is on the package public export barrel', () => {
  it('is importable from ../../src/drivers (not just the source module directly)', async () => {
    // Regression: buildRpxLbConfig/RpxLbAppBox were added to rpx-gateway.ts
    // but never added to packages/ts-cloud/src/drivers/index.ts's re-export
    // list, so `import { buildRpxLbConfig } from '@stacksjs/ts-cloud/drivers'`
    // (the intended consumer-facing path — see driver.ts's own import) failed
    // at runtime despite typechecking fine against the internal source path
    // every other test in this file uses. Caught during live e2e verification
    // when a standalone script importing from the public barrel got
    // `buildRpxLbConfig is not a function`.
    const barrel = await import('../../src/drivers/index')
    expect(typeof barrel.buildRpxLbConfig).toBe('function')
    expect(typeof barrel.buildRpxFragmentRefreshScript).toBe('function')
  })

  describe('usesRpxProxy', () => {
    it('is true when the proxy engine is rpx even without an explicit webServer', () => {
      // Regression: setting `proxy.engine: 'rpx'` alone provisions the gateway,
      // so the deploy must NOT also stand up nginx + certbot (races :80). Before
      // this helper, only `webServer: 'rpx'` skipped nginx, so a proxy-only
      // config hit "bind() to 0.0.0.0:80 failed (Address already in use)".
      expect(usesRpxProxy({ proxy: { engine: 'rpx' } })).toBe(true)
    })

    it('is true when webServer is rpx', () => {
      expect(usesRpxProxy({ webServer: 'rpx' })).toBe(true)
    })

    it('is false for nginx / unset / undefined', () => {
      expect(usesRpxProxy({ webServer: 'nginx' })).toBe(false)
      expect(usesRpxProxy({})).toBe(false)
      expect(usesRpxProxy(undefined)).toBe(false)
    })
  })
})

describe('proxy-only sites', () => {
  it('routes the domain to the declared upstream without shipping anything', () => {
    const config = buildRpxConfig(
      { registry: { domain: 'registry.pantry.dev', proxyTo: 'localhost:3001' } },
      { proxy: rpxProxy, slug: 'pantry' },
    )

    const route = config.proxies.find((r) => r.to === 'registry.pantry.dev')!
    expect(route.from).toBe('localhost:3001')
    expect(route.static).toBeUndefined()
    expect(route.redirect).toBeUndefined()
  })

  it('puts the host in the TLS set, which is the whole point of the kind', () => {
    // A proxy site exists so a service ts-cloud never deploys still gets
    // certsDirServerNames + allowedSuffixes, and therefore the project's
    // rpx-cert-renew units. Without this it would sit on the box's fallback cert.
    const config = buildRpxConfig(
      { registry: { domain: 'registry.pantry.dev', proxyTo: 'localhost:3001' } },
      { proxy: { engine: 'rpx', onDemandTls: true }, slug: 'pantry' },
    )

    expect(config.productionCerts?.certsDirServerNames).toContain('registry.pantry.dev')
    expect(config.onDemandTls?.allowedSuffixes).toContain('registry.pantry.dev')
  })

  it('load-balances across several upstreams', () => {
    const config = buildRpxConfig(
      { api: { domain: 'api.example.com', proxyTo: ['10.0.0.1:8080', '10.0.0.2:8080'] } },
      { proxy: { engine: 'rpx', loadBalancer: { strategy: 'round-robin' } }, slug: 'app' },
    )

    const route = config.proxies.find((r) => r.to === 'api.example.com')!
    expect(route.from).toEqual(['10.0.0.1:8080', '10.0.0.2:8080'])
    expect(route.loadBalancer).toMatchObject({ strategy: 'round-robin' })
  })

  it('does not take the upstream from `port`, which belongs to sites ts-cloud runs', () => {
    // `port` on a proxy site is ignored (and warned about) — the upstream is
    // given verbatim because the service is not ts-cloud's to address.
    const config = buildRpxConfig(
      { registry: { domain: 'r.example.com', proxyTo: 'localhost:3001', port: 9999 } },
      { proxy: rpxProxy, slug: 'app' },
    )
    expect(config.proxies.find((r) => r.to === 'r.example.com')!.from).toBe('localhost:3001')
  })

  it('emits no route when the upstream is blank', () => {
    const config = buildRpxConfig({ broken: { domain: 'b.example.com', proxyTo: '   ' } }, { proxy: rpxProxy })
    expect(config.proxies.find((r) => r.to === 'b.example.com')).toBeUndefined()
  })
})

describe('gatewayHostnames', () => {
  // The set DNS publishes and the set the gateway routes must be the same set.
  // When they drift, a name resolves with no route and no cert of its own, and
  // rpx answers it with the fallback certificate — on a shared box, another
  // tenant's. This locks the two together.
  const cases: Array<[string, Record<string, SiteConfig>]> = [
    ['apex plus autoWww', {
      main: { root: '.', domain: 'example.com', port: 3000, start: 'bun run start' },
    }],
    ['subdomain site with an explicit www', {
      main: { root: '.', domain: 'ps1.stacksjs.com', port: 3170, start: 'bun run start' },
      wwwMain: { domain: 'www.ps1.stacksjs.com', redirect: 'https://ps1.stacksjs.com' },
    }],
    ['redirect-only alias', {
      main: { root: '.', domain: 'trifitla.stacksjs.com', port: 3140, start: 'bun run start' },
      alias: { domain: 'trifit.stacksjs.com', redirect: 'https://trifitla.stacksjs.com' },
    }],
    ['loopback site contributes nothing', {
      main: { root: '.', domain: 'example.com', port: 3000, start: 'bun run start' },
      api: { root: '.', port: 3008, start: 'bun run api' },
    }],
  ]

  for (const [name, sites] of cases) {
    it(`matches the routed domains: ${name}`, () => {
      const config = buildRpxConfig(sites, { proxy: rpxProxy })
      expect(gatewayHostnames(sites).sort()).toEqual(certDomainsForConfig(config).sort())
    })
  }

  it('keeps an explicitly declared www host instead of collapsing it to the apex', () => {
    const sites: Record<string, SiteConfig> = {
      main: { root: '.', domain: 'ps1.stacksjs.com', port: 3170, start: 'bun run start' },
      wwwMain: { domain: 'www.ps1.stacksjs.com', redirect: 'https://ps1.stacksjs.com' },
    }
    expect(gatewayHostnames(sites).sort()).toEqual(['ps1.stacksjs.com', 'www.ps1.stacksjs.com'])
  })

  it('does not invent a www host for a subdomain site', () => {
    const sites: Record<string, SiteConfig> = {
      main: { root: '.', domain: 'campushq.stacksjs.com', port: 3160, start: 'bun run start' },
    }
    expect(gatewayHostnames(sites)).toEqual(['campushq.stacksjs.com'])
  })

  it('honours autoWww: false', () => {
    const sites: Record<string, SiteConfig> = {
      main: { root: '.', domain: 'example.com', port: 3000, start: 'bun run start' },
    }
    expect(gatewayHostnames(sites, { autoWww: false })).toEqual(['example.com'])
  })
})

describe('site aliases', () => {
  const tlsProxy: ComputeProxyConfig = { engine: 'rpx', onDemandTls: true, onDemandTlsEmail: 'hello@hq.training' }
  const aliased: Record<string, SiteConfig> = {
    main: { domain: 'hq.training', aliases: ['*.hq.training', 'app.hq.training'], root: '.', start: 'bun serve.js', port: 3032 },
  }
  const config = buildRpxConfig(aliased, { proxy: tlsProxy, slug: 'training' })

  it('routes every alias to the site, like its domain', () => {
    const hosts = config.proxies.filter(route => route.from === 'localhost:3032').map(route => route.to).sort()
    expect(hosts).toEqual(['*.hq.training', 'app.hq.training', 'hq.training'])
    expect(config.proxies.find(route => route.to === '*.hq.training')!.id).toBe(deriveRouteId('*.hq.training'))
  })

  it('gives a literal alias an http-01 certificate and on-demand cover', () => {
    expect(certDomainsForConfig(config)).toContain('app.hq.training')
    expect(config.onDemandTls!.allowedSuffixes).toContain('app.hq.training')
  })

  it('keeps a wildcard out of http-01 and on-demand, and certifies it over dns-01', () => {
    expect(certDomainsForConfig(config)).not.toContain('*.hq.training')
    expect(config.onDemandTls!.allowedSuffixes).not.toContain('*.hq.training')
    expect(config.productionCerts.certsDirServerNames).toContain('*.hq.training')
    expect(config.wildcardCerts).toEqual([{ domain: '*.hq.training', dnsEnvFile: '/var/www/training-main/shared/.env' }])
  })

  it('writes the wildcard into the renewal script, quoted, with keys read for tlsx alone', () => {
    const script = buildCertManagementCommands({ config, proxy: tlsProxy, slug: 'training' }).join('\n')
    expect(script).toContain(`wildcard 'hq.training' '/var/www/training-main/shared/.env'`)
    expect(script).toContain('--method dns-01 --dns-provider porkbun')
    expect(script).toContain('"$CERTS/_wildcard.$apex.crt"')
    // Never `. "$envfile"`: only the two keys are read from it.
    expect(script).not.toMatch(/^\s*\.\s+"?\$envfile/m)
  })

  it('reads the DNS keys from a root-only file outside the site, before the site env', () => {
    expect(wildcardDnsCredentialsPath('training')).toBe('/etc/ts-cloud/dns-credentials/training.env')
    const script = buildCertManagementCommands({ config, proxy: tlsProxy, slug: 'training' }).join('\n')
    expect(script).toContain(`DNS_CREDENTIALS='/etc/ts-cloud/dns-credentials/training.env'`)
    const own = script.indexOf('dns_env "$DNS_CREDENTIALS" PORKBUN_API_KEY')
    const fallback = script.indexOf('dns_env "$envfile" PORKBUN_API_KEY')
    expect(own).toBeGreaterThan(-1)
    expect(fallback).toBeGreaterThan(own)
  })

  it('writes the DNS keys the deploy holds to that file, owner-only, and nowhere else', () => {
    const dnsCredentials = { porkbunApiKey: 'pk1_test-key', porkbunSecretKey: 'sk1_test-secret' }
    const commands = buildCertManagementCommands({ config, proxy: tlsProxy, slug: 'training', dnsCredentials })
    const script = commands.join('\n')
    const file = '/etc/ts-cloud/dns-credentials/training.env'
    expect(script).toContain(`install -d -m 0700 ${WILDCARD_DNS_CREDENTIALS_DIR}`)
    expect(script).toContain('PORKBUN_API_KEY=pk1_test-key\nPORKBUN_SECRET_KEY=sk1_test-secret')
    expect(script).toContain(`chmod 0600 ${file}`)
    // Each value appears once: in the credentials file, never in the renewal
    // script (0755 under /etc/rpx) or a unit file.
    expect(script.split('pk1_test-key').length).toBe(2)
    expect(script.split('sk1_test-secret').length).toBe(2)
    // In place before the first renewal run needs it.
    expect(script.indexOf(`chmod 0600 ${file}`)).toBeLessThan(script.lastIndexOf('/etc/rpx/renew-certs-training.sh || true'))
    expect(Bun.spawnSync(['bash', '-n'], { stdin: Buffer.from(script) }).exitCode).toBe(0)
  })

  it('leaves the file on the box alone when the deploy holds no DNS keys', () => {
    const script = buildCertManagementCommands({ config, proxy: tlsProxy, slug: 'training' }).join('\n')
    expect(script).not.toContain('TS_CLOUD_DNS_CREDENTIALS_EOF')
    expect(script).not.toContain('rm -f /etc/ts-cloud/dns-credentials/training.env')
  })

  it('removes the file once the project has no wildcard left', () => {
    const plain = buildRpxConfig({ main: { domain: 'hq.training', root: '.', start: 'bun serve.js', port: 3032 } }, { proxy: tlsProxy, slug: 'training' })
    const dnsCredentials = { porkbunApiKey: 'pk1_test-key', porkbunSecretKey: 'sk1_test-secret' }
    const script = buildCertManagementCommands({ config: plain, proxy: tlsProxy, slug: 'training', dnsCredentials }).join('\n')
    expect(script).toContain('rm -f /etc/ts-cloud/dns-credentials/training.env')
    expect(script).not.toContain('pk1_test-key')
  })

  it('resolves the deploy\'s DNS keys from its environment, refusing values a file line cannot hold', () => {
    expect(resolveWildcardDnsCredentials({ PORKBUN_API_KEY: ' pk1 ', PORKBUN_SECRET_KEY: 'sk1' })).toEqual({ porkbunApiKey: 'pk1', porkbunSecretKey: 'sk1' })
    expect(resolveWildcardDnsCredentials({ PORKBUN_API_KEY: 'pk1', PORKBUN_SECRET_API_KEY: 'sk1' })).toEqual({ porkbunApiKey: 'pk1', porkbunSecretKey: 'sk1' })
    expect(resolveWildcardDnsCredentials({ PORKBUN_API_KEY: 'pk1' })).toBeUndefined()
    expect(resolveWildcardDnsCredentials({ PORKBUN_API_KEY: 'pk1\nINJECTED=1', PORKBUN_SECRET_KEY: 'sk1' })).toBeUndefined()
    expect(resolveWildcardDnsCredentials({})).toBeUndefined()
  })

  describe('a zone on Cloudflare', () => {
    const both = { PORKBUN_API_KEY: 'pk1', PORKBUN_SECRET_KEY: 'sk1', CLOUDFLARE_API_TOKEN: ' cf-token ' }
    const onCloudflare = buildRpxConfig(aliased, { proxy: tlsProxy, slug: 'training', dnsProvider: 'cloudflare' })

    it('takes the declared provider\'s keys and never the registrar\'s', () => {
      expect(resolveWildcardDnsCredentials(both, 'cloudflare')).toEqual({ cloudflareApiToken: 'cf-token' })
      expect(resolveWildcardDnsCredentials({ ...both, CLOUDFLARE_ZONE_ID: 'zone1' }, 'cloudflare')).toEqual({ cloudflareApiToken: 'cf-token', cloudflareZoneId: 'zone1' })
      expect(resolveWildcardDnsCredentials({ PORKBUN_API_KEY: 'pk1', PORKBUN_SECRET_KEY: 'sk1' }, 'cloudflare')).toBeUndefined()
      expect(resolveWildcardDnsCredentials({ CLOUDFLARE_API_TOKEN: 'cf-token' }, 'porkbun')).toBeUndefined()
      expect(resolveWildcardDnsCredentials({ CLOUDFLARE_API_TOKEN: 'cf\nINJECTED=1' }, 'cloudflare')).toBeUndefined()
    })

    it('without a declared provider keeps Porkbun first, then Cloudflare', () => {
      expect(resolveWildcardDnsCredentials(both)).toEqual({ porkbunApiKey: 'pk1', porkbunSecretKey: 'sk1' })
      expect(resolveWildcardDnsCredentials({ CLOUDFLARE_API_TOKEN: 'cf-token' })).toEqual({ cloudflareApiToken: 'cf-token' })
    })

    it('names the provider in the renewal script and writes only its token to the root-only file', () => {
      const script = buildCertManagementCommands({ config: onCloudflare, proxy: tlsProxy, slug: 'training', dnsCredentials: { cloudflareApiToken: 'cf-token' } }).join('\n')
      expect(script).toContain(`wildcard 'hq.training' '/var/www/training-main/shared/.env' 'cloudflare'`)
      expect(script).toContain('\nCLOUDFLARE_API_TOKEN=cf-token\n')
      expect(script.split('cf-token').length).toBe(2)
      expect(Bun.spawnSync(['bash', '-n'], { stdin: Buffer.from(script) }).exitCode).toBe(0)
    })

    it('declares no provider for one the renewal unit cannot write to', () => {
      const config = buildRpxConfig(aliased, { proxy: tlsProxy, slug: 'training', dnsProvider: 'route53' })
      expect(config.wildcardCerts?.[0]).not.toHaveProperty('dnsProvider')
    })
  })

  describe('the renewal script, run', () => {
    // The wildcard lines under sh with a stand-in tlsx that prints the keys it
    // was handed: which file wins is behaviour, not a string in the script.
    function renew(files: { credentials?: string, siteEnv?: string, dnsProvider?: 'porkbun' | 'cloudflare', issued?: boolean }): string {
      const dir = mkdtempSync(join(tmpdir(), 'ts-cloud-wildcard-'))
      try {
        const credentialsFile = join(dir, 'dns-credentials.env')
        const siteEnvFile = join(dir, 'site.env')
        if (files.credentials !== undefined) writeFileSync(credentialsFile, files.credentials)
        if (files.siteEnv !== undefined) writeFileSync(siteEnvFile, files.siteEnv)
        const stub = join(dir, 'tlsx.sh')
        writeFileSync(stub, files.dnsProvider === 'cloudflare' || files.credentials?.includes('CLOUDFLARE')
          ? 'echo "tlsx $1 $(echo "$*" | grep -o -- "--dns-provider [a-z]*") token=$CLOUDFLARE_API_TOKEN zone=$CLOUDFLARE_ZONE_ID porkbun=${PORKBUN_API_KEY-unset}"\n'
          : 'echo "tlsx key=$PORKBUN_API_KEY secret=$PORKBUN_SECRET_KEY"\n')
        if (files.issued) writeFileSync(join(dir, '_wildcard.hq.training.crt'), 'pem')
        const script = [
          'set -u',
          `CERTS='${dir}'`,
          `EMAIL='hello@hq.training'`,
          `TLSX='sh ${stub}'`,
          ...wildcardCertLines([{ domain: '*.hq.training', dnsProvider: files.dnsProvider, dnsEnvFile: siteEnvFile }], credentialsFile),
        ].join('\n')
        const env = { PATH: process.env.PATH }
        const result = Bun.spawnSync(['sh'], { stdin: Buffer.from(script), env })
        expect(result.exitCode).toBe(0)
        return result.stdout.toString().trim()
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }

    it('renews with the root-only file when the site env holds no keys', () => {
      expect(renew({ credentials: 'PORKBUN_API_KEY=pk-root\nPORKBUN_SECRET_KEY=sk-root\n', siteEnv: 'APP_NAME=Training\n' }))
        .toBe('tlsx key=pk-root secret=sk-root')
      expect(renew({ credentials: 'PORKBUN_API_KEY=pk-root\nPORKBUN_SECRET_KEY=sk-root\n' }))
        .toBe('tlsx key=pk-root secret=sk-root')
    })

    it('prefers the root-only file over keys an older deploy left in the site env', () => {
      expect(renew({
        credentials: 'PORKBUN_API_KEY=pk-root\nPORKBUN_SECRET_KEY=sk-root\n',
        siteEnv: 'PORKBUN_API_KEY=pk-site\nPORKBUN_SECRET_KEY=sk-site\n',
      })).toBe('tlsx key=pk-root secret=sk-root')
    })

    it('falls back to the site env on a box an older client deployed', () => {
      expect(renew({ siteEnv: 'PORKBUN_API_KEY="pk-site"\nPORKBUN_SECRET_KEY=\'sk-site\'\n' }))
        .toBe('tlsx key=pk-site secret=sk-site')
    })

    it('never mixes a key from one file with a secret from the other', () => {
      expect(renew({
        credentials: 'PORKBUN_API_KEY=pk-root\n',
        siteEnv: 'PORKBUN_API_KEY=pk-site\nPORKBUN_SECRET_KEY=sk-site\n',
      })).toBe('tlsx key=pk-site secret=sk-site')
    })

    it('issues and renews at Cloudflare with the token alone', () => {
      const credentials = 'CLOUDFLARE_API_TOKEN=cf-token\n'
      const siteEnv = 'PORKBUN_API_KEY=pk-site\nPORKBUN_SECRET_KEY=sk-site\n'
      expect(renew({ credentials, siteEnv, dnsProvider: 'cloudflare' }))
        .toBe('tlsx acme:issue --dns-provider cloudflare token=cf-token zone= porkbun=unset')
      expect(renew({ credentials: `${credentials}CLOUDFLARE_ZONE_ID=zone1\n`, siteEnv, dnsProvider: 'cloudflare', issued: true }))
        .toBe('tlsx acme:renew --dns-provider cloudflare token=cf-token zone=zone1 porkbun=unset')
      // No declared provider: the token the box holds says where the zone is.
      expect(renew({ credentials, siteEnv, issued: true }))
        .toBe('tlsx acme:renew --dns-provider cloudflare token=cf-token zone= porkbun=unset')
    })

    it('never falls back to the registrar when the zone is declared at Cloudflare', () => {
      const output = renew({ credentials: 'PORKBUN_API_KEY=pk\nPORKBUN_SECRET_KEY=sk\n', dnsProvider: 'cloudflare', issued: true })
      expect(output).toContain('wildcard *.hq.training skipped: no CLOUDFLARE_API_TOKEN')
      expect(output).not.toContain('tlsx ')
    })

    it('skips, without failing the unit, when neither file holds the keys', () => {
      const output = renew({ siteEnv: 'APP_NAME=Training\n' })
      expect(output).toContain('wildcard *.hq.training skipped')
      expect(output).not.toContain('tlsx key=')
    })
  })

  it('names dns-01 in the renewal unit when it renews a wildcard', () => {
    const script = buildCertManagementCommands({ config, proxy: tlsProxy, slug: 'training' }).join('\n')
    expect(script).toContain('Description=Issue/renew rpx gateway TLS certs for training (tlsx http-01 + dns-01 wildcard)')
    expect(script).toContain('certs via tlsx http-01 + dns-01 wildcard.')
    expect(script).not.toContain('(tlsx http-01)')
  })

  it('never hands rpx the wildcard bookkeeping', () => {
    const fragment = buildRpxProvisionScript({ config, proxy: tlsProxy, slug: 'training', tenant: true }).join('\n')
    expect(fragment).not.toContain('wildcardCerts')
    expect(fragment).not.toContain('dnsEnvFile')
    expect(fragment).toContain('"to": "*.hq.training"')
  })

  it('publishes a record for every alias, the wildcard as itself', () => {
    expect(gatewayHostnames(aliased).sort()).toEqual(['*.hq.training', 'app.hq.training', 'hq.training', 'www.hq.training'])
  })

  it('changes nothing for a site without aliases', () => {
    const plain = buildRpxConfig({ main: { domain: 'hq.training', root: '.', start: 'bun serve.js', port: 3032 } }, { proxy: tlsProxy })
    expect(plain.wildcardCerts).toBeUndefined()
    const plainScript = buildCertManagementCommands({ config: plain, proxy: tlsProxy }).join('\n')
    // No wildcard renewal lines. (The coverage check shipped beside the script
    // knows the word; the renewal script itself must not use it.)
    expect(plainScript).not.toMatch(/^wildcard[ (]/m)
    expect(plainScript).not.toContain('dns-01')
    expect(plainScript).toContain('Description=Issue/renew rpx gateway TLS certs for app (tlsx http-01)')
  })
})


describe('gateway package-only upgrades', () => {
  it('requires a pinned version before constructing a remote operation', () => {
    for (const version of ['latest', '^0.11.61', '0.11.61; reboot', ''])
      expect(() => buildRpxUpgradeScript({ version })).toThrow('exact published version')
  })

  it('compiles before swapping, preserves host configuration and restores a failed start', () => {
    const commands = buildRpxUpgradeScript({ version: '0.11.61' })
    const script = commands.join('\n')
    expect(script).toContain('add @stacksjs/rpx@0.11.61')
    expect(script).toContain('build --production --compile --external @zig-utils/anti-virus --outfile')
    expect(script.indexOf('build --production --compile')).toBeLessThan(script.indexOf('mv /opt/rpx-gateway'))
    expect(script.indexOf('build --production --compile')).toBeLessThan(script.lastIndexOf('systemctl restart'))
    // It reads the routes to check them, and writes none.
    expect(script).not.toContain('sites.d/')
    expect(script).not.toContain('/etc/systemd/system')
    expect(script).not.toContain('daemon-reload')
    expect(script).not.toContain('acme:')
    expect(script).toContain('previous-install')
    expect(script).toContain('previous-gateway')
    expect(script).toContain('restored the previous runtime')
  })
})
