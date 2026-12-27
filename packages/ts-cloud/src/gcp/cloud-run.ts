import type { GcpClient, GcpClientOptions } from './client'
import { GcpClient as Client } from './client'

const RUN_BASE = 'https://run.googleapis.com/v2'

export interface GcpCloudRunService {
  name: string
  shortName: string
  region: string
  uri?: string
  ingress?: string
  latestReadyRevision?: string
  updateTime?: string
  labels: Record<string, string>
  minInstanceCount?: number
  maxInstanceCount?: number
}

export class GcpCloudRunClient {
  private readonly client: GcpClient

  constructor(clientOrOptions: GcpClient | GcpClientOptions = {}) {
    this.client = clientOrOptions instanceof Client ? clientOrOptions : new Client(clientOrOptions)
  }

  async listServices(projectId: string = this.client.projectId, location = '-'): Promise<GcpCloudRunService[]> {
    const items = await this.client.paginate<any>(
      `${RUN_BASE}/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/services`,
      'services',
    )

    return items.map((svc) => {
      const name = String(svc.name || '')
      const parts = name.split('/')
      const locIdx = parts.indexOf('locations')
      const region = locIdx >= 0 ? (parts[locIdx + 1] || location) : location
      const shortName = parts[parts.length - 1] || name
      return {
        name,
        shortName,
        region,
        uri: svc.uri,
        ingress: svc.ingress,
        latestReadyRevision: svc.latestReadyRevision,
        updateTime: svc.updateTime,
        labels: svc.labels || {},
        minInstanceCount: svc.template?.scaling?.minInstanceCount,
        maxInstanceCount: svc.template?.scaling?.maxInstanceCount,
      }
    })
  }
}
