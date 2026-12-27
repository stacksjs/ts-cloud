import type { DnsProvider, DnsRecord, DnsRecordResult } from '../../src/dns/types'
import { describe, expect, it } from 'bun:test'
import {
  collectServerDnsDomains,
  hostAcceptsIpv6,
  isParkingRecord,
  normalizePublicIpv6,
  reconcileAddressRecords,
  removeAddressRecords,
  removeParkingRecords,
  removeStaleServerAddressRecords,
} from '../../src/deploy/server-dns'

describe('collectServerDnsDomains', () => {
  it('includes server, process, and redirect-only sites', () => {
    expect([
      ...collectServerDnsDomains({
        static: { domain: 'example.com', deploy: 'server' },
        api: { domain: 'example.com', start: 'bun server.ts' },
        redirect: { domain: 'www.example.com', redirect: 'https://example.com' },
        bucket: { domain: 'assets.example.com', deploy: 's3' },
      }),
    ]).toEqual(['example.com', 'www.example.com'])
  })
})

describe('removeStaleServerAddressRecords', () => {
  it('removes duplicate stale addresses only for the managed hostname', async () => {
    const records: DnsRecordResult[] = [
      { id: '1', name: 'www', type: 'A', content: '178.105.248.188' },
      { id: '2', name: 'www', type: 'A', content: '49.12.8.203' },
      { id: '3', name: 'api', type: 'A', content: '49.12.8.203' },
    ]
    const deleted: DnsRecordResult[] = []
    const listTypes: Array<string | undefined> = []
    const provider = {
      listRecords: async (_zone: string, type?: string) => {
        listTypes.push(type)
        return { success: true, records }
      },
      deleteRecord: async (_zone: string, record: DnsRecord) => {
        deleted.push(record)
        return { success: true }
      },
    } as unknown as DnsProvider

    expect(
      await removeStaleServerAddressRecords(provider, 'example.com', 'www.example.com', '178.105.248.188'),
    ).toEqual([])
    expect(listTypes).toEqual([undefined])
    expect(deleted).toEqual([{ id: '2', name: 'www', type: 'A', content: '49.12.8.203' }])
  })

  it('preserves records when the desired address is not visible yet', async () => {
    let deletes = 0
    const provider = {
      listRecords: async () => ({
        success: true,
        records: [
          { name: '@', type: 'A', content: '192.0.2.1' },
          { name: '@', type: 'A', content: '192.0.2.2' },
        ],
      }),
      deleteRecord: async () => {
        deletes += 1
        return { success: true }
      },
    } as unknown as DnsProvider

    expect(await removeStaleServerAddressRecords(provider, 'example.com', 'example.com', '178.105.248.188')).toEqual([])
    expect(deletes).toBe(0)
  })

  it('cleans stale AAAA records without touching the A records', async () => {
    // A stale AAAA is the dangerous one: dual-stack clients prefer IPv6, so a
    // leftover address keeps taking traffic long after the box moved.
    const records: DnsRecordResult[] = [
      { id: '1', name: '@', type: 'AAAA', content: '2a01:4f8:c014:6186::1' },
      { id: '2', name: '@', type: 'AAAA', content: '2a01:4f8:dead:beef::1' },
      { id: '3', name: '@', type: 'A', content: '49.12.8.203' },
    ]
    const deleted: DnsRecordResult[] = []
    const provider = {
      listRecords: async () => ({ success: true, records }),
      deleteRecord: async (_zone: string, record: DnsRecord) => {
        deleted.push(record as DnsRecordResult)
        return { success: true }
      },
    } as unknown as DnsProvider

    expect(
      await removeStaleServerAddressRecords(
        provider,
        'example.com',
        'example.com',
        '2a01:4f8:c014:6186::1',
        'AAAA',
      ),
    ).toEqual([])
    expect(deleted).toEqual([{ id: '2', name: '@', type: 'AAAA', content: '2a01:4f8:dead:beef::1' }])
  })
})

