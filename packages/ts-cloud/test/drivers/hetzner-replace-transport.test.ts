/**
 * A replace deploy on Hetzner, end to end against a stateful fake of servers,
 * volumes and Floating IPs: the replacement boots under its own role and name,
 * the moved volume follows, the Floating IPs switch, roles and names follow
 * them, warm-up failure and rollback (from a new process) leave one box serving
 * with its data, and finalize removes the old box.
 */
import type { CloudConfig } from '@ts-cloud/core'
import type { HetznerFloatingIp, HetznerServer, HetznerVolume } from '../../src/drivers/hetzner/client'
import type { ReplaceDeployState } from '../../src/drivers/shared/replace-deploy'
import { describe, expect, it } from 'bun:test'
import { buildFloatingIpHostScript, ensureProjectFloatingIps, hetznerReplaceTransport, hetznerReplaceUnavailableReason } from '../../src/drivers/hetzner/replace-transport'
import { tsCloudLabels } from '../../src/drivers/hetzner/instance-sizes'
import { finalizeReplaceDeploy, resolveReplaceStrategy, rollbackReplaceDeploy, runReplaceDeploy } from '../../src/drivers/shared/replace-deploy'

const config = {
  project: { name: 'Acme', slug: 'acme', region: 'fsn1' },
  environments: { production: { type: 'production' } },
  sites: { web: { domain: 'acme.example', port: 3000, root: '.', start: 'bun run start' } },
  infrastructure: {
    compute: {
      mode: 'server',
      volumes: {
        uploads: { size: 50, mountPath: '/data/uploads' },
        cache: { size: 10, mountPath: '/data/cache' },
      },
      deployStrategy: { type: 'replace', warmUp: { command: 'systemctl start acme-warm', healthCheck: { path: '/health' } }, timeoutSeconds: 120, retainOldForMinutes: 30, volumes: { uploads: 'move', cache: 'move' } },
    },
  },
} as unknown as CloudConfig

function server(id: number, name: string, role: string, ip: string): HetznerServer {
  return { id, name, status: 'running', labels: tsCloudLabels('acme', 'production', role), public_net: { ipv4: { ip }, ipv6: { ip: `2001:db8:${id}::/64` } }, location: { name: 'fsn1' } } as unknown as HetznerServer
}

function world(options: { floatingIps?: boolean } = {}) {
  const servers = new Map<number, HetznerServer>([[1, server(1, 'acme-production-app', 'app', '203.0.113.1')]])
  const volume = (id: number, name: string): HetznerVolume => ({ id, name, size: 10, server: 1, location: { name: 'fsn1' }, linux_device: `/dev/disk/by-id/scsi-0HC_Volume_${id}`, status: 'available', protection: { delete: true } })
  const volumes = new Map<number, HetznerVolume>([[11, volume(11, 'acme-production-uploads')], [12, volume(12, 'acme-production-cache')]])
  const floating = new Map<number, HetznerFloatingIp>()
  const addressLabels = (family: string) => ({ ...tsCloudLabels('acme', 'production', 'address'), 'ts-cloud/family': family })
  if (options.floatingIps !== false) {
    floating.set(21, { id: 21, ip: '198.51.100.7', type: 'ipv4', server: 1, home_location: { name: 'fsn1' }, labels: addressLabels('ipv4') })
    floating.set(22, { id: 22, ip: '2001:db8:ff::/64', type: 'ipv6', server: 1, home_location: { name: 'fsn1' }, labels: addressLabels('ipv6') })
  }
  const commands: Array<{ server: number, script: string, comment: string }> = []
  let failWhen: ((command: { server: number, script: string, comment: string }) => boolean) | undefined
  let next = 2
  const action = () => ({ id: 1 })
  const client = {
    getServer: async (id: number) => { const found = servers.get(id); if (!found) throw new Error(`404 server ${id}`); return structuredClone(found) },
    listServers: async () => [...servers.values()].map(item => structuredClone(item)),
    deleteServer: async (id: number) => {
      servers.delete(id)
      for (const v of volumes.values()) if (v.server === id) v.server = null
      for (const f of floating.values()) if (f.server === id) f.server = null
      return action()
    },
    setServerLabels: async (id: number, labels: Record<string, string>) => { servers.get(id)!.labels = { ...labels }; return servers.get(id)! },
    renameServer: async (id: number, name: string) => {
      if ([...servers.values()].some(item => item.name === name && item.id !== id)) throw new Error(`name ${name} is already used`)
      servers.get(id)!.name = name
      return servers.get(id)!
    },
    listVolumes: async () => [...volumes.values()].map(item => structuredClone(item)),
    getVolume: async (id: number) => structuredClone(volumes.get(id)!),
    attachVolume: async (id: number, to: number) => { if (volumes.get(id)!.server !== null) throw new Error('volume is attached'); volumes.get(id)!.server = to; return action() },
    detachVolume: async (id: number) => { volumes.get(id)!.server = null; return action() },
    listFloatingIps: async () => [...floating.values()].map(item => structuredClone(item)),
    createFloatingIp: async (o: { type: 'ipv4' | 'ipv6', server: number, name: string, labels?: Record<string, string> }) => {
      const id = 30 + floating.size
      const ip: HetznerFloatingIp = { id, ip: o.type === 'ipv4' ? `198.51.100.${id}` : `2001:db8:${id}::/64`, type: o.type, server: o.server, home_location: { name: 'fsn1' }, labels: o.labels, name: o.name }
      floating.set(id, ip)
      return { floating_ip: structuredClone(ip), action: action() }
    },
    assignFloatingIp: async (id: number, to: number) => { floating.get(id)!.server = to; return action() },
    waitForAction: async () => ({}),
  }
  let clock = Date.parse('2026-12-03T12:00:00Z')
  let saved: { state: ReplaceDeployState, serving?: number } | undefined
  const deployed: string[] = []
  const strategy = resolveReplaceStrategy(config)!
  const transport = () => hetznerReplaceTransport({
    client: client as any,
    config,
    environment: 'production',
    strategy,
    launch: async (name, location) => {
      const id = next++
      expect(location).toBe('fsn1')
      servers.set(id, server(id, name, 'app-replacement', `203.0.113.${id}`))
      return structuredClone(servers.get(id)!)
    },
    run: async (box, script, comment) => {
      const command = { server: box.id, script: script.join('\n'), comment }
      commands.push(command)
      if (failWhen?.(command)) throw new Error(`${comment} failed on ${box.id}`)
    },
    deploy: async (target) => { deployed.push(`${target.id}@${target.publicIp}`) },
    save: async (state, serving) => { saved = { state, serving: serving?.id } },
    now: () => clock,
    sleep: async (ms) => { clock += ms },
  })
  const roleOf = (id: number) => servers.get(id)?.labels?.['ts-cloud/role']
  return { servers, volumes, floating, commands, client, transport, strategy, deployed, roleOf, saved: () => saved, advance: (ms: number) => { clock += ms }, failWhen: (test: typeof failWhen) => { failWhen = test } }
}

