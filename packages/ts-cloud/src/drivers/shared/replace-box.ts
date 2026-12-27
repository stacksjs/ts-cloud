/**
 * The provider-neutral pieces of a replace deploy's box work: where the
 * warm-up health check knocks, and the scripts that hand a `move` volume from
 * one box to another (stop and record what uses it, start those again when it
 * returns). The AWS transport runs them over SSM, the Hetzner one over SSH.
 */
import type { CloudConfig } from '@ts-cloud/core'
import { resolveMailProxy } from '@ts-cloud/core'
import { usesRpxProxy } from './rpx-gateway'

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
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

/** The loopback request the warm-up health check makes on the box. */
export function replaceHealthCheckCommand(config: CloudConfig, check: { path: string, port?: number, host?: string }, environment?: string): string {
  const { port, host } = replaceHealthCheckTarget(config, check, environment)
  return `curl -fsS -o /dev/null --max-time 10 ${host ? `-H ${shellQuote(`Host: ${host}`)} ` : ''}${shellQuote(`http://127.0.0.1:${port}${check.path}`)}`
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
