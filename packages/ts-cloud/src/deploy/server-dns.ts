import type { DnsProvider, DnsRecordResult } from '../dns/types'

interface ServerSite {
  domain?: string
  aliases?: string[]
  deploy?: string
  redirect?: string
  start?: string
}

/**
 * Domains served by a compute box, including redirect-only virtual hosts and
 * every site's `aliases`. A wildcard alias (`*.example.com`) is published as
 * the wildcard record itself, which every name under it resolves through
 * unless it has a record of its own.
 */
export function collectServerDnsDomains(sites: Record<string, ServerSite> = {}): Set<string> {
  const domains = new Set<string>()
  for (const site of Object.values(sites)) {
    if (!site.domain) continue
    if (!(site.redirect || site.deploy === 'server' || site.start)) continue
    domains.add(site.domain)
    for (const alias of site.aliases ?? []) {
      const host = String(alias).trim().toLowerCase()
      if (host) domains.add(host)
    }
  }
  return domains
}

function normalizeName(name: string): string {
  return name.replace(/\.$/, '').toLowerCase()
}

function matchesHostname(record: DnsRecordResult, zone: string, hostname: string): boolean {
  const recordName = normalizeName(record.name)
  const normalizedZone = normalizeName(zone)
  const normalizedHostname = normalizeName(hostname)
  const relativeName =
    normalizedHostname === normalizedZone
      ? '@'
      : normalizedHostname.endsWith(`.${normalizedZone}`)
        ? normalizedHostname.slice(0, -(normalizedZone.length + 1))
        : normalizedHostname

  return (
    recordName === normalizedHostname ||
    recordName === relativeName ||
    (relativeName === '@' && (recordName === '' || recordName === normalizedZone))
  )
}

/**
 * A compute deployment owns one address per managed hostname. After an upsert,
 * remove only duplicate address records for that exact hostname, preserving one
 * copy of the desired address and leaving every unrelated record untouched.
 *
 * `recordType` selects the family. It used to be hardcoded to 'A', which meant
 * a dual-stack box could clean up its stale IPv4 records but accumulated stale
 * AAAA ones forever — and a stale AAAA is worse than a stale A, because
 * dual-stack clients prefer IPv6 and would keep landing on the dead address.
 */
export async function removeStaleServerAddressRecords(
  provider: DnsProvider,
  zone: string,
  hostname: string,
  desiredAddress: string,
  recordType: 'A' | 'AAAA' = 'A',
): Promise<string[]> {
  // Retrieve the whole zone. Porkbun's retrieveByNameType endpoint treats a
  // missing record name as an apex-only lookup, so listRecords(zone, 'A')
  // silently hides duplicate subdomain records such as www.
  const listed = await provider.listRecords(zone)
  if (!listed.success)
    return [`could not list ${recordType} records: ${listed.message || 'unknown provider error'}`]

  const matching = listed.records.filter(
    (record) => record.type === recordType && matchesHostname(record, zone, hostname),
  )
  const desiredIndex = matching.findIndex((record) => record.content === desiredAddress)
  if (matching.length <= 1 || desiredIndex === -1) return []

  const warnings: string[] = []
  for (const [index, record] of matching.entries()) {
    if (index === desiredIndex) continue

    const result = await provider.deleteRecord(zone, record)
    if (!result.success)
      warnings.push(
        `could not remove stale ${record.name} ${recordType} ${record.content}: ${result.message || 'unknown provider error'}`,
      )
  }
  return warnings
}

/**
 * The AAAA records of a hostname that is about to move to a box without a
 * published IPv6 address. Call this BEFORE writing the new A record.
 *
 * Skipping the AAAA pass for such a box used to leave the previous server's
 * AAAA in place, so visitors and proxies that prefer IPv6 kept reaching the
 * old machine after a move that otherwise looked complete.
 *
 * Only a move counts: the name has A records and none is `ipv4`. A driver may
 * simply not know the address of a dual-stack box, so an AAAA beside an
 * unchanged A record is left alone.
 */
export async function ipv6RecordsLeftByMove(
  provider: DnsProvider,
  zone: string,
  hostname: string,
  ipv4: string,
): Promise<DnsRecordResult[]> {
  if (typeof provider?.listRecords !== 'function') return []
  const listed = await provider.listRecords(zone)
  if (!listed?.success || !Array.isArray(listed.records)) return []

  const own = listed.records.filter(record => matchesHostname(record, zone, hostname))
  const current = own.filter(record => record.type === 'A')
  if (current.length === 0 || current.some(record => record.content === ipv4)) return []
  return own.filter(record => record.type === 'AAAA')
}

