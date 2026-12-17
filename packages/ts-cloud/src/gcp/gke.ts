import type { GcpClient, GcpClientOptions } from './client'
import { GcpClient as Client } from './client'

const GKE_BASE = 'https://container.googleapis.com/v1'

export interface GcpGkeCluster {
  id: string
  name: string
  location: string
  status: string
  currentMasterVersion?: string
  currentNodeVersion?: string
  currentNodeCount: number
  endpoint?: string
  autopilotEnabled: boolean
  labels: Record<string, string>
  createTime?: string
}

export class GcpGkeClient {
  private readonly client: GcpClient

  constructor(clientOrOptions: GcpClient | GcpClientOptions = {}) {
    this.client = clientOrOptions instanceof Client ? clientOrOptions : new Client(clientOrOptions)
  }

  async listClusters(projectId: string = this.client.projectId, location = '-'): Promise<GcpGkeCluster[]> {
    const data = await this.client.requestJson<{ clusters?: any[] }>(
      `${GKE_BASE}/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/clusters`,
    )

    return (data.clusters || []).map(c => ({
      id: String(c.id || c.name),
      name: String(c.name || ''),
      location: String(c.location || c.zone || ''),
      status: String(c.status || 'UNKNOWN'),
      currentMasterVersion: c.currentMasterVersion,
      currentNodeVersion: c.currentNodeVersion,
      currentNodeCount: Number(c.currentNodeCount || 0),
      endpoint: c.endpoint,
      autopilotEnabled: Boolean(c.autopilot?.enabled),
      labels: c.resourceLabels || {},
      createTime: c.createTime,
    }))
  }
}
