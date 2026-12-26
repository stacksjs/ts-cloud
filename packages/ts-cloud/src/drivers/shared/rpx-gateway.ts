/**
 * Generate the rpx reverse-proxy gateway config + provisioning from the `sites`
 * model.
 *
 * ts-cloud's per-site deploy model resolves each site to a kind
 * (see {@link import('../../deploy/site-target').resolveSiteKind}):
 *  - `server-app`    — a dynamic app running on a port (systemd service);
 *  - `server-static` — a static site shipped to `/var/www/<name>`;
 *  - `redirect`      — answered here with a Location header, nothing shipped;
 *  - `proxy`         — forwarded here to an upstream ts-cloud does not manage;
 *  - `bucket`        — object storage + CDN (not on the box; ignored here).
 *
 * The rpx gateway fronts :80/:443 on the box and routes by host **and path**:
 * several sites can share one `domain` on different `path`s (e.g.
 * `stacksjs.com/api/*` → app on :3000, `stacksjs.com/docs*` → `/var/www/docs`,
 * `stacksjs.com/` → `/var/www/public`). This module maps the sites model to the
 * rpx `proxies` array so `buddy deploy` can ship the config + wire the gateway.
 *
 * It replaces the old Caddyfile generation — pantry/stacks use rpx (their own
 * tooling), so the gateway is rpx, not Caddy.
 */
import type { CdnTrustedProxiesConfig, CloudConfig, ComputeProxyConfig, ResolvedMailService, RpxLoadBalancerConfig, SiteConfig, SiteRedirectConfig } from '@ts-cloud/core'
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { isManagementDashboardSiteName, mailWebmailSites } from '@ts-cloud/core'
import { resolveCdnTrustedProxies } from '../../cdn/trusted-proxies'
import { resolveProxyUpstreams, resolveSiteKind } from '../../deploy/site-target'
import { renderCertCoverageCheck, RPX_CERT_COVERAGE_WARN_DAYS } from './cert-coverage'
import { memorySwapMaxDirective } from './memory-swap'

/** Default directory on the box that holds real per-domain TLS certs. */
export const DEFAULT_RPX_CERTS_DIR = '/etc/rpx/certs'

/**
 * Where the LAN certificate authority lives on the box. rpx writes the CA
 * (`rpx-root-ca.crt` / `.key`) and the leaf it signs here; the CA cert is the
 * one file an operator copies off the box to trust on a laptop or a phone.
 */
export const DEFAULT_LOCAL_CA_DIR = '/etc/rpx/local-ca'

/** rpx's own filename for the CA certificate inside {@link DEFAULT_LOCAL_CA_DIR}. */
export const LOCAL_CA_ROOT_CERT_FILENAME = 'rpx-root-ca.crt'

/** Absolute path to the CA certificate a client has to trust. */
export function localCaCertPath(dir: string = DEFAULT_LOCAL_CA_DIR): string {
  return `${dir.replace(/\/+$/, '')}/${LOCAL_CA_ROOT_CERT_FILENAME}`
}

/**
 * Whether the gateway adds a `www.` redirect for `domain` on its own.
 *
 * Apex domains only, and never an mDNS name: `pi-app.local` also has two
 * labels, but nobody types `www.pi-app.local`, no LAN resolves it, and the
 * route it would create is a host the LAN certificate does not cover, so it
 * is a browser warning on a name that exists for no reason.
 */
export function hasAutoWwwVariant(domain: string): boolean {
  if (domain.toLowerCase().endsWith('.local')) return false
  return domain.split('.').length === 2
}

/**
 * Every hostname the gateway will answer for a sites config.
 *
 * This is the set DNS has to publish, and it is deliberately derived from the
 * same rules {@link buildRpxConfig} routes by, because the two drifting apart
 * produces a specific and nasty failure: a name that resolves, has no route or
 * certificate, and so is served the gateway's fallback cert — which on a shared
 * box belongs to whichever *other* tenant sorts first. A visitor gets someone
 * else's certificate and a browser warning, which is strictly worse than the
 * name not existing.
 *
 * Three rules, all mirroring the route builder:
 *  - every site's literal `domain`, including an explicitly declared
 *    `www.<sub>.<apex>` (that host gets a real route here, so it needs a real
 *    record — collapsing it to its apex is what left `www.ps1.stacksjs.com`
 *    resolving onto another tenant's cert);
 *  - plus `www.<domain>` for two-label apexes, which the gateway synthesizes
 *    itself unless `autoWww` is off;
 *  - plus every site's `aliases`, a wildcard one (`*.example.com`) as the
 *    wildcard record.
 *
 * `bucket` sites are excluded: they live on object storage + CDN, not this box.
 */
export function gatewayHostnames(
  sites: Record<string, SiteConfig | undefined>,
  options: { autoWww?: boolean } = {},
): string[] {
  const hosts = new Set<string>()

  for (const site of Object.values(sites)) {
    if (!site?.domain) continue
    if (resolveSiteKind(site) === 'bucket') continue
    hosts.add(site.domain)
  }

  // Aliases are routed exactly like the domain (see buildRpxConfigInternal),
  // so they need records exactly like it. A literal alias joins the set
  // before the www pass, because the route builder gives an apex alias its
  // own `www.` redirect and a renewed certificate for it: left out here, that
  // name was routed and certified but never published. A wildcard alias is
  // published as the wildcard record and takes no part in the www pass.
  const wildcards = new Set<string>()
  for (const site of Object.values(sites)) {
    if (!site?.domain || resolveSiteKind(site) === 'bucket') continue
    for (const alias of site.aliases ?? []) {
      const host = String(alias).trim().toLowerCase()
      if (!host || host === site.domain) continue
      if (isWildcardHost(host)) wildcards.add(host)
      else hosts.add(host)
    }
  }

  if (options.autoWww !== false) {
    for (const domain of [...hosts]) {
      if (!hasAutoWwwVariant(domain)) continue
      hosts.add(`www.${domain}`)
    }
  }

  for (const wildcard of wildcards) hosts.add(wildcard)

  return [...hosts]
}

/**
 * Public recursive resolvers used to decide whether a hostname is ready for an
 * ACME http-01 challenge.
 *
 * The question the check has to answer is "can Let's Encrypt see this record
 * yet", and LE resolves from the public internet — so the box's own resolver is
 * the wrong vantage point, and a stale negative entry there blocks issuance for
 * a record the rest of the world can already resolve. Two independent operators
 * so one being unreachable does not stall a deploy.
 */
export const PUBLIC_DNS_RESOLVERS: readonly string[] = ['1.1.1.1', '8.8.8.8']

/** Default webroot the gateway serves ACME http-01 challenges from on `:80`. */
export const DEFAULT_ACME_WEBROOT = '/var/www/acme-challenge'

/** A normalized redirect target on an {@link RpxRoute} (see rpx's `redirect`). */
export interface RpxRedirect {
  to: string
  status?: 301 | 302 | 307 | 308
  preservePath?: boolean
}

/**
 * Normalize a site's `redirect` (string shorthand or object) into the minimal
 * {@link RpxRedirect} the gateway config carries. Optional fields are omitted
 * when unset so rpx applies its own defaults (status `301`, path-preserving).
 */
export function normalizeSiteRedirect(input: string | SiteRedirectConfig): RpxRedirect {
  if (typeof input === 'string') return { to: input }
  const out: RpxRedirect = { to: input.to }
  if (input.status != null) out.status = input.status
  if (input.preservePath != null) out.preservePath = input.preservePath
  return out
}

/** A single rpx proxy route, mapped from one site. */
export interface RpxRoute {
  /** Public host this route is served under (the site's `domain`). */
  to: string
  /** Path prefix within the host this route owns (e.g. `/api`). Omitted = `/`. */
  path?: string
  /**
   * Upstream(s) for a `server-app` route: a single `host:port` for a co-located
   * (single-box) deploy, or an array of `host:port` — one per app box — when the
   * route is fronted by a dedicated load-balancer box (see
   * {@link buildRpxLbConfig}). rpx turns an array into a real load-balanced pool
   * with automatic health-check failover (see rpx's `ProxyFrom`/`UpstreamTarget`).
   */
  from?: string | string[]
  /**
   * Static serving for a `server-static` route. rpx reads `spa` and
   * `pathRewriteStyle` ONLY from the object form (`{ dir, spa, pathRewriteStyle }`);
   * a bare string disables both (rpx forces `spa: false`, `pathRewriteStyle:
   * 'directory'`). So SPA fallback + flat-URL sites MUST use the object form —
   * see `buildRpxConfig`. The string shorthand remains valid for a plain
   * directory served with the route-level `cleanUrls`.
   */
  static?: string | { dir: string; spa?: boolean; pathRewriteStyle?: 'directory' | 'flat'; maxAge?: number }
  /**
   * Redirect target for a `redirect` site — the gateway answers `to` (the host)
   * with an HTTP redirect here instead of proxying/serving. The request path +
   * query are appended unless `preservePath` is `false`.
   */
  redirect?: RpxRedirect
  /** Strip `.html` and resolve clean URLs (set for static sites). */
  cleanUrls?: boolean
  /** SPA fallback for static sites. */
  spa?: boolean
  /**
   * HTTP Basic auth gate for this route (from the site's `auth`). rpx challenges
   * every request to the route until valid credentials are supplied — this is
   * how the management dashboard (and other protected sites) stay private behind
   * rpx, the same way the nginx driver applies htpasswd.
   */
  auth?: { username: string; password: string; realm?: string }
  /**
   * Load-balancing strategy/health-check tuning for a multi-upstream `from`
   * (see {@link ComputeProxyConfig.loadBalancer}). Only meaningful when `from`
   * is an array — rpx ignores it for a single-upstream route.
   */
  loadBalancer?: RpxLoadBalancerConfig
  /**
   * CDN ranges allowed to name the visitor in a header (from
   * `proxy.cdn.trustedProxies`). It sits on the route because that is the only
   * place every assembler passes on: routes are copied whole, while a top-level
   * fragment key is dropped. An rpx without the setting ignores it.
   */
  trustedProxies?: CdnTrustedProxiesConfig
  /** Stable id used when rpx registers the route. Derived from `to`+`path`. */
  id: string
}

/**
 * Resolve a site's `auth` into the rpx route auth shape, or `undefined` when the
 * site is public. Mirrors the management-dashboard preset: auth applies only when
 * enabled (default) AND a password is present — no password is ever invented.
 */
export function resolveRouteAuth(site: SiteConfig): RpxRoute['auth'] {
  const auth = site.auth
  if (!auth || auth.enabled === false || !auth.password) return undefined
  return {
    username: auth.username || 'admin',
    password: auth.password,
    ...(auth.realm ? { realm: auth.realm } : {}),
  }
}

/**
 * The gateway's LAN certificate authority, mirroring rpx's `LocalCaConfig`
 * (see `@stacksjs/rpx`'s `types.ts`, available since 0.11.49). rpx loads or
 * creates the CA under `dir`, signs ONE leaf covering `hosts` + `ips`, and
 * registers it both per server name and as the default TLS context, so a
 * connection that sends no SNI at all (an IP-literal URL) still gets it.
 */
export interface RpxLocalCaConfig {
  /** Directory holding the CA and the leaf it signs. See {@link DEFAULT_LOCAL_CA_DIR}. */
  dir: string
  /** dNSName SANs on the leaf, e.g. `['pi-app.local']`. Never empty. */
  hosts: string[]
  /** iPAddress SANs, so the box is also reachable by address over TLS. */
  ips?: string[]
  /** Install the CA into the box's OWN system trust store (rpx runs as root here). */
  installTrust?: boolean
  /** Leaf validity in days. Omitted so rpx applies its documented default (825). */
  validityDays?: number
  /** Re-mint when fewer than this many days remain. Omitted for rpx's default (30). */
  renewBeforeDays?: number
}

/**
 * LAN settings for a gateway on a host that is not on the public internet.
 *
 * This is the ONLY input that makes {@link buildRpxConfig} emit `localCa` or
 * `https: false`, and it is passed exclusively on the ssh-provider path (see
 * {@link resolveGatewayLan}), which is what keeps every cloud driver's
 * emitted config byte-identical to what it produced before LAN TLS existed.
 */
export interface RpxLanOptions {
  /** The LAN name the gateway's certificate covers. Defaults to `<slug>.local`. */
  hostname?: string
  /** `'local-ca'` issues a LAN certificate; `'off'` serves plain HTTP. @default 'local-ca' */
  tls?: 'local-ca' | 'off'
  /**
   * The box's LAN address, when it is actually known: the ssh preflight's
   * `lanIp`, else the configured ssh host when that is an IP literal. Never
   * guessed: a wrong iPAddress SAN is worse than an absent one.
   */
  ip?: string
}

/** `lan.tls` with its default applied, or `undefined` when there is no LAN config. */
export function lanTlsMode(lan?: RpxLanOptions): 'local-ca' | 'off' | undefined {
  if (!lan) return undefined
  return lan.tls ?? 'local-ca'
}

/**
 * The LAN options for a config, or `undefined` when LAN TLS does not apply.
 *
 * The provider gate lives HERE, in one function, rather than at each call
 * site: `ssh.lan` is meaningless for a cloud box (a Hetzner host has no LAN an
 * operator can reach), and a driver that reads it anyway would start emitting
 * a `localCa` the box can never use. Callers with resolved ssh settings should
 * pass those instead; this reads `cloud.config.ts` alone, so a `TS_CLOUD_SSH_*`
 * override is not visible to it.
 */
export function resolveGatewayLan(
  config: Pick<CloudConfig, 'cloud' | 'ssh'>,
  lanIp?: string,
): RpxLanOptions | undefined {
  if (config.cloud?.provider !== 'ssh') return undefined
  const lan = config.ssh?.lan
  if (!lan) return undefined
  return {
    ...(lan.hostname ? { hostname: lan.hostname } : {}),
    tls: lan.tls ?? 'local-ca',
    ...(lanIp ? { ip: lanIp } : {}),
  }
}

/** The host profile the gateway unit should be tuned for, when one is known. */
export function resolveGatewayProfile(
  config: Pick<CloudConfig, 'cloud' | 'ssh'>,
): 'raspberry-pi' | 'generic' | undefined {
  if (config.cloud?.provider !== 'ssh') return undefined
  return config.ssh?.profile
}

/**
 * Is `domain` a name only a LAN can resolve? Either an mDNS `.local` name or a
 * bare single-label hostname. Public CAs cannot issue for either, so these are
 * exactly the names that need the box's own CA instead.
 */
export function isLanHostname(domain: string): boolean {
  const host = domain.trim().toLowerCase()
  if (!host || host.startsWith('*') || host.includes(':') || host.includes('/') || host.includes(' ')) return false
  if (isIP(host) !== 0) return false
  return host.endsWith('.local') || !host.includes('.')
}

/** One LAN hostname plus where it came from, so an overlap can name its source. */
interface LanHostSource {
  host: string
  source: string
}

/**
 * Every hostname the LAN certificate has to cover, in a stable order:
 * the LAN hostname itself, the dashboard host under it when this project
 * deploys a management dashboard, then any site domain a public CA could
 * never issue for.
 */
