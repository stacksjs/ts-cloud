export interface HetznerFirewallRuleInput {
  allowSsh?: boolean
  /**
   * CIDR ranges allowed to reach SSH (port 22) (stacksjs/stacks#3621).
   * When provided and non-empty, port 22 opens strictly to these CIDRs
   * instead of `['0.0.0.0/0', '::/0']`. When empty (`[]`), port 22 is closed.
   */
  sshCidrs?: string[]
  sitePorts: number[]
  /** Operator-owned public TCP ports from compute.firewall.allowedPorts. */
  allowedPorts?: number[]
  /** UDP ports for the private link's tunnel (environments.<env>.link). */
  udpPorts?: number[]
}

export type HetznerInboundFirewallRule = {
  direction: 'in'
  protocol: 'tcp' | 'udp'
  port: string
  source_ips: string[]
  description?: string
}

const IPV4_CIDR = /^(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/
const IPV6_CIDR = /^[\da-f:]+\/\d{1,3}$/i

/** Build the Hetzner inbound SSH rule, returning `null` when SSH should stay closed. */
export function buildHetznerSshRule(options: { allowSsh?: boolean, sshCidrs?: string[] }): HetznerInboundFirewallRule | null {
  if (options.allowSsh === false)
    return null

  if (options.sshCidrs !== undefined) {
    const cidrs = [...new Set(options.sshCidrs.map((c) => c.trim()).filter(Boolean))]
    if (cidrs.length === 0)
      return null
    for (const cidr of cidrs) {
      if (!IPV4_CIDR.test(cidr) && !(IPV6_CIDR.test(cidr) && cidr.includes(':'))) {
        throw new Error(`Invalid SSH CIDR ${JSON.stringify(cidr)}: expected an IPv4 or IPv6 CIDR range (e.g. 203.0.113.0/24).`)
      }
    }
    return {
      direction: 'in',
      protocol: 'tcp',
      port: '22',
      source_ips: cidrs,
      description: 'ts-cloud port 22 (SSH)',
    }
  }

  if (options.allowSsh) {
    return {
      direction: 'in',
      protocol: 'tcp',
      port: '22',
      source_ips: ['0.0.0.0/0', '::/0'],
      description: 'ts-cloud port 22',
    }
  }

  return null
}

export function buildHetznerFirewallRules(config: HetznerFirewallRuleInput): HetznerInboundFirewallRule[] {
  const openPorts = new Set<number>([80, 443, ...config.sitePorts, ...(config.allowedPorts ?? [])])
  openPorts.delete(22)

  const rules: HetznerInboundFirewallRule[] = [...openPorts].map((port) => {
    return {
      direction: 'in',
      protocol: 'tcp',
      port: String(port),
      source_ips: ['0.0.0.0/0', '::/0'],
      description: `ts-cloud port ${port}`,
    }
  })

  for (const port of new Set(config.udpPorts ?? [])) {
    rules.push({
      direction: 'in',
      protocol: 'udp',
      port: String(port),
      source_ips: ['0.0.0.0/0', '::/0'],
      description: `ts-cloud private link ${port}/udp`,
    })
  }

  const sshRule = buildHetznerSshRule({ allowSsh: config.allowSsh, sshCidrs: config.sshCidrs })
  if (sshRule) {
    rules.push(sshRule)
  }

  return rules
}
