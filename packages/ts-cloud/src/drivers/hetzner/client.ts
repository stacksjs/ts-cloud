/**
 * Hetzner Cloud API client
 * @see https://docs.hetzner.cloud/
 */
import type { CloudConfig } from '@ts-cloud/core'
import { resolveHetznerApiToken as resolveToken } from './config'

const DEFAULT_API_URL = 'https://api.hetzner.cloud/v1'

export interface HetznerApiErrorBody {
  error?: {
    code?: string
    message?: string
    details?: unknown
  }
}

export class HetznerApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'HetznerApiError'
  }
}

export class HetznerActionError extends Error {
  constructor(
    message: string,
    readonly action: HetznerAction,
  ) {
    super(message)
    this.name = 'HetznerActionError'
  }
}

export interface HetznerServerTypeLocation {
  id: number
  name: string
  available: boolean
  recommended: boolean
  deprecation?: unknown
}

export interface HetznerServerTypePrice {
  location: string
  price_hourly: { net: string; gross: string }
  price_monthly: { net: string; gross: string }
  included_traffic?: number
  price_per_tb_traffic?: { net: string; gross: string }
}

export interface HetznerServerType {
  id?: number
  name: string
  architecture?: string
  cores?: number
  cpu_type?: string
  category?: string
  deprecated?: boolean
  description?: string
  disk?: number
  memory?: number
  prices?: HetznerServerTypePrice[]
  storage_type?: string
  locations?: HetznerServerTypeLocation[]
}

export interface HetznerServer {
  id: number
  name: string
  status: string
  public_net: {
    // The id is what primary-IP assignment works in terms of; the address
    // itself cannot be moved between servers by value.
    ipv4?: { ip: string; id?: number; dns_ptr?: string }
    ipv6?: { ip: string; id?: number; dns_ptr?: Array<{ ip: string; dns_ptr: string }> }
  }
  private_net?: Array<{ ip: string }>
  labels?: Record<string, string>
  server_type: HetznerServerType
  /** Current API shape. */
  location?: { id?: number; name: string; description?: string; city?: string; country?: string }
  /** Legacy API shape retained for compatibility with recorded fixtures. */
  datacenter?: { name: string; location: { name: string, country?: string } }
  primary_disk_size?: number
  locked?: boolean
}

export interface HetznerFirewall {
  id: number
  name: string
  labels?: Record<string, string>
  rules?: HetznerFirewallRule[]
  applied_to?: Array<{ type: string; server?: { id: number } }>
}

export interface HetznerVolume {
  id: number
  name: string
  size: number
  server: number | null
  location: { name: string }
  linux_device: string
  status: string
  protection: { delete: boolean }
  labels?: Record<string, string>
}

export interface HetznerFirewallRule {
  direction: 'in' | 'out'
  protocol: 'tcp' | 'udp' | 'icmp' | 'esp' | 'gre'
  port?: string
  source_ips: string[]
  description?: string
}

export interface HetznerSshKey {
  id: number
  name: string
  fingerprint: string
  public_key: string
  labels?: Record<string, string>
}

export interface HetznerImage {
  id: number
  type: string
  status: string
  name?: string | null
  description?: string
  /** Size of the disk the image was taken from, in GB. */
  disk_size?: number
  /** Size of the image itself once stored, in GB. */
  image_size?: number | null
  architecture?: string
  created_from?: { id: number; name: string }
  labels?: Record<string, string>
}

export interface HetznerPrimaryIp {
  id: number
  ip: string
  type: 'ipv4' | 'ipv6'
  name?: string
  assignee_id?: number | null
  assignee_type?: string
  auto_delete?: boolean
  /** Current API shape omits this; retained for recorded fixtures. */
  datacenter?: { name: string; location?: { name: string } }
}

/**
 * A Floating IP: an address that can be reassigned between running servers in
 * its home location in one API call, which a primary IP cannot (it moves only
 * while the server is off). The server must also hold it on an interface;
 * Hetzner routes it but does not configure it.
 */