describe('normalizePublicIpv6', () => {
  it('turns a reported /64 into the address the box actually holds', () => {
    // Hetzner's API reports the block, not the address; publishing the block
    // verbatim gives an AAAA record nothing answers on.
    expect(normalizePublicIpv6('2a01:4f8:c014:6186::/64')).toBe('2a01:4f8:c014:6186::1')
  })

  it('passes a plain address through untouched', () => {
    // AWS reports one address per network interface, already usable.
    expect(normalizePublicIpv6('2600:1f18:6210:cd00:aaaa::5')).toBe('2600:1f18:6210:cd00:aaaa::5')
  })

  it('has nothing to say about a missing or empty address', () => {
    expect(normalizePublicIpv6(undefined)).toBeUndefined()
    expect(normalizePublicIpv6('')).toBeUndefined()
    expect(normalizePublicIpv6('   ')).toBeUndefined()
  })
})

describe('hostAcceptsIpv6', () => {
  it('keeps mail hosts on IPv4', () => {
    // The mail server binds IPv4 and the box's v6 address has no PTR, so an
    // AAAA here turns deliveries into deferrals.
    for (const host of ['mail.example.com', 'smtp.example.com', 'imap.example.com', 'mx.example.com'])
      expect(hostAcceptsIpv6(host)).toBe(false)
  })

  it('allows every web host', () => {
    for (const host of ['example.com', 'www.example.com', 'dashboard.example.com', 'mailbox.example.com'])
      expect(hostAcceptsIpv6(host)).toBe(true)
  })
})

describe('reconcileAddressRecords', () => {
  interface Written { type: string; content: string }

  function providerWith(records: DnsRecordResult[], written: Written[]) {
    return {
      name: 'test',
      listRecords: async () => ({ success: true, records }),
      upsertRecord: async (_zone: string, record: DnsRecord) => {
        written.push({ type: record.type, content: record.content })
        records.push({ id: String(records.length + 1), name: record.name, type: record.type, content: record.content })
        return { success: true }
      },
      deleteRecord: async () => ({ success: true }),
    } as unknown as DnsProvider
  }

  it('publishes both families when the box has an IPv6 address', async () => {
    const written: Written[] = []
    const report = await reconcileAddressRecords({
      provider: providerWith([], written),
      zone: 'example.com',
      fqdn: 'example.com',
      ipv4: '178.105.248.188',
      ipv6: '2a01:4f8:c014:6186::1',
    })

    expect(written).toEqual([
      { type: 'A', content: '178.105.248.188' },
      { type: 'AAAA', content: '2a01:4f8:c014:6186::1' },
    ])
    expect(report.published.map(r => r.type)).toEqual(['A', 'AAAA'])
    expect(report.warnings).toEqual([])
  })

  it('publishes IPv4 only for a mail host, even on a dual-stack box', async () => {
    const written: Written[] = []
    const report = await reconcileAddressRecords({
      provider: providerWith([], written),
      zone: 'example.com',
      fqdn: 'mail.example.com',
      ipv4: '178.105.248.188',
      ipv6: '2a01:4f8:c014:6186::1',
    })

    expect(written).toEqual([{ type: 'A', content: '178.105.248.188' }])
    expect(report.published.map(r => r.type)).toEqual(['A'])
  })

  it('skips the AAAA pass entirely when the box has no IPv6', async () => {
    const written: Written[] = []
    await reconcileAddressRecords({
      provider: providerWith([], written),
      zone: 'example.com',
      fqdn: 'example.com',
      ipv4: '178.105.248.188',
    })

    expect(written).toEqual([{ type: 'A', content: '178.105.248.188' }])
  })

  it('reports a failed write instead of claiming the record is published', async () => {
    const provider = {
      name: 'test',
      listRecords: async () => ({ success: true, records: [] }),
      upsertRecord: async () => ({ success: false, message: 'zone is locked' }),
      deleteRecord: async () => ({ success: true }),
    } as unknown as DnsProvider

    const report = await reconcileAddressRecords({
      provider,
      zone: 'example.com',
      fqdn: 'example.com',
      ipv4: '178.105.248.188',
      ipv6: '2a01:4f8:c014:6186::1',
    })

    expect(report.published).toEqual([])
    expect(report.warnings).toHaveLength(2)
    expect(report.warnings[0]).toContain('zone is locked')
  })

  it('catches a phantom success — an upsert that reported OK but wrote nothing', async () => {
    const provider = {
      name: 'test',
      listRecords: async () => ({ success: true, records: [] }),
      upsertRecord: async () => ({ success: true }),
      deleteRecord: async () => ({ success: true }),
    } as unknown as DnsProvider

    const report = await reconcileAddressRecords({
      provider,
      zone: 'example.com',
      fqdn: 'example.com',
      ipv4: '178.105.248.188',
    })

    expect(report.published).toEqual([])
    expect(report.warnings[0]).toContain('no matching A record exists')
  })
})

