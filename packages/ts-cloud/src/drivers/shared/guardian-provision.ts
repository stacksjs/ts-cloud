import type { GuardianServiceConfig } from '@ts-cloud/core'
import { isIP } from 'node:net'

export const GUARDIAN_DEFAULT_VERSION = '0.5.1'
export const GUARDIAN_DEFAULT_SOCKET = '/run/zav/zavd.sock'
export const GUARDIAN_DEFAULT_GROUP = 'zav'
export const GUARDIAN_DEFAULT_MEMORY_MAX = '128M'
export const GUARDIAN_DEFAULT_MEMORY_HIGH = '96M'
export const GUARDIAN_DEFAULT_MAX_THREADS = 8
export const GUARDIAN_DEFAULT_UPDATE_SCHEDULE = 'hourly'
export const GUARDIAN_RELEASE_REPO = 'zig-utils/zig-anti-virus'

export interface ResolvedGuardianService {
  version: string
  socketPath: string
  socketGroup: string
  tcpPort?: number
  tcpAddr: string
  maxThreads: number
  memoryMax: string
  memoryHigh: string
  updateSchedule: string
  allowUnsigned: boolean
  tenantUsers: string[]
}

const SYSTEMD_MEMORY_RE = /^\d+(?:\.\d+)?[KMGT]?$|^\d{1,3}%$|^infinity$/
const POSIX_NAME_RE = /^[a-z_][a-z0-9_-]{0,31}$/

/**
 * Validate and resolve `managedServices.guardian`.
 * Returns `null` when Guardian is disabled or omitted.
 */
export function resolveGuardianService(config: boolean | GuardianServiceConfig | undefined): ResolvedGuardianService | null {
  if (!config) return null
  const cfg: GuardianServiceConfig = config === true ? {} : config

  const version = (cfg.version ?? GUARDIAN_DEFAULT_VERSION).replace(/^v/, '')
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`managedServices.guardian.version must be a valid semver release, not '${cfg.version}'`)
  }

  const socketPath = (cfg.socketPath ?? GUARDIAN_DEFAULT_SOCKET).replace(/\/+$/, '')
  if (!socketPath.startsWith('/run/') || !/^\/[\w./-]+$/.test(socketPath) || socketPath.includes('..')) {
    throw new Error(`managedServices.guardian.socketPath must live under /run/, not '${cfg.socketPath}'`)
  }

  const socketGroup = cfg.socketGroup ?? GUARDIAN_DEFAULT_GROUP
  if (!POSIX_NAME_RE.test(socketGroup)) {
    throw new Error(`managedServices.guardian.socketGroup must be a valid POSIX group name, not '${cfg.socketGroup}'`)
  }

  const tcpAddr = cfg.tcpAddr ?? '127.0.0.1'
  if (cfg.tcpPort !== undefined) {
    if (!Number.isInteger(cfg.tcpPort) || cfg.tcpPort < 1024 || cfg.tcpPort > 65535) {
      throw new Error(`managedServices.guardian.tcpPort must be an unprivileged port (1024..65535), not '${cfg.tcpPort}'`)
    }
    if (!isIP(tcpAddr) || (tcpAddr !== '127.0.0.1' && tcpAddr !== '::1')) {
      throw new Error(`managedServices.guardian.tcpAddr must be a loopback address (127.0.0.1 or ::1), not '${tcpAddr}'`)
    }
  }

  const maxThreads = cfg.maxThreads ?? GUARDIAN_DEFAULT_MAX_THREADS
  if (!Number.isInteger(maxThreads) || maxThreads < 1 || maxThreads > 64) {
    throw new Error(`managedServices.guardian.maxThreads must be between 1 and 64, not '${cfg.maxThreads}'`)
  }

  const memoryMax = cfg.memoryMax ?? GUARDIAN_DEFAULT_MEMORY_MAX
  const memoryHigh = cfg.memoryHigh ?? GUARDIAN_DEFAULT_MEMORY_HIGH
  if (!SYSTEMD_MEMORY_RE.test(memoryMax)) {
    throw new Error(`managedServices.guardian.memoryMax must be a systemd memory size such as '128M', not '${memoryMax}'`)
  }
  if (!SYSTEMD_MEMORY_RE.test(memoryHigh)) {
    throw new Error(`managedServices.guardian.memoryHigh must be a systemd memory size such as '96M', not '${memoryHigh}'`)
  }

  const updateSchedule = cfg.updateSchedule ?? GUARDIAN_DEFAULT_UPDATE_SCHEDULE
  if (!/^[A-Za-z0-9*:./,\s-]{1,64}$/.test(updateSchedule)) {
    throw new Error(`managedServices.guardian.updateSchedule contains invalid characters: '${updateSchedule}'`)
  }

  const tenantUsers = (cfg.tenantUsers ?? []).map((u) => {
    if (!POSIX_NAME_RE.test(u)) {
      throw new Error(`managedServices.guardian.tenantUsers contains invalid POSIX user '${u}'`)
    }
    return u
  })

  return {
    version,
    socketPath,
    socketGroup,
    tcpPort: cfg.tcpPort,
    tcpAddr,
    maxThreads,
    memoryMax,
    memoryHigh,
    updateSchedule,
    allowUnsigned: cfg.allowUnsigned ?? false,
    tenantUsers,
  }
}

