import type { CollectorResult, UnifiedMetricSeries, UnifiedPostureFinding, UnifiedResource, UnifiedResourceStatus, UnifiedSpendEntry } from './types'
import { HetznerClient } from '../drivers/hetzner/client'
import { getRegionLocation } from './regions'

export interface HetznerCollectorConfig {
  token: string
  label?: string
  includeMetrics?: boolean
  metricWindowMinutes?: number
  /** Approximate EUR-to-USD multiplier for unified spend views. Default: 1.08. */
  eurToUsd?: number
}

function mapHetznerStatus(status?: string): UnifiedResourceStatus {
  switch ((status || '').toLowerCase()) {
    case 'running':
    case 'available': return 'running'
    case 'off':
    case 'stopping': return 'stopped'
    case 'initializing':
    case 'starting':
    case 'migrating':
    case 'rebuilding': return 'provisioning'
    default: return 'unknown'
  }
}

export async function collectHetznerProject(config: HetznerCollectorConfig): Promise<CollectorResult> {
  const client = new HetznerClient({ apiToken: config.token })
  const accountLabel = config.label || 'hetzner-default'
  const eurToUsd = config.eurToUsd ?? 1.08
  const resources: UnifiedResource[] = []
  const metrics: UnifiedMetricSeries[] = []
  const spend: UnifiedSpendEntry[] = []
  const findings: UnifiedPostureFinding[] = []
  const warnings: string[] = []

  const [servers, volumes, loadBalancers, firewalls, networks, floatingIps] = await Promise.all([
    client.listServers().catch((e) => {
      warnings.push(`Hetzner servers: ${e?.message || e}`)
      return []
    }),
    client.listVolumes().catch((e) => {
      warnings.push(`Hetzner volumes: ${e?.message || e}`)
      return []
    }),
    client.listLoadBalancers().catch((e) => {
      warnings.push(`Hetzner load balancers: ${e?.message || e}`)
      return []
    }),
    client.listFirewalls().catch((e) => {
      warnings.push(`Hetzner firewalls: ${e?.message || e}`)
      return []
    }),
    client.listNetworks().catch((e) => {
      warnings.push(`Hetzner networks: ${e?.message || e}`)
      return []
    }),
    client.listFloatingIps().catch((e) => {
      warnings.push(`Hetzner floating IPs: ${e?.message || e}`)
      return []
    }),
  ])

  let computeMonthlyCents = 0
  let volumeMonthlyCents = 0

  for (const srv of servers) {
    const region = srv.datacenter?.location?.name || 'fsn1'
    const priceObj = srv.server_type?.prices?.find(p => p.location === region) || srv.server_type?.prices?.[0]
    const eurMonthly = Number.parseFloat(priceObj?.price_monthly?.gross || '0')
    const usdCents = Math.round(eurMonthly * eurToUsd * 100)
    computeMonthlyCents += usdCents

    const id = `hetzner:${accountLabel}:server:${srv.id}`
    resources.push({
      id,
      externalId: String(srv.id),
      provider: 'hetzner',
      accountLabel,
      kind: 'compute',
      name: srv.name,
      region,
      location: getRegionLocation('hetzner', region),
      status: mapHetznerStatus(srv.status),
      instanceType: srv.server_type?.name,
      vcpus: srv.server_type?.cores,
      memoryMb: srv.server_type?.memory ? Math.round(srv.server_type.memory * 1024) : undefined,
      diskGb: srv.server_type?.disk,
      ipv4: srv.public_net?.ipv4?.ip,
      ipv6: srv.public_net?.ipv6?.ip,
      monthlyEstimateCents: usdCents,
      tags: srv.labels || {},
      metadata: {
        datacenter: srv.datacenter?.name,
        architecture: srv.server_type?.architecture,
      },
    })

    if (config.includeMetrics !== false && srv.status === 'running') {
      try {
        const end = new Date()
        const start = new Date(end.getTime() - (config.metricWindowMinutes ?? 60) * 60_000)
        const m = await client.getServerMetrics(srv.id, {
          types: ['cpu', 'network'],
          start,
          end,
        })
        const cpuValues = m?.time_series?.cpu?.values || []
        if (cpuValues.length > 0) {
          metrics.push({
            resourceId: id,
            provider: 'hetzner',
            metric: 'cpu_pct',
            unit: 'percent',
            points: cpuValues.map(([ts, val]) => ({
              timestamp: new Date(ts * 1000).toISOString(),
              value: Math.round(Number.parseFloat(val) * 100) / 100,
            })),
          })
        }
      }
      catch {
        // Skip metric failures per server
      }
    }
  }

  for (const vol of volumes) {
    const region = vol.location?.name || 'fsn1'
    const id = `hetzner:${accountLabel}:volume:${vol.id}`
    const estCents = Math.round(vol.size * 5.2 * eurToUsd)
    volumeMonthlyCents += estCents
    const attached = Boolean(vol.server)

    resources.push({
      id,
      externalId: String(vol.id),
      provider: 'hetzner',
      accountLabel,
      kind: 'volume',
      name: vol.name,
      region,
      location: getRegionLocation('hetzner', region),
      status: attached ? 'running' : 'stopped',
      diskGb: vol.size,
      monthlyEstimateCents: estCents,
      tags: vol.labels || {},
      metadata: { serverId: vol.server, linuxDevice: vol.linux_device },
    })

    if (!attached) {
      findings.push({
        id: `posture:${id}:unattached`,
        provider: 'hetzner',
        accountLabel,
        resourceId: id,
        resourceName: vol.name,
        severity: 'low',
        category: 'cost',
        title: 'Unattached Hetzner Volume',
        description: `Hetzner volume ${vol.name} (${vol.size} GB) in ${region} is not attached to any server.`,
        remediation: 'Attach to an active server or delete if no longer needed.',
      })
    }
  }

  for (const lb of loadBalancers) {
    const region = 'fsn1'
    resources.push({
      id: `hetzner:${accountLabel}:lb:${lb.id}`,
      externalId: String(lb.id),
      provider: 'hetzner',
      accountLabel,
      kind: 'loadbalancer',
      name: lb.name,
      region,
      location: getRegionLocation('hetzner', region),
      status: 'running',
      ipv4: lb.public_net?.ipv4?.ip,
      tags: {},
      metadata: {},
    })
  }

  for (const fw of firewalls) {
    const id = `hetzner:${accountLabel}:fw:${fw.id}`
    resources.push({
      id,
      externalId: String(fw.id),
      provider: 'hetzner',
      accountLabel,
      kind: 'firewall',
      name: fw.name,
      region: 'fsn1',
      location: getRegionLocation('hetzner', 'fsn1'),
      status: 'running',
      tags: fw.labels || {},
      metadata: { rules: fw.rules?.length ?? 0 },
    })
    for (const rule of fw.rules || []) {
      const openWorld = (rule.source_ips || []).includes('0.0.0.0/0')
      if (rule.direction === 'in' && openWorld && ['5432', '3306', '6379'].includes(String(rule.port))) {
        findings.push({
          id: `posture:${id}:port-${rule.port}`,
          provider: 'hetzner',
          accountLabel,
          resourceId: id,
          resourceName: fw.name,
          severity: 'critical',
          category: 'network',
          title: `Hetzner firewall exposes DB port ${rule.port} publicly`,
          description: `Firewall ${fw.name} allows 0.0.0.0/0 inbound access to port ${rule.port}.`,
          remediation: 'Restrict database port rules to private Hetzner Network CIDRs only.',
        })
      }
    }
  }

  for (const net of networks) {
    resources.push({
      id: `hetzner:${accountLabel}:net:${net.id}`,
      externalId: String(net.id),
      provider: 'hetzner',
      accountLabel,
      kind: 'network',
      name: net.name,
      region: 'fsn1',
      location: getRegionLocation('hetzner', 'fsn1'),
      status: 'running',
      tags: {},
      metadata: { ipRange: net.ip_range },
    })
  }

  for (const ip of floatingIps) {
    const id = `hetzner:${accountLabel}:ip:${ip.id}`
    const assigned = Boolean(ip.server)
    resources.push({
      id,
      externalId: String(ip.id),
      provider: 'hetzner',
      accountLabel,
      kind: 'ip',
      name: ip.name || ip.ip,
      region: ip.home_location?.name || 'fsn1',
      location: getRegionLocation('hetzner', ip.home_location?.name || 'fsn1'),
      status: assigned ? 'running' : 'stopped',
      ipv4: ip.type === 'ipv4' ? ip.ip : undefined,
      ipv6: ip.type === 'ipv6' ? ip.ip : undefined,
      tags: ip.labels || {},
      metadata: { serverId: ip.server },
    })
    if (!assigned) {
      findings.push({
        id: `posture:${id}:unassigned-ip`,
        provider: 'hetzner',
        accountLabel,
        resourceId: id,
        resourceName: ip.name || ip.ip,
        severity: 'low',
        category: 'cost',
        title: 'Unassigned Floating IP',
        description: `Floating IP ${ip.ip} is not assigned to any Hetzner server.`,
        remediation: 'Release unused Floating IPs to avoid monthly IP charges.',
      })
    }
  }

  const now = new Date()
  const dayFraction = Math.max(1, now.getUTCDate()) / new Date(now.getUTCFullYear(), now.getUTCMonth() + 1, 0).getUTCDate()

  if (computeMonthlyCents > 0) {
    spend.push({
      provider: 'hetzner',
      accountLabel,
      service: 'Hetzner Cloud Servers',
      amountCents: Math.round(computeMonthlyCents * dayFraction),
      projectedMonthCents: computeMonthlyCents,
      currency: 'USD',
    })
  }
  if (volumeMonthlyCents > 0) {
    spend.push({
      provider: 'hetzner',
      accountLabel,
      service: 'Hetzner Volumes',
      amountCents: Math.round(volumeMonthlyCents * dayFraction),
      projectedMonthCents: volumeMonthlyCents,
      currency: 'USD',
    })
  }

  return {
    provider: 'hetzner',
    accountLabel,
    resources,
    metrics,
    spend,
    findings,
    warnings,
    collectedAt: new Date().toISOString(),
  }
}