describe('a replace deploy on Hetzner', () => {
  it('boots a replacement under its own role and name, moves the volumes, then switches the Floating IPs, roles and names', async () => {
    const w = world()
    const state = await runReplaceDeploy(w.transport(), w.strategy)
    expect(state).toMatchObject({ phase: 'retaining', serving: 'replacement', old: { id: '1' }, replacement: { id: '2' } })

    // Deployed to the replacement's own address, never through the Floating IP.
    expect(w.deployed).toEqual(['2@203.0.113.2'])
    // The replacement held the Floating IPs on its interface before warming up.
    const hold = w.commands.find(c => c.server === 2 && c.comment.includes('hold the Floating IPs'))!
    expect(hold.script).toContain('ip addr replace 198.51.100.7/32')
    expect(hold.script).toContain('ip -6 addr replace 2001:db8:ff::1/64')

    // Both volumes moved, released on the old box first, and each mount policy on
    // the new box named every volume already there.
    expect(w.volumes.get(11)!.server).toBe(2)
    expect(w.volumes.get(12)!.server).toBe(2)
    expect(w.commands.some(c => c.server === 1 && c.comment === 'ts-cloud replace: release uploads')).toBe(true)
    const lastMount = w.commands.filter(c => c.server === 2 && c.comment.startsWith('ts-cloud replace: mount')).at(-1)!
    expect(lastMount.script).toContain('"id":11')
    expect(lastMount.script).toContain('"id":12')

    // The address, roles and names moved together.
    expect([...w.floating.values()].every(ip => ip.server === 2)).toBe(true)
    expect(w.roleOf(2)).toBe('app')
    expect(w.roleOf(1)).toBe('app-standby')
    expect(w.servers.get(2)!.name).toBe('acme-production-app')
    expect(w.servers.get(1)!.name).toBe('acme-production-app-standby-1')
    expect(w.saved()).toMatchObject({ state: { phase: 'retaining' }, serving: 2 })
  })

  it('removes the replacement when warm-up fails, leaving the old box serving with its volumes', async () => {
    const w = world()
    w.failWhen(c => c.server === 2 && c.comment === 'ts-cloud replace: warm-up')
    const state = await runReplaceDeploy(w.transport(), w.strategy)
    expect(state.phase).toBe('aborted')
    expect(w.servers.has(2)).toBe(false)
    expect([...w.floating.values()].every(ip => ip.server === 1)).toBe(true)
    expect(w.volumes.get(11)!.server).toBe(1)
    expect(w.roleOf(1)).toBe('app')
    expect(w.servers.get(1)!.name).toBe('acme-production-app')
  })

  it('moves the volumes back if the switch is never reached, and the old box keeps serving', async () => {
    const w = world()
    // The second warm-up (after the volumes moved) fails.
    let warmUps = 0
    w.failWhen(c => c.server === 2 && c.comment === 'ts-cloud replace: warm-up' && ++warmUps === 2)
    const state = await runReplaceDeploy(w.transport(), w.strategy)
    expect(state.phase).toBe('aborted')
    expect(w.volumes.get(11)!.server).toBe(1)
    expect(w.volumes.get(12)!.server).toBe(1)
    expect(w.commands.some(c => c.server === 1 && c.comment === 'ts-cloud replace: restart uploads users')).toBe(true)
    expect(w.servers.has(2)).toBe(false)
  })

  it('rolls back from a new process: volumes, Floating IPs, roles and names return, the replacement goes', async () => {
    const w = world()
    const retaining = await runReplaceDeploy(w.transport(), w.strategy)
    const before = w.commands.length
    const state = await rollbackReplaceDeploy(w.transport(), retaining)
    expect(state).toMatchObject({ phase: 'rolled-back', serving: 'old' })
    expect([...w.floating.values()].every(ip => ip.server === 1)).toBe(true)
    expect(w.volumes.get(11)!.server).toBe(1)
    expect(w.roleOf(1)).toBe('app')
    expect(w.servers.get(1)!.name).toBe('acme-production-app')
    expect(w.servers.has(2)).toBe(false)
    // The old box got both volumes in one policy, and their users started again; nothing redeployed.
    const mounts = w.commands.slice(before).filter(c => c.server === 1 && c.comment.startsWith('ts-cloud replace: mount'))
    expect(mounts.at(-1)!.script).toContain('"id":11')
    expect(mounts.at(-1)!.script).toContain('"id":12')
    expect(w.commands.slice(before).some(c => c.server === 1 && c.comment === 'ts-cloud replace: restart cache users')).toBe(true)
    expect(w.deployed).toEqual(['2@203.0.113.2'])
  })

  it('a rollback that cannot mount on the old box returns the volume to the replacement, which keeps serving', async () => {
    const w = world()
    const retaining = await runReplaceDeploy(w.transport(), w.strategy)
    w.failWhen(c => c.server === 1 && c.comment === 'ts-cloud replace: mount cache')
    const error = await rollbackReplaceDeploy(w.transport(), retaining).then(() => undefined, (e: Error) => e)
    expect(error?.message).toContain('Rollback failed moving volume cache to 1')
    expect(w.volumes.get(12)!.server).toBe(2)
    expect([...w.floating.values()].every(ip => ip.server === 2)).toBe(true)
    expect(w.servers.has(2)).toBe(true)
    expect(w.saved()?.state.phase).toBe('retaining')
  })

  it('deletes the old box only after the retain window', async () => {
    const w = world()
    const retaining = await runReplaceDeploy(w.transport(), w.strategy)
    expect((await finalizeReplaceDeploy(w.transport(), retaining)).phase).toBe('retaining')
    expect(w.servers.has(1)).toBe(true)
    w.advance(30 * 60_000)
    expect((await finalizeReplaceDeploy(w.transport(), retaining)).phase).toBe('done')
    expect(w.servers.has(1)).toBe(false)
    expect([...w.floating.values()].every(ip => ip.server === 2)).toBe(true)
  })

  it('refuses a from-snapshot volume: Hetzner has no volume snapshots', async () => {
    const w = world()
    await expect(w.transport().restoreVolume('uploads', { id: '2' })).rejects.toThrow('Hetzner Cloud has no volume snapshots')
  })
})

