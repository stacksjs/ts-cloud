/**
 * The Hetzner side of a replace deploy (`compute.deployStrategy: { type: 'replace' }`):
 * a {@link ReplaceDeployTransport} over Hetzner Cloud servers, volumes and
 * Floating IPs, with commands run over SSH. The state machine in
 * `../shared/replace-deploy` decides the order.
 *
 * The address is a pair of Floating IPs (IPv4 and IPv6), not the server's
 * primary IP: a primary IP can only move while its server is powered off, so
 * it cannot give an atomic switch, while a Floating IP is reassigned between
 * running servers in one call. Every box holds both addresses on its interface
 * (Hetzner routes a Floating IP but does not configure it); traffic reaches the
 * one the IPs are assigned to. DNS points at the Floating IPs, so the first
 * deploy with `replace` configured creates them and runs in place
 * ({@link hetznerReplaceUnavailableReason}); replace deploys start with the next.
 *
 * Roles keep deploys pointed at the right box. Every deploy path finds its
 * target by the `app` role label (or the `<slug>-<env>-app` name), so the
 * replacement boots as `app-replacement` under its own name, and only the
 * address switch changes roles and names: the box taking the address becomes
 * `app` and takes the name, the other becomes `app-standby`.
 *
 * Volumes: only `move`. Hetzner Cloud has no volume snapshots, so
 * `from-snapshot` cannot be restored here. A move stops the volume's mount on
 * the giving box (recording the services that stopped with it), detaches and
 * attaches it through the API, then runs the storage agent on the receiving
 * box with every volume attached there and starts the recorded services.
 */
import type { CloudConfig, ComputeTarget } from '@ts-cloud/core'
import type { MountedComputeVolume } from '../shared/compute-storage'
import type { ReplaceDeployState, ReplaceDeployTransport, ReplaceInstance, ResolvedReplaceStrategy } from '../shared/replace-deploy'
import type { HetznerClient, HetznerFloatingIp, HetznerServer, HetznerVolume } from './client'
import { normalizePublicIpv6 } from '../../deploy/server-dns'
import { buildComputeStorageInstallScript, resolveComputeVolumes } from '../shared/compute-storage'
import { buildReleaseVolumeScript, buildRestartVolumeUnitsScript, replaceHealthCheckCommand } from '../shared/replace-box'
import { matchesTsCloudProject, TS_CLOUD_LABEL_PREFIX, tsCloudLabels } from './instance-sizes'

export const HETZNER_REPLACEMENT_ROLE = 'app-replacement'
export const HETZNER_STANDBY_ROLE = 'app-standby'
/** The role label the Floating IPs carry, with `ts-cloud/family` naming which. */
export const HETZNER_ADDRESS_ROLE = 'address'

const ROLE_LABEL = `${TS_CLOUD_LABEL_PREFIX}/role`
const FAMILY_LABEL = `${TS_CLOUD_LABEL_PREFIX}/family`

export type HetznerReplaceApi = Pick<HetznerClient,
  | 'getServer' | 'listServers' | 'deleteServer' | 'setServerLabels' | 'renameServer'
  | 'listVolumes' | 'getVolume' | 'attachVolume' | 'detachVolume'
  | 'listFloatingIps' | 'createFloatingIp' | 'assignFloatingIp'
  | 'waitForAction'>

export interface ProjectFloatingIps {
  ipv4?: HetznerFloatingIp
  ipv6?: HetznerFloatingIp
}

/** The address a host and DNS use for a Floating IP: IPv6 comes as a /64, of which `::1` is used. */
export function floatingIpAddress(ip: HetznerFloatingIp): string {
  return ip.type === 'ipv6' ? normalizePublicIpv6(ip.ip)! : ip.ip
}

/** The project's Floating IPs, found by their labels. */
export async function findProjectFloatingIps(client: Pick<HetznerClient, 'listFloatingIps'>, slug: string, environment: string): Promise<ProjectFloatingIps> {
  const ours = (await client.listFloatingIps()).filter(ip => matchesTsCloudProject(ip.labels, slug, environment) && ip.labels?.[ROLE_LABEL] === HETZNER_ADDRESS_ROLE)
  const pick = (type: 'ipv4' | 'ipv6') => {
    const matches = ours.filter(ip => ip.type === type)
    if (matches.length > 1) throw new Error(`More than one ${type} Floating IP is labelled for ${slug}/${environment}: ${matches.map(ip => ip.ip).join(', ')}`)
    return matches[0]
  }
  return { ipv4: pick('ipv4'), ipv6: pick('ipv6') }
}

