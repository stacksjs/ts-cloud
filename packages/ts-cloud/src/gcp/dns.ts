import type { GcpClient, GcpClientOptions } from './client'
import { GcpClient as Client } from './client'

const DNS_BASE = 'https://dns.googleapis.com/dns/v1'

export interface GcpDnsManagedZone {
  id: string
  name: string
  dnsName: string
  description?: string
  visibility?: string
  nameServers: string[]
  creationTime?: string
}

export class GcpDnsClient {
  private readonly client: GcpClient

  constructor(clientOrOptions: GcpClient | GcpClientOptions = {}) {
    this.client = clientOrOptions instanceof Client ? clientOrOptions : new Client(clientOrOptions)
  }

  async listManagedZones(projectId: string = this.client.projectId): Promise<GcpDnsManagedZone[]> {
    const items = await this.client.paginate<any>(
      `${DNS_BASE}/projects/${encodeURIComponent(projectId)}/managedZones`,
      'managedZones',
    )
    return items.map(z => ({
      id: String(z.id || z.name),
      name: String(z.name || ''),
      dnsName: String(z.dnsName || ''),
      description: z.description,
      visibility: z.visibility,
      nameServers: z.nameServers || [],
      creationTime: z.creationTime,
    }))
  }
}