export interface HetznerFloatingIp {
  id: number
  name?: string
  description?: string | null
  /** The address; for IPv6, the routed /64 (`2001:db8:1::/64`). */
  ip: string
  type: 'ipv4' | 'ipv6'
  server: number | null
  home_location: { name: string }
  labels?: Record<string, string>
  protection?: { delete: boolean }
}

export interface HetznerAction {
  id: number
  status: 'running' | 'success' | 'error'
  progress?: number
  error?: { code: string; message: string }
}

export type HetznerServerMetricType = 'cpu' | 'disk' | 'network'

export interface HetznerServerMetrics {
  start: string
  end: string
  step: number
  time_series: Record<string, { values: Array<[number, string]> }>
}

export interface CreateServerOptions {
  name: string
  serverType: string
  image: string
  location?: string
  datacenter?: string
  sshKeys?: number[]
  userData?: string
  labels?: Record<string, string>
  firewalls?: Array<{ firewall: number }>
  /** Private networks to attach the server to (fleet topology). */
  networks?: number[]
}

export interface HetznerNetwork {
  id: number
  name: string
  ip_range: string
}

export interface HetznerLoadBalancer {
  id: number
  name: string
  public_net?: { ipv4?: { ip?: string } }
}

export interface CreateNetworkOptions {
  name: string
  ipRange?: string
  labels?: Record<string, string>
}

export interface CreateLoadBalancerOptions {
  name: string
  /** LB type (e.g. 'lb11'). @default 'lb11' */
  type?: string
  location?: string
  networkZone?: string
  network?: number
  labels?: Record<string, string>
  /** Listener services (e.g. 80→80, 443→443). */
  services: Array<{ listenPort: number; destinationPort: number; protocol?: 'tcp' | 'http' }>
  /** Target app servers by label selector (e.g. `ts-cloud/role=app`). */
  labelSelector: string
}

/**
 * Firewall targets as the API takes them: `{ type: 'server', server: { id } }`.
 * A bare server number is refused with "A valid JSON document is required",
 * which is how adopting an existing box failed at its firewall.
 */
function firewallTargets(applyTo: Array<{ type: 'server'; server: number }>): Array<{ type: 'server'; server: { id: number } }> {
  return applyTo.map(target => ({ type: 'server', server: { id: target.server } }))
}

export interface CreateFirewallOptions {
  name: string
  rules: HetznerFirewallRule[]
  labels?: Record<string, string>
  applyTo?: Array<{ type: 'server'; server: number }>
}

export interface CreateSshKeyOptions {
  name: string
  publicKey: string
  labels?: Record<string, string>
}

/** Minimal fetch signature the client relies on (always called with a string URL). */
export type HetznerFetch = (url: string, init?: RequestInit) => Promise<Response>

export interface HetznerClientOptions {
  apiToken: string
  baseUrl?: string
  fetchImpl?: HetznerFetch
}

export class HetznerClient {
  readonly name = 'hetzner'
  private apiToken: string
  private baseUrl: string
  private fetchImpl: HetznerFetch

  constructor(options: HetznerClientOptions) {
    this.apiToken = options.apiToken
    this.baseUrl = options.baseUrl ?? DEFAULT_API_URL
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

    const text = await response.text()
    let data: T & HetznerApiErrorBody
    try {
      data = (text ? JSON.parse(text) : {}) as T & HetznerApiErrorBody
    } catch {
      // Non-JSON body (e.g. an HTML 502/503 from an upstream gateway). Surface
      // the raw text so the error is actionable instead of an opaque parse fail.
      if (!response.ok) {
        const snippet = text.trim().slice(0, 200) || response.statusText || 'Hetzner API error'
        throw new Error(`Hetzner API ${method} ${path} (${response.status}): ${snippet}`)
      }
      throw new Error(`Hetzner API ${method} ${path}: unexpected non-JSON response`)
    }

    if (!response.ok) {
      const message = data.error?.message || response.statusText || 'Hetzner API error'
      const code = data.error?.code ? ` [${data.error.code}]` : ''
      throw new HetznerApiError(
        `Hetzner API ${method} ${path} (${response.status})${code}: ${message}`,
        response.status,
        data.error?.code,
        data.error?.details,
      )
    }

    return data as T
  }