function collectLocalCaHosts(
  sites: Record<string, SiteConfig | undefined>,
  lan: RpxLanOptions,
  slug: string,
): LanHostSource[] {
  const out: LanHostSource[] = []
  const seen = new Set<string>()
  const add = (host: string, source: string): void => {
    const normalized = host.trim().toLowerCase()
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    out.push({ host: normalized, source })
  }

  const configured = lan.hostname?.trim()
  const lanHost = (configured || `${slug}.local`).toLowerCase()
  add(lanHost, configured ? 'ssh.lan.hostname' : `the ssh provider's default LAN name for project "${slug}"`)

  // The dashboard is served on its own host, so a LAN certificate that only
  // covers the app name leaves the control panel on a warning page, and that
  // is the one page an operator opens first on a box with no public DNS.
  const hasDashboard = Object.entries(sites).some(([name, site]) => !!site && isManagementDashboardSiteName(name))
  if (hasDashboard) add(`dashboard.${lanHost}`, 'the management dashboard site')

  for (const [name, site] of Object.entries(sites)) {
    if (!site?.domain) continue
    if (resolveSiteKind(site) === 'bucket') continue
    if (!isLanHostname(site.domain)) continue
    add(site.domain, `site "${name}"`)
  }

  return out
}

/** rpx's own suffix match for `onDemandTls.allowedSuffixes` (see its `matchesAllowedSuffix`). */
function matchesAllowedSuffix(host: string, suffixes: string[] | undefined): string | undefined {
  if (!suffixes?.length) return undefined
  return suffixes.find((entry) => {
    const suffix = (entry.startsWith('.') ? entry.slice(1) : entry).toLowerCase()
    return host === suffix || host.endsWith(`.${suffix}`)
  })
}

/**
 * Refuse a config where one host is claimed by both the LAN CA and public
 * on-demand TLS. rpx throws on this too, but only once the gateway restarts on
 * the box, by which point the deploy has already reported success and the
 * operator is reading a systemd journal. Failing here names the host AND both
 * sources, which is the difference between a fixable message and a puzzle.
 */
function assertNoLocalCaOverlap(hosts: LanHostSource[], onDemandTls: RpxGatewayConfig['onDemandTls']): void {
  if (!onDemandTls?.enabled) return
  for (const { host, source } of hosts) {
    const suffix = matchesAllowedSuffix(host, onDemandTls.allowedSuffixes)
    if (!suffix) continue
    throw new Error(
      `The LAN certificate authority and public on-demand TLS both claim "${host}". `
      + `LAN source: ${source}. Public source: the on-demand TLS allowed suffix "${suffix}", `
      + 'which is derived from the site domains. A host is either LAN-only, with a certificate '
      + "signed by the box's own CA, or public, with one issued by Let's Encrypt, never both. "
      + 'Give the LAN a name no site domain covers (ssh.lan.hostname), or take that domain out '
      + 'of the sites this deploy routes.',
    )
  }
}

/** The rpx daemon/proxy config produced from a sites model. */
export interface RpxGatewayConfig {
  /** Multi-proxy route list (host + path keyed). */
  proxies: RpxRoute[]
  /**
   * Production per-domain SNI certs: rpx serves a real PEM per server name from
   * this directory (`<domain>.crt` / `<domain>.key`).
   */
  productionCerts: { certsDir: string; certsDirServerNames?: string[] }
  /**
   * On-demand TLS (opt-in): lazily issue a real cert for an approved host the
   * first time it's needed. The site domains form the allowlist.
   */
  onDemandTls?: { enabled: true; allowedSuffixes: string[]; ask?: (host: string) => boolean; email?: string; certsDir: string; staging: boolean }
  /**
   * Directory the gateway serves ACME http-01 challenge tokens from on `:80`
   * before redirecting to HTTPS. Set when ts-cloud manages certs so the renewal
   * cron (`tlsx acme:renew --webroot`) can issue/renew without taking the gateway
   * down to free `:80`. Omitted ⇒ the `:80` server only redirects.
   */
  acmeChallengeWebroot?: string
  /**
   * `true` (the only value any public deploy produces) terminates TLS on the
   * box. `false` is the LAN opt-out (`ssh.lan.tls: 'off'`): rpx then binds the
   * HTTP port only, and nothing on `:443`.
   */
  https: boolean
  /**
   * LAN certificate authority: rpx signs one leaf for these names with a CA it
   * keeps on the box. Emitted ONLY on the ssh-provider path; see
   * {@link RpxLanOptions}.
   */
  localCa?: RpxLocalCaConfig
  /** Never touch `/etc/hosts` on a real server with real DNS. */
  hostsManagement: false
  /** Don't remove certs/hosts on exit. */
  cleanup: { hosts: false; certs: false }
  /**
   * Origin lockdown (from `proxy.cdn` when a `secret` is set): rpx rejects
   * direct hits to the CDN-fronted hosts that lack the shared-secret header.
   */
  originGuard?: { header: string; value: string; hosts: string[] }
  /**
   * Wildcard certificates the box issues and renews over dns-01, from sites'
   * wildcard `aliases`. ts-cloud's own: it feeds the renewal script and is
   * removed before anything is written for rpx ({@link rpxGatewayJson}).
   */
  wildcardCerts?: WildcardCert[]
  /** Deployment-only policy. Existing certificates remain available to rpx. */
  holdPublicTls?: true
}

/** A wildcard certificate the renewal unit keeps, and where older deploys left its DNS credentials. */
export interface WildcardCert {
  /** `*.example.com`. */
  domain: string
  /**
   * Who serves the zone, from `infrastructure.dns.provider`. Left out when the
   * project declares none this unit can write to: the renewal then uses
   * whichever provider's keys the box holds.
   */
  dnsProvider?: WildcardDnsProvider
  /**
   * The site's own env file on the box. The renewal unit reads
   * `PORKBUN_API_KEY` / `PORKBUN_SECRET_KEY` from it only when the project's
   * root-only file ({@link wildcardDnsCredentialsPath}) does not hold them:
   * the fallback that keeps a box deployed by an older client renewing.
   */
  dnsEnvFile: string
}

/**
 * Where a box keeps the DNS provider keys its wildcard renewals use: one
 * root-only file per project, outside every site's directory.
 *
 * They used to be read from the site's shared `.env`, which meant the running
 * app held credentials that can rewrite its whole DNS zone, for the sake of a
 * job that runs as root once a day. On a shared box that is one tenant's
 * process holding the keys to a zone other tenants are served from.
 */
export const WILDCARD_DNS_CREDENTIALS_DIR = '/etc/ts-cloud/dns-credentials'

/** The DNS providers tlsx can answer a dns-01 challenge at. */
export type WildcardDnsProvider = 'porkbun' | 'cloudflare'

/** The DNS provider keys a deploy hands to the box's wildcard renewal unit. */
export type WildcardDnsCredentials =
  | { porkbunApiKey: string, porkbunSecretKey: string }
  | {
    /** Needs `Zone / DNS / Edit` on the zone. */
    cloudflareApiToken: string
    /** For a token that may not look its zone up by name. */
    cloudflareZoneId?: string
  }

/** `infrastructure.dns.provider`, when it is one the renewal unit can use. */
export function wildcardDnsProvider(declared: string | undefined): WildcardDnsProvider | undefined {
  return declared === 'porkbun' || declared === 'cloudflare' ? declared : undefined
}

/** The credentials file's lines, or none when a value could not survive as one. */
function wildcardDnsCredentialLines(credentials: WildcardDnsCredentials): string[] {
  const entries = 'cloudflareApiToken' in credentials
    ? [['CLOUDFLARE_API_TOKEN', credentials.cloudflareApiToken], ['CLOUDFLARE_ZONE_ID', credentials.cloudflareZoneId]]
    : [['PORKBUN_API_KEY', credentials.porkbunApiKey], ['PORKBUN_SECRET_KEY', credentials.porkbunSecretKey]]
  const held = entries.filter((entry): entry is [string, string] => entry[1] !== undefined)
  return held.every(([, value]) => isEnvLineValue(value)) ? held.map(([key, value]) => `${key}=${value}`) : []
}

function renewalSlug(slug: string | undefined): string {
  return (slug || 'app').replace(/[^a-z0-9._-]+/gi, '-')
}

/** `/etc/ts-cloud/dns-credentials/<slug>.env`: per project, like the renewal unit that reads it. */
export function wildcardDnsCredentialsPath(slug?: string): string {
  return `${WILDCARD_DNS_CREDENTIALS_DIR}/${renewalSlug(slug)}.env`
}

/**
 * The DNS keys the deploying process holds, for {@link wildcardDnsCredentialsCommands}.
 *
 * The same variables the deploy already reconciles DNS records with. A value
 * is written as one `KEY=value` line, so one that could not survive that
 * (a line break, a quote) is no credential at all rather than a broken file.
 *
 * With a declared `provider`, only that one's keys count. A registrar's keys
 * stay in the environment after its zone has moved elsewhere, and a challenge
 * written there is written where Let's Encrypt never looks. With none
 * declared, Porkbun's are used if held, else Cloudflare's.
 */
export function resolveWildcardDnsCredentials(
  env: Record<string, string | undefined> = process.env,
  provider?: WildcardDnsProvider,
): WildcardDnsCredentials | undefined {
  if (provider !== 'cloudflare') {
    const porkbun = resolvePorkbunCredentials(env)
    if (porkbun || provider === 'porkbun') return porkbun
  }

  const cloudflareApiToken = env.CLOUDFLARE_API_TOKEN?.trim()
  const cloudflareZoneId = env.CLOUDFLARE_ZONE_ID?.trim() || undefined
  if (!cloudflareApiToken || !isEnvLineValue(cloudflareApiToken)) return undefined
  if (cloudflareZoneId && !isEnvLineValue(cloudflareZoneId)) return undefined
  return { cloudflareApiToken, ...(cloudflareZoneId ? { cloudflareZoneId } : {}) }
}

function resolvePorkbunCredentials(env: Record<string, string | undefined>): WildcardDnsCredentials | undefined {
  const porkbunApiKey = env.PORKBUN_API_KEY?.trim()
  const porkbunSecretKey = (env.PORKBUN_SECRET_KEY ?? env.PORKBUN_SECRET_API_KEY)?.trim()
  if (!porkbunApiKey || !porkbunSecretKey) return undefined
  if (!isEnvLineValue(porkbunApiKey) || !isEnvLineValue(porkbunSecretKey)) return undefined
  return { porkbunApiKey, porkbunSecretKey }
}

function isEnvLineValue(value: string): boolean {
  return /^[^\s'"\\]+$/.test(value)
}

/**
 * Commands that put a project's wildcard DNS keys where its renewal unit
 * reads them, and take them away again when it has no wildcard left.
 *
 * - Wildcards and keys: `<dir>/<slug>.env`, mode 0600 in a 0700 directory,
 *   written through a same-directory temp file so it is never world-readable
 *   and never half-written.
 * - Wildcards, no keys: nothing. A deploy from a machine without the keys
 *   must not strand a renewal a previous deploy set up.
 * - No wildcards: the file is removed. Nothing reads it any more.
 *
 * Deploy-time only. Never pass credentials to a script that becomes cloud-init
 * user data: any process on the box can read that back from the metadata
 * service. The first deploy after boot writes the file.
 */
export function wildcardDnsCredentialsCommands(
  slug: string | undefined,
  certs: WildcardCert[],
  credentials?: WildcardDnsCredentials,
): string[] {
  const path = wildcardDnsCredentialsPath(slug)
  if (certs.length === 0) return [`rm -f ${path}`]
  const lines = credentials ? wildcardDnsCredentialLines(credentials) : []
  if (lines.length === 0) return []
  return [
    'install -d -m 0755 /etc/ts-cloud',
    `install -d -m 0700 ${WILDCARD_DNS_CREDENTIALS_DIR}`,
    ...writeFileHeredoc(
      path,
      lines.join('\n'),
      'TS_CLOUD_DNS_CREDENTIALS_EOF',
      '0600',
    ),
  ]
}

/** True for `*.example.com`: one leading wildcard label over a real domain. */
export function isWildcardHost(host: string): boolean {
  const labels = host.split('.')
  return labels.length >= 3 && labels[0] === '*' && labels.slice(1).every(label => /^[a-z0-9-]+$/i.test(label))
}

/**
 * Can a request for one of these hosts be a request for the other? True for
 * the same name, and for a wildcard and a name under it, whichever side the
 * wildcard is on.
 */
function hostsOverlap(a: string, b: string): boolean {
  const [x, y] = [a, b].map(host => host.trim().toLowerCase().replace(/\.$/, ''))
  const covers = (wildcard: string, host: string): boolean => wildcard.startsWith('*.') && host.endsWith(wildcard.slice(1))
  return x === y || covers(x, y) || covers(y, x)
}

/**
 * The gateway config as rpx reads it: without the keys that are ts-cloud's
 * own bookkeeping, which rpx would at best ignore and at worst reject.
 */
export function rpxGatewayJson(config: RpxGatewayConfig, extra: Record<string, unknown> = {}): string {
  const { wildcardCerts: _wildcardCerts, holdPublicTls: _holdPublicTls, ...rest } = config
  return JSON.stringify({ ...extra, ...rest }, null, 2)
}

export interface BuildRpxConfigOptions {
  /** Keep serving existing TLS and ACME challenges without starting new public issuance. */
  holdPublicTls?: boolean
  /** Managed mail adds its webmail hosts to this same route/certificate set. */
  mail?: ResolvedMailService
  /** Proxy config from `infrastructure.compute.proxy`. */
  proxy: ComputeProxyConfig
  /** `infrastructure.dns.provider`: where wildcard certificates answer their dns-01 challenge. */
  dnsProvider?: string
  /** Directory static sites are shipped to. @default '/var/www' */
  wwwRoot?: string
  /**
   * Project slug — server-static routes are served from the slug-namespaced
   * install dir (`<wwwRoot>/<slug>-<name>/current`), matching where the deploy
   * ships them (see {@link siteInstallBase}). Omitted ⇒ `app` (single-tenant
   * back-compat). MUST be set on a shared box or static routes point at the
   * wrong directory.
   */
  slug?: string
  /**
   * LAN settings for a host with no public DNS. Passed on the ssh-provider
   * path only (see {@link resolveGatewayLan}); every other driver leaves it
   * undefined and gets exactly the config it always got.
   */
  lan?: RpxLanOptions
}

/**
 * Normalize a path prefix to a leading-slash, no-trailing-slash form, or
 * `undefined` for the host default. Mirrors rpx's `normalizePathPrefix`.
 */
export function normalizeRoutePath(path: string | undefined): string | undefined {
  if (!path || path === '/') return undefined
  let p = `/${path}`.replace(/\/+/g, '/').replace(/\/+$/, '')
  if (!p.startsWith('/')) p = `/${p}`
  return p === '' || p === '/' ? undefined : p
}

/** Derive a stable, filesystem/registry-safe id from a host (+ optional path). */
export function deriveRouteId(to: string, path?: string): string {
  const base = path ? `${to}${path}` : to
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 128)
  return cleaned.length > 0 ? cleaned : 'rpx'
}

/**
 * Resolve a `server-app` site's upstream `from` — either a single co-located
 * `localhost:<port>` (the default, single-box behavior) or, when `appBoxes` is
 * given (a load-balanced fleet), one `host:port` per app box using each box's
 * private IP (falling back to its public IP when no private IP is available).
 */
function resolveServerAppFrom(port: number, appBoxes?: RpxLbAppBox[]): string | string[] {
  if (!appBoxes || appBoxes.length === 0) return `localhost:${port}`
  return appBoxes.map((box) => `${box.privateIp ?? box.publicIp}:${port}`)
}