/** Environment variables exposed to tenant units on a box with Guardian enabled. */
export function buildGuardianEnv(config: boolean | GuardianServiceConfig | undefined): Record<string, string> {
  const resolved = resolveGuardianService(config)
  if (!resolved) return {}
  return {
    GUARDIAN_SOCKET: resolved.socketPath,
    ZAV_SOCKET: resolved.socketPath,
    ...(resolved.tcpPort ? { GUARDIAN_TCP: `${resolved.tcpAddr}:${resolved.tcpPort}` } : {}),
  }
}

/** Generate `/etc/zav/clamd.conf` for `zavd`. */
export function buildGuardianClamdConf(resolved: ResolvedGuardianService): string {
  const lines = [
    '# Managed by ts-cloud Guardian (zavd)',
    `LocalSocket ${resolved.socketPath}`,
    'LocalSocketMode 0660',
    `MaxThreads ${resolved.maxThreads}`,
    'MaxConnectionQueueLength 2048',
    'StreamMaxLength 25M',
    'MaxScanSize 100M',
    'MaxFileSize 25M',
    'MaxRecursion 17',
    'MaxFiles 10000',
  ]
  if (resolved.tcpPort !== undefined) {
    lines.push(`TCPAddr ${resolved.tcpAddr}`, `TCPSocket ${resolved.tcpPort}`)
  }
  return `${lines.join('\n')}\n`
}