/** Delete the records {@link ipv6RecordsLeftByMove} found, once the new A record is in place. */
export async function removeIpv6LeftByMove(
  provider: DnsProvider,
  zone: string,
  hostname: string,
  records: DnsRecordResult[],
): Promise<string[]> {
  const messages: string[] = []
  for (const record of records) {
    const result = await provider.deleteRecord(zone, record)
    messages.push(result.success
      ? `${hostname} moved to a server without IPv6: removed the previous server's AAAA ${record.content}`
      : `${hostname} moved, but its AAAA ${record.content} still points at the previous server and could not be removed: ${result.message || 'unknown provider error'}`)
  }
  return messages
}

/**
 * Delete every A and AAAA record for exactly one hostname, as when a preview
 * environment is removed. Records for any other name - the apex, a sibling,
 * a host the hostname is a prefix of - are left alone, matched the same way
 * the stale-record cleanup matches them, so a provider that lists names
 * relative to the zone and one that lists them fully qualified both work.
 */
export async function removeAddressRecords(
  provider: DnsProvider,
  zone: string,
  hostname: string,
): Promise<{ removed: DnsRecordResult[], warnings: string[] }> {
  const listed = await provider.listRecords(zone)
  if (!listed.success)
    return { removed: [], warnings: [`could not list records for ${zone}: ${listed.message || 'unknown provider error'}`] }

  const removed: DnsRecordResult[] = []
  const warnings: string[] = []
  for (const record of listed.records) {
    if ((record.type !== 'A' && record.type !== 'AAAA') || !matchesHostname(record, zone, hostname))
      continue
    const result = await provider.deleteRecord(zone, record)
    if (result.success)
      removed.push(record)
    else
      warnings.push(`could not remove ${record.type} ${hostname} ${record.content}: ${result.message || 'unknown provider error'}`)
  }
  return { removed, warnings }
}

/**
 * Targets registrars point a freshly bought domain at until it is used.
 * Porkbun ships every new zone with an apex `ALIAS` and a wildcard `CNAME` to
 * `pixie.porkbun.com` (older zones: `uixie.porkbun.com`), which serve its
 * parking page.
 */
export const REGISTRAR_PARKING_TARGETS: ReadonlySet<string> = new Set(['pixie.porkbun.com', 'uixie.porkbun.com'])

/** Whether a record is a registrar's parking placeholder rather than something the owner set up. */
export function isParkingRecord(record: DnsRecordResult): boolean {
  if (record.type !== 'CNAME' && record.type !== 'ALIAS') return false
  return REGISTRAR_PARKING_TARGETS.has(normalizeName(String(record.content ?? '')))
}

/**
 * Delete the registrar's parking records from a zone a deploy now serves.
 *
 * Left in place they do real harm: the apex `ALIAS` blocks the A record the
 * box needs, and the wildcard `CNAME` answers for every hostname the deploy
 * did not declare, so a typo or a not-yet-routed subdomain shows the
 * registrar's parking page (on a certificate that does not match) instead of
 * failing to resolve. Only records whose target is a known parking host are
 * touched; a CNAME the owner pointed anywhere else stays.
 */
export async function removeParkingRecords(
  provider: DnsProvider,
  zone: string,
): Promise<{ removed: DnsRecordResult[], warnings: string[] }> {
  if (typeof provider?.listRecords !== 'function') return { removed: [], warnings: [] }
  const listed = await provider.listRecords(zone)
  if (!listed?.success || !Array.isArray(listed.records))
    return { removed: [], warnings: [`could not list records for ${zone}: ${listed?.message || 'unknown provider error'}`] }

  const removed: DnsRecordResult[] = []
  const warnings: string[] = []
  for (const record of listed.records.filter(isParkingRecord)) {
    const result = await provider.deleteRecord(zone, record)
    if (result.success) removed.push(record)
    else warnings.push(`could not remove parking ${record.type} ${record.name} → ${record.content}: ${result.message || 'unknown provider error'}`)
  }
  return { removed, warnings }
}

/**
 * Turn whatever a provider reports as a box's IPv6 into an address an AAAA
 * record can point at.
 *
 * Providers disagree on what "the server's IPv6" means. Hetzner hands out a
 * routed /64 and reports the block (`2a01:4f8:c014:6186::/64`) while the
 * interface actually holds `::1` inside it; AWS reports a plain address per
 * network interface. Publishing a block verbatim gives an AAAA record nothing
 * answers on, which is the kind of failure that only shows up for the fraction
 * of visitors whose network prefers IPv6 — so every driver runs its value
 * through here rather than reinventing the narrowing.
 *
 * A plain address passes through unchanged.
 */
export function normalizePublicIpv6(reported: string | undefined | null): string | undefined {
  if (!reported) return undefined

  const trimmed = reported.trim()
  if (!trimmed) return undefined
  if (!trimmed.includes('/')) return trimmed

  const [block] = trimmed.split('/')
  if (!block.endsWith('::')) return block || undefined
  return `${block}1`
}