/**
 * Shared route-building core for {@link buildRpxConfig} and
 * {@link buildRpxLbConfig}. `appBoxes` is undefined for the single-box path
 * (unchanged behavior) or the fleet's app-box IPs for the LB path.
 */
function buildRpxConfigInternal(
  sites: Record<string, SiteConfig | undefined>,
  options: BuildRpxConfigOptions,
  appBoxes?: RpxLbAppBox[],
): RpxGatewayConfig {
  const wwwRoot = (options.wwwRoot ?? '/var/www').replace(/\/+$/, '')
  // Slug-namespaced install dir for server-static routes — must match the
  // deploy's siteInstallBase(slug, name) so the route serves the dir the
  // release was actually shipped to. Bare `<wwwRoot>/<name>` collided two
  // projects' same-named static sites on a shared box.
  const installSlug = options.slug ?? 'app'
  const certsDir = options.proxy.certsDir ?? DEFAULT_RPX_CERTS_DIR
  const loadBalancer = options.proxy.loadBalancer

  const proxies: RpxRoute[] = []
  const domains = new Set<string>()
  // Wildcard aliases: routed, given a certificate name, but never part of the
  // http-01 set or the on-demand allowlist (see SiteConfig.aliases).
  const wildcards = new Map<string, WildcardCert>()
  const dnsProvider = wildcardDnsProvider(options.dnsProvider)

  for (const [name, site] of Object.entries(sites)) {
    if (!site || !site.domain) continue
    const kind = resolveSiteKind(site)
    if (kind === 'bucket') continue

    // The site's routes are built for its domain below; each alias then gets
    // a copy of every route the site added, under its own host.
    const firstRoute = proxies.length
    const aliases = [...new Set((site.aliases ?? []).map(alias => String(alias).trim().toLowerCase()).filter(alias => alias && alias !== site.domain))]
    const addAliases = () => {
      const added = proxies.slice(firstRoute).filter(route => route.to === site.domain)
      for (const alias of aliases) {
        for (const route of added)
          proxies.push({ ...route, to: alias, id: deriveRouteId(alias, route.path) })
        if (isWildcardHost(alias)) {
          if (!wildcards.has(alias))
            wildcards.set(alias, { domain: alias, ...(dnsProvider ? { dnsProvider } : {}), dnsEnvFile: `${wwwRoot}/${installSlug}-${name}/shared/.env` })
        }
        else {
          domains.add(alias)
        }
      }
    }

    const path = normalizeRoutePath(site.path)
    const id = deriveRouteId(site.domain, path)
    const auth = resolveRouteAuth(site)

    if (kind === 'redirect') {
      // Gateway-only redirect: answer `domain` with a Location to the target.
      // `site.redirect` is guaranteed here (it's what makes the kind 'redirect').
      proxies.push({
        to: site.domain,
        path,
        redirect: normalizeSiteRedirect(site.redirect!),
        id,
        ...(auth ? { auth } : {}),
      })
      domains.add(site.domain)
      addAliases()
      continue
    }

    if (kind === 'proxy') {
      // Gateway-only proxy: forward `domain` to an upstream ts-cloud does not
      // manage. Unlike server-app the upstream is given verbatim (host:port),
      // because there is no ts-cloud-owned service whose port we could derive
      // it from — and no appBoxes rewrite, since the operator chose the target.
      const upstreams = resolveProxyUpstreams(site)
      if (upstreams.length === 0) continue
      const from = upstreams.length === 1 ? upstreams[0]! : upstreams
      proxies.push({
        to: site.domain,
        path,
        from,
        id,
        ...(auth ? { auth } : {}),
        ...(Array.isArray(from) && loadBalancer ? { loadBalancer } : {}),
      })
      // Joining `domains` is the whole reason this kind exists: it puts the host
      // into certsDirServerNames + onDemandTls.allowedSuffixes, so the project's
      // rpx-cert-renew units cover a service ts-cloud never deploys.
      domains.add(site.domain)
      addAliases()
      continue
    }

    if (kind === 'server-app') {
      // A server-app must declare the port it listens on to be routable.
      if (typeof site.port !== 'number') continue
      const from = resolveServerAppFrom(site.port, appBoxes)
      proxies.push({
        to: site.domain,
        path,
        from,
        id,
        ...(auth ? { auth } : {}),
        ...(Array.isArray(from) && loadBalancer ? { loadBalancer } : {}),
      })
    } else {
      // server-static: served from the atomic-release `current` symlink under
      // /var/www/<name> (zero-downtime swaps — see buildStaticSiteDeployScript).
      // `spa` + `pathRewriteStyle` MUST live inside the `static` object — rpx
      // ignores them at the route level and forces `spa:false` for a bare-string
      // `static`, which 404s every SPA deep link (e.g. an inspector at
      // /grid/depth) instead of falling back to index.html. cleanUrls stays at
      // the route level (rpx reads it there, as the .html-stripping redirect).
      proxies.push({
        to: site.domain,
        path,
        static: {
          dir: `${wwwRoot}/${installSlug}-${name}/current`,
          spa: site.spa ?? false,
          pathRewriteStyle: site.pathRewriteStyle ?? 'directory',
        },
        cleanUrls: site.pathRewriteStyle !== 'flat',
        ...(auth ? { auth } : {}),
        id,
      })
    }
    domains.add(site.domain)
    addAliases()
  }

  // Auto-add a `www.<domain>` -> `https://<domain>` redirect for every apex
  // domain (2 labels, e.g. `example.com`) that doesn't already have an
  // explicit `www.` route of its own. DNS reconciliation (reconcileHetznerDns)
  // already creates both the apex and `www` A records pointing at this box —
  // without a matching gateway route, `www.<domain>` resolves fine but 404s
  // at the proxy, since rpx only ever knew about the literal `site.domain`
  // string. Opt out per-deploy with `proxy.autoWww: false` (e.g. multi-tenant
  // custom domains where `www.<domain>` might belong to someone else).
  if (options.proxy.autoWww !== false) {
    for (const domain of [...domains]) {
      if (!hasAutoWwwVariant(domain)) continue
      const wwwDomain = `www.${domain}`
      if (domains.has(wwwDomain)) continue
      proxies.push({ to: wwwDomain, redirect: { to: `https://${domain}` }, id: deriveRouteId(wwwDomain) })
      domains.add(wwwDomain)
    }
  }

  // CDN in front: let its addresses name the visitor on every proxied route of a
  // fronted host. Done once all routes exist, so aliases are covered too.
  const trustedProxies = resolveCdnTrustedProxies(options.proxy.cdn)
  if (trustedProxies) {
    const fronted = options.proxy.cdn?.frontedHosts
    for (const route of proxies) {
      if (route.from !== undefined && (!fronted?.length || fronted.some(host => hostsOverlap(host, route.to))))
        route.trustedProxies = trustedProxies
    }
  }

  // Sort so routes group by domain and, within a domain, the most-specific path
  // comes first (cosmetic — rpx re-sorts longest-prefix-first at runtime).
  proxies.sort((a, b) => {
    if (a.to !== b.to) return a.to.localeCompare(b.to)
    return (b.path?.length ?? 0) - (a.path?.length ?? 0)
  })

  const config: RpxGatewayConfig = {
    proxies,
    // A wildcard is a server name too: rpx loads `_wildcard.<apex>.crt` as
    // `*.<apex>`. It stays out of the on-demand allowlist below.
    productionCerts: { certsDir, certsDirServerNames: [...domains, ...wildcards.keys()] },
    https: true,
    hostsManagement: false,
    cleanup: { hosts: false, certs: false },
    ...(wildcards.size > 0 ? { wildcardCerts: [...wildcards.values()] } : {}),
    ...(options.holdPublicTls ? { holdPublicTls: true } : {}),
  }

  if (!options.holdPublicTls && options.proxy.onDemandTls && domains.size > 0) {
    config.onDemandTls = {
      enabled: true,
      allowedSuffixes: [...domains],
      email: options.proxy.onDemandTlsEmail,
      certsDir,
      // Always explicit — see ComputeProxyConfig.onDemandTlsStaging. An absent
      // flag makes tlsx fall back to the staging directory, which issues certs
      // that every client rejects while the deploy reports success.
      staging: options.proxy.onDemandTlsStaging ?? false,
    }
  }

  // When ts-cloud manages TLS, the gateway serves ACME http-01 challenges on :80
  // so certs can be issued/renewed (by the deploy + a renewal cron) without
  // taking the gateway down to free :80. See buildRpxProvisionScript's cert step.
  if (options.proxy.onDemandTls) {
    config.acmeChallengeWebroot = options.proxy.acmeWebroot ?? DEFAULT_ACME_WEBROOT
  }

  // CDN-in-front origin lockdown: enforce the shared secret on the fronted hosts.
  //
  // `frontedHosts` defaults to every hostname the gateway answers for — the same
  // default the CDN reconcile uses. Deriving both from one rule is what keeps the
  // guarded set and the fronted set identical: a host the CDN fronts but the
  // gateway does not guard is a way around the edge, and a host the gateway
  // guards but the CDN does not front rejects all of its traffic.
  const cdn = options.proxy.cdn
  const guardedHosts = cdn?.frontedHosts?.length ? cdn.frontedHosts : [...domains]
  if (cdn?.secret && guardedHosts.length > 0) {
    config.originGuard = {
      header: cdn.secretHeader ?? 'X-Origin-Verify',
      value: cdn.secret,
      hosts: guardedHosts,
    }
  }

  // LAN mode, last so it can see the resolved `onDemandTls` set it must not
  // collide with. Only the ssh-provider path supplies `lan`, so every other
  // driver's emitted config is unchanged down to the key order: `https` keeps
  // its position in the literal above and is only reassigned here.
  //
  // WHY THIS LIVES IN THE PER-SLUG FRAGMENT, not the assembled launcher.
  // `localCa` is a gateway-wide setting, so the launcher looks like its
  // natural home, but the launcher is REWRITTEN verbatim by every
  // buildRpxProvisionScript run on the box, including a co-tenant's deploy
  // that knows nothing about this project's LAN. Baked into the launcher, the
  // CA would survive exactly until the next unrelated deploy and then quietly
  // disappear, taking the box's only certificate with it. Carried in
  // `sites.d/<slug>.json` it is owned by the project that configured it, and
  // the assembler unions every fragment's `localCa` at startup into the one
  // gateway-wide setting rpx wants. That is the same shape `onDemandTls` and
  // `originGuard` already use, for the same reason.
  if (options.lan) {
    if (lanTlsMode(options.lan) === 'off') {
      // Plain HTTP on the LAN: rpx binds the HTTP port only, no `:443` and no
      // HTTP to HTTPS redirect, even though productionCerts is still set.
      config.https = false
    }
    else {
      const lanHosts = collectLocalCaHosts(sites, options.lan, installSlug)
      assertNoLocalCaOverlap(lanHosts, config.onDemandTls)
      const lanIps = options.lan.ip && isIP(options.lan.ip) !== 0 ? [options.lan.ip] : []
      config.localCa = {
        dir: DEFAULT_LOCAL_CA_DIR,
        hosts: lanHosts.map(entry => entry.host),
        ...(lanIps.length > 0 ? { ips: lanIps } : {}),
        // The gateway runs as root, and the box itself is a client of its own
        // names: health checks, the dashboard's own API calls and any `curl`
        // an operator runs over ssh all go through this certificate.
        installTrust: true,
      }
    }
  }

  return config
}

/**
 * Map the sites model to an rpx gateway config. Each non-bucket site with a
 * `domain` becomes a route:
 *  - `server-app`    → `{ to: domain, path, from: 'localhost:<port>' }`
 *  - `server-static` → `{ to: domain, path, static: '<wwwRoot>/<name>' }`
 *
 * Routes are grouped by domain so rpx's path-based routing can serve an app +
 * several static dirs under one host. Bucket sites and sites without a `domain`
 * (or a `server-app` without a `port`) are skipped.
 *
 * This is the single-box path: every `server-app` route always resolves to
 * `localhost:<port>` — unchanged, byte-for-byte, from before load-balanced
 * fleets existed. Use {@link buildRpxLbConfig} for a dedicated LB box fronting
 * more than one app box.
 */
export function buildRpxConfig(
  sites: Record<string, SiteConfig | undefined>,
  options: BuildRpxConfigOptions,
): RpxGatewayConfig {
  return buildRpxConfigInternal({ ...sites, ...(options.mail ? mailWebmailSites(options.mail) : {}) }, options)
}

/** An app box's addresses, as known to the LB box building routes to it. */
export interface RpxLbAppBox {
  /** Private IP of the app box, reachable from the LB over the fleet's private network. Preferred. */
  privateIp?: string
  /** Public IP of the app box — used only when no private IP is available. */
  publicIp?: string
}

/**
 * Build the rpx gateway config for a **dedicated load-balancer box**: like
 * {@link buildRpxConfig}, but every `server-app` route's `from` is an array of
 * `host:port` — one per entry in `appBoxes` (private IP preferred, public IP as
 * fallback) — instead of `localhost:<port>`. rpx turns that array into a real
 * load-balanced pool with health-check failover (see rpx's `ProxyFrom`).
 *
 * `server-static`/`redirect` routes are unaffected (the LB box doesn't serve
 * static files or own redirects itself in the primary bun-fleet flow — those
 * kinds simply pass through unchanged if present in `sites`).
 */
export function buildRpxLbConfig(
  sites: Record<string, SiteConfig | undefined>,
  appBoxes: RpxLbAppBox[],
  options: BuildRpxConfigOptions,
): RpxGatewayConfig {
  return buildRpxConfigInternal({ ...sites, ...(options.mail ? mailWebmailSites(options.mail) : {}) }, options, appBoxes)
}

/**
 * Render the rpx gateway config as a self-contained launcher TS module. The
 * systemd unit runs `bun <file>`, which imports `startProxies` from the
 * managed `/opt/rpx-gateway` install and starts the gateway with the generated
 * options. We ship a runnable launcher (not a bare config) because rpx's CLI
 * resolves its own config from its install dir, not an arbitrary path.
 */
export function renderRpxLauncher(config: RpxGatewayConfig): string {
  const json = rpxGatewayJson(config)
  return `// Generated by ts-cloud — rpx reverse-proxy gateway.
// Routes are derived from the \`sites\` model on every \`buddy deploy\`.
import { startProxies } from '@stacksjs/rpx'

const config = ${json} as const

// Verbose is the hard default for ts-cloud-installed gateways (RPX_VERBOSE=false
// opts out) — without it rpx's TLS/routing diagnostics never reach the journal.
await startProxies({ verbose: process.env.RPX_VERBOSE !== 'false', ...config } as any)
`
}

/**
 * True when this compute is fronted by the rpx gateway — either explicitly
 * (`webServer: 'rpx'`) or implicitly by opting into the rpx proxy engine
 * (`proxy.engine: 'rpx'`). Setting `proxy.engine: 'rpx'` alone provisions and
 * runs the gateway on :80/:443, so the deploy MUST NOT also stand up nginx +
 * certbot for a site — that races the gateway for :80 and the certbot HTTP-01
 * challenge fails with "Address already in use". Treating either signal as
 * "rpx mode" keeps the nginx/SSL path and the gateway path from contradicting.
 */
export function usesRpxProxy(compute?: { webServer?: string; proxy?: { engine?: string } }): boolean {
  return compute?.webServer === 'rpx' || compute?.proxy?.engine === 'rpx'
}

