/**
 * The AWS side of a replace deploy (`compute.deployStrategy: { type: 'replace' }`):
 * a {@link ReplaceDeployTransport} over EC2, EBS, the project's Elastic IP and
 * SSM. The state machine in `../shared/replace-deploy` decides the order.
 *
 * Roles keep deploys pointed at the right box. Every deploy path finds its
 * targets by `Role=app`, so the replacement is launched as
 * `Role=app-replacement` and is deployed to by id. Only the address switch
 * changes roles: the box taking the address becomes `app`, the other
 * `app-standby`. A rollback switches them back the same way.
 *
 * Volumes:
 * - `from-snapshot`: a volume is created from the newest completed snapshot
 *   tagged `ts-cloud:snapshot-of=<name>` (see volume snapshots), named
 *   `<name>-replacement` and tagged `ts-cloud:replace-of=<name>` so a later
 *   process can find it. At the switch it takes the volume's name and the
 *   original becomes `<name>-retired`; a rollback reverses that.
 * - `move`: the volume's mount unit is stopped on the box giving it up (which
 *   stops the services that require it, recorded so they can be started again
 *   if it comes back), then it is detached, attached to the other box, and the
 *   storage agent mounts it there.
 */
import type { CloudConfig, ComputeTarget } from '@ts-cloud/core'
import { resolveMailProxy } from '@ts-cloud/core'
import type { EC2Client, Instance, Volume } from '../../aws/ec2'
import type { MountedComputeVolume } from '../shared/compute-storage'
import type { ReplaceDeployState, ReplaceDeployTransport, ReplaceInstance, ResolvedReplaceStrategy } from '../shared/replace-deploy'
import { buildComputeStorageInstallScript, resolveComputeVolumes } from '../shared/compute-storage'
import { ensureElasticIp } from './elastic-ip'
import { usesRpxProxy } from '../shared/rpx-gateway'
import { awsEbsSettings, awsResourceTags, matchesAwsProjectTags, projectResourceTags } from './provision'
import { AWS_SNAPSHOT_OF_TAG } from './volume-snapshots'
import { AWS_VOLUME_KEY_TAG, awsVolumeDevicePath, freeDeviceName, waitForVolume } from './volumes'

export const REPLACEMENT_ROLE = 'app-replacement'
export const STANDBY_ROLE = 'app-standby'
export const AWS_REPLACE_OF_TAG = 'ts-cloud:replace-of'

export type AwsReplaceEc2Api = Pick<EC2Client,
  | 'describeInstances' | 'describeVolumes' | 'createVolume' | 'attachVolume' | 'detachVolume' | 'deleteVolume' | 'modifyVolume'
  | 'describeSnapshots' | 'createTags' | 'terminateInstances'
  | 'describeAddresses' | 'allocateAddress' | 'associateAddress' | 'disassociateAddress' | 'releaseAddress'>

export interface AwsReplaceDeps {
  ec2: AwsReplaceEc2Api
  config: CloudConfig
  environment: string
  strategy: ResolvedReplaceStrategy
  /** Launch and boot a box from the config, tagged `Role=app-replacement`, without the address. */
  launch: () => Promise<string>
  /** Run commands on a box over SSM; throws with the remote error on failure. */
  run: (instanceId: string, commands: string[], comment: string, timeoutSeconds: number) => Promise<void>
  /** Deploy the release onto exactly this box. */
  deploy: (target: ComputeTarget) => Promise<void>
  save: (state: ReplaceDeployState) => Promise<void>
  now: () => number
  sleep: (ms: number) => Promise<void>
}

/**
 * Where the warm-up health check knocks on the new box. Behind rpx every
 * site answers on the gateway (:80) by Host header. Without it a server app
 * listens on its own port (the one the security group opens) and nothing
 * listens on :80, so the check goes to that site's port. An explicit
 * `port` or `host` always wins.
 */
