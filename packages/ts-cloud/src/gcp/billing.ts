import type { GcpClient, GcpClientOptions } from './client'
import { GcpClient as Client } from './client'

const BILLING_BASE = 'https://cloudbilling.googleapis.com/v1'
const BUDGETS_BASE = 'https://billingbudgets.googleapis.com/v1'

export interface GcpProjectBillingInfo {
  name: string
  projectId: string
  billingAccountName?: string
  billingEnabled: boolean
}

export interface GcpBillingBudget {
  name: string
  displayName: string
  amountUnits: number
  currencyCode: string
  projects: string[]
}

export class GcpBillingClient {
  private readonly client: GcpClient

  constructor(clientOrOptions: GcpClient | GcpClientOptions = {}) {
    this.client = clientOrOptions instanceof Client ? clientOrOptions : new Client(clientOrOptions)
  }

  async getProjectBillingInfo(projectId: string = this.client.projectId): Promise<GcpProjectBillingInfo> {
    const data = await this.client.requestJson<any>(
      `${BILLING_BASE}/projects/${encodeURIComponent(projectId)}/billingInfo`,
    )
    return {
      name: String(data.name || ''),
      projectId: String(data.projectId || projectId),
      billingAccountName: data.billingAccountName,
      billingEnabled: Boolean(data.billingEnabled),
    }
  }

  async listBudgets(billingAccountName: string): Promise<GcpBillingBudget[]> {
    const accountPath = billingAccountName.startsWith('billingAccounts/')
      ? billingAccountName
      : `billingAccounts/${billingAccountName}`
    const items = await this.client.paginate<any>(`${BUDGETS_BASE}/${accountPath}/budgets`, 'budgets')
    return items.map(b => ({
      name: String(b.name || ''),
      displayName: String(b.displayName || ''),
      amountUnits: Number(b.amount?.specifiedAmount?.units || 0),
      currencyCode: String(b.amount?.specifiedAmount?.currencyCode || 'USD'),
      projects: b.budgetFilter?.projects || [],
    }))
  }
}