/** Default install location for the gateway launcher + config on the box. */
export const RPX_DIR = '/etc/rpx'
export const RPX_INSTALL_DIR = '/opt/rpx-gateway'
/**
 * What rpx imports only for a route that scans uploads, and installs only as an
 * optional peer. Left to the bundler, a published rpx that names it outright
 * (0.11.67 and 0.11.68) does not compile, so no new host could get a gateway.
 */
export const RPX_OPTIONAL_EXTERNALS = '--external @zig-utils/anti-virus'
export const RPX_LAUNCHER_PATH = '/etc/rpx/gateway.ts'
export const RPX_BINARY_PATH = '/etc/rpx/gateway'
const RPX_PUBLIC_TLS_HOLD_PROOF = '/etc/rpx/public-tls-hold.sha256'
/** Both the compute driver and managed gateway understand public TLS holds. */
export const RPX_PUBLIC_TLS_HOLD_VERSION = 1
const RPX_PUBLIC_TLS_HOLD_MARKER = `// ts-cloud public TLS hold policy v${RPX_PUBLIC_TLS_HOLD_VERSION}`
export const RPX_SERVICE_NAME = 'rpx-gateway.service'
/**
 * Per-app gateway registry. Each project's deploy writes ONLY its own fragment
 * (`<slug>.json`) here; the launcher ({@link renderRpxAssembler}) merges every
 * fragment at startup. So several independent apps share one box's gateway
 * Forge-style — one app's deploy never clobbers another's routes.
 */
export const RPX_SITES_DIR = '/etc/rpx/sites.d'

/**
 * Written by the running gateway after it starts and after every reload:
 *
 *   <pid> <generation> <ready|applied|restart|failed>
 *   <reason>
 *   <sha256>  <fragment path>            one line per fragment it read
 *   rejected <sha256>  <fragment path>   one line per fragment it could not parse
 *
 * A gateway that predates live reloads never writes it, which is how a deploy
 * knows not to send SIGHUP to a process that would die from it.
 */
export const RPX_RELOAD_STATUS_PATH = '/run/rpx-gateway.status'
/** Serializes route changes, so a reload's outcome belongs to one deploy. */
const RPX_RELOAD_LOCK = '/etc/rpx/reload.lock'
/** Fingerprint of the runtime the serving gateway was started from. */
const RPX_RUNTIME_PROOF = '/etc/rpx/runtime.sha256'

// Keep the same policy in the in-process merge and the compiled gateway.
function heldPublicTlsNames(config: Pick<RpxGatewayConfig, 'holdPublicTls' | 'productionCerts'>): string[] {
  return config.holdPublicTls === true ? config.productionCerts?.certsDirServerNames ?? [] : []
}

function publicTlsPolicy(suffixes: string[], held: string[], localCaHosts: string[]) {
  if (held.length === 0) return { allowedSuffixes: suffixes }
  const allowed = suffixes.map(entry => entry.toLowerCase().replace(/^\./, ''))
  const exact = new Set(held.filter(name => !name.startsWith('*.')).map(name => name.toLowerCase()))
  const wildcards = new Set(held.filter(name => name.startsWith('*.')).map(name => name.toLowerCase().slice(2)))
  // rpx checks its allowlist before ask(). Passing both would bypass the hold.
  const ask = (input: string) => {
    const host = input.toLowerCase()
    const parent = host.slice(host.indexOf('.') + 1)
    return !exact.has(host) && !wildcards.has(parent) && allowed.some(suffix => host === suffix || host.endsWith(`.${suffix}`))
  }
  const overlap = localCaHosts.find(ask)
  if (overlap)
    throw new Error(`The LAN certificate authority and public on-demand TLS both claim "${overlap}".`)
  return { allowedSuffixes: [], ask }
}

function rpxFragmentJson(config: RpxGatewayConfig, slug: string): string {
  // Only the assembler consumes deployment metadata. Standalone rpx never sees it.
  return rpxGatewayJson(config, config.holdPublicTls ? { slug, holdPublicTls: true } : { slug })
}

/** A registry fragment: one project's gateway config, tagged with its slug. */
export type RpxFragment = RpxGatewayConfig & { slug: string }

/**
 * Merge per-app fragments into one gateway config (the runtime equivalent of
 * what {@link renderRpxAssembler} does on the box, exported for testing).
 *
 * Routes are concatenated (deduped by `id`, first writer wins); on-demand
 * suffixes and origin-guard hosts are unioned; the first non-empty email /
 * certsDir / acmeChallengeWebroot / origin-guard header+secret wins. Fragments
 * are applied in the given order (the box sorts them by filename).
 */
