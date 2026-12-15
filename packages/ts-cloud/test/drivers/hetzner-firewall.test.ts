import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { buildHetznerFirewallRules, buildHetznerSshRule } from '../../src/drivers/hetzner/firewall-rules'

describe('buildHetznerFirewallRules', () => {
  it('opens 80/443 and site ports by default', () => {
    const rules = buildHetznerFirewallRules({ sitePorts: [3000, 3008] })
    const ports = rules.map((rule) => rule.port).sort()
    expect(ports).toEqual(['3000', '3008', '443', '80'])
  })

  it('includes SSH when allowSsh is true', () => {
    const rules = buildHetznerFirewallRules({ allowSsh: true, sitePorts: [] })
    expect(rules.some((rule) => rule.port === '22')).toBe(true)
  })

  it('keeps explicit operator-owned service ports during reconciliation', () => {
    const rules = buildHetznerFirewallRules({
      allowSsh: true,
      sitePorts: [3000],
      allowedPorts: [25, 143, 465, 587, 993, 8008, 8443],
    })
    expect(rules.map((rule) => Number(rule.port)).sort((a, b) => a - b)).toEqual([
      22, 25, 80, 143, 443, 465, 587, 993, 3000, 8008, 8443,
    ])
  })

  it('restricts SSH port 22 strictly to configured sshCidrs while keeping web ports public (stacksjs/stacks#3621)', () => {
    const rules = buildHetznerFirewallRules({
      allowSsh: true,
      sshCidrs: ['198.51.100.7/32', '203.0.113.0/24', '198.51.100.7/32'],
      sitePorts: [],
    })
    const ssh = rules.find((rule) => rule.port === '22')
    const https = rules.find((rule) => rule.port === '443')
    expect(ssh?.source_ips).toEqual(['198.51.100.7/32', '203.0.113.0/24'])
    expect(https?.source_ips).toEqual(['0.0.0.0/0', '::/0'])
  })

  it('closes SSH when sshCidrs is empty or allowSsh is false, and rejects malformed CIDRs', () => {
    expect(buildHetznerFirewallRules({ allowSsh: true, sshCidrs: [], sitePorts: [] }).some((r) => r.port === '22')).toBe(false)
    expect(buildHetznerFirewallRules({ allowSsh: false, sshCidrs: ['198.51.100.7/32'], sitePorts: [] }).some((r) => r.port === '22')).toBe(false)
    expect(buildHetznerSshRule({ allowSsh: true, sshCidrs: ['198.51.100.7/32'] })?.source_ips).toEqual(['198.51.100.7/32'])
    expect(buildHetznerSshRule({ allowSsh: true, sshCidrs: [] })).toBeNull()
    expect(() => buildHetznerFirewallRules({ allowSsh: true, sshCidrs: ['not-a-cidr'], sitePorts: [] })).toThrow('CIDR')
  })

  it('leaves no hardcoded world-open port 22 rule in hetzner/driver.ts', () => {
    const driverSource = readFileSync(resolve(import.meta.dir, '../../src/drivers/hetzner/driver.ts'), 'utf8')
    expect(driverSource).not.toMatch(/port:\s*'22',\s*source_ips:\s*\['0\.0\.0\.0\/0'/)
  })
})