  /**
   * Fetch every page of a list endpoint. Hetzner paginates lists at 25 items by
   * default (max 50/page) and follows `meta.pagination.next_page`; without this,
   * an account with more than one page of resources silently truncates — target
   * lookups miss the project's own servers, and find-or-create attempts a
   * duplicate create (409) for firewalls/keys that already exist.
   */
  private async requestAll<K extends string, T>(path: string, key: K): Promise<T[]> {
    const items: T[] = []
    let page = 1
    for (;; ) {
      const sep = path.includes('?') ? '&' : '?'
      const data = await this.request<
        Record<K, T[]> & {
          meta?: { pagination?: { next_page?: number | null } }
        }
      >('GET', `${path}${sep}per_page=50&page=${page}`)
      items.push(...(data[key] ?? []))
      const next = data.meta?.pagination?.next_page
      if (!next) return items
      page = next
    }
  }

  async listServers(): Promise<HetznerServer[]> {
    return this.requestAll<'servers', HetznerServer>('/servers', 'servers')
  }

  async getLocation(name: string): Promise<{ name: string, country: string }> {
    const data = await this.request<{ locations: Array<{ name: string, country: string }> }>('GET', `/locations?name=${encodeURIComponent(name)}`)
    const location = data.locations.find(location => location.name === name)
    if (!location) throw new Error(`Hetzner location not found: ${name}`)
    return location
  }

  async getServer(id: number): Promise<HetznerServer> {
    const data = await this.request<{ server: HetznerServer }>('GET', `/servers/${id}`)
    return data.server
  }

  async changeServerReverseDns(id: number, ip: string, hostname: string): Promise<HetznerAction> {
    const result = await this.request<{ action: HetznerAction }>('POST', `/servers/${id}/actions/change_dns_ptr`, { ip, dns_ptr: hostname })
    return result.action
  }

  async listVolumes(): Promise<HetznerVolume[]> {
    return this.requestAll<'volumes', HetznerVolume>('/volumes', 'volumes')
  }

  async getVolume(id: number): Promise<HetznerVolume> {
    return (await this.request<{ volume: HetznerVolume }>('GET', `/volumes/${id}`)).volume
  }

  async createVolume(options: { name: string, size: number, server: number, labels?: Record<string, string> }): Promise<{ volume: HetznerVolume, action: HetznerAction, next_actions?: HetznerAction[] }> {
    // No provider automount or implicit formatting: the host validates the exact
    // device before creating a filesystem, and existing filesystems survive adoption.
    return this.request('POST', '/volumes', { ...options, automount: false })
  }

  async attachVolume(id: number, server: number): Promise<HetznerAction> {
    return (await this.request<{ action: HetznerAction }>('POST', `/volumes/${id}/actions/attach`, { server, automount: false })).action
  }

  async detachVolume(id: number): Promise<HetznerAction> {
    return (await this.request<{ action: HetznerAction }>('POST', `/volumes/${id}/actions/detach`, {})).action
  }

  async listFloatingIps(): Promise<HetznerFloatingIp[]> {
    return this.requestAll<'floating_ips', HetznerFloatingIp>('/floating_ips', 'floating_ips')
  }

  /** Create a Floating IP assigned to `server` (its home location is the server's). */
  async createFloatingIp(options: { type: 'ipv4' | 'ipv6', server: number, name: string, description?: string, labels?: Record<string, string> }): Promise<{ floating_ip: HetznerFloatingIp, action?: HetznerAction | null }> {
    return this.request('POST', '/floating_ips', options)
  }

  /** Point a Floating IP at a running server; the previous holder loses it in the same step. */
  async assignFloatingIp(id: number, server: number): Promise<HetznerAction> {
    return (await this.request<{ action: HetznerAction }>('POST', `/floating_ips/${id}/actions/assign`, { server })).action
  }