export function mergeRpxFragments(fragments: RpxGatewayConfig[]): RpxGatewayConfig {
  const proxies: RpxRoute[] = []
  const seen = new Set<string>()
  const suffixes = new Set<string>()
  const heldNames: string[] = []
  const guardHosts = new Set<string>()
  let email: string | undefined
  let certsDir = DEFAULT_RPX_CERTS_DIR
  let acmeChallengeWebroot: string | undefined
  let guard: { header: string; value: string } | undefined
  let anyProduction = false
  let localCa: RpxLocalCaConfig | undefined
  const localCaHosts = new Set<string>()
  const localCaIps = new Set<string>()
  // TLS stays on unless EVERY fragment asks for plain HTTP. One co-tenant
  // opting out of HTTPS must not unbind `:443` for a tenant that needs it:
  // that is a total outage for the second tenant, where the first merely keeps
  // serving over TLS it did not ask for.
  let anyTls = false

  for (const f of fragments) {
    if (f.https !== false) anyTls = true
    if (f.localCa) {
      // The CA is a property of the box, so the first fragment's directory is
      // the box's directory and later fragments contribute names to the same
      // leaf. A fragment naming a different directory still contributes its
      // hosts: a name left off the leaf gets no certificate at all, which is a
      // worse outcome than a CA living somewhere the fragment did not expect.
      localCa ??= { dir: f.localCa.dir, hosts: [] }
      for (const host of f.localCa.hosts ?? []) localCaHosts.add(host)
      for (const ip of f.localCa.ips ?? []) localCaIps.add(ip)
      if (f.localCa.installTrust) localCa.installTrust = true
      localCa.validityDays ??= f.localCa.validityDays
      localCa.renewBeforeDays ??= f.localCa.renewBeforeDays
    }
  }

  for (const f of fragments) {
    for (const p of f.proxies ?? []) {
      const key = p.id || `${p.to}${p.path ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      proxies.push(p)
    }
    for (const s of f.onDemandTls?.allowedSuffixes ?? []) suffixes.add(s)
    heldNames.push(...heldPublicTlsNames(f))
    email ??= f.onDemandTls?.email
    // One gateway means one ACME directory, so co-tenants must agree. Production
    // wins any disagreement: a production cert is valid for a tenant that only
    // wanted staging, whereas a staging cert breaks every client of a tenant
    // that wanted production. A fragment predating this field counts as
    // production, matching the documented default.
    if (f.onDemandTls && f.onDemandTls.staging !== true) anyProduction = true
    if (f.productionCerts?.certsDir) certsDir = f.productionCerts.certsDir
    acmeChallengeWebroot ??= f.acmeChallengeWebroot
    if (f.originGuard) {
      // rpx enforces ONE header/value pair for the whole gateway, so co-tenants
      // cannot each bring their own secret. Adopting the first and then adding a
      // disagreeing tenant's hosts to the guarded set would be the worst
      // possible outcome: its CDN sends secret B, the gateway demands secret A,
      // and every request to that host is rejected — a total outage for a host
      // that was working. Leaving those hosts unguarded is a weaker posture but
      // a serving one, so the conflict degrades instead of breaking.
      guard ??= { header: f.originGuard.header, value: f.originGuard.value }
      if (f.originGuard.header === guard.header && f.originGuard.value === guard.value) {
        for (const h of f.originGuard.hosts) guardHosts.add(h)
      }
    }
  }

  const merged: RpxGatewayConfig = {
    proxies,
    productionCerts: {
      certsDir,
      certsDirServerNames: [...new Set(proxies.map(proxy => proxy.to).filter(Boolean))],
    },
    https: true,
    hostsManagement: false,
    cleanup: { hosts: false, certs: false },
  }
  if (suffixes.size > 0)
    merged.onDemandTls = { enabled: true, ...publicTlsPolicy([...suffixes], heldNames, [...localCaHosts]), email, certsDir, staging: !anyProduction }
  if (acmeChallengeWebroot) merged.acmeChallengeWebroot = acmeChallengeWebroot
  if (guard) merged.originGuard = { header: guard.header, value: guard.value, hosts: [...guardHosts] }
  if (localCa) {
    localCa.hosts = [...localCaHosts]
    if (localCaIps.size > 0) localCa.ips = [...localCaIps]
    merged.localCa = localCa
  }
  if (fragments.length > 0) merged.https = anyTls
  return merged
}

/**
 * Render the stable assembler launcher. Its content is identical for every app
 * and every deploy — it reads all `<slug>.json` fragments from {@link RPX_SITES_DIR}
 * at startup, merges them (same algorithm as {@link mergeRpxFragments}), and
 * starts the gateway. A malformed fragment is skipped, not fatal. On SIGHUP it
 * reads them again and swaps the routes in place, then reports the outcome in
 * {@link RPX_RELOAD_STATUS_PATH}.
 */
export function renderRpxAssembler(
  sitesDir: string = RPX_SITES_DIR,
  defaultCertsDir: string = DEFAULT_RPX_CERTS_DIR,
  statusPath: string = RPX_RELOAD_STATUS_PATH,
): string {
  return `// Generated by ts-cloud — rpx gateway assembler.
// Merges every app's fragment in ${sitesDir} so independent deploys compose
// without clobbering each other. Each deploy writes only its own <slug>.json.
${RPX_PUBLIC_TLS_HOLD_MARKER}
import { startProxies } from '@stacksjs/rpx'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

const dir = ${JSON.stringify(sitesDir)}
const statusPath = ${JSON.stringify(statusPath)}
const heldPublicTlsNames = ${heldPublicTlsNames.toString()}
const publicTlsPolicy = ${publicTlsPolicy.toString()}
// The last version of each fragment that parsed. A reload that meets a corrupt
// one keeps that site on its previous routes instead of dropping it.
const lastGood = new Map()

function readFragments() {
  const fragments = []
  const report = []
  let files = []
  try { files = readdirSync(dir).filter(n => n.endsWith('.json')).sort() } catch {}
  for (const f of files) {
    const path = dir + '/' + f
    let digest = ''
    try {
      const text = readFileSync(path, 'utf8')
      digest = createHash('sha256').update(text).digest('hex')
      const frag = JSON.parse(text)
      lastGood.set(f, frag)
      fragments.push([f, frag])
      report.push(digest + '  ' + path)
    }
    // Fragments are written atomically (temp + rename by ts-cloud), so a parse
    // failure here means a genuinely corrupt fragment, not a mid-write read. Log
    // it LOUD: at startup its host(s) answer 404 until someone notices. We still
    // continue so one bad fragment can't take every other app down.
    catch (err) {
      report.push('rejected ' + digest + '  ' + path)
      const previous = lastGood.get(f)
      if (previous) {
        console.error('[rpx-assembler] malformed fragment ' + f + ' ignored; its host(s) keep their previous routes: ' + err)
        fragments.push([f, previous])
        continue
      }
      console.error('[rpx-assembler] SKIPPING malformed fragment ' + f + ' — its host(s) will 404 until fixed: ' + err)
      continue
    }
  }
  return { fragments, report }
}

function assemble(fragments) {
  const proxies = []
  const seen = new Set()
  const owners = new Map()
  const suffixes = new Set()
  const heldNames = []
  const guardHosts = new Set()
  let email
  let certsDir = ${JSON.stringify(defaultCertsDir)}
  let acmeChallengeWebroot
  let guard
  let anyProduction = false
  // LAN certificate authority, unioned across fragments. It is gateway-wide, but
  // it is carried per fragment because THIS file is rewritten wholesale by every
  // deploy on the box: a co-tenant's deploy would erase a CA baked in here, while
  // a fragment belongs to the project that configured it.
  let localCa
  const localCaHosts = new Set()
  const localCaIps = new Set()
  // TLS stays on unless every fragment asks for plain HTTP.
  let fragmentCount = 0
  let anyTls = false
  for (const [f, frag] of fragments) {
    fragmentCount++
    if (frag.https !== false) anyTls = true
    if (frag.localCa) {
      if (!localCa) localCa = { dir: frag.localCa.dir }
      else if (frag.localCa.dir !== localCa.dir) console.warn('[rpx-assembler] ' + f + ' asks for a local CA in ' + frag.localCa.dir + '; the box already uses ' + localCa.dir + ', so its hosts join that CA instead')
      for (const h of frag.localCa.hosts ?? []) localCaHosts.add(h)
      for (const ip of frag.localCa.ips ?? []) localCaIps.add(ip)
      if (frag.localCa.installTrust) localCa.installTrust = true
      if (localCa.validityDays === undefined) localCa.validityDays = frag.localCa.validityDays
      if (localCa.renewBeforeDays === undefined) localCa.renewBeforeDays = frag.localCa.renewBeforeDays
    }
    for (const p of frag.proxies ?? []) {
      const key = p.id || (p.to + (p.path ?? ''))
      if (seen.has(key)) {
        console.warn('[rpx-assembler] duplicate route ' + key + ' in ' + f + ' ignored; first declared by ' + owners.get(key))
        continue
      }
      seen.add(key)
      owners.set(key, f)
      proxies.push(p)
    }
    for (const s of frag.onDemandTls?.allowedSuffixes ?? []) suffixes.add(s)
    heldNames.push(...heldPublicTlsNames(frag))
    email ??= frag.onDemandTls?.email
    // One gateway, one ACME directory: production wins any disagreement between
    // co-tenants, and a fragment predating the flag counts as production. A
    // staging cert chains to an untrusted root, so defaulting the other way
    // breaks every client of every tenant that wanted a real cert.
    if (frag.onDemandTls && frag.onDemandTls.staging !== true) anyProduction = true
    if (frag.productionCerts?.certsDir) certsDir = frag.productionCerts.certsDir
    acmeChallengeWebroot ??= frag.acmeChallengeWebroot
    if (frag.originGuard) {
      // One gateway means one origin-guard secret (rpx takes a single
      // header/value). A tenant whose secret disagrees with the adopted one must
      // NOT have its hosts guarded: its CDN would send a different value, the
      // gateway would reject every request, and a working host would go dark.
      // Unguarded is weaker but serving, and the mismatch is logged.
      guard ??= { header: frag.originGuard.header, value: frag.originGuard.value }
      if (frag.originGuard.header === guard.header && frag.originGuard.value === guard.value) {
        for (const h of frag.originGuard.hosts ?? []) guardHosts.add(h)
      }
      else {
        console.warn('[rpx-assembler] origin-guard secret in ' + f + ' differs from the one already in force; its hosts stay unguarded rather than rejecting all traffic')
      }
    }
  }
  if (localCa) {
    localCa.hosts = [...localCaHosts]
    if (localCaIps.size > 0) localCa.ips = [...localCaIps]
  }
  return {
    proxies,
    productionCerts: {
      certsDir,
      // A shared host's cert directory also contains mail and retired-site PEMs.
      // Keep those files on disk for their owners, but do not turn them into live
      // OpenSSL SNI contexts when no current route can select them.
      certsDirServerNames: [...new Set(proxies.map(p => p.to).filter(Boolean))],
    },
    https: fragmentCount === 0 ? true : anyTls,
    hostsManagement: false,
    cleanup: { hosts: false, certs: false },
    // Verbose is the hard default for ts-cloud-installed gateways: without it,
    // rpx's TLS/routing diagnostics (tlsx on-demand 'refused issuance',
    // 'issuance failed', 'adopted existing on-disk cert') never reach the systemd
    // journal and a production TLS failure looks like "nothing happens". Silence
    // it by setting RPX_VERBOSE=false on the systemd unit.
    verbose: process.env.RPX_VERBOSE !== 'false',
    ...(suffixes.size > 0 ? { onDemandTls: { enabled: true, ...publicTlsPolicy([...suffixes], heldNames, [...localCaHosts]), email, certsDir, staging: !anyProduction } } : {}),
    ...(acmeChallengeWebroot ? { acmeChallengeWebroot } : {}),
    ...(guard ? { originGuard: { header: guard.header, value: guard.value, hosts: [...guardHosts] } } : {}),
    ...(localCa && localCa.hosts.length > 0 ? { localCa } : {}),
  }

}

let gateway
let starting = true
let reloading = false
let requested = false
let generation = 0

function writeStatus(state, reason, report) {
  const text = [process.pid + ' ' + generation + ' ' + state, String(reason ?? '').replace(/\\s+/g, ' '), ...report].join('\\n') + '\\n'
  try {
    writeFileSync(statusPath + '.next', text, { mode: 0o600 })
    renameSync(statusPath + '.next', statusPath)
  }
  catch (err) { console.error('[rpx-assembler] could not write ' + statusPath + ', so deploys will restart this gateway: ' + err) }
}

// Take the current fragments without closing the listener. Signals that arrive
// meanwhile collapse into one more pass, which then sees every fragment.
async function reload() {
  requested = true
  if (starting || reloading) return
  reloading = true
  while (requested) {
    requested = false
    generation++
    const { fragments, report } = readFragments()
    try {
      const result = typeof gateway?.reload === 'function'
        ? await gateway.reload(assemble(fragments))
        : { status: 'restart', reason: 'this gateway cannot change routes while running' }
      console.log('[rpx-assembler] reload ' + generation + ': ' + result.status + (result.reason ? ' (' + result.reason + ')' : ''))
      writeStatus(result.status, result.reason, report)
    }
    catch (err) {
      console.error('[rpx-assembler] reload ' + generation + ' failed; still serving the previous routes: ' + err)
      writeStatus('failed', err, report)
    }
  }
  reloading = false
}
process.on('SIGHUP', () => { void reload() })

const initial = readFragments()
const config = assemble(initial.fragments)
gateway = await startProxies(config)
starting = false
writeStatus('ready', '', initial.report)
if (requested) void reload()
`
}

/**
 * Embed a here-doc that writes `content` to `path` without the shell expanding
 * `$`/backticks (quoted heredoc delimiter).
 *
 * The write is ATOMIC: content streams into a unique temp file in the same
 * directory, then a single `mv -f` renames it into place. `rename(2)` on one
 * filesystem is atomic, so a concurrent reader — the rpx gateway assembler
 * re-reading `sites.d/<slug>.json` during an overlapping deploy — never observes
 * a truncated / half-written file. Without this, `cat > file` truncates then
 * streams, and a reader that catches that window gets a parse error; the
 * assembler's `catch { continue }` then silently drops that whole host from the
 * routing table until the next reload, producing a transient 404 for the host.
 * The temp name never ends in `.json`, so the assembler's `*.json` filter
 * ignores it even mid-write. Perms default to 0644 (mktemp creates 0600) to
 * match the previous `cat >`/umask behavior; pass `mode` for files carrying
 * credentials (route fragments hold basic-auth passwords + the origin-guard
 * shared secret — on a multi-tenant box those must stay root-only).
 */
function writeFileHeredoc(path: string, content: string, delimiter: string, mode = '0644'): string[] {
  return [
    `__tsc_tmp="$(mktemp "${path}.XXXXXX")"`,
    `cat > "$__tsc_tmp" <<'${delimiter}'`,
    content,
    delimiter,
    `mv -f "$__tsc_tmp" ${path}`,
    `chmod ${mode} ${path}`,
  ]
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/** Refuse an unmanaged systemd drop-in that silently overrides the owner's protocol policy. */
export function buildRpxHttp2PolicyCheck(enabled: boolean, bunBin = '/usr/local/bin/bun'): string {
  const check = `
const { spawnSync } = require('node:child_process');
const result = spawnSync('systemctl', ['show', '${RPX_SERVICE_NAME}', '--property=Environment', '--value'], { encoding: 'utf8' });
if (result.status !== 0) {
  console.error('ts-cloud: cannot inspect the effective rpx protocol policy; refusing to restart the gateway.');
  process.exit(1);
}
const settings = [...result.stdout.matchAll(/(?:^|\\s)"?RPX_HTTP2=([^"\\s]*)"?(?=\\s|$)/g)];
if (settings.at(-1)?.[1] !== '${enabled ? '1' : '0'}') {
  console.error('ts-cloud: a systemd drop-in overrides the declared RPX_HTTP2 policy. Inspect rpx-gateway.service drop-ins and remove the conflicting override before retrying. The gateway has not been restarted.');
  process.exit(1);
}
`
  return `${shellSingleQuote(bunBin)} -e ${shellSingleQuote(check)}`
}

/**
 * Write one project's route fragment while optionally retaining the dashboard
 * routes already active on the box.
 *
 * A narrowed application deploy intentionally does not restart the management
 * dashboard. Its local config can still contain a different dashboard port,
 * for example from a stale TS_CLOUD_UI_PORT override. Replacing the whole
 * fragment in that state points rpx at a service the deploy never started and
 * turns an otherwise healthy dashboard into a 502. Preserve the current
 * dashboard routes for those app-only reloads, while replacing every regular
 * application route from the new source model.
 */
function writeRpxFragment(
  path: string,
  content: string,
  delimiter: string,
  options: { preserveManagementDashboardRoutes?: boolean, bunBin: string },
): string[] {
  if (!options.preserveManagementDashboardRoutes)
    return writeFileHeredoc(path, content, delimiter, '0600')

  const mergeScript = `
const { readFileSync, writeFileSync } = require('node:fs')
const currentPath = process.env.TS_CLOUD_RPX_CURRENT_FRAGMENT
const candidatePath = process.env.TS_CLOUD_RPX_CANDIDATE_FRAGMENT
const isDashboard = route => /^(?:dashboard|cloud)\\./i.test(String(route?.to || ''))
const current = JSON.parse(readFileSync(currentPath, 'utf8'))
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'))
const retained = Array.isArray(current.proxies) ? current.proxies.filter(isDashboard) : []
const next = Array.isArray(candidate.proxies) ? candidate.proxies.filter(route => !isDashboard(route)) : []
candidate.proxies = [...next, ...retained]
writeFileSync(candidatePath, JSON.stringify(candidate, null, 2) + '\\n', { mode: 0o600 })
`.trim()

  return [
    `__tsc_fragment_candidate="$(mktemp "${path}.candidate.XXXXXX")"`,
    `cat > "$__tsc_fragment_candidate" <<'${delimiter}'`,
    content,
    delimiter,
    'chmod 0600 "$__tsc_fragment_candidate"',
    `if [ -f ${path} ]; then TS_CLOUD_RPX_CURRENT_FRAGMENT=${path} TS_CLOUD_RPX_CANDIDATE_FRAGMENT="$__tsc_fragment_candidate" ${options.bunBin} -e ${shellSingleQuote(mergeScript)}; fi`,
    `mv -f "$__tsc_fragment_candidate" ${path}`,
    `chmod 0600 ${path}`,
  ]
}

function writePublicTlsHoldProof(): string[] {
  return [
    `__rpx_hold_proof=$(mktemp ${RPX_PUBLIC_TLS_HOLD_PROOF}.XXXXXX)`,
    `sha256sum ${RPX_BINARY_PATH} > "$__rpx_hold_proof"`,
    `mv -f "$__rpx_hold_proof" ${RPX_PUBLIC_TLS_HOLD_PROOF}`,
  ]
}

/** A held name can rely on the old assembler only when no other suffix can approve it. */
function guardLegacyPublicTlsHold(config: RpxGatewayConfig, slug: string, bunBin: string): string[] {
  const held = heldPublicTlsNames(config)
  if (held.length === 0) return []
  const script = `
const { readdirSync, readFileSync } = require('node:fs')
const dir = ${JSON.stringify(RPX_SITES_DIR)}
const held = ${JSON.stringify(held)}
const matchesAllowedSuffix = ${matchesAllowedSuffix.toString()}
for (const file of readdirSync(dir)) {
  if (!file.endsWith('.json') || file === ${JSON.stringify(slug + '.json')}) continue
  const json = readFileSync(dir + '/' + file, 'utf8')
  let fragment
  try { fragment = JSON.parse(json) } catch { continue }
  for (const entry of fragment.onDemandTls?.allowedSuffixes ?? []) {
    const suffix = entry.toLowerCase().replace(/^\\./, '')
    const overlap = held.some(pattern => {
      const name = pattern.toLowerCase()
      if (!name.startsWith('*.')) return Boolean(matchesAllowedSuffix(name, [suffix]))
      const parent = name.slice(2)
      return Boolean(matchesAllowedSuffix(parent, [suffix]))
        || (suffix.endsWith('.' + parent) && !suffix.slice(0, -parent.length - 1).includes('.'))
    })
    if (overlap) {
      console.error("ts-cloud: the current gateway can still issue TLS for a held site through another project's suffix. Upgrade the owning gateway first.")
      process.exit(1)
    }
  }
}
`.trim()
  return [
    `if ! sha256sum --status --check ${RPX_PUBLIC_TLS_HOLD_PROOF} 2>/dev/null; then`,
    `  ${shellSingleQuote(bunBin)} -e ${shellSingleQuote(script)}`,
    'fi',
  ]
}

/**
 * Define `__tsc_rpx_reload <fragment> <sha256>`: make the running gateway serve
 * a fragment's current content (an empty digest means the file was removed).
 *
 * Returns 0 once the gateway reports it is serving it, 1 when the gateway
 * refused the configuration and kept the old one, and 2 when only a restart can
 * help: an older gateway, a new certificate, or no answer. Never restart after
 * a 1: a gateway that refuses a configuration while running would not start
 * with it either, and every site on the host would go down.
 */
export function rpxReloadFunction(): string[] {
  return [
    '__tsc_rpx_reload() {',
    `  __rpx_pid=$(systemctl show --property=MainPID --value ${RPX_SERVICE_NAME} 2>/dev/null) || return 2`,
    '  __rpx_status_pid=',
    `  { read -r __rpx_status_pid __rpx_seen __rpx_state < ${RPX_RELOAD_STATUS_PATH}; } 2>/dev/null || true`,
    // Only a route loader from before live reloads never reports in.
    '  if [ -z "$__rpx_pid" ] || [ "$__rpx_status_pid" != "$__rpx_pid" ]; then',
    '    echo "[ts-cloud] this gateway cannot change routes while running, so every site on the box is cut off for a moment. To end that: cloud gateway:upgrade"',
    '    return 2',
    '  fi',
    '  kill -HUP "$__rpx_pid" 2>/dev/null || return 2',
    '  __rpx_tries=0',
    '  while [ "$__rpx_tries" -lt 100 ]; do',
    '    __rpx_tries=$((__rpx_tries + 1))',
    '    sleep 0.1',
    `    __rpx_report=$(cat ${RPX_RELOAD_STATUS_PATH} 2>/dev/null) || return 2`,
    '    read -r __rpx_status_pid __rpx_generation __rpx_state <<__TSC_RPX_STATUS_EOF',
    '$__rpx_report',
    '__TSC_RPX_STATUS_EOF',
    '    [ "$__rpx_status_pid" = "$__rpx_pid" ] || return 2',
    '    [ "$__rpx_generation" != "$__rpx_seen" ] || continue',
    // A pass that began before this change can finish after the signal. Only a
    // report that saw this fragment answers for it.
    '    if [ -n "$2" ]; then',
    '      if printf \'%s\\n\' "$__rpx_report" | grep -Fxq "rejected $2  $1"; then __rpx_state=failed',
    '      elif ! printf \'%s\\n\' "$__rpx_report" | grep -Fxq "$2  $1"; then continue; fi',
    '    elif printf \'%s\\n\' "$__rpx_report" | grep -Fq "  $1"; then continue; fi',
    '    case "$__rpx_state" in',
    '      applied) echo "[ts-cloud] the shared gateway took the new routes without a restart"; return 0 ;;',
    '      failed) printf \'%s\\n\' "$__rpx_report" | sed -n \'2s/^/ts-cloud: the shared gateway refused the new routes: /p\' >&2; return 1 ;;',
    '      *) printf \'%s\\n\' "$__rpx_report" | sed -n \'2s/^/[ts-cloud] restarting the shared gateway: /p\'; return 2 ;;',
    '    esac',
    '  done',
    '  return 2',
    '}',
  ]
}

/** The first rpx that reads `trustedProxies`; an older one ignores it without a word. */
export const RPX_TRUSTED_PROXIES_VERSION = '0.11.68'

/** Say so when the gateway is too old to tell these routes' upstreams who the visitor is. */
function noticeOldGateway(config: RpxGatewayConfig): string[] {
  if (!config.proxies.some(route => route.trustedProxies)) return []
  return [
    `__tsc_rpx_version=$(sed -n 's/^ *"version": *"\\([^"]*\\)".*/\\1/p' ${RPX_INSTALL_DIR}/node_modules/@stacksjs/rpx/package.json 2>/dev/null | head -n 1 || true)`,
    `if [ -n "$__tsc_rpx_version" ] && [ "$(printf '%s\\n' ${RPX_TRUSTED_PROXIES_VERSION} "$__tsc_rpx_version" | sort -V | head -n 1)" != ${RPX_TRUSTED_PROXIES_VERSION} ]; then`,
    `  echo "[ts-cloud] the gateway runs rpx $__tsc_rpx_version, which gives apps the CDN's address instead of the visitor's. Upgrade it to ${RPX_TRUSTED_PROXIES_VERSION} or later: cloud gateway:upgrade"`,
    'fi',
  ]
}

/** Write this project's routes and make the gateway serve them, restarting it only if it must. */
function refreshRpxRoutes(slug: string, fragment: string, options: Parameters<typeof writeRpxFragment>[3]): string[] {
  const path = `${RPX_SITES_DIR}/${slug}.json`
  const digest = `$(sha256sum ${path} 2>/dev/null | cut -d' ' -f1 || true)`
  return [
    ...rpxReloadFunction(),
    `exec 8>${RPX_RELOAD_LOCK}`,
    'flock -w 120 8 || { echo "ts-cloud: another deploy has been changing the shared gateway for two minutes; try again once it finishes." >&2; exit 1; }',
    `__tsc_rpx_before="${digest}"`,
    // Never ends in .json, so the gateway does not read it as a fragment.
    `__tsc_rpx_previous="$(mktemp "${path}.previous.XXXXXX")"`,
    `if [ -n "$__tsc_rpx_before" ]; then cp -p ${path} "$__tsc_rpx_previous"; fi`,
    ...writeRpxFragment(path, fragment, 'TS_CLOUD_RPX_FRAGMENT_EOF', options),
    `__tsc_rpx_after="${digest}"`,
    // Compare the written fragment so retained dashboard routes count too.
    `if ! systemctl is-active --quiet ${RPX_SERVICE_NAME}; then`,
    `  systemctl restart ${RPX_SERVICE_NAME}`,
    'elif [ "$__tsc_rpx_before" = "$__tsc_rpx_after" ]; then',
    `  echo "[ts-cloud] rpx routes for ${slug} unchanged - leaving the shared gateway alone"`,
    'else',
    '  __tsc_rpx_outcome=0',
    `  __tsc_rpx_reload ${path} "$__tsc_rpx_after" || __tsc_rpx_outcome=$?`,
    '  if [ "$__tsc_rpx_outcome" = 1 ]; then',
    // Left in place, a refused fragment would stop the gateway from starting at
    // the next reboot and take every site on the host with it.
    `    if [ -n "$__tsc_rpx_before" ]; then mv -f "$__tsc_rpx_previous" ${path}; else rm -f ${path} "$__tsc_rpx_previous"; fi`,
    '    exit 1',
    '  fi',
    // Restarting briefly interrupts every tenant on this host.
    `  if [ "$__tsc_rpx_outcome" != 0 ]; then systemctl restart ${RPX_SERVICE_NAME}; fi`,
    'fi',
    'rm -f "$__tsc_rpx_previous"',
    'exec 8>&-',
  ]
}

/** Upgrade the published gateway runtime without changing any project's or operator's settings. */
export interface BuildRpxUpgradeOptions {
  /** Exact published package version. Floating tags cannot produce a reproducible upgrade. */
  version: string
  /** Absolute path to the host's Bun runtime. */
  bunBin?: string
}

/**
 * Ask the gateway on this box for every route it hosts and print how each one
 * answers. Given an earlier answer, wait until none is worse, or fail and name
 * those that are. A CDN's shared secret is sent along, or a guarded host would
 * answer 403 without its app ever being asked; it goes over stdin, because
 * arguments are visible to every user of the box.
 */
function gatewayProbe(): string {
  return `
const { readdirSync, readFileSync } = require('node:fs')
const dir = ${JSON.stringify(RPX_SITES_DIR)}
const before = process.env.TS_CLOUD_RPX_BEFORE ? JSON.parse(readFileSync(process.env.TS_CLOUD_RPX_BEFORE, 'utf8')) : undefined
const routes = new Map()
for (const file of readdirSync(dir).filter(name => name.endsWith('.json'))) {
  let fragment
  try { fragment = JSON.parse(readFileSync(dir + '/' + file, 'utf8')) } catch { continue }
  const guard = fragment.originGuard
  for (const { to, path } of fragment.proxies ?? []) {
    if (typeof to !== 'string' || !/^[a-z0-9.-]+$/i.test(to)) continue
    routes.set(to + (path ?? '/'), { host: to, guard: guard?.hosts?.includes(to) ? guard.header + ': ' + guard.value : undefined })
  }
}
const quote = value => '"' + String(value).replace(/[\\\\"]/g, '\\\\$&') + '"'
async function ask([url, { host, guard }]) {
  const lines = ['silent', 'insecure', 'globoff', 'output = /dev/null', 'write-out = "%{http_code}"', 'max-time = 10', 'noproxy = "*"',
    'resolve = ' + quote(host + ':443:127.0.0.1'), 'url = ' + quote('https://' + url)]
  if (guard) lines.push('header = ' + quote(guard))
  const child = Bun.spawn(['curl', '--config', '-'], { stdin: new Blob([lines.join('\\n') + '\\n']), stdout: 'pipe', stderr: 'ignore' })
  const code = Number(await new Response(child.stdout).text())
  await child.exited
  return [url, code || 0]
}
async function askAll() {
  const queue = [...routes]
  const answers = []
  await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) answers.push(await ask(queue.shift())) }))
  return Object.fromEntries(answers.sort())
}
// Served, refused, or broken. A page that moved is still served.
const rank = code => code >= 200 && code < 400 ? 0 : code >= 400 && code < 500 ? 1 : 2
let answers = await askAll()
if (!before) console.log(JSON.stringify(answers))
else {
  const worse = () => Object.keys(before).filter(url => url in answers && rank(answers[url]) > rank(before[url]))
  for (let tries = 0; worse().length && tries < 10; tries++) { await Bun.sleep(2000); answers = await askAll() }
  if (worse().length) {
    for (const url of worse()) console.error('ts-cloud: ' + url + ' answered ' + before[url] + ' before the upgrade and ' + (answers[url] || 'nothing') + ' after it')
    process.exit(1)
  }
  console.log('[ts-cloud] all ' + Object.keys(answers).length + ' routes answer as they did before')
}
`.trim()
}

/**
 * Stage and compile an exact published gateway version before touching the live
 * install. Keep the route fragments, certificates and service unit byte-for-byte,
 * including operator environment settings.
 *
 * The assembler ts-cloud generated is replaced by today's, which takes new
 * routes without a restart; it holds no settings but the default certificate
 * directory, and that is carried over. One somebody else wrote is kept.
 *
 * Restore the old install, assembler and executable if the upgraded service
 * cannot start, or if any route on the box answers worse than it did before.
 */
export function buildRpxUpgradeScript(options: BuildRpxUpgradeOptions): string[] {
  if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(options.version))
    throw new Error('A gateway upgrade requires an exact published version')
  const bun = shellSingleQuote(options.bunBin ?? '/usr/local/bin/bun')
  return [
    'set -euo pipefail',
    `test -f ${RPX_LAUNCHER_PATH}`,
    `test -x ${RPX_BINARY_PATH}`,
    `test -d ${RPX_INSTALL_DIR}/node_modules/@stacksjs/rpx`,
    `exec 9>${RPX_DIR}/upgrade.lock`,
    'flock -n 9 || { echo "ts-cloud: another upgrade of this gateway is running." >&2; exit 1; }',
    `__rpx_stage=$(mktemp -d ${RPX_INSTALL_DIR}.upgrade.XXXXXX)`,
    `__rpx_binary_next=$(mktemp ${RPX_BINARY_PATH}.upgrade.XXXXXX)`,
    '__rpx_restore=false',
    '__rpx_finish() {',
    '  __rpx_status=$?',
    '  trap - EXIT',
    '  if [ "$__rpx_restore" = true ]; then',
    `    rm -rf ${RPX_INSTALL_DIR}`,
    `    mv "$__rpx_stage/previous-install" ${RPX_INSTALL_DIR}`,
    '    cp -p "$__rpx_stage/previous-gateway" "$__rpx_binary_next"',
    `    mv -f "$__rpx_binary_next" ${RPX_BINARY_PATH}`,
    `    cp -p "$__rpx_stage/previous-launcher" ${RPX_LAUNCHER_PATH}.next && mv -f ${RPX_LAUNCHER_PATH}.next ${RPX_LAUNCHER_PATH}`,
    `    systemctl restart ${RPX_SERVICE_NAME} || true`,
    '    echo "ts-cloud: gateway upgrade failed; restored the previous runtime" >&2',
    '  fi',
    '  rm -rf "$__rpx_stage"',
    '  rm -f "$__rpx_binary_next"',
    '  exit "$__rpx_status"',
    '}',
    'trap __rpx_finish EXIT',
    `trap 'exit 130' INT TERM`,
    'mkdir "$__rpx_stage/replacement"',
    '__rpx_generated=false',
    `if head -n 1 ${RPX_LAUNCHER_PATH} | grep -q '^// Generated by ts-cloud'; then`,
    '  __rpx_generated=true',
    ...writeFileHeredoc('$__rpx_stage/assembler.ts', renderRpxAssembler(), 'TS_CLOUD_RPX_EOF'),
    `  __rpx_certs=$(sed -n 's/^ *let certsDir = "\\([A-Za-z0-9._/-]*\\)"$/\\1/p' ${RPX_LAUNCHER_PATH})`,
    '  sed "s|^  let certsDir = \\"[^\\"]*\\"$|  let certsDir = \\"${__rpx_certs:-' + DEFAULT_RPX_CERTS_DIR + '}\\"|" "$__rpx_stage/assembler.ts" > "$__rpx_stage/replacement/gateway.ts"',
    'else',
    `  cp ${RPX_LAUNCHER_PATH} "$__rpx_stage/replacement/gateway.ts"`,
    '  echo "[ts-cloud] keeping this gateway\'s own route loader, which ts-cloud did not write"',
    'fi',
    `if grep -q '"version": "${options.version}"' ${RPX_INSTALL_DIR}/node_modules/@stacksjs/rpx/package.json 2>/dev/null && cmp -s "$__rpx_stage/replacement/gateway.ts" ${RPX_LAUNCHER_PATH}; then echo "[ts-cloud] the gateway already runs rpx ${options.version}"; exit 0; fi`,
    `(cd "$__rpx_stage/replacement" && ${bun} add @stacksjs/rpx@${options.version})`,
    `${bun} build --production --compile ${RPX_OPTIONAL_EXTERNALS} --outfile "$__rpx_stage/gateway" "$__rpx_stage/replacement/gateway.ts"`,
    'chmod 0755 "$__rpx_stage/gateway"',
    // A deploy changing its routes would restart the gateway halfway through this.
    `exec 8>${RPX_RELOAD_LOCK}`,
    'flock -w 120 8 || { echo "ts-cloud: a deploy has been changing this gateway for two minutes; try again once it finishes." >&2; exit 1; }',
    `${bun} -e ${shellSingleQuote(gatewayProbe())} > "$__rpx_stage/before.json"`,
    `cp -p ${RPX_BINARY_PATH} "$__rpx_stage/previous-gateway"`,
    `cp -p ${RPX_LAUNCHER_PATH} "$__rpx_stage/previous-launcher"`,
    `mv ${RPX_INSTALL_DIR} "$__rpx_stage/previous-install"`,
    '__rpx_restore=true',
    // The next provision has to compare against what it finds, not this upgrade.
    `rm -f ${RPX_RUNTIME_PROOF}`,
    `mv "$__rpx_stage/replacement" ${RPX_INSTALL_DIR}`,
    'cp -p "$__rpx_stage/gateway" "$__rpx_binary_next"',
    `mv -f "$__rpx_binary_next" ${RPX_BINARY_PATH}`,
    `cp ${RPX_INSTALL_DIR}/gateway.ts ${RPX_LAUNCHER_PATH}.next`,
    `mv -f ${RPX_LAUNCHER_PATH}.next ${RPX_LAUNCHER_PATH}`,
    `systemctl restart ${RPX_SERVICE_NAME}`,
    'sleep 2',
    `systemctl is-active --quiet ${RPX_SERVICE_NAME}`,
    `TS_CLOUD_RPX_BEFORE="$__rpx_stage/before.json" ${bun} -e ${shellSingleQuote(gatewayProbe())}`,
    `if grep -Fxq ${shellSingleQuote(RPX_PUBLIC_TLS_HOLD_MARKER)} ${RPX_LAUNCHER_PATH}; then`,
    ...writePublicTlsHoldProof(),
    'fi',
    'if [ "$__rpx_generated" = true ]; then',
    '  for __rpx_try in 1 2 3 4 5 6 7 8 9 10; do',
    `    { read -r __rpx_status_pid __rpx_rest < ${RPX_RELOAD_STATUS_PATH}; } 2>/dev/null || __rpx_status_pid=`,
    `    [ -n "$__rpx_status_pid" ] && [ "$__rpx_status_pid" = "$(systemctl show --property=MainPID --value ${RPX_SERVICE_NAME})" ] && break`,
    '    [ "$__rpx_try" != 10 ] || { echo "ts-cloud: the new gateway serves, but does not say it can take new routes" >&2; exit 1; }',
    '    sleep 1',
    '  done',
    'fi',
    '__rpx_restore=false',
    `echo "[ts-cloud] the gateway now runs rpx ${options.version}"`,
    `if [ "$__rpx_generated" = true ]; then echo "[ts-cloud] its route loader is up to date"; fi`,
  ]
}

export interface BuildRpxProvisionOptions {
  config: RpxGatewayConfig
  proxy: ComputeProxyConfig
  /**
   * This project's slug — the registry fragment is written to
   * `<sites.d>/<slug>.json`. So a box can host several independent apps and each
   * deploy only rewrites its own fragment. Defaults to `'app'` for single-app
   * boxes / backward compatibility.
   */
  slug?: string
  /** Absolute path to the `bun` binary on the box. @default '/usr/local/bin/bun' */
  bunBin?: string
  /** Keep the dashboard route currently running on the box during an app-only deploy. */
  preserveManagementDashboardRoutes?: boolean
  /**
   * Host profile, when the caller knows it (the ssh provider resolves one; the
   * cloud drivers do not and leave this undefined, keeping their unit byte for
   * byte what it was). `raspberry-pi` lowers the gateway's memory ceilings, see
   * {@link RASPBERRY_PI_PROXY_MEMORY}.
   */
  profile?: 'raspberry-pi' | 'generic'
  /**
   * Is this project a TENANT on a box another project owns (`cloud.attachTo`)?
   *
   * A tenant publishes its own routes and its own certificate renewal, and
   * nothing else. The rpx install, the compiled launcher and the systemd unit
   * are box-wide and belong to the owner: a tenant that rewrites them imposes
   * its `proxy.version`, its memory ceilings and its pool settings on every
   * other project sharing the machine.
   *
   * That was not theoretical. One tenant of an eight-tenant box pinned
   * `proxy.version: '0.11.45'`, so each of its deploys reinstalled and
   * recompiled the shared gateway at that release - rolling the box back from
   * 0.11.52 twice in one evening and re-breaking a redirect fix that had just
   * shipped, for every tenant at once. Nobody could see it from the tenant's
   * config, which reads like a local setting.
   */
  tenant?: boolean
  /**
   * DNS provider keys for the project's wildcard certificates, written to its
   * root-only file on the box ({@link wildcardDnsCredentialsCommands}).
   *
   * Set this only for a script that runs over the deploy channel. A script
   * that becomes cloud-init user data must leave it out.
   */
  dnsCredentials?: WildcardDnsCredentials
}

/**
 * Gateway cgroup ceilings by host profile.
 *
 * The generic defaults are sized for a 4G+ cloud box. A Pi is commonly a 2G
 * board also running the app, a database and swap on an SD card, where a
 * 768M ceiling is not a bound at all: the gateway can take a third of RAM
 * before systemd notices, and the reclaim that follows lands on the SD card.
 * The gateway's steady state is well under 100M on either machine, so the
 * lower pair still leaves the same order of magnitude of burst room.
 */
export const RASPBERRY_PI_PROXY_MEMORY = { high: '256M', max: '384M' } as const
export const DEFAULT_PROXY_MEMORY = { high: '512M', max: '768M' } as const

export const RPX_CERT_RENEW_SCRIPT = '/etc/rpx/renew-certs.sh'
export const RPX_CERT_RENEW_SERVICE = 'rpx-cert-renew.service'
export const RPX_CERT_RENEW_TIMER = 'rpx-cert-renew.timer'

export function rpxCertRenewServiceName(slug: string): string {
  const safeSlug = (slug || 'app').replace(/[^a-z0-9._-]+/gi, '-')
  return `rpx-cert-renew-${safeSlug}.service`
}

/** The routable FQDNs in a gateway config — each terminates TLS so each needs a cert. */
export function certDomainsForConfig(config: RpxGatewayConfig): string[] {
  const seen = new Set<string>()
  for (const r of config.proxies) {
    const host = r.to
    // Skip wildcards / non-FQDN / host:port — http-01 can only cover real names.
    if (!host || host.startsWith('*') || host.includes(':') || !host.includes('.')) continue
    seen.add(host)
  }
  return [...seen]
}

/**
 * The renewal script's lines for wildcard certificates (sites' wildcard
 * `aliases`): one dns-01 certificate per wildcard, issued once and renewed
 * within 30 days of expiry, like the http-01 ones above it.
 *
 * http-01 cannot prove control of a wildcard, so these need the DNS
 * provider's API: the one the project declares, else Cloudflare when the box
 * holds a token for it, else Porkbun. The keys come from `credentialsFile`, the
 * project's root-only file the deploy writes ({@link wildcardDnsCredentialsPath}),
 * and are set for the tlsx command alone. For Porkbun, a box an older client deployed has no
 * such file and keeps the keys in the site's own env file, so that is read
 * when the first does not hold both - as a pair, never one key from each -
 * and nothing else in either file is loaded. A wildcard with keys in neither
 * is skipped with a message, never a failed unit. The certificate lands as
 * `_wildcard.<apex>.crt`, the name rpx serves as `*.<apex>`.
 *
 * Every name is quoted: a bare `*.example.com` in sh is a glob.
 */
export function wildcardCertLines(certs: WildcardCert[], credentialsFile: string = wildcardDnsCredentialsPath()): string[] {
  if (certs.length === 0) return []
  const lines = [
    '# Wildcards: dns-01 (Porkbun or Cloudflare). Keys come from the project\'s root-only file, else',
    '# (boxes deployed by older clients) the site\'s env file, for tlsx alone.',
    `DNS_CREDENTIALS='${credentialsFile.replace(/'/g, '')}'`,
    'dns_env() {',
    '  [ -r "$1" ] || return 0',
    '  sed -n "s/^$2=//p" "$1" | tail -n 1 | sed -e \'s/^"\\(.*\\)"$/\\1/\' -e "s/^\'\\(.*\\)\'$/\\1/"',
    '}',
    'wildcard() {',
    '  apex="$1"',
    '  envfile="$2"',
    '  provider="$3"',
    '  name="*.$apex"',
    '  token=$(dns_env "$DNS_CREDENTIALS" CLOUDFLARE_API_TOKEN)',
    '  if [ -z "$provider" ] && [ -n "$token" ]; then provider=cloudflare; fi',
    '  if [ "$provider" = cloudflare ]; then',
    '    if [ -z "$token" ]; then',
    '      echo "wildcard $name skipped: no CLOUDFLARE_API_TOKEN in $DNS_CREDENTIALS (non-fatal)"',
    '      return 0',
    '    fi',
    '    zone=$(dns_env "$DNS_CREDENTIALS" CLOUDFLARE_ZONE_ID)',
    '    if [ ! -s "$CERTS/_wildcard.$apex.crt" ]; then',
    '      CLOUDFLARE_API_TOKEN="$token" CLOUDFLARE_ZONE_ID="$zone" $TLSX acme:issue -d "$name" --method dns-01 --dns-provider cloudflare --dir "$CERTS" --prod --email "$EMAIL" || echo "issue $name failed (non-fatal)"',
    '    else',
    '      CLOUDFLARE_API_TOKEN="$token" CLOUDFLARE_ZONE_ID="$zone" $TLSX acme:renew --domains "$name" --method dns-01 --dns-provider cloudflare --dir "$CERTS" --days 30 --prod --email "$EMAIL" || echo "renew $name failed (non-fatal)"',
    '    fi',
    '    return 0',
    '  fi',
    '  key=$(dns_env "$DNS_CREDENTIALS" PORKBUN_API_KEY)',
    '  secret=$(dns_env "$DNS_CREDENTIALS" PORKBUN_SECRET_KEY)',
    '  if [ -z "$key" ] || [ -z "$secret" ]; then',
    '    key=$(dns_env "$envfile" PORKBUN_API_KEY)',
    '    secret=$(dns_env "$envfile" PORKBUN_SECRET_KEY)',
    '  fi',
    '  if [ -z "$key" ] || [ -z "$secret" ]; then',
    '    echo "wildcard $name skipped: no PORKBUN_API_KEY / PORKBUN_SECRET_KEY in $DNS_CREDENTIALS or $envfile (non-fatal)"',
    '    return 0',
    '  fi',
    '  if [ ! -s "$CERTS/_wildcard.$apex.crt" ]; then',
    '    PORKBUN_API_KEY="$key" PORKBUN_SECRET_KEY="$secret" $TLSX acme:issue -d "$name" --method dns-01 --dns-provider porkbun --dir "$CERTS" --prod --email "$EMAIL" || echo "issue $name failed (non-fatal)"',
    '  else',
    '    PORKBUN_API_KEY="$key" PORKBUN_SECRET_KEY="$secret" $TLSX acme:renew --domains "$name" --method dns-01 --dir "$CERTS" --days 30 --prod --email "$EMAIL" || echo "renew $name failed (non-fatal)"',
    '  fi',
    '}',
  ]
  for (const cert of certs) {
    const apex = cert.domain.replace(/^\*\./, '')
    lines.push(`wildcard '${apex}' '${cert.dnsEnvFile.replace(/'/g, '')}' '${cert.dnsProvider ?? ''}'`)
  }
  return lines
}