export function replaceHealthCheckTarget(config: CloudConfig, check: { port?: number, host?: string }, environment?: string): { port: number, host?: string } {
  const sites = Object.values(config.sites ?? {}).filter(site => !!site)
  const host = check.host ?? sites.find(site => site.domain)?.domain
  if (check.port !== undefined) return { port: check.port, ...(host ? { host } : {}) }
  const compute = config.infrastructure?.compute
  const gateway = usesRpxProxy({ ...compute, proxy: resolveMailProxy(config, { environment }) })
  const site = sites.find(item => item.domain === host) ?? sites[0]
  const port = !gateway && typeof site?.port === 'number' ? site.port : 80
  return { port, ...(host ? { host } : {}) }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

/** Where a box records the units stopping a volume's mount took down. */
function stoppedUnitsFile(key: string): string {
  return `/var/lib/ts-cloud/replace-stopped-${key}`
}

/**
 * Stop a volume's mount unit, and with it every unit that requires it, after
 * recording those units. Run on the box giving the volume up.
 */
export function buildReleaseVolumeScript(key: string, mountPath: string): string[] {
  const file = stoppedUnitsFile(key)
  return [
    'set -euo pipefail',
    `TS_CLOUD_MOUNT_UNIT="$(systemd-escape -p --suffix=mount ${shellQuote(mountPath)})"`,
    'mkdir -p /var/lib/ts-cloud',
    // Record what stopping the mount actually takes down: the services running
    // before it and not after (running, so a oneshot sitting in active/exited
    // is never recorded). `list-dependencies --reverse` walked the whole
    // reverse tree (mount -> local-fs.target -> sysinit.target -> nearly every
    // service), and starting all of those on the way back hung (live run 9).
    'TS_CLOUD_ACTIVE="$(mktemp)"',
    `systemctl list-units --type=service --state=running --plain --no-legend | awk '{print $1}' | sort -u > "$TS_CLOUD_ACTIVE"`,
    // A volume attached here whose mount never came up has no unit to stop.
    'if systemctl cat "$TS_CLOUD_MOUNT_UNIT" >/dev/null 2>&1; then systemctl stop "$TS_CLOUD_MOUNT_UNIT"; fi',
    // Added to, not replaced: units an earlier release stopped (the volume left
    // this box, failed to come back and is leaving again) must still be started
    // when it finally returns.
    `{ cat ${file} 2>/dev/null || true; systemctl list-units --type=service --state=running --plain --no-legend | awk '{print $1}' | sort -u | comm -23 "$TS_CLOUD_ACTIVE" -; } | sort -u > ${file}.next`,
    `mv ${file}.next ${file}`,
    'rm -f "$TS_CLOUD_ACTIVE"',
    `if mountpoint -q ${shellQuote(mountPath)}; then umount ${shellQuote(mountPath)}; fi`,
    'sync',
  ]
}

/** Start the units a previous release stopped, once the volume is mounted again. */
export function buildRestartVolumeUnitsScript(key: string): string[] {
  const file = stoppedUnitsFile(key)
  return [
    'set -euo pipefail',
    `if [ -s ${file} ]; then xargs -r systemctl start < ${file}; fi`,
    `rm -f ${file}`,
  ]
}

function tagOf(tags: Array<{ Key?: string, Value?: string }> | undefined, key: string): string | undefined {
  return tags?.find(tag => tag.Key === key)?.Value
}

/** The AWS transport for one replace deploy, or its later rollback or finalize. */
export function awsReplaceTransport(deps: AwsReplaceDeps): ReplaceDeployTransport {
  const { ec2, config, environment } = deps
  const slug = config.project.slug
  const extraTags = projectResourceTags(config)
  const declared = resolveComputeVolumes(config, environment as any)
  const compute = config.infrastructure?.compute
  const declaration = (key: string) => {
    const found = declared.find(volume => volume.key === key)
    if (!found) throw new Error(`compute.volumes.${key} is not declared`)
    return found
  }
  /**
   * Volumes on each box, for the storage agent's whole-policy run. Seeded from
   * what is attached the first time a box is touched: a rollback or finalize
   * runs in a new process, and a policy naming only the volume being mounted
   * reads to the agent as removing the others, which it refuses.
   */
  const mountedOn = new Map<string, MountedComputeVolume[]>()

  const describe = async (instanceId: string): Promise<Instance> => {
    const instance = (await ec2.describeInstances({ InstanceIds: [instanceId] })).Reservations?.[0]?.Instances?.[0]
    if (!instance) throw new Error(`Instance ${instanceId} was not found`)
    return instance
  }

  const projectInstances = async (role: string): Promise<Instance[]> => ((await ec2.describeInstances({
    Filters: [
      { Name: 'tag:Project', Values: [slug] },
      { Name: 'tag:Environment', Values: [environment] },
      { Name: 'tag:Role', Values: [role] },
      { Name: 'instance-state-name', Values: ['running', 'pending', 'stopped'] },
    ],
  })).Reservations ?? []).flatMap(reservation => reservation.Instances ?? []).filter(instance => matchesAwsProjectTags(instance.Tags, slug, environment) && tagOf(instance.Tags, 'Role') === role)

  const volumesNamed = async (name: string): Promise<Volume[]> => ((await ec2.describeVolumes({
    Filters: [{ Name: 'tag:Project', Values: [slug] }, { Name: 'tag:Environment', Values: [environment] }, { Name: 'tag:Name', Values: [name] }],
  })).Volumes ?? []).filter(volume => volume.State !== 'deleting' && volume.State !== 'deleted')

  /** The declared volumes attached to a box, by their key tag or their (possibly suffixed) name. */
  const attachedVolumes = async (instanceId: string): Promise<MountedComputeVolume[]> => {
    const attached = (await ec2.describeVolumes({
      Filters: [{ Name: 'tag:Project', Values: [slug] }, { Name: 'tag:Environment', Values: [environment] }, { Name: 'attachment.instance-id', Values: [instanceId] }],
    })).Volumes ?? []
    return attached.flatMap((item) => {
      if (!item.VolumeId || !item.Attachments?.some(a => a.InstanceId === instanceId && a.State !== 'detached')) return []
      const key = tagOf(item.Tags, AWS_VOLUME_KEY_TAG)
      const name = tagOf(item.Tags, 'Name')
      const volume = declared.find(d => d.key === key) ?? declared.find(d => [d.name, `${d.name}-retired`, `${d.name}-replacement`].includes(name ?? ''))
      return volume ? [{ ...volume, id: item.VolumeId, device: awsVolumeDevicePath(item.VolumeId), allowFormat: false }] : []
    })
  }

  const mount = async (instanceId: string, volume: MountedComputeVolume): Promise<void> => {
    const known = mountedOn.get(instanceId) ?? await attachedVolumes(instanceId)
    const list = [...known.filter(item => item.key !== volume.key), volume]
    mountedOn.set(instanceId, list)
    const complete = declared.every(item => list.some(mounted => mounted.key === item.key))
    await deps.run(instanceId, [
      'set -e',
      ...buildComputeStorageInstallScript({
        volumes: list,
        // Placement policies name volumes; apply them once every one is here.
        deploymentStorage: complete ? compute?.deploymentStorage : undefined,
        persistentStorage: complete ? compute?.persistentStorage : undefined,
        webRoot: '/var/www',
      }),
    ], `ts-cloud replace: mount ${volume.key}`, 1800)
  }

  const attach = async (volumeId: string, instanceId: string): Promise<void> => {
    const instance = await describe(instanceId)
    await ec2.attachVolume({ VolumeId: volumeId, InstanceId: instanceId, Device: freeDeviceName(instance, new Set()) })
    await waitForVolume(ec2 as any, volumeId, volume => !!volume.Attachments?.some(a => a.InstanceId === instanceId && a.State === 'attached'), 'attached', deps.sleep)
  }

  const setRole = (ids: string[], role: string) => ids.length ? ec2.createTags({ Resources: ids, Tags: [{ Key: 'Role', Value: role }] }) : Promise.resolve()

  const healthCheck = async (target: ReplaceInstance, deadline: number): Promise<void> => {
    const check = deps.strategy.warmUp.healthCheck
    if (!check) return
    const { port, host } = replaceHealthCheckTarget(config, check, environment)
    const curl = `curl -fsS -o /dev/null --max-time 10 ${host ? `-H ${shellQuote(`Host: ${host}`)} ` : ''}${shellQuote(`http://127.0.0.1:${port}${check.path}`)}`
    let last = ''
    for (;;) {
      try {
        await deps.run(target.id, [curl], 'ts-cloud replace: health check', 60)
        return
      }
      catch (error) { last = error instanceof Error ? error.message : String(error) }
      if (deps.now() >= deadline) throw new Error(`The replacement ${target.id} never passed its health check ${check.path}: ${last}`)
      await deps.sleep(10_000)
    }
  }

  /** At the switch, the box taking the address gives the restored volumes their names. */
  const swapRestoredNames = async (to: 'replacement' | 'old'): Promise<void> => {
    for (const volume of deps.strategy.volumes.filter(item => item.mode === 'from-snapshot')) {
      const name = declaration(volume.key).name
      const restored = (await ec2.describeVolumes({ Filters: [{ Name: 'tag:Project', Values: [slug] }, { Name: 'tag:Environment', Values: [environment] }, { Name: `tag:${AWS_REPLACE_OF_TAG}`, Values: [name] }] })).Volumes?.[0]
      const original = (await volumesNamed(to === 'replacement' ? name : `${name}-retired`)).find(item => item.VolumeId !== restored?.VolumeId)
      if (!restored?.VolumeId) continue
      if (original?.VolumeId) await ec2.createTags({ Resources: [original.VolumeId], Tags: [{ Key: 'Name', Value: to === 'replacement' ? `${name}-retired` : name }] })
      await ec2.createTags({ Resources: [restored.VolumeId], Tags: [{ Key: 'Name', Value: to === 'replacement' ? name : `${name}-replacement` }] })
    }
  }

  return {
    current: async () => {
      const serving = await projectInstances('app')
      if (serving.length !== 1 || !serving[0]!.InstanceId) throw new Error(`A replace deploy needs exactly one running Role=app box for ${slug}/${environment}, found ${serving.length}`)
      return { id: serving[0]!.InstanceId, privateIp: serving[0]!.PrivateIpAddress }
    },

    launch: async () => {
      const id = await deps.launch()
      return { id, privateIp: (await describe(id)).PrivateIpAddress }
    },

    restoreVolume: async (key, target) => {
      const volume = declaration(key)
      const snapshot = (await ec2.describeSnapshots({ OwnerIds: ['self'], Filters: [{ Name: `tag:${AWS_SNAPSHOT_OF_TAG}`, Values: [volume.name] }, { Name: 'status', Values: ['completed'] }] })).Snapshots
        .filter(item => item.SnapshotId && tagOf(item.Tags, 'Project') === slug)
        .sort((a, b) => Date.parse(b.StartTime ?? '') - Date.parse(a.StartTime ?? ''))[0]
      if (!snapshot?.SnapshotId) throw new Error(`No completed snapshot of ${volume.name} to restore from; let its snapshot schedule run first`)
      const zone = (await describe(target.id)).Placement?.AvailabilityZone
      if (!zone) throw new Error(`Instance ${target.id} reports no availability zone`)
      const created = await ec2.createVolume({
        AvailabilityZone: zone,
        Size: Math.max(volume.size, snapshot.VolumeSize ?? 0),
        SnapshotId: snapshot.SnapshotId,
        ...awsEbsSettings(volume),
        TagSpecifications: [{ ResourceType: 'volume', Tags: [
          { Key: 'Name', Value: `${volume.name}-replacement` },
          { Key: AWS_VOLUME_KEY_TAG, Value: volume.key },
          { Key: AWS_REPLACE_OF_TAG, Value: volume.name },
          ...awsResourceTags(slug, environment, 'volume', extraTags),
        ] }],
      })
      if (!created.VolumeId) throw new Error(`CreateVolume returned no id restoring ${volume.name}`)
      await waitForVolume(ec2 as any, created.VolumeId, item => item.State === 'available', 'available', deps.sleep)
      await attach(created.VolumeId, target.id)
      await mount(target.id, { ...volume, id: created.VolumeId, device: awsVolumeDevicePath(created.VolumeId), allowFormat: false })
    },

    deploy: async target => deps.deploy({ id: target.id, privateIp: target.privateIp, status: 'running' }),

    warmUp: async (target, deadline) => {
      const command = deps.strategy.warmUp.command
      if (command) await deps.run(target.id, ['set -euo pipefail', command], 'ts-cloud replace: warm-up', Math.max(60, Math.ceil((deadline - deps.now()) / 1000)))
      await healthCheck(target, deadline)
    },

    moveVolume: async (key, from, to) => {
      const volume = declaration(key)
      const named = await volumesNamed(volume.name)
      const on = (id: string) => named.find(item => item.Attachments?.some(a => a.InstanceId === id && a.State !== 'detached'))
      const live = on(from.id)
      if (!live?.VolumeId) {
        // Already on the target (an earlier attempt attached it, then failed to
        // mount it or start its users): finish that move instead of refusing it.
        const arrived = on(to.id)
        if (!arrived?.VolumeId) throw new Error(`Volume ${volume.name} is not attached to ${from.id}`)
        await mount(to.id, { ...volume, id: arrived.VolumeId, device: awsVolumeDevicePath(arrived.VolumeId), allowFormat: false })
        await deps.run(to.id, buildRestartVolumeUnitsScript(key), `ts-cloud replace: restart ${key} users`, 600)
        return
      }
      await deps.run(from.id, buildReleaseVolumeScript(key, volume.mountPath), `ts-cloud replace: release ${key}`, 600)
      await ec2.detachVolume({ VolumeId: live.VolumeId, InstanceId: from.id })
      const left = mountedOn.get(from.id)
      if (left) mountedOn.set(from.id, left.filter(item => item.key !== key))
      await waitForVolume(ec2 as any, live.VolumeId, item => item.State === 'available', 'detached', deps.sleep)
      await attach(live.VolumeId, to.id)
      await mount(to.id, { ...volume, id: live.VolumeId, device: awsVolumeDevicePath(live.VolumeId), allowFormat: false })
      // Back on a box that gave it up earlier: start what stopping it took down.
      await deps.run(to.id, buildRestartVolumeUnitsScript(key), `ts-cloud replace: restart ${key} users`, 600)
    },

    switchAddress: async (target) => {
      await ensureElasticIp(ec2, slug, environment, target.id, extraTags)
      const others = [...await projectInstances('app'), ...await projectInstances(REPLACEMENT_ROLE), ...await projectInstances(STANDBY_ROLE)]
        .map(instance => instance.InstanceId)
        .filter((id): id is string => !!id && id !== target.id)
      await setRole([target.id], 'app')
      await setRole(others, STANDBY_ROLE)
      // The box carrying restored volumes is the replacement; the one taking
      // the address gives its copies the volumes' names.
      const carriesRestored = ((await ec2.describeVolumes({ Filters: [{ Name: 'tag:Project', Values: [slug] }, { Name: 'tag:Environment', Values: [environment] }, { Name: 'attachment.instance-id', Values: [target.id] }, { Name: 'tag-key', Values: [AWS_REPLACE_OF_TAG] }] })).Volumes ?? []).length > 0
      await swapRestoredNames(carriesRestored ? 'replacement' : 'old')
    },

    terminate: async (target) => {
      const restored = (await ec2.describeVolumes({ Filters: [{ Name: 'tag:Project', Values: [slug] }, { Name: 'tag:Environment', Values: [environment] }, { Name: 'attachment.instance-id', Values: [target.id] }] })).Volumes ?? []
      await ec2.terminateInstances([target.id])
      // Volumes this attempt restored for the box go with it. Any other data
      // volume left on it (a retired original) is kept unless declared disposable.
      for (const volume of restored) {
        const of = tagOf(volume.Tags, AWS_REPLACE_OF_TAG)
        const name = tagOf(volume.Tags, 'Name')
        const disposable = of !== undefined && name !== of
        const retiredDisposable = name?.endsWith('-retired') && declared.find(item => `${item.name}-retired` === name)?.deleteProtection === false
        if (!volume.VolumeId || !(disposable || retiredDisposable)) continue
        await waitForVolume(ec2 as any, volume.VolumeId, item => item.State === 'available', 'detached', deps.sleep)
        await ec2.deleteVolume(volume.VolumeId)
      }
    },

    save: deps.save,
    now: deps.now,
  }
}