  /** Take a Floating IP off its server; Hetzner refuses to delete an assigned one. */
  async unassignFloatingIp(id: number): Promise<HetznerAction> {
    return (await this.request<{ action: HetznerAction }>('POST', `/floating_ips/${id}/actions/unassign`, {})).action
  }

  async deleteFloatingIp(id: number): Promise<void> {
    await this.request('DELETE', `/floating_ips/${id}`)
  }

  async resizeVolume(id: number, size: number): Promise<HetznerAction> {
    return (await this.request<{ action: HetznerAction }>('POST', `/volumes/${id}/actions/resize`, { size })).action
  }

  async protectVolume(id: number, enabled: boolean): Promise<HetznerAction> {
    return (await this.request<{ action: HetznerAction }>('POST', `/volumes/${id}/actions/change_protection`, { delete: enabled })).action
  }

  async getServerMetrics(
    id: number,
    options: {
      types: HetznerServerMetricType[]
      start: Date
      end: Date
      step?: number
    },
  ): Promise<HetznerServerMetrics> {
    const query = new URLSearchParams({
      type: options.types.join(','),
      start: options.start.toISOString(),
      end: options.end.toISOString(),
      step: String(Math.max(60, Math.floor(options.step ?? 60))),
    })
    const data = await this.request<{ metrics: HetznerServerMetrics }>('GET', `/servers/${id}/metrics?${query}`)
    return data.metrics
  }

  async listServerTypes(name?: string): Promise<HetznerServerType[]> {
    const query = name ? `?name=${encodeURIComponent(name)}` : ''
    return this.requestAll<'server_types', HetznerServerType>(`/server_types${query}`, 'server_types')
  }

  async getServerType(name: string): Promise<HetznerServerType | null> {
    return (await this.listServerTypes(name)).find((item) => item.name === name) ?? null
  }

  async createServer(options: CreateServerOptions): Promise<{ server: HetznerServer; action: HetznerAction }> {
    const data = await this.request<{ server: HetznerServer; root_password?: string; action: HetznerAction }>(
      'POST',
      '/servers',
      {
        name: options.name,
        server_type: options.serverType,
        image: options.image,
        location: options.location,
        datacenter: options.datacenter,
        ssh_keys: options.sshKeys,
        user_data: options.userData,
        labels: options.labels,
        firewalls: options.firewalls,
        networks: options.networks,
        start_after_create: true,
      },
    )
    return { server: data.server, action: data.action }
  }

  // ── Private networks (fleet) ────────────────────────────────────────────
  async listNetworks(): Promise<HetznerNetwork[]> {
    return this.requestAll<'networks', HetznerNetwork>('/networks', 'networks')
  }

  async createNetwork(options: CreateNetworkOptions): Promise<HetznerNetwork> {
    const ipRange = options.ipRange ?? '10.0.0.0/16'
    const data = await this.request<{ network: HetznerNetwork }>('POST', '/networks', {
      name: options.name,
      ip_range: ipRange,
      // A single cloud subnet covering the range, in eu-central (fsn1/nbg1/hel1).
      subnets: [{ type: 'cloud', ip_range: ipRange, network_zone: 'eu-central' }],
      labels: options.labels,
    })
    return data.network
  }

  async deleteNetwork(id: number): Promise<void> {
    await this.request('DELETE', `/networks/${id}`)
  }

  // ── Load balancers (fleet) ──────────────────────────────────────────────
  async listLoadBalancers(): Promise<HetznerLoadBalancer[]> {
    return this.requestAll<'load_balancers', HetznerLoadBalancer>('/load_balancers', 'load_balancers')
  }