/**
 * Commands that make ts-cloud manage the gateway's TLS certs end-to-end: install
 * tlsx, issue a Let's Encrypt cert for every routed domain via http-01 (the
 * running gateway serves the challenge from {@link RpxGatewayConfig.acmeChallengeWebroot}
 * on `:80`, so no downtime), and a daily systemd timer that renews anything
 * expiring within 30 days and reloads the gateway only when a cert changed.
 *
 * Returns `[]` (no-op) unless on-demand/managed TLS is enabled and there's at
 * least one routable domain. Must run AFTER the gateway is started so the
 * challenge listener is live.
 */
export function buildCertManagementCommands(options: BuildRpxProvisionOptions): string[] {
  const { config, proxy } = options
  const webroot = config.acmeChallengeWebroot
  const domains = certDomainsForConfig(config)
  if (config.holdPublicTls || !proxy.onDemandTls || !webroot || domains.length === 0) return []

  const bunBin = options.bunBin ?? '/usr/local/bin/bun'
  // tlsx is its own package on its own release line. This used to install
  // `@stacksjs/tlsx@${proxy.version}` - fine while that was `latest`, and a
  // guaranteed miss the moment anyone pinned rpx, since no tlsx release shares
  // rpx's version numbers. The `|| true` below meant the box simply ended up
  // without an ACME client and renewal failed silently.
  const tlsxVersion = proxy.tlsxVersion ?? 'latest'
  const certsDir = config.productionCerts.certsDir
  const email = proxy.onDemandTlsEmail ?? `webmaster@${domains[0]}`
  const tlsxCli = `${bunBin} ${RPX_INSTALL_DIR}/node_modules/@stacksjs/tlsx/dist/bin/cli.js`
  const csv = domains.join(',')
  const spaced = domains.join(' ')
  // Per-app renewal units so each app's deploy manages only its own certs — one
  // app's deploy never touches another app's renewal (Forge-style independence).
  const slug = renewalSlug(options.slug)
  const renewScriptPath = `${RPX_DIR}/renew-certs-${slug}.sh`
  // Per slug, like the script that runs it: two projects on different ts-cloud
  // releases must not overwrite each other's copy.
  const coverageCheckPath = `${RPX_DIR}/cert-coverage-${slug}.js`
  const renewServiceName = rpxCertRenewServiceName(slug)
  const renewTimerName = `rpx-cert-renew-${slug}.timer`
  // Named in the unit's Description and the script header, so `systemctl
  // status` says how this app's certs are actually issued: wildcards go over
  // dns-01, everything else over http-01.
  const wildcardCerts = config.wildcardCerts ?? []
  const methods = wildcardCerts.length > 0 ? 'tlsx http-01 + dns-01 wildcard' : 'tlsx http-01'

  const renewScript = [
    '#!/bin/sh',
    `# Generated by ts-cloud — issue/renew rpx gateway TLS certs via ${methods}.`,
    '# The running gateway serves the challenge from $WEBROOT on :80, so http-01 needs',
    '# no downtime and no DNS credentials. Reloads the gateway only if a cert changed.',
    'set -u',
    `CERTS='${certsDir}'`,
    `WEBROOT='${webroot}'`,
    `EMAIL='${email}'`,
    `TLSX="${tlsxCli}"`,
    `BUN='${bunBin}'`,
    `DOMAINS='${csv}'`,
    "DNS_ATTEMPTS='24'",
    "DNS_DELAY_SECONDS='5'",
    `DNS_RESOLVERS='${PUBLIC_DNS_RESOLVERS.join(' ')}'`,
    // Ask PUBLIC resolvers, not this box's.
    //
    // Let's Encrypt validates from its own recursive resolvers, which query the
    // domain's authoritative nameservers — the box's view of DNS has nothing to
    // do with whether the challenge will succeed. Gating on `getent` (the local
    // stub, i.e. whatever the host provider runs) made a freshly-created record
    // unissuable for as long as that resolver cached the zone's previous
    // negative answer: Hetzner's resolvers hold NODATA for the zone's SOA
    // minimum, which is routinely 30 minutes, so the first deploy of a new
    // domain waited two minutes, gave up, and shipped a site with no
    // certificate — while the record had been publicly resolvable the whole time.
    'dns_resolves() {',
    '  d="$1"',
    '  for ns in $DNS_RESOLVERS; do',
    '    if $BUN --eval "const{Resolver}=require(\'node:dns\');const r=new Resolver();r.setServers([process.argv[1]]);r.resolve4(process.argv[2],e=>process.exit(e?1:0))" "$ns" "$d" >/dev/null 2>&1; then',
    '      return 0',
    '    fi',
    '  done',
    // Last resort: the local resolver. Correct whenever it is not holding a
    // stale negative answer, and the only option if egress to :53 is blocked.
    '  getent ahosts "$d" >/dev/null 2>&1',
    '}',
    'wait_for_dns() {',
    '  d="$1"',
    '  attempt=1',
    '  while ! dns_resolves "$d"; do',
    '    if [ "$attempt" -ge "$DNS_ATTEMPTS" ]; then',
    '      echo "DNS for $d did not become resolvable after $DNS_ATTEMPTS attempts" >&2',
    '      return 1',
    '    fi',
    '    echo "Waiting for public DNS before ACME: $d (attempt $attempt/$DNS_ATTEMPTS)"',
    '    sleep "$DNS_DELAY_SECONDS"',
    '    attempt=$((attempt + 1))',
    '  done',
    '}',
    `for d in ${spaced}; do`,
    '  if [ ! -s "$CERTS/$d.crt" ]; then',
    '    if wait_for_dns "$d"; then',
    '      $TLSX acme:issue -d "$d" --method http-01 --webroot "$WEBROOT" --dir "$CERTS" --prod --email "$EMAIL" || echo "issue $d failed (non-fatal)"',
    '    else',
    '      echo "issue $d skipped until DNS resolves (non-fatal)"',
    '    fi',
    '    # rpx reloads its SNI set when a PEM appears. Complete that reload',
    '    # before the next hostname starts http-01, or :80 can disappear in',
    '    # the middle of the following challenge on a multi-domain deploy.',
    `    [ -s "$CERTS/$d.crt" ] && systemctl restart ${RPX_SERVICE_NAME}`,
    '  fi',
    'done',
    // Read only now: the restarts above already loaded what was issued, and
    // counting that as a change below would cut every site on the box off a
    // second time. The chain copies go first, since they are never served.
    'rm -f "$CERTS"/*.chain.crt',
    'before=$(cat "$CERTS"/*.crt 2>/dev/null | sha256sum)',
    '$TLSX acme:renew --domains "$DOMAINS" --method http-01 --webroot "$WEBROOT" --dir "$CERTS" --days 30 --prod --email "$EMAIL" || echo "renew: some domains failed (non-fatal)"',
    ...wildcardCertLines(wildcardCerts, wildcardDnsCredentialsPath(slug)),
    'rm -f "$CERTS"/*.chain.crt',
    'after=$(cat "$CERTS"/*.crt 2>/dev/null | sha256sum)',
    `[ "$before" = "$after" ] || systemctl restart ${RPX_SERVICE_NAME}`,
    // Last, and the script's exit status: a hostname the gateway serves that
    // no renewal script covers, or a certificate inside the warning window,
    // fails this unit instead of expiring unnoticed (see cert-coverage.ts).
    `$BUN ${coverageCheckPath} '${RPX_SITES_DIR}' '${RPX_DIR}' "$CERTS" 'renew-certs-${slug}.sh' '${RPX_CERT_COVERAGE_WARN_DAYS}' || exit 1`,
  ].join('\n')

  const renewService = [
    '[Unit]',
    `Description=Issue/renew rpx gateway TLS certs for ${slug} (${methods})`,
    `After=network-online.target ${RPX_SERVICE_NAME}`,
    'Wants=network-online.target',
    '',
    '[Service]',
    'Type=oneshot',
    `ExecStart=${renewScriptPath}`,
  ].join('\n')

  const renewTimer = [
    '[Unit]',
    `Description=Daily rpx gateway TLS cert issuance/renewal for ${slug}`,
    '',
    '[Timer]',
    'OnCalendar=*-*-* 03:30:00',
    'RandomizedDelaySec=1h',
    'Persistent=true',
    '',
    '[Install]',
    'WantedBy=timers.target',
  ].join('\n')

  return [
    `mkdir -p ${webroot}`,
    // The shared install is the owner's; a tenant renews its own certs with
    // the client already on the box.
    ...(options.tenant ? [] : [`(cd ${RPX_INSTALL_DIR} && ${bunBin} add @stacksjs/tlsx@${tlsxVersion}) || true`]),
    // Before the first run below, which is what reads it.
    ...wildcardDnsCredentialsCommands(slug, wildcardCerts, options.dnsCredentials),
    ...writeFileHeredoc(coverageCheckPath, renderCertCoverageCheck(), 'TS_CLOUD_CERT_COVERAGE_EOF'),
    ...writeFileHeredoc(renewScriptPath, renewScript, 'TS_CLOUD_RENEW_EOF'),
    `chmod +x ${renewScriptPath}`,
    ...writeFileHeredoc(`/etc/systemd/system/${renewServiceName}`, renewService, 'TS_CLOUD_RENEW_SVC_EOF'),
    ...writeFileHeredoc(`/etc/systemd/system/${renewTimerName}`, renewTimer, 'TS_CLOUD_RENEW_TIMER_EOF'),
    'systemctl daemon-reload',
    `systemctl enable --now ${renewTimerName} || true`,
    // Initial issuance now (gateway is already up to answer the challenge).
    `${renewScriptPath} || true`,
  ]
}

