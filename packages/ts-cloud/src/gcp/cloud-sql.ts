import type { GcpClient, GcpClientOptions } from './client'
import { GcpClient as Client } from './client'

const SQL_BASE = 'https://sqladmin.googleapis.com/v1'

export interface GcpCloudSqlInstance {
  name: string
  project: string
  region: string
  databaseVersion: string
  state: string
  tier: string
  storageGb: number
  availabilityType?: string
  backupEnabled: boolean
  ipv4?: string
  privateIp?: string
  labels: Record<string, string>
  createTime?: string
}

export class GcpCloudSqlClient {
  private readonly client: GcpClient

  constructor(clientOrOptions: GcpClient | GcpClientOptions = {}) {
    this.client = clientOrOptions instanceof Client ? clientOrOptions : new Client(clientOrOptions)
  }

  async listInstances(projectId: string = this.client.projectId): Promise<GcpCloudSqlInstance[]> {
    const items = await this.client.paginate<any>(
      `${SQL_BASE}/projects/${encodeURIComponent(projectId)}/instances`,
      'items',
    )

    return items.map((inst) => {
      const addresses = Array.isArray(inst.ipAddresses) ? inst.ipAddresses : []
      const primary = addresses.find((a: any) => a.type === 'PRIMARY')
      const priv = addresses.find((a: any) => a.type === 'PRIVATE')
      return {
        name: String(inst.name || ''),
        project: String(inst.project || projectId),
        region: String(inst.region || ''),
        databaseVersion: String(inst.databaseVersion || ''),
        state: String(inst.state || 'UNKNOWN'),
        tier: String(inst.settings?.tier || ''),
        storageGb: Number(inst.settings?.dataDiskSizeGb || 0),
        availabilityType: inst.settings?.availabilityType,
        backupEnabled: Boolean(inst.settings?.backupConfiguration?.enabled),
        ipv4: primary?.ipAddress,
        privateIp: priv?.ipAddress,
        labels: inst.settings?.userLabels || {},
        createTime: inst.createTime,
      }
    })
  }
}
