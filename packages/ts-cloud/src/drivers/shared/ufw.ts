/**
 * Host firewall (UFW) provisioning, mirroring Forge's per-server firewall.
 *
 * Defaults to deny-incoming / allow-outgoing, with SSH (OpenSSH), HTTP (80),
 * and HTTPS (443) always open so deploys and web traffic keep working, plus
 * any extra ports the config lists (e.g. a Reverb/websocket port). On Hetzner
 * this is layered on top of the cloud firewall; on a bare box it's the primary
 * line of defence.
 */
import type { ComputeFirewallConfig } from '@ts-cloud/core'

/** Ports always allowed so SSH deploys + web traffic are never locked out. */
export const UFW_BASE_PORTS: readonly number[] = [80, 443]

/**
 * Build the UFW provisioning commands. The ts-cloud declaration owns the host
 * firewall, so every reconciliation resets stale/manual rules before applying
 * the exact desired set. This prevents a removed app port from remaining
 * publicly reachable forever.
 */
export function buildUfwScript(firewall: ComputeFirewallConfig = {}, udpPorts: number[] = []): string[] {
  if (firewall.enabled === false) return []

  const ports = [...new Set([...UFW_BASE_PORTS, ...(firewall.allowedPorts || [])])]
    // ufw errors out on an out-of-range port, which would abort the bootstrap
    // under set -e mid-provision — drop invalid entries up front.
    .filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535)
    .sort((a, b) => a - b)

  const lines = [
    'export DEBIAN_FRONTEND=noninteractive',
    'command -v ufw >/dev/null 2>&1 || apt-get install -y ufw',
    'ufw --force reset',
    'ufw default deny incoming',
    'ufw default allow outgoing',
    // Named profile keeps the SSH port open even if it's non-standard.
    'ufw allow OpenSSH',
  ]
  for (const port of ports) lines.push(`ufw allow ${port}/tcp`)
  // UDP only for what ts-cloud runs itself: the private link's tunnel (environments.<env>.link).
  for (const port of [...new Set(udpPorts)].filter(p => Number.isInteger(p) && p >= 1 && p <= 65535).sort((a, b) => a - b))
    lines.push(`ufw allow ${port}/udp`)
  lines.push('ufw --force enable')
  return lines
}
