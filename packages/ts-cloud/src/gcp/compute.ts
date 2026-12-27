import type { GcpClient, GcpClientOptions } from './client'
import { GcpClient as Client } from './client'

const COMPUTE_BASE = 'https://compute.googleapis.com/compute/v1'

export interface GcpComputeInstance {
  id: string
  name: string
  zone: string
  region: string
  machineType: string
  status: string
  internalIp?: string
  externalIp?: string
  labels: Record<string, string>
  tags: string[]
  creationTimestamp?: string
  disks: Array<{ source?: string, boot?: boolean, diskSizeGb?: number, type?: string }>
  cpuPlatform?: string
}

export interface GcpComputeDisk {
  id: string
  name: string
  zone: string
  region: string
  sizeGb: number
  status: string
  type: string
  users: string[]
  labels: Record<string, string>
  creationTimestamp?: string
}

export interface GcpFirewallRule {
  id: string
  name: string
  network: string
  direction: 'INGRESS' | 'EGRESS'
  priority: number
  disabled: boolean
  sourceRanges: string[]
  destinationRanges: string[]
  targetTags: string[]
  allowed: Array<{ IPProtocol: string, ports?: string[] }>
  denied: Array<{ IPProtocol: string, ports?: string[] }>
}

export interface GcpNetwork {
  id: string
  name: string
  autoCreateSubnetworks?: boolean
  subnetworks: string[]
  routingMode?: string
  creationTimestamp?: string
}

function lastSegment(url?: string): string {
  if (!url) return ''
  const parts = url.split('/')
  return parts[parts.length - 1] || ''
}

function regionFromZone(zone: string): string {
  const parts = zone.split('-')
  return parts.length >= 3 ? parts.slice(0, 2).join('-') : zone
}

export class GcpComputeClient {
  private readonly client: GcpClient

  constructor(clientOrOptions: GcpClient | GcpClientOptions = {}) {
    this.client = clientOrOptions instanceof Client ? clientOrOptions : new Client(clientOrOptions)
  }

  async listInstances(projectId: string = this.client.projectId): Promise<GcpComputeInstance[]> {
    const out: GcpComputeInstance[] = []
    let pageToken: string | undefined

    do {
      const data = await this.client.requestJson<{
        items?: Record<string, { instances?: any[] }>
        nextPageToken?: string
      }>(`${COMPUTE_BASE}/projects/${encodeURIComponent(projectId)}/aggregated/instances`, {
        query: pageToken ? { pageToken } : undefined,
      })

      for (const scope of Object.values(data.items || {})) {
        for (const inst of scope.instances || []) {
          const zone = lastSegment(inst.zone)
          const nic = Array.isArray(inst.networkInterfaces) ? inst.networkInterfaces[0] : undefined
          const accessConfig = Array.isArray(nic?.accessConfigs) ? nic.accessConfigs[0] : undefined
          out.push({
            id: String(inst.id || inst.name),
            name: String(inst.name || ''),
            zone,
            region: regionFromZone(zone),
            machineType: lastSegment(inst.machineType),
            status: String(inst.status || 'UNKNOWN'),
            internalIp: nic?.networkIP,
            externalIp: accessConfig?.natIP,
            labels: inst.labels || {},
            tags: inst.tags?.items || [],
            creationTimestamp: inst.creationTimestamp,
            cpuPlatform: inst.cpuPlatform,
            disks: (inst.disks || []).map((d: any) => ({
              source: d.source ? lastSegment(d.source) : undefined,
              boot: Boolean(d.boot),
              diskSizeGb: d.diskSizeGb ? Number(d.diskSizeGb) : undefined,
              type: d.type,
            })),
          })
        }
      }

      pageToken = data.nextPageToken
    } while (pageToken)

    return out
  }

  async listDisks(projectId: string = this.client.projectId): Promise<GcpComputeDisk[]> {
    const out: GcpComputeDisk[] = []
    let pageToken: string | undefined

    do {
      const data = await this.client.requestJson<{
        items?: Record<string, { disks?: any[] }>
        nextPageToken?: string
      }>(`${COMPUTE_BASE}/projects/${encodeURIComponent(projectId)}/aggregated/disks`, {
        query: pageToken ? { pageToken } : undefined,
      })

      for (const scope of Object.values(data.items || {})) {
        for (const disk of scope.disks || []) {
          const zone = lastSegment(disk.zone)
          out.push({
            id: String(disk.id || disk.name),
            name: String(disk.name || ''),
            zone,
            region: regionFromZone(zone),
            sizeGb: Number(disk.sizeGb || 0),
            status: String(disk.status || 'UNKNOWN'),
            type: lastSegment(disk.type),
            users: Array.isArray(disk.users) ? disk.users.map((u: string) => lastSegment(u)) : [],
            labels: disk.labels || {},
            creationTimestamp: disk.creationTimestamp,
          })
        }
      }

      pageToken = data.nextPageToken
    } while (pageToken)

    return out
  }

  async listFirewalls(projectId: string = this.client.projectId): Promise<GcpFirewallRule[]> {
    const items = await this.client.paginate<any>(
      `${COMPUTE_BASE}/projects/${encodeURIComponent(projectId)}/global/firewalls`,
      'items',
    )
    return items.map(fw => ({
      id: String(fw.id || fw.name),
      name: String(fw.name || ''),
      network: lastSegment(fw.network),
      direction: fw.direction === 'EGRESS' ? 'EGRESS' : 'INGRESS',
      priority: Number(fw.priority ?? 1000),
      disabled: Boolean(fw.disabled),
      sourceRanges: fw.sourceRanges || [],
      destinationRanges: fw.destinationRanges || [],
      targetTags: fw.targetTags || [],
      allowed: fw.allowed || [],
      denied: fw.denied || [],
    }))
  }

  async listNetworks(projectId: string = this.client.projectId): Promise<GcpNetwork[]> {
    const items = await this.client.paginate<any>(
      `${COMPUTE_BASE}/projects/${encodeURIComponent(projectId)}/global/networks`,
      'items',
    )
    return items.map(net => ({
      id: String(net.id || net.name),
      name: String(net.name || ''),
      autoCreateSubnetworks: net.autoCreateSubnetworks,
      subnetworks: (net.subnetworks || []).map((s: string) => lastSegment(s)),
      routingMode: net.routingConfig?.routingMode,
      creationTimestamp: net.creationTimestamp,
    }))
  }

  async startInstance(zone: string, instance: string, projectId: string = this.client.projectId): Promise<{ name: string, status: string }> {
    return this.client.requestJson(
      `${COMPUTE_BASE}/projects/${encodeURIComponent(projectId)}/zones/${encodeURIComponent(zone)}/instances/${encodeURIComponent(instance)}/start`,
      { method: 'POST' },
    )
  }

  async stopInstance(zone: string, instance: string, projectId: string = this.client.projectId): Promise<{ name: string, status: string }> {
    return this.client.requestJson(
      `${COMPUTE_BASE}/projects/${encodeURIComponent(projectId)}/zones/${encodeURIComponent(zone)}/instances/${encodeURIComponent(instance)}/stop`,
      { method: 'POST' },
    )
  }

  async resetInstance(zone: string, instance: string, projectId: string = this.client.projectId): Promise<{ name: string, status: string }> {
    return this.client.requestJson(
      `${COMPUTE_BASE}/projects/${encodeURIComponent(projectId)}/zones/${encodeURIComponent(zone)}/instances/${encodeURIComponent(instance)}/reset`,
      { method: 'POST' },
    )
  }
}