/**
 * Make sure the project has both Floating IPs. A missing one is created on
 * `server`; an unassigned one is assigned to it. One already assigned is left
 * where it is: it names the box that serves.
 */
export async function ensureProjectFloatingIps(client: Pick<HetznerClient, 'listFloatingIps' | 'createFloatingIp' | 'assignFloatingIp' | 'waitForAction'>, slug: string, environment: string, server: HetznerServer): Promise<Required<ProjectFloatingIps>> {
  const found = await findProjectFloatingIps(client, slug, environment)
  const ensure = async (type: 'ipv4' | 'ipv6'): Promise<HetznerFloatingIp> => {
    const existing = found[type]
    if (!existing) {
      const created = await client.createFloatingIp({
        type,
        server: server.id,
        name: `${slug}-${environment}-app-${type}`,
        description: `ts-cloud: the address ${slug}/${environment} serves on; replace deploys move it`,
        labels: { ...tsCloudLabels(slug, environment, HETZNER_ADDRESS_ROLE), [FAMILY_LABEL]: type },
      })
      if (created.action) await client.waitForAction(created.action.id)
      return { ...created.floating_ip, server: server.id }
    }
    if (existing.server === null) {
      await client.waitForAction((await client.assignFloatingIp(existing.id, server.id)).id)
      return { ...existing, server: server.id }
    }
    return existing
  }
  return { ipv4: await ensure('ipv4'), ipv6: await ensure('ipv6') }
}

/**
 * Hold the Floating IPs on the box's interface, now and across reboots (a
 * netplan drop-in merged with cloud-init's config for the same interface).
 * Idempotent; harmless on a box the addresses are not assigned to.
 */
export function buildFloatingIpHostScript(ips: ProjectFloatingIps): string[] {
  const addresses = [
    ...(ips.ipv4 ? [`${floatingIpAddress(ips.ipv4)}/32`] : []),
    ...(ips.ipv6 ? [`${floatingIpAddress(ips.ipv6)}/64`] : []),
  ]
  if (!addresses.length) return []
  return [
    'set -euo pipefail',
    `TS_CLOUD_IFACE="$(ip -o route show default | awk '{print $5; exit}')"`,
    '[ -n "$TS_CLOUD_IFACE" ] || { echo "No default-route interface to hold the Floating IPs on" >&2; exit 1; }',
    ...addresses.map(address => `ip ${address.includes(':') ? '-6 ' : ''}addr replace ${address} dev "$TS_CLOUD_IFACE"`),
    'install -d -m 755 /etc/netplan',
    `printf 'network:\\n  version: 2\\n  ethernets:\\n    %s:\\n      addresses:\\n${addresses.map(address => `        - "${address}"\\n`).join('')}' "$TS_CLOUD_IFACE" > /etc/netplan/60-ts-cloud-floating-ip.yaml`,
    'chmod 600 /etc/netplan/60-ts-cloud-floating-ip.yaml',
  ]
}

export interface HetznerReplaceDeps {
  client: HetznerReplaceApi
  config: CloudConfig
  environment: string
  strategy: ResolvedReplaceStrategy
  /** Create and boot an app server named `name` in `location` with the `app-replacement` role, the Floating IPs not assigned to it. */
  launch: (name: string, location: string) => Promise<HetznerServer>
  /** Run commands on a server over SSH at its own address; throws with the remote output on failure. */
  run: (server: HetznerServer, commands: string[], comment: string, timeoutSeconds: number) => Promise<void>
  /** Deploy the release onto exactly this box. */
  deploy: (target: ComputeTarget) => Promise<void>
  /** Persist the record, with the server the address now points at. */
  save: (state: ReplaceDeployState, serving: HetznerServer | undefined) => Promise<void>
  now: () => number
  sleep: (ms: number) => Promise<void>
}