  async createLoadBalancer(options: CreateLoadBalancerOptions): Promise<HetznerLoadBalancer> {
    const data = await this.request<{ load_balancer: HetznerLoadBalancer }>('POST', '/load_balancers', {
      name: options.name,
      load_balancer_type: options.type ?? 'lb11',
      location: options.location,
      network_zone: options.network ? undefined : (options.networkZone ?? 'eu-central'),
      network: options.network,
      labels: options.labels,
      // Route to app servers selected by label over the private network.
      targets: [
        {
          type: 'label_selector',
          label_selector: { selector: options.labelSelector },
          use_private_ip: !!options.network,
        },
      ],
      services: options.services.map((s) => ({
        protocol: s.protocol ?? 'tcp',
        listen_port: s.listenPort,
        destination_port: s.destinationPort,
        // HTTP health check on :80 so a box only enters rotation once nginx +
        // the app actually respond — a bare TCP check would route to a box
        // returning 502 before the app is deployed. (HTTPS health checks need
        // the cert in place, so probe over HTTP on the destination port.)
        health_check: {
          protocol: 'http',
          port: 80,
          interval: 15,
          timeout: 10,
          retries: 3,
          http: { path: '/', status_codes: ['2??', '3??'] },
        },
      })),
    })
    return data.load_balancer
  }

  async deleteLoadBalancer(id: number): Promise<void> {
    await this.request('DELETE', `/load_balancers/${id}`)
  }