/**
 * Build the idempotent, re-runnable shell commands that install rpx as the
 * gateway, write the generated launcher + ensure the certs dir, install the
 * systemd unit, and enable + (re)start it on :80/:443.
 *
 * Safe to run at first boot (cloud-init) and again on every deploy — the unit
 * write + `systemctl restart` reloads the regenerated routes so new
 * server-app/server-static sites appear in the gateway automatically.
 */
export function buildRpxProvisionScript(options: BuildRpxProvisionOptions): string[] {
  const { config, proxy } = options
  const bunBin = options.bunBin ?? '/usr/local/bin/bun'
  const version = proxy.version ?? 'latest'
  const certsDir = config.productionCerts.certsDir
  // This app's registry fragment + the stable assembler launcher. Writing only
  // the fragment (not the whole launcher) is what lets independent app deploys
  // share one box's gateway without clobbering each other (see RPX_SITES_DIR).
  const slug = (options.slug || 'app').replace(/[^a-z0-9._-]+/gi, '-')
  const fragment = rpxFragmentJson(config, slug)
  const assembler = renderRpxAssembler(RPX_SITES_DIR, certsDir)
  const routeOptions = {
    bunBin,
    preserveManagementDashboardRoutes: options.preserveManagementDashboardRoutes,
  }

  // A tenant publishes routes and certs; the gateway itself stays the owner's.
  if (options.tenant) {
    return [
      'set -euo pipefail',
      // Fail loudly rather than half-provisioning someone else's box. A tenant
      // has no version to install and no unit to write, so if the owner has
      // not deployed yet there is nothing here to attach to.
      `if [ ! -x ${RPX_BINARY_PATH} ] || [ ! -d ${RPX_INSTALL_DIR}/node_modules/@stacksjs/rpx ]; then`,
      `  echo "ts-cloud: no rpx gateway on this box. This project attaches to another project's compute, so it does not provision one - deploy the owning project first." >&2`,
      '  exit 1',
      'fi',
      `mkdir -p ${RPX_SITES_DIR} ${certsDir}`,
      ...guardLegacyPublicTlsHold(config, slug, bunBin),
      ...refreshRpxRoutes(slug, fragment, routeOptions),
      ...noticeOldGateway(config),
      ...buildCertManagementCommands(options),
    ]
  }

  // Bound stalled upstreams. rpx's pooled transport caps connections per
  // upstream and queues requests for a free slot; with no inactivity timeout a
  // hung upstream socket holds its slot forever, and enough leaked slots wedge
  // the gateway (handshakes succeed but no request is ever answered). rpx leaves
  // this opt-in for dev streaming, so a production gateway must set it — default
  // 60s, `0` to disable. `RPX_MAX_UPSTREAM_CONNS` is passed through only when set.
  const upstreamTimeout = proxy.upstreamTimeout ?? 60
  const poolEnv = [`Environment=RPX_UPSTREAM_TIMEOUT=${upstreamTimeout}`]
  if (typeof proxy.maxUpstreamConns === 'number')
    poolEnv.push(`Environment=RPX_MAX_UPSTREAM_CONNS=${proxy.maxUpstreamConns}`)
  // A shared app box can run many Bun tenants plus databases and search. Keep a
  // gateway spike inside its own cgroup so global pressure cannot make the
  // kernel choose the mail server or another unrelated service as the victim.
  // The gateway normally stays well below 100M; these defaults leave ample
  // burst room while remaining safe on a 4G host, and the raspberry-pi profile
  // scales them down for a board that has a fraction of that RAM. An explicit
  // `proxy.memoryHigh` / `proxy.memoryMax` always wins over either default.
  const memoryDefaults = options.profile === 'raspberry-pi' ? RASPBERRY_PI_PROXY_MEMORY : DEFAULT_PROXY_MEMORY
  const memoryHigh = proxy.memoryHigh ?? memoryDefaults.high
  const memoryMax = proxy.memoryMax ?? memoryDefaults.max

  const unit = [
    '[Unit]',
    'Description=rpx reverse-proxy gateway (managed by ts-cloud)',
    'After=network.target network-online.target',
    'Wants=network-online.target',
    // Without a start limit, a gateway that cannot bind restarts forever.
    // A production box was found mid-crash-loop at restart 65: an orphaned
    // predecessor held :443, every new instance died on EADDRINUSE, and
    // systemd reported the unit as `activating` the whole time while the
    // orphan served a stale route table. Bounded, it lands in `failed`,
    // which is visible to both an operator and a monitor.
    //
    // These belong to [Unit]. In [Service] systemd ignores the interval,
    // and its 10s default can never see five starts that are 5s apart.
    'StartLimitIntervalSec=120',
    'StartLimitBurst=5',
    '',
    '[Service]',
    'Type=simple',
    `ExecStart=${RPX_BINARY_PATH}`,
    // Swap the routes in place. The launcher handles SIGHUP.
    'ExecReload=/bin/kill -HUP $MAINPID',
    `WorkingDirectory=${RPX_INSTALL_DIR}`,
    `Environment=BUN_INSTALL=/root/.bun`,
    `Environment=APP_ENV=production`,
    `Environment=NODE_ENV=production`,
    // The owner controls the shared listener. Emit false as well so an
    // ordinary redeploy can undo a previous opt-in without a unit override.
    `Environment=RPX_HTTP2=${proxy.http2 === true ? '1' : '0'}`,
    ...poolEnv,
    'MemoryAccounting=true',
    `MemoryHigh=${memoryHigh}`,
    `MemoryMax=${memoryMax}`,
    memorySwapMaxDirective(proxy.memorySwapMax),
    // Every tenant on the box is served THROUGH this process, so under
    // contention it has to outrank the work it is serving. The default
    // weight is 100: a batch scanner or a build saturating the cores would
    // otherwise compete with the gateway on equal terms, and the symptom
    // is every site on the host getting slower at once — which reads as a
    // network problem rather than a scheduling one.
    //
    // This box had exactly this hierarchy applied by hand, gateway at 500
    // down to dashboards at 10, recorded in no repo and surviving only
    // because nobody rebuilt the machine. Declared here it survives a
    // rebuild, which is the whole difference between a policy and a
    // memory of one.
    'CPUWeight=500',
    'IOWeight=500',
    'OOMPolicy=stop',
    'Restart=always',
    'RestartSec=5',
    // `systemctl disable --now` on a predecessor does not kill a process
    // whose unit is already inactive, and that is precisely the case that
    // wedged the box. Clear the ports from whatever actually holds them
    // before binding, and wait only when something did hold them: every
    // site on the box is unreachable until this returns. The `if` also
    // keeps a clean boot from counting as a startup failure.
    'ExecStartPre=/bin/sh -c \'k=; for p in 80 443; do if fuser -k -n tcp "$p" 2>/dev/null; then k=1; fi; done; if [ -n "$k" ]; then sleep 1; fi\'',
    'LimitNOFILE=1048576',
    'AmbientCapabilities=CAP_NET_BIND_SERVICE',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
  ].join('\n')
  const unitPath = `/etc/systemd/system/${RPX_SERVICE_NAME}`
  // Both files as written to disk: writeFileHeredoc ends each with a newline.
  const runtimeDigest = createHash('sha256').update(`${assembler}\n${unit}\n`).digest('hex')

  return [
    'set -euo pipefail',
    `mkdir -p ${RPX_DIR} ${RPX_SITES_DIR} ${certsDir} ${RPX_INSTALL_DIR}`,
    // Install @stacksjs/rpx into an isolated managed project. Bun's global
    // install state can inherit stale dependency metadata, while a clean local
    // project install is deterministic and keeps the gateway self-contained.
    // The install is STAGED, then swapped in: the old flow wiped node_modules
    // BEFORE `bun add`, so a failed add (registry hiccup) left the live gateway
    // uninstallable — the next restart (cert renewal, box reboot) crashed the
    // proxy. A failed add now aborts with the previous install untouched, and
    // the swap itself is two renames on one filesystem.
    `rm -rf ${RPX_INSTALL_DIR}.next ${RPX_INSTALL_DIR}.prev`,
    `mkdir -p ${RPX_INSTALL_DIR}.next`,
    `(cd ${RPX_INSTALL_DIR}.next && ${bunBin} add @stacksjs/rpx@${version})`,
    // An owner's deploy usually ships a site, not a gateway. When the staged
    // runtime is the one already serving, publish the routes and stop there:
    // replacing it would cut off every site on the host to change nothing.
    // Builds are not byte-identical, so compare what goes in, not the binary.
    `__tsc_rpx_runtime=$({ cat ${RPX_INSTALL_DIR}.next/bun.lock*; ${bunBin} --version; echo '${runtimeDigest}'; } | sha256sum | cut -d' ' -f1)`,
    `if [ -x ${RPX_BINARY_PATH} ] && systemctl is-active --quiet ${RPX_SERVICE_NAME} && [ "$(cat ${RPX_RUNTIME_PROOF} 2>/dev/null)" = "$__tsc_rpx_runtime" ] && [ "$(cat ${RPX_LAUNCHER_PATH} ${unitPath} 2>/dev/null | sha256sum | cut -d' ' -f1)" = '${runtimeDigest}' ]; then`,
    `rm -rf ${RPX_INSTALL_DIR}.next`,
    'echo "[ts-cloud] the rpx gateway runtime is unchanged"',
    buildRpxHttp2PolicyCheck(proxy.http2 === true, bunBin),
    ...refreshRpxRoutes(slug, fragment, routeOptions),
    'else',
    `rm -f ${RPX_RUNTIME_PROOF}`,
    `mv ${RPX_INSTALL_DIR} ${RPX_INSTALL_DIR}.prev`,
    `mv ${RPX_INSTALL_DIR}.next ${RPX_INSTALL_DIR}`,
    `rm -rf ${RPX_INSTALL_DIR}.prev`,
    `ln -sfn ${RPX_INSTALL_DIR}/node_modules ${RPX_DIR}/node_modules`,
    // Write THIS app's registry fragment (its routes only) — root-only: it
    // carries basic-auth passwords and the origin-guard shared secret, and the
    // assembler runs as root so nothing else needs read access.
    ...writeRpxFragment(`${RPX_SITES_DIR}/${slug}.json`, fragment, 'TS_CLOUD_RPX_FRAGMENT_EOF', routeOptions),
    // ... and the stable assembler launcher that merges every app's fragment.
    ...writeFileHeredoc(RPX_LAUNCHER_PATH, assembler, 'TS_CLOUD_RPX_EOF'),
    // Compile the generated, route-specific launcher in Bun production mode.
    // This removes runtime TypeScript parsing/module traversal from the hot
    // gateway process. The command runs before the unit is rewritten or
    // restarted, so a failed compile leaves the currently-running gateway
    // untouched.
    `${bunBin} build --production --compile ${RPX_OPTIONAL_EXTERNALS} --outfile ${RPX_BINARY_PATH}.next ${RPX_LAUNCHER_PATH}`,
    `chmod 0755 ${RPX_BINARY_PATH}.next`,
    `mv -f ${RPX_BINARY_PATH}.next ${RPX_BINARY_PATH}`,
    ...writePublicTlsHoldProof(),
    // systemd unit: runs the launcher as root so it can bind :80/:443.
    ...writeFileHeredoc(
      unitPath,
      unit,
      'TS_CLOUD_RPX_UNIT_EOF',
    ),
    'systemctl daemon-reload',
    // Writing Environment=RPX_HTTP2=0 in the unit does not beat a later
    // unmanaged drop-in. Check what systemd will actually start, before
    // stopping a predecessor or restarting a healthy shared gateway.
    buildRpxHttp2PolicyCheck(proxy.http2 === true, bunBin),
    // Older ts-cloud/stacks boxes used bun-gateway.service for the same
    // :80/:443 role. Retire managed predecessors so rpx can bind cleanly.
    'systemctl disable --now bun-gateway.service 2>/dev/null || true',
    'systemctl disable --now bun-gateway-renew.timer bun-gateway-renew.service 2>/dev/null || true',
    'rm -f /etc/systemd/system/bun-gateway-renew.timer /etc/systemd/system/bun-gateway-renew.service',
    'systemctl disable --now ts-cloud-nginx.service 2>/dev/null || true',
    `systemctl enable ${RPX_SERVICE_NAME}`,
    `systemctl restart ${RPX_SERVICE_NAME}`,
    `printf '%s\\n' "$__tsc_rpx_runtime" > ${RPX_RUNTIME_PROOF}`,
    'fi',
    ...noticeOldGateway(config),
    // Retired tenants must not leave daily renewal processes behind. A live
    // tenant always owns a same-slug atomic route fragment, so absence is a
    // safe and deterministic ownership test on a shared box.
    `for timer in /etc/systemd/system/rpx-cert-renew-*.timer; do [ -e "$timer" ] || continue; unit="$(basename "$timer")"; tenant="\${unit#rpx-cert-renew-}"; tenant="\${tenant%.timer}"; [ -f "${RPX_SITES_DIR}/$tenant.json" ] && continue; systemctl disable --now "$unit" 2>/dev/null || true; rm -f "$timer" "/etc/systemd/system/rpx-cert-renew-$tenant.service" "${RPX_DIR}/renew-certs-$tenant.sh"; done`,
    // Managed TLS (issue on deploy + daily renewal). No-op unless onDemandTls is
    // set. Runs after the gateway is up so the http-01 challenge is answerable.
    ...buildCertManagementCommands(options),
  ]
}