/**
 * Hostname labels that must stay IPv4-only.
 *
 * A box typically runs its mail server on IPv4 alone, and its IPv6 address
 * usually has no PTR — both of which make an AAAA on a mail host actively
 * harmful: senders try the v6 address first, find nothing listening (or get
 * rejected for the missing reverse record) and defer the message. Web traffic
 * has no such constraint, so the exclusion is per-host rather than per-zone.
 */
export const IPV6_EXCLUDED_HOST_LABELS: ReadonlySet<string> = new Set(['mail', 'smtp', 'imap', 'mx'])

/** Whether `fqdn` should get an AAAA record pointing at the box. */
export function hostAcceptsIpv6(fqdn: string): boolean {
  return !IPV6_EXCLUDED_HOST_LABELS.has(fqdn.split('.')[0] ?? '')
}

export interface AddressRecordReport {
  /** Records confirmed present at the provider after the write. */
  published: Array<{ fqdn: string; type: 'A' | 'AAAA'; content: string }>
  /** Anything the caller should surface: failed writes, unverified writes, stale-record cleanup problems. */
  warnings: string[]
  /** Registrar parking records (ALIAS/CNAME to a parking host) deleted from the zone first. */
  removedParking?: DnsRecordResult[]
}

interface ReconcileAddressRecordsOptions {
  provider: DnsProvider
  zone: string
  fqdn: string
  ipv4: string
  /** Omit when the box has no public IPv6; the AAAA pass is then skipped entirely. */
  ipv6?: string
  ttl?: number
}

/**
 * Point one hostname at a box on every address family the box actually has.
 *
 * Shared by every driver and by the framework's deploy command so the rules
 * live in one place: upsert, then remove the *other* records of that family for
 * the same hostname (a leftover address round-robins traffic to a dead host —
 * and a stale AAAA is the worse of the two, because dual-stack clients prefer
 * IPv6), then verify against the provider rather than trusting the write.
 */
export async function reconcileAddressRecords(
  options: ReconcileAddressRecordsOptions,
): Promise<AddressRecordReport> {
  const { provider, zone, fqdn, ipv4, ipv6, ttl = 600 } = options
  const report: AddressRecordReport = { published: [], warnings: [] }

  const families: Array<{ type: 'A' | 'AAAA'; content: string }> = [{ type: 'A', content: ipv4 }]
  if (ipv6 && hostAcceptsIpv6(fqdn)) families.push({ type: 'AAAA', content: ipv6 })

  // Before any write: an apex parking ALIAS would otherwise make the A record
  // a conflict, and the parking wildcard would keep answering for undeclared
  // hosts. Idempotent, so running it once per hostname costs one listing.
  const parking = await removeParkingRecords(provider, zone)
  report.removedParking = parking.removed
  report.warnings.push(...parking.warnings.map(warning => `${zone} parking cleanup: ${warning}`))

  const leftIpv6 = families.length === 1 ? await ipv6RecordsLeftByMove(provider, zone, fqdn, ipv4) : []

  for (const { type, content } of families) {
    const result = await provider.upsertRecord(zone, { name: fqdn, type, content, ttl })
    if (result?.success === false) {
      report.warnings.push(
        `${fqdn} → ${content} failed: ${(result as any).error || result.message || 'unknown error'}`,
      )
      continue
    }

    report.warnings.push(
      ...(await removeStaleServerAddressRecords(provider, zone, fqdn, content, type)).map(
        (warning) => `${fqdn} cleanup: ${warning}`,
      ),
    )

    if (await verifyAddressRecord(provider, zone, fqdn, content, type)) {
      report.published.push({ fqdn, type, content })
      if (type === 'A') report.warnings.push(...await removeIpv6LeftByMove(provider, zone, fqdn, leftIpv6))
    }
    else
      report.warnings.push(
        `${fqdn} → ${content} reported success at ${provider.name} but no matching ${type} record exists — create it manually: ${type} ${fqdn} → ${content}`,
      )
  }

  return report
}

/**
 * Best-effort post-write check that the record exists at the provider.
 *
 * Returns true when the provider offers no list API or the listing itself
 * fails: verification must never turn a possibly-good write into a false
 * alarm. It exists to catch phantom successes — an upsert that reported OK
 * while editing the wrong record — at providers that can list their zone.
 *
 * The listing is deliberately untyped. Typed listings map to endpoints like
 * Porkbun's retrieveByNameType, whose subdomain-less form returns apex records
 * only, which made verification blind to every non-apex record.
 */
export async function verifyAddressRecord(
  provider: DnsProvider,
  zone: string,
  fqdn: string,
  content: string,
  recordType: 'A' | 'AAAA',
): Promise<boolean> {
  try {
    if (typeof provider?.listRecords !== 'function') return true

    const listed = await provider.listRecords(zone)
    if (!listed?.success || !Array.isArray(listed.records)) return true

    return listed.records.some((record) => {
      const name = typeof record?.name === 'string' ? record.name.replace(/\.$/, '') : ''
      return record?.type === recordType && name === fqdn && record?.content === content
    })
  }
  catch {
    return true
  }
}