  async deleteServer(id: number): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('DELETE', `/servers/${id}`)
    return data.action
  }

  async listFirewalls(): Promise<HetznerFirewall[]> {
    return this.requestAll<'firewalls', HetznerFirewall>('/firewalls', 'firewalls')
  }

  async createFirewall(
    options: CreateFirewallOptions,
  ): Promise<{ firewall: HetznerFirewall; actions: HetznerAction[] }> {
    const data = await this.request<{ firewall: HetznerFirewall; actions: HetznerAction[] }>('POST', '/firewalls', {
      name: options.name,
      rules: options.rules,
      labels: options.labels,
      apply_to: options.applyTo ? firewallTargets(options.applyTo) : undefined,
    })
    return { firewall: data.firewall, actions: data.actions }
  }

  /**
   * Replace a firewall's rule set in place. Used to keep an existing (reused)
   * firewall's rules in sync with the desired config without recreating it.
   */
  async setFirewallRules(firewallId: number, rules: HetznerFirewallRule[]): Promise<HetznerAction[]> {
    const data = await this.request<{ actions: HetznerAction[] }>(
      'POST',
      `/firewalls/${firewallId}/actions/set_rules`,
      {
        rules,
      },
    )
    return data.actions ?? []
  }

  /** Delete a firewall. A firewall still applied to a server cannot be deleted. */
  async deleteFirewall(firewallId: number): Promise<void> {
    await this.request('DELETE', `/firewalls/${firewallId}`)
  }

  async applyFirewallToResources(
    firewallId: number,
    applyTo: Array<{ type: 'server'; server: number }>,
  ): Promise<HetznerAction[]> {
    const data = await this.request<{ actions: HetznerAction[] }>(
      'POST',
      `/firewalls/${firewallId}/actions/apply_to_resources`,
      {
        apply_to: firewallTargets(applyTo),
      },
    )
    return data.actions
  }

  async listSshKeys(): Promise<HetznerSshKey[]> {
    return this.requestAll<'ssh_keys', HetznerSshKey>('/ssh_keys', 'ssh_keys')
  }

  async createSshKey(options: CreateSshKeyOptions): Promise<HetznerSshKey> {
    const data = await this.request<{ ssh_key: HetznerSshKey }>('POST', '/ssh_keys', {
      name: options.name,
      public_key: options.publicKey,
      labels: options.labels,
    })
    return data.ssh_key
  }

  /**
   * Delete an SSH key. Running servers are unaffected — the key is only read
   * when a server is created, and lives in the box's authorized_keys after.
   */
  async deleteSshKey(id: number): Promise<void> {
    await this.request<void>('DELETE', `/ssh_keys/${id}`)
  }

  async getAction(actionId: number): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('GET', `/actions/${actionId}`)
    return data.action
  }

  async shutdownServer(serverId: number): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('POST', `/servers/${serverId}/actions/shutdown`, {})
    return data.action
  }

  async powerOnServer(serverId: number): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('POST', `/servers/${serverId}/actions/poweron`, {})
    return data.action
  }

  async changeServerType(serverId: number, serverType: string, upgradeDisk: boolean): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('POST', `/servers/${serverId}/actions/change_type`, {
      server_type: serverType,
      upgrade_disk: upgradeDisk,
    })
    return data.action
  }

  /**
   * Power a server off at the virtual power button.
   *
   * Distinct from {@link shutdownServer}, which asks the guest to shut down
   * cleanly via ACPI and does nothing at all when the guest ignores it. Every
   * operation that requires a stopped server — rebuild, primary-IP moves —
   * needs the server to actually reach `off`, so callers shut down first and
   * fall back to this.
   */
  async powerOffServer(serverId: number): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('POST', `/servers/${serverId}/actions/poweroff`, {})
    return data.action
  }

  /**
   * Stop a server, preferring a clean guest shutdown.
   *
   * A guest that has not stopped within the grace period is powered off at the
   * button: waiting forever on an unresponsive box is worse than a hard stop
   * on a machine whose disk is about to be replaced anyway.
   */
  async stopServer(
    serverId: number,
    options?: { gracefulWaitMs?: number; pollIntervalMs?: number },
  ): Promise<void> {
    const server = await this.getServer(serverId)
    if (server.status === 'off') return

    await this.shutdownServer(serverId)

    const grace = options?.gracefulWaitMs ?? 120000
    const poll = options?.pollIntervalMs ?? 3000
    const start = Date.now()
    while (Date.now() - start < grace) {
      if ((await this.getServer(serverId)).status === 'off') return
      await new Promise(resolve => setTimeout(resolve, poll))
    }

    const action = await this.powerOffServer(serverId)
    await this.waitForAction(action.id)
    await this.waitForServerStatus(serverId, 'off')
  }

  /** Replace a server's labels (the API replaces the whole set). */
  async setServerLabels(serverId: number, labels: Record<string, string>): Promise<HetznerServer> {
    const data = await this.request<{ server: HetznerServer }>('PUT', `/servers/${serverId}`, { labels })
    return data.server
  }

  async renameServer(serverId: number, name: string): Promise<HetznerServer> {
    const data = await this.request<{ server: HetznerServer }>('PUT', `/servers/${serverId}`, { name })
    return data.server
  }

  async listImages(options?: { type?: string }): Promise<HetznerImage[]> {
    const query = options?.type ? `?type=${encodeURIComponent(options.type)}` : ''
    return this.requestAll<'images', HetznerImage>(`/images${query}`, 'images')
  }

  async getImage(id: number): Promise<HetznerImage> {
    const data = await this.request<{ image: HetznerImage }>('GET', `/images/${id}`)
    return data.image
  }

  /**
   * Snapshot a server's disk into a reusable image.
   *
   * Hetzner will snapshot a running server, but the result is a crash-consistent
   * copy: whatever was mid-write is captured mid-write. For anything holding a
   * database open that is a restore-time problem rather than a snapshot-time
   * one, so callers that care stop the server first.
   */
  async createImage(
    serverId: number,
    options: { description: string; type?: 'snapshot' | 'backup'; labels?: Record<string, string> },
  ): Promise<{ image: HetznerImage; action: HetznerAction }> {
    return this.request<{ image: HetznerImage; action: HetznerAction }>(
      'POST',
      `/servers/${serverId}/actions/create_image`,
      { description: options.description, type: options.type ?? 'snapshot', labels: options.labels },
    )
  }

  async deleteImage(imageId: number): Promise<void> {
    await this.request('DELETE', `/images/${imageId}`)
  }

  /**
   * Replace a server's disk with an image.
   *
   * Destructive and not undoable: everything on the target's disk is gone the
   * moment this succeeds. The image's `disk_size` must be no larger than the
   * target server type's disk, which is the asymmetry that decides which way a
   * migration between two differently sized servers can run.
   */
  async rebuildServer(serverId: number, image: number | string): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('POST', `/servers/${serverId}/actions/rebuild`, {
      image,
    })
    return data.action
  }

  async listPrimaryIps(): Promise<HetznerPrimaryIp[]> {
    return this.requestAll<'primary_ips', HetznerPrimaryIp>('/primary_ips', 'primary_ips')
  }

  /**
   * Detach a primary IP from whatever server currently holds it.
   *
   * The server has to be off. Hetzner rejects this outright on a running
   * server rather than dropping its address underneath it.
   */
  async unassignPrimaryIp(ipId: number): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('POST', `/primary_ips/${ipId}/actions/unassign`, {})
    return data.action
  }

  async assignPrimaryIp(ipId: number, serverId: number): Promise<HetznerAction> {
    const data = await this.request<{ action: HetznerAction }>('POST', `/primary_ips/${ipId}/actions/assign`, {
      assignee_id: serverId,
      assignee_type: 'server',
    })
    return data.action
  }

  async waitForAction(
    actionId: number,
    options?: { pollIntervalMs?: number; maxWaitMs?: number },
  ): Promise<HetznerAction> {
    const pollInterval = options?.pollIntervalMs ?? 2000
    const maxWait = options?.maxWaitMs ?? 300000
    const start = Date.now()

    while (Date.now() - start < maxWait) {
      const action = await this.getAction(actionId)
      if (action.status === 'success') return action
      if (action.status === 'error') {
        throw new HetznerActionError(action.error?.message || 'Hetzner action failed', action)
      }
      await new Promise((resolve) => setTimeout(resolve, pollInterval))
    }

    throw new Error(`Timed out waiting for Hetzner action ${actionId}`)
  }

  async waitForServerRunning(
    serverId: number,
    options?: { pollIntervalMs?: number; maxWaitMs?: number },
  ): Promise<HetznerServer> {
    const pollInterval = options?.pollIntervalMs ?? 3000
    const maxWait = options?.maxWaitMs ?? 600000
    const start = Date.now()

    while (Date.now() - start < maxWait) {
      const server = await this.getServer(serverId)
      if (server.status === 'running') return server
      await new Promise((resolve) => setTimeout(resolve, pollInterval))
    }

    throw new Error(`Timed out waiting for server ${serverId} to reach running state`)
  }

  async waitForServerStatus(
    serverId: number,
    status: string,
    options?: { pollIntervalMs?: number; maxWaitMs?: number },
  ): Promise<HetznerServer> {
    const pollInterval = options?.pollIntervalMs ?? 3000
    const maxWait = options?.maxWaitMs ?? 600000
    const start = Date.now()

    while (Date.now() - start < maxWait) {
      const server = await this.getServer(serverId)
      if (server.status === status) return server
      await new Promise((resolve) => setTimeout(resolve, pollInterval))
    }

    throw new Error(`Timed out waiting for server ${serverId} to reach ${status} state`)
  }
}

/**
 * The Hetzner API token, or a clear error when none is configured.
 *
 * Resolution itself lives in {@link import('./config').resolveHetznerApiToken}
 * so the driver, the client and the dashboard cannot drift apart on where a
 * setting comes from.
 */
export function resolveHetznerApiToken(configToken?: string, config?: CloudConfig): string {
  const token = resolveToken(configToken, config)
  if (!token) {
    throw new Error(
      'Hetzner API token required. Set hetzner.apiToken in cloud.config.ts or HCLOUD_TOKEN / HETZNER_API_TOKEN.',
    )
  }
  return token
}

/**
 * Normalize an OpenSSH public key to its `<type> <base64>` body, dropping the
 * trailing comment. Lets us match a local key against keys already registered
 * in the Hetzner project regardless of differing comments/whitespace.
 */
export function normalizeSshPublicKey(publicKey: string): string {
  const [type, body] = publicKey.trim().split(/\s+/)
  return body ? `${type} ${body}` : type
}