describe('the Floating IPs a Hetzner replace project serves on', () => {
  it('waits for an in-place deploy until both exist and are assigned', async () => {
    const w = world({ floatingIps: false })
    expect(await hetznerReplaceUnavailableReason(w.client as any, 'acme', 'production')).toContain('runs in place')
    await expect(w.transport().current()).rejects.toThrow('has no Floating IPs yet')
    const ips = await ensureProjectFloatingIps(w.client as any, 'acme', 'production', w.servers.get(1)!)
    expect(ips.ipv4.server).toBe(1)
    expect(ips.ipv6.server).toBe(1)
    expect(await hetznerReplaceUnavailableReason(w.client as any, 'acme', 'production')).toBeNull()
    expect((await w.transport().current()).id).toBe('1')
  })

  it('leaves an assigned Floating IP where it is: it names the serving box', async () => {
    const w = world()
    w.floating.get(21)!.server = 7
    const ips = await ensureProjectFloatingIps(w.client as any, 'acme', 'production', w.servers.get(1)!)
    expect(ips.ipv4.server).toBe(7)
    expect(w.floating.size).toBe(2)
  })

  it('holds both addresses on the default-route interface, now and after a reboot', () => {
    const script = buildFloatingIpHostScript({
      ipv4: { id: 1, ip: '198.51.100.7', type: 'ipv4', server: 1, home_location: { name: 'fsn1' } },
      ipv6: { id: 2, ip: '2001:db8:ff::/64', type: 'ipv6', server: 1, home_location: { name: 'fsn1' } },
    }).join('\n')
    expect(script).toContain('ip addr replace 198.51.100.7/32 dev "$TS_CLOUD_IFACE"')
    expect(script).toContain('ip -6 addr replace 2001:db8:ff::1/64 dev "$TS_CLOUD_IFACE"')
    expect(script).toContain('/etc/netplan/60-ts-cloud-floating-ip.yaml')
  })
})