describe('removeAddressRecords', () => {
  function zone(records: DnsRecordResult[], failDelete?: string) {
    const deleted: DnsRecordResult[] = []
    const provider = {
      name: 'fake',
      listRecords: async () => ({ success: true, records }),
      deleteRecord: async (_zone: string, record: DnsRecordResult) => {
        if (record.id === failDelete) return { success: false, message: 'locked' }
        deleted.push(record)
        return { success: true }
      },
    } as unknown as DnsProvider
    return { provider, deleted }
  }

  it('deletes the A and AAAA records of exactly one host, however the provider names them', async () => {
    const records: DnsRecordResult[] = [
      { id: '1', name: 'pr-1', type: 'A', content: '1.2.3.4' },
      { id: '2', name: 'pr-1.example.com.', type: 'AAAA', content: '2a01::1' },
      { id: '3', name: 'pr-1', type: 'TXT', content: 'keep' },
      { id: '4', name: 'pr-12', type: 'A', content: '1.2.3.4' },
      { id: '5', name: 'docs.pr-1', type: 'A', content: '1.2.3.4' },
      { id: '6', name: '@', type: 'A', content: '1.2.3.4' },
    ]
    const { provider, deleted } = zone(records)
    const result = await removeAddressRecords(provider, 'example.com', 'pr-1.example.com')

    expect(deleted.map(r => r.id)).toEqual(['1', '2'])
    expect(result).toEqual({ removed: [records[0], records[1]], warnings: [] })
  })

  it('reports a record it could not delete, rather than claiming it is gone', async () => {
    const { provider } = zone([{ id: '1', name: 'pr-1', type: 'A', content: '1.2.3.4' }], '1')
    expect(await removeAddressRecords(provider, 'example.com', 'pr-1.example.com')).toEqual({
      removed: [],
      warnings: ['could not remove A pr-1.example.com 1.2.3.4: locked'],
    })
  })
})

describe('registrar parking records', () => {
  const zone = (): DnsRecordResult[] => [
    { id: '1', name: 'example.com', type: 'ALIAS', content: 'pixie.porkbun.com' },
    { id: '2', name: '*.example.com', type: 'CNAME', content: 'pixie.porkbun.com.' },
    { id: '3', name: 'docs.example.com', type: 'CNAME', content: 'cname.vercel-dns.com' },
    { id: '4', name: 'example.com', type: 'NS', content: 'maceio.porkbun.com' },
    { id: '5', name: 'old.example.com', type: 'CNAME', content: 'uixie.porkbun.com' },
  ]

  function provider(records: DnsRecordResult[], deleted: string[], failIds: string[] = []) {
    return {
      name: 'test',
      listRecords: async () => ({ success: true, records }),
      upsertRecord: async (_zone: string, record: DnsRecord) => {
        records.push({ id: `n${records.length}`, name: record.name, type: record.type, content: record.content })
        return { success: true }
      },
      deleteRecord: async (_zone: string, record: DnsRecordResult) => {
        if (failIds.includes(record.id!)) return { success: false, message: 'locked' }
        deleted.push(record.id!)
        const at = records.findIndex(r => r.id === record.id)
        if (at >= 0) records.splice(at, 1)
        return { success: true }
      },
    } as unknown as DnsProvider
  }

  it('recognises only ALIAS/CNAME records aimed at a parking host', () => {
    expect(zone().map(isParkingRecord)).toEqual([true, true, false, false, true])
  })

  it('removes the parking apex ALIAS and wildcard, and leaves the owner\'s records', async () => {
    const deleted: string[] = []
    const result = await removeParkingRecords(provider(zone(), deleted), 'example.com')
    expect(deleted).toEqual(['1', '2', '5'])
    expect(result.warnings).toEqual([])
  })

  it('reports a parking record it could not delete', async () => {
    const deleted: string[] = []
    const result = await removeParkingRecords(provider(zone(), deleted, ['2']), 'example.com')
    expect(deleted).toEqual(['1', '5'])
    expect(result.warnings).toEqual(['could not remove parking CNAME *.example.com → pixie.porkbun.com.: locked'])
  })

  it('clears parking before publishing the box address', async () => {
    const records = zone()
    const deleted: string[] = []
    const report = await reconcileAddressRecords({
      provider: provider(records, deleted),
      zone: 'example.com',
      fqdn: 'example.com',
      ipv4: '178.105.248.188',
    })
    expect(deleted).toEqual(['1', '2', '5'])
    expect(report.removedParking?.map(r => r.id)).toEqual(['1', '2', '5'])
    expect(report.published).toEqual([{ fqdn: 'example.com', type: 'A', content: '178.105.248.188' }])
    expect(records.map(r => r.id)).toEqual(['3', '4', 'n2'])
  })
})