/** Generate `ts-cloud-zavd.service` systemd unit sized to zavd's measured memory footprint. */
export function buildGuardianUnit(resolved: ResolvedGuardianService): string {
  const runtimeDir = resolved.socketPath.replace(/^\/run\//, '').split('/')[0] || 'zav'
  const allowUnsignedFlag = resolved.allowUnsigned ? ' --allow-unsigned' : ''
  return [
    '# Managed by ts-cloud Guardian (zavd)',
    '[Unit]',
    'Description=Guardian Anti-Malware Daemon (zavd)',
    'After=network.target',
    '',
    '[Service]',
    'Type=simple',
    'User=zav',
    `Group=${resolved.socketGroup}`,
    'UMask=0007',
    `RuntimeDirectory=${runtimeDir}`,
    'RuntimeDirectoryMode=0750',
    'StateDirectory=zav',
    'StateDirectoryMode=0750',
    'WorkingDirectory=/var/lib/zav/spill',
    `ExecStart=/usr/local/lib/zav/current/zavd --db /var/lib/zav/current.zavdb --clamd-conf /etc/zav/clamd.conf${allowUnsignedFlag}`,
    `ExecReload=/bin/sh -c 'printf "zRELOAD\\0" | python3 -c "import socket,sys; s=socket.socket(socket.AF_UNIX); s.settimeout(5); s.connect(sys.argv[1]); s.sendall(b\\"zRELOAD\\x00\\"); r=s.recv(64); sys.exit(0 if b\\"RELOADING\\" in r else 1)" ${resolved.socketPath}'`,
    `MemoryHigh=${resolved.memoryHigh}`,
    `MemoryMax=${resolved.memoryMax}`,
    'MemorySwapMax=0',
    'NoNewPrivileges=yes',
    'PrivateTmp=yes',
    'ProtectSystem=strict',
    'ProtectHome=yes',
    `ReadWritePaths=/run/${runtimeDir} /var/lib/zav`,
    'Restart=on-failure',
    'RestartSec=2',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n')
}

/** Generate out-of-process signature update service and timer units. */
export function buildGuardianUpdateUnits(resolved: ResolvedGuardianService): { service: string; timer: string } {
  const service = [
    '# Managed by ts-cloud Guardian (zav update)',
    '[Unit]',
    'Description=Guardian out-of-process signature update and zavd reload',
    'After=network-online.target ts-cloud-zavd.service',
    'Wants=network-online.target',
    '',
    '[Service]',
    'Type=oneshot',
    'User=zav',
    `Group=${resolved.socketGroup}`,
    // Out-of-process compilation gets its own temporary memory budget so zavd stays under MemoryMax.
    'MemoryHigh=256M',
    'MemoryMax=512M',
    `ExecStart=/usr/local/lib/zav/current/zav update --dir /var/lib/zav/feeds --db /var/lib/zav/current.zavdb --reload-socket ${resolved.socketPath}`,
    'NoNewPrivileges=yes',
    'PrivateTmp=yes',
    'ProtectSystem=strict',
    'ReadWritePaths=/var/lib/zav /run/zav',
    '',
  ].join('\n')

  const timer = [
    '# Managed by ts-cloud Guardian (zav update timer)',
    '[Unit]',
    'Description=Schedule Guardian signature updates',
    '',
    '[Timer]',
    `OnCalendar=${resolved.updateSchedule}`,
    'RandomizedDelaySec=5m',
    'Persistent=true',
    '',
    '[Install]',
    'WantedBy=timers.target',
    '',
  ].join('\n')

  return { service, timer }
}

/**
 * Shell helper that sends `zPING\0` over the zavd Unix socket and verifies `PONG`.
 * Works with zero extra packages (uses python3 stdlib socket, fallback to socat/nc).
 */
export function buildGuardianPingCheck(socketPath: string): string {
  return [
    `if [ -S '${socketPath}' ]; then`,
    `  python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.settimeout(3); s.connect(sys.argv[1]); s.sendall(b"zPING\\x00"); r=s.recv(32); sys.exit(0 if r.startswith(b"PONG") else 1)' '${socketPath}' 2>/dev/null`,
    `else false; fi`,
  ].join(' ')
}

/**
 * Provision `zavd` on a Linux box:
 *  - downloads the pinned platform release tarball (`linux-x64` or `linux-arm64`)
 *  - installs versioned binaries under `/usr/local/lib/zav/releases/<version>/`
 *  - configures `/etc/zav/clamd.conf`, `ts-cloud-zavd.service`, and `ts-cloud-zav-update.{service,timer}`
 *  - creates the shared socket group and adds declared tenant users
 *  - verifies `PING -> PONG` after restart, rolling back to the previous zav version on health failure
 */
export function buildGuardianProvisionScript(config: boolean | GuardianServiceConfig | undefined): string[] {
  const resolved = resolveGuardianService(config)
  if (!resolved) return []

  const clamdConf = buildGuardianClamdConf(resolved)
  const unit = buildGuardianUnit(resolved)
  const updateUnits = buildGuardianUpdateUnits(resolved)
  const pingCmd = buildGuardianPingCheck(resolved.socketPath)

  const lines: string[] = [
    '(',
    'set -eu',
    'umask 027',
    'exec 9>/var/lock/ts-cloud-guardian.lock',
    'flock -w 360 9',
    `TS_CLOUD_ZAV_VERSION='${resolved.version}'`,
    `TS_CLOUD_ZAV_GROUP='${resolved.socketGroup}'`,
    `TS_CLOUD_ZAV_SOCKET='${resolved.socketPath}'`,
    // Create shared group and system user for zavd.
    'getent group "$TS_CLOUD_ZAV_GROUP" >/dev/null 2>&1 || groupadd --system "$TS_CLOUD_ZAV_GROUP"',
    'id -u zav >/dev/null 2>&1 || useradd --system --gid "$TS_CLOUD_ZAV_GROUP" --home-dir /var/lib/zav --no-create-home --shell /usr/sbin/nologin zav',
    // Add declared tenant users to the shared socket group so they can reach zavd.sock.
    ...resolved.tenantUsers.map(
      (user) => `id -u '${user}' >/dev/null 2>&1 && usermod -aG "$TS_CLOUD_ZAV_GROUP" '${user}' || true`,
    ),
    // Resolve platform architecture slug for release tarball.
    'TS_CLOUD_ZAV_ARCH=$(uname -m)',
    'case "$TS_CLOUD_ZAV_ARCH" in x86_64|amd64) TS_CLOUD_ZAV_SLUG=linux-x64 ;; aarch64|arm64) TS_CLOUD_ZAV_SLUG=linux-arm64 ;; *) echo "ts-cloud: unsupported architecture for zav: $TS_CLOUD_ZAV_ARCH" >&2; exit 1 ;; esac',
    'TS_CLOUD_ZAV_BASE=/usr/local/lib/zav',
    'TS_CLOUD_ZAV_REL="$TS_CLOUD_ZAV_BASE/releases/$TS_CLOUD_ZAV_VERSION"',
    'install -d -m 0755 "$TS_CLOUD_ZAV_BASE/releases" /etc/zav /var/lib/zav /var/lib/zav/feeds /var/lib/zav/spill',
    'chown -R zav:"$TS_CLOUD_ZAV_GROUP" /var/lib/zav && chmod 0750 /var/lib/zav /var/lib/zav/feeds /var/lib/zav/spill',
    // Download and unpack the pinned release if not already installed.
    'if [ ! -x "$TS_CLOUD_ZAV_REL/zavd" ] || [ ! -x "$TS_CLOUD_ZAV_REL/zav" ]; then',
    '  TS_CLOUD_ZAV_TMP=$(mktemp -d /tmp/ts-cloud-zav.XXXXXX)',
    `  TS_CLOUD_ZAV_URL="https://github.com/${GUARDIAN_RELEASE_REPO}/releases/download/v\${TS_CLOUD_ZAV_VERSION}/zav-\${TS_CLOUD_ZAV_SLUG}.tar.gz"`,
    '  curl -fsSL "$TS_CLOUD_ZAV_URL" -o "$TS_CLOUD_ZAV_TMP/zav.tar.gz"',
    '  install -d -m 0755 "$TS_CLOUD_ZAV_REL"',
    '  tar -xzf "$TS_CLOUD_ZAV_TMP/zav.tar.gz" -C "$TS_CLOUD_ZAV_REL"',
    '  chmod 0755 "$TS_CLOUD_ZAV_REL/zav" "$TS_CLOUD_ZAV_REL/zavd"',
    '  rm -rf "$TS_CLOUD_ZAV_TMP"',
    'fi',
    // Record previous version symlink for automatic rollback on failed health check.
    'TS_CLOUD_ZAV_PREV=""',
    'if [ -L "$TS_CLOUD_ZAV_BASE/current" ]; then',
    '  TS_CLOUD_ZAV_PREV=$(readlink -f "$TS_CLOUD_ZAV_BASE/current" || true)',
    '  if [ -n "$TS_CLOUD_ZAV_PREV" ] && [ "$TS_CLOUD_ZAV_PREV" != "$TS_CLOUD_ZAV_REL" ]; then',
    '    ln -sfn "$TS_CLOUD_ZAV_PREV" "$TS_CLOUD_ZAV_BASE/previous"',
    '  fi',
    'fi',
    'ln -sfn "$TS_CLOUD_ZAV_REL" "$TS_CLOUD_ZAV_BASE/current"',
    'ln -sfn "$TS_CLOUD_ZAV_BASE/current/zav" /usr/local/bin/zav',
    'ln -sfn "$TS_CLOUD_ZAV_BASE/current/zavd" /usr/local/bin/zavd',
    // Ensure a baseline compiled database exists so zavd starts immediately on fresh boxes.
    'if [ ! -f /var/lib/zav/current.zavdb ]; then',
    '  "$TS_CLOUD_ZAV_BASE/current/zav" compile --out /var/lib/zav/current.zavdb',
    '  chown zav:"$TS_CLOUD_ZAV_GROUP" /var/lib/zav/current.zavdb',
    '  chmod 0640 /var/lib/zav/current.zavdb',
    'fi',
    // Write /etc/zav/clamd.conf and systemd units.
    "cat > /etc/zav/clamd.conf <<'TS_CLOUD_ZAV_CONF_EOF'",
    ...clamdConf.trimEnd().split('\n'),
    'TS_CLOUD_ZAV_CONF_EOF',
    'chown root:"$TS_CLOUD_ZAV_GROUP" /etc/zav/clamd.conf && chmod 0640 /etc/zav/clamd.conf',
    "cat > /etc/systemd/system/ts-cloud-zavd.service <<'TS_CLOUD_ZAV_UNIT_EOF'",
    ...unit.trimEnd().split('\n'),
    'TS_CLOUD_ZAV_UNIT_EOF',
    "cat > /etc/systemd/system/ts-cloud-zav-update.service <<'TS_CLOUD_ZAV_UPD_SVC_EOF'",
    ...updateUnits.service.trimEnd().split('\n'),
    'TS_CLOUD_ZAV_UPD_SVC_EOF',
    "cat > /etc/systemd/system/ts-cloud-zav-update.timer <<'TS_CLOUD_ZAV_UPD_TMR_EOF'",
    ...updateUnits.timer.trimEnd().split('\n'),
    'TS_CLOUD_ZAV_UPD_TMR_EOF',
    'systemctl daemon-reload',
    'systemctl enable ts-cloud-zavd.service ts-cloud-zav-update.timer',
    'systemctl restart ts-cloud-zavd.service',
    'systemctl start ts-cloud-zav-update.timer',
    // Health probe (PING -> PONG) with automatic rollback to the previous zav version on failure.
    'TS_CLOUD_ZAV_OK=0',
    'for TS_CLOUD_TRY in 1 2 3 4 5 6 7 8 9 10; do',
    `  if ${pingCmd}; then TS_CLOUD_ZAV_OK=1; break; fi`,
    '  sleep 1',
    'done',
    'if [ "$TS_CLOUD_ZAV_OK" != 1 ]; then',
    '  echo "ts-cloud: zavd failed PING health probe on $TS_CLOUD_ZAV_SOCKET" >&2',
    '  if [ -L "$TS_CLOUD_ZAV_BASE/previous" ] && [ -x "$TS_CLOUD_ZAV_BASE/previous/zavd" ]; then',
    '    echo "ts-cloud: rolling back zav to previous release" >&2',
    '    ln -sfn "$(readlink -f "$TS_CLOUD_ZAV_BASE/previous")" "$TS_CLOUD_ZAV_BASE/current"',
    '    systemctl restart ts-cloud-zavd.service || true',
    '  fi',
    '  exit 1',
    'fi',
    ')',
  ]

  return lines
}