/** The AWS transport's counterpart for Hetzner: one replace deploy, or its later rollback or finalize. */
export function hetznerReplaceTransport(deps: HetznerReplaceDeps): ReplaceDeployTransport {
  const { client, config, environment } = deps
  const slug = config.project.slug
  const baseName = `${slug}-${environment}-app`
  const declared = resolveComputeVolumes(config, environment as any)
  const declaration = (key: string) => {
    const found = declared.find(volume => volume.key === key)
    if (!found) throw new Error(`compute.volumes.${key} is not declared`)
    return found
  }
  const server = (id: string): Promise<HetznerServer> => client.getServer(Number(id))
  const instance = (box: HetznerServer): ReplaceInstance => ({ id: String(box.id), privateIp: box.public_net.ipv4?.ip })
  const wait = async (action: Promise<{ id: number }>): Promise<void> => { await client.waitForAction((await action).id) }

  const addresses = async (): Promise<Required<ProjectFloatingIps>> => {
    const found = await findProjectFloatingIps(client, slug, environment)
    if (!found.ipv4 || !found.ipv6)
      throw new Error(`${slug}/${environment} has no Floating IPs yet; the first deploy with compute.deployStrategy 'replace' creates them and deploys in place`)
    return found as Required<ProjectFloatingIps>
  }

  const volumeNamed = (volumes: HetznerVolume[], name: string): HetznerVolume => {
    const matches = volumes.filter(volume => volume.name === name)
    if (matches.length !== 1) throw new Error(matches.length ? `Ambiguous volume name: ${name}` : `Volume ${name} was not found`)
    return matches[0]!
  }

  /**
   * Run the storage agent on `box` with every declared volume attached to it.
   * The agent refuses a policy that drops a volume it manages, so the policy is
   * always the whole set on the box, read from the API.
   */
  const mountAll = async (box: HetznerServer, key: string): Promise<void> => {
    const volumes = await client.listVolumes()
    const list: MountedComputeVolume[] = declared.flatMap((item) => {
      const volume = volumes.find(v => v.name === item.name && v.server === box.id)
      return volume ? [{ ...item, id: volume.id, device: volume.linux_device, allowFormat: false }] : []
    })
    const complete = declared.every(item => list.some(mounted => mounted.key === item.key))
    const compute = config.infrastructure?.compute
    await deps.run(box, [
      'set -e',
      ...buildComputeStorageInstallScript({
        volumes: list,
        // Placement policies name volumes; apply them once every one is here.
        deploymentStorage: complete ? compute?.deploymentStorage : undefined,
        persistentStorage: complete ? compute?.persistentStorage : undefined,
        webRoot: '/var/www',
      }),
    ], `ts-cloud replace: mount ${key}`, 1800)
  }

  const healthCheck = async (target: HetznerServer, deadline: number): Promise<void> => {
    const check = deps.strategy.warmUp.healthCheck
    if (!check) return
    const curl = replaceHealthCheckCommand(config, check, environment)
    let last = ''
    for (;;) {
      try {
        await deps.run(target, [curl], 'ts-cloud replace: health check', 60)
        return
      }
      catch (error) { last = error instanceof Error ? error.message : String(error) }
      if (deps.now() >= deadline) throw new Error(`The replacement ${target.id} never passed its health check ${check.path}: ${last}`)
      await deps.sleep(10_000)
    }
  }

  return {
    current: async () => {
      const { ipv4 } = await addresses()
      if (ipv4.server === null) throw new Error(`The Floating IP ${ipv4.ip} is assigned to no server; deploy in place once to assign it`)
      return instance(await client.getServer(ipv4.server))
    },

    launch: async () => {
      const ips = await addresses()
      // A unique name: the serving box holds `<slug>-<env>-app` until the switch.
      // Where the Floating IPs (and so the volumes and the serving box) live.
      const box = await deps.launch(`${baseName}-${deps.now().toString(36)}`, ips.ipv4.home_location.name)
      await deps.run(box, buildFloatingIpHostScript(ips), 'ts-cloud replace: hold the Floating IPs', 300)
      return instance(box)
    },

    restoreVolume: async (key) => {
      throw new Error(`compute.deployStrategy.volumes.${key} is 'from-snapshot', but Hetzner Cloud has no volume snapshots to restore from; use 'move'`)
    },

    deploy: async (target) => {
      const box = await server(target.id)
      await deps.deploy({ id: target.id, name: box.name, publicIp: box.public_net.ipv4?.ip, status: 'running' })
    },

    warmUp: async (target, deadline) => {
      const box = await server(target.id)
      const command = deps.strategy.warmUp.command
      if (command) await deps.run(box, ['set -euo pipefail', command], 'ts-cloud replace: warm-up', Math.max(60, Math.ceil((deadline - deps.now()) / 1000)))
      await healthCheck(box, deadline)
    },

    moveVolume: async (key, from, to) => {
      const volume = declaration(key)
      const [giving, receiving] = [await server(from.id), await server(to.id)]
      let live = volumeNamed(await client.listVolumes(), volume.name)
      if (live.server === giving.id) {
        await deps.run(giving, buildReleaseVolumeScript(key, volume.mountPath), `ts-cloud replace: release ${key}`, 600)
        await wait(client.detachVolume(live.id))
        live = await client.getVolume(live.id)
      }
      // Detached (here, or by an earlier attempt that stopped there): attach it.
      if (live.server === null) {
        await wait(client.attachVolume(live.id, receiving.id))
        live = await client.getVolume(live.id)
      }
      // Already on the receiving box finishes a move an earlier attempt left half done.
      if (live.server !== receiving.id)
        throw new Error(`Volume ${volume.name} is attached to server ${live.server}, neither ${from.id} nor ${to.id}`)
      await mountAll(receiving, key)
      // Back on a box that gave it up earlier: start what stopping it took down.
      await deps.run(receiving, buildRestartVolumeUnitsScript(key), `ts-cloud replace: restart ${key} users`, 600)
    },

    switchAddress: async (target) => {
      const ips = await addresses()
      for (const ip of [ips.ipv4, ips.ipv6]) {
        if (ip.server !== Number(target.id)) await wait(client.assignFloatingIp(ip.id, Number(target.id)))
      }
      // Roles and names follow the address. Others give the name up first: names are unique.
      const boxes = (await client.listServers()).filter(box => matchesTsCloudProject(box.labels, slug, environment)
        && [ 'app', HETZNER_REPLACEMENT_ROLE, HETZNER_STANDBY_ROLE ].includes(box.labels?.[ROLE_LABEL] ?? ''))
      for (const box of boxes.filter(box => String(box.id) !== target.id)) {
        if (box.labels?.[ROLE_LABEL] !== HETZNER_STANDBY_ROLE) await client.setServerLabels(box.id, { ...box.labels, [ROLE_LABEL]: HETZNER_STANDBY_ROLE })
        if (box.name === baseName) await client.renameServer(box.id, `${baseName}-standby-${box.id}`)
      }
      const taking = await server(target.id)
      await client.setServerLabels(taking.id, { ...taking.labels, [ROLE_LABEL]: 'app' })
      if (taking.name !== baseName) await client.renameServer(taking.id, baseName)
    },

    terminate: async (target) => {
      // Volumes still attached survive: Hetzner detaches them when a server is deleted.
      await wait(client.deleteServer(Number(target.id)))
    },

    save: async (state) => {
      const servingId = state.serving === 'replacement' && state.replacement ? state.replacement.id : state.old.id
      await deps.save(state, await server(servingId).catch(() => undefined))
    },
    now: deps.now,
  }
}

/**
 * Why a replace deploy cannot run yet, or `null` when it can. The address it
 * switches is the pair of Floating IPs DNS points at; until they exist and a
 * box holds them, the deploy runs in place and creates them.
 */
export async function hetznerReplaceUnavailableReason(client: Pick<HetznerClient, 'listFloatingIps'>, slug: string, environment: string): Promise<string | null> {
  const { ipv4, ipv6 } = await findProjectFloatingIps(client, slug, environment)
  if (!ipv4 || !ipv6 || ipv4.server === null || ipv6.server === null)
    return 'this deploy runs in place and gives the box Floating IPs for DNS to point at; replace deploys start with the next deploy, once DNS has moved'
  return null
}