describe('moving a hostname to a server without IPv6', () => {
  /** A zone that starts with `records` and applies every write. */
  function zoneWith(records: DnsRecordResult[], refuse?: 'write' | 'delete') {
    const state = [...records]
    const provider = {
      name: 'test',
      listRecords: async () => ({ success: true, records: [...state] }),
      upsertRecord: async (_zone: string, record: DnsRecord) => {
        if (refuse === 'write') return { success: false, message: 'refused' }
        const at = state.findIndex(r => r.name === record.name && r.type === record.type)
        if (at === -1) state.push({ ...record })
        else state[at] = { ...state[at], ...record }
        return { success: true }
      },
      deleteRecord: async (_zone: string, record: DnsRecord) => {
        if (refuse === 'delete') return { success: false, message: 'refused' }
        state.splice(state.findIndex(r => r.name === record.name && r.type === record.type && r.content === record.content), 1)
        return { success: true }
      },
    } as unknown as DnsProvider
    return { provider, addresses: () => state.map(r => `${r.name} ${r.type} ${r.content}`) }
  }
  const old = (name: string): DnsRecordResult[] => [
    { name, type: 'A', content: '192.0.2.1' },
    { name, type: 'AAAA', content: '2001:db8::1' },
  ]
  const move = (provider: DnsProvider, extra = {}) =>
    reconcileAddressRecords({ provider, zone: 'example.com', fqdn: 'app.example.com', ipv4: '192.0.2.9', ...extra })

  it('removes the previous server\'s AAAA, says so, and leaves other names alone', async () => {
    const zone = zoneWith([...old('app.example.com'), ...old('www.example.com')])
    const report = await move(zone.provider)
    expect(zone.addresses()).toEqual(['app.example.com A 192.0.2.9', 'www.example.com A 192.0.2.1', 'www.example.com AAAA 2001:db8::1'])
    expect(report.warnings).toEqual(['app.example.com moved to a server without IPv6: removed the previous server\'s AAAA 2001:db8::1'])
  })

  it('keeps an AAAA beside an unchanged A record, whose server may well have IPv6', async () => {
    const zone = zoneWith(old('app.example.com'))
    const report = await move(zone.provider, { ipv4: '192.0.2.1' })
    expect(zone.addresses()).toContain('app.example.com AAAA 2001:db8::1')
    expect(report.warnings).toEqual([])
  })

  it('updates the AAAA instead when the new server has IPv6', async () => {
    const zone = zoneWith(old('app.example.com'))
    await move(zone.provider, { ipv6: '2001:db8::9' })
    expect(zone.addresses()).toEqual(['app.example.com A 192.0.2.9', 'app.example.com AAAA 2001:db8::9'])
  })

  it('keeps the AAAA when the new A record could not be written, and reports one it cannot remove', async () => {
    const unwritten = zoneWith(old('app.example.com'), 'write')
    await move(unwritten.provider)
    expect(unwritten.addresses()).toEqual(['app.example.com A 192.0.2.1', 'app.example.com AAAA 2001:db8::1'])

    const report = await move(zoneWith(old('app.example.com'), 'delete').provider)
    expect(report.warnings.join()).toContain('AAAA 2001:db8::1 still points at the previous server and could not be removed: refused')
  })
})
