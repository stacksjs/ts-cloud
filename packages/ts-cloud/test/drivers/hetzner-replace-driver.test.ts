/**
 * The Hetzner driver's side of replace deploys: DNS gets the Floating IPs once
 * they are recorded, the replace record is kept in driver state for rollback
 * and finalize, teardown removes the Floating IPs and every replace-era server,
 * and combinations the Floating IP design cannot serve are refused.
 */
import type { CloudConfig } from '@ts-cloud/core'
import type { HetznerClient, HetznerFloatingIp } from '../../src/drivers/hetzner/client'
import { resolveProjectStackName } from '@ts-cloud/core'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { mkdir, rm } from 'node:fs/promises'
import { HetznerDriver } from '../../src/drivers/hetzner/driver'
import { tsCloudLabels } from '../../src/drivers/hetzner/instance-sizes'
import { writeDriverState } from '../../src/drivers/hetzner/state'

const config = {
  project: { name: 'Acme', slug: 'acme', region: 'fsn1' },
  environments: { production: { type: 'production' } },
  cloud: { provider: 'hetzner' },
  infrastructure: { compute: { size: 'small', deployStrategy: { type: 'replace', warmUp: { healthCheck: { path: '/health' } } } } },
} as unknown as CloudConfig

const box = (id: number, role: string) => ({ id, name: `acme-production-${role}-${id}`, status: 'running', labels: tsCloudLabels('acme', 'production', role), public_net: { ipv4: { ip: `203.0.113.${id}` }, ipv6: { ip: `2001:db8:${id}::/64` } } })
const floatingIp = (id: number, slug: string, type: 'ipv4' | 'ipv6'): HetznerFloatingIp => ({ id, ip: type === 'ipv4' ? `198.51.100.${id}` : `2001:db8:f${id}::/64`, type, server: 1, home_location: { name: 'fsn1' }, labels: { ...tsCloudLabels(slug, 'production', 'address'), 'ts-cloud/family': type } })

describe('the Hetzner driver and replace deploys', () => {
  let originalCwd: string
  let tempCwd: string
  beforeEach(async () => {
    originalCwd = process.cwd()
    tempCwd = `${originalCwd}/.tmp-hetzner-replace-${Date.now()}-${Math.random().toString(36).slice(2)}`
    await mkdir(tempCwd, { recursive: true })
    process.chdir(tempCwd)
  })
  afterEach(async () => {
    process.chdir(originalCwd)
    await rm(tempCwd, { recursive: true, force: true })
  })

  it('points DNS at the recorded Floating IPs, not the box', async () => {
    const client = { getServer: mock(async () => box(1, 'app')) } as unknown as HetznerClient
    const stackName = resolveProjectStackName(config, 'production')
    await writeDriverState(stackName, { provider: 'hetzner', stackName, serverId: 1, publicIp: '203.0.113.1', floatingIpv4: '198.51.100.7', floatingIpv6: '2001:db8:ff::1' })
    const outputs = await new HetznerDriver({ client, apiToken: 'test-token' }).getComputeOutputs({ config, environment: 'production' })
    expect(outputs).toMatchObject({ appInstanceId: '1', appPublicIp: '198.51.100.7', appPublicIpv6: '2001:db8:ff::1' })
  })

  it('keeps the replace record in driver state', async () => {
    const stackName = resolveProjectStackName(config, 'production')
    const replace = { phase: 'retaining' as const, old: { id: '1' }, replacement: { id: '2' }, serving: 'replacement' as const, moved: [], retainUntil: 1 }
    await writeDriverState(stackName, { provider: 'hetzner', stackName, serverId: 2, replace })
    expect(await new HetznerDriver({ client: {} as HetznerClient, apiToken: 'test-token' }).readReplaceState(config, 'production')).toEqual(replace)
  })

  it('waits for an in-place deploy while the Floating IPs are missing', async () => {
    const driver = (ips: HetznerFloatingIp[]) => new HetznerDriver({ client: { listFloatingIps: mock(async () => ips) } as unknown as HetznerClient, apiToken: 'test-token' })
    expect(await driver([]).replaceUnavailableReason(config, 'production')).toContain('runs in place')
    expect(await driver([floatingIp(7, 'acme', 'ipv4'), floatingIp(8, 'acme', 'ipv6')]).replaceUnavailableReason(config, 'production')).toBeNull()
  })

  it('unassigns and tears down the Floating IPs and the standby and replacement servers, and nothing of another project', async () => {
    const deletedServers: number[] = []
    const deletedIps: number[] = []
    const unassigned = new Set<number>()
    const client = {
      listLoadBalancers: mock(async () => []),
      listServers: mock(async () => [box(1, 'app'), box(2, 'app-standby'), box(3, 'app-replacement'), { ...box(4, 'app'), labels: tsCloudLabels('other', 'production', 'app') }]),
      deleteServer: mock(async (id: number) => { deletedServers.push(id); return { id: 1, status: 'success' } }),
      listFloatingIps: mock(async () => [floatingIp(7, 'acme', 'ipv4'), floatingIp(8, 'acme', 'ipv6'), floatingIp(9, 'other', 'ipv4')]),
      unassignFloatingIp: mock(async (id: number) => { unassigned.add(id); return { id: 100 + id, status: 'success' } }),
      waitForAction: mock(async () => ({ status: 'success' })),
      // Hetzner refuses to delete an assigned Floating IP.
      deleteFloatingIp: mock(async (id: number) => { if (!unassigned.has(id)) throw new Error('IP must be unassigned'); deletedIps.push(id) }),
      listFirewalls: mock(async () => []),
      listNetworks: mock(async () => []),
      listSshKeys: mock(async () => []),
    } as unknown as HetznerClient
    const { destroyed } = await new HetznerDriver({ client, apiToken: 'test-token' }).destroyCompute!({ config, environment: 'production' })
    expect(deletedServers.sort()).toEqual([1, 2, 3])
    expect(deletedIps.sort()).toEqual([7, 8])
    expect(destroyed).toContain('floating ip 198.51.100.7')
  })

  it('refuses reverse DNS and fleets, which the Floating IP switch cannot serve', () => {
    const driver = new HetznerDriver({ client: {} as HetznerClient, apiToken: 'test-token' })
    const transport = (compute: object) => driver.replaceDeployTransport({ config: { ...config, infrastructure: { compute: { ...config.infrastructure!.compute, ...compute } } } as CloudConfig, environment: 'production', strategy: { timeoutSeconds: 60, retainOldForMinutes: 0, warmUp: {}, volumes: [] }, deploy: async () => {} })
    expect(() => transport({ reverseDns: { hostname: 'mail.acme.example' } })).toThrow('reverseDns cannot be combined')
    expect(() => transport({ appServers: 2 })).toThrow('needs a single app server')
  })
})