export interface BuildRpxFragmentRefreshOptions {
  /** The gateway config this deploy resolved (single-box or LB multi-upstream). */
  config: RpxGatewayConfig
  /**
   * This project's slug — the registry fragment is rewritten at
   * `<sites.d>/<slug>.json`, exactly as in {@link buildRpxProvisionScript}.
   * Defaults to `'app'`.
   */
  slug?: string
  /** Keep the dashboard route currently running on the box during an app-only deploy. */
  preserveManagementDashboardRoutes?: boolean
}

/**
 * Build the shell commands that rewrite ONLY this app's rpx route fragment
 * (`<sites.d>/<slug>.json`). If the fragment changed, the running gateway reads
 * every fragment again and swaps its routes in place. It is restarted only when
 * it is down or cannot serve the change live ({@link rpxReloadFunction}).
 *
 * Unlike {@link buildRpxProvisionScript} this does NOT reinstall rpx/tlsx,
 * rewrite the assembler launcher, or touch the systemd unit — it is the cheap
 * reload for a box whose gateway is already provisioned. That is exactly the
 * bun-fleet load-balancer situation: the LB box is created once (cloud-init
 * writes the fragment at first boot) but long outlives any single deploy, so
 * its routes must be refreshed from the CURRENT sites model + CURRENT app-box
 * upstreams on every provision/deploy — otherwise sites added later 404 and
 * app-fleet scale changes never reach the gateway.
 */
export function buildRpxFragmentRefreshScript(options: BuildRpxFragmentRefreshOptions): string[] {
  const slug = (options.slug || 'app').replace(/[^a-z0-9._-]+/gi, '-')
  // Byte-identical fragment serialization to buildRpxProvisionScript, so a box
  // cannot tell whether its fragment came from first boot or a later refresh.
  const fragment = rpxFragmentJson(options.config, slug)
  return [
    'set -euo pipefail',
    `mkdir -p ${RPX_SITES_DIR}`,
    ...guardLegacyPublicTlsHold(options.config, slug, '/usr/local/bin/bun'),
    // Root-only (0600), atomic temp+rename — same as the provision-time write:
    // the fragment carries basic-auth passwords and the origin-guard secret.
    ...refreshRpxRoutes(slug, fragment, {
      bunBin: '/usr/local/bin/bun',
      preserveManagementDashboardRoutes: options.preserveManagementDashboardRoutes,
    }),
    ...noticeOldGateway(options.config),
  ]
}
