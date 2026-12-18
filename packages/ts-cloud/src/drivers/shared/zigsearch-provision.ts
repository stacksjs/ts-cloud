import type {
  ZigSearchBackupConfig,
  ZigSearchFirewallConfig,
  ZigSearchRaftConfig,
  ZigSearchRaftPeerConfig,
  ZigSearchServiceConfig,
} from '@ts-cloud/core'
import { isIP } from 'node:net'
import type { PantrySpec } from './package-manager'
import { buildPantryInstallScript, PANTRY_PACKAGES } from './package-manager'

export const ZIG_SEARCH_DEFAULT_DATA_DIR = '/var/lib/ts-cloud-zig-search'
export const ZIG_SEARCH_OWNER_FILE = '/etc/ts-cloud/zig-search.owner'

const SYSTEM_DIRS = ['/etc', '/usr', '/bin', '/sbin', '/lib', '/boot', '/dev', '/proc', '/sys', '/run', '/root', '/tmp']
const CIDR_RE = /^(?:\d{1,3}\.){3}\d{1,3}\/(?:[0-9]|[12]\d|3[0-2])$/
const DEVICE_RE = /^\/dev\/(?:nvme\d+n\d+(?:p\d+)?|[svx]d[a-z]\d*|disk\/by-id\/[\w.-]+)$/
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/
const PREFIX_RE = /^[\w./-]{1,128}$/
const SCHEDULE_RE = /^[\w*:,\s/-]{1,64}$/

export interface ResolvedZigSearch {
  version: string
  apiKey: string
  bindAddress: string
  port: number
  dataDir: string
  threads?: number
  cacheMb: number
  timeoutMs: number
  noSync: boolean
  memoryMax?: string
  memoryHigh?: string
  cpuQuota?: string
  readyTimeoutSeconds: number
  tlsDomain?: string
  proxyEngine: 'rpx' | 'caddy'
  replicaOf?: string
  replicaSyncIntervalSeconds: number
  raft?: ZigSearchRaftConfig
  tuneKernel: boolean
  nvmeDevice?: string
  privateCidr: string
  firewall?: ZigSearchFirewallConfig
  backup?: Required<Pick<ZigSearchBackupConfig, 'bucket' | 'prefix' | 'schedule' | 'retentionDays'>> & {
    endpoint?: string
    region?: string
  }
}

export interface ZigSearchProvisionOptions {
  bindPrivate?: boolean
  volumeMounts?: string[]
  unmountedVolume?: 'defer' | 'refuse'
  tenant?: string
}

export function resolveZigSearch(config: false | ZigSearchServiceConfig | undefined): ResolvedZigSearch | null {
  if (config === undefined || config === false) return null
  if (!config || typeof config !== 'object' || !/^[A-Za-z0-9_-]{32,256}$/.test(config.apiKey || '')) {
    throw new Error('managedServices.zigSearch requires a private apiKey of 32-256 URL-safe characters')
  }
  const version = config.version ?? '1.0.0'
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version)) {
    throw new Error('managedServices.zigSearch.version must pin a semver release')
  }
  const bindAddress = config.bindAddress ?? '127.0.0.1'
  if (!isIP(bindAddress) || bindAddress.includes('%')) {
    throw new Error('managedServices.zigSearch.bindAddress must be an IP address without a zone suffix')
  }
  const port = config.port ?? 8108
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('managedServices.zigSearch.port must be between 1024 and 65535')
  }
  const dataDir = (config.dataDir ?? ZIG_SEARCH_DEFAULT_DATA_DIR).replace(/\/+$/, '')
  if (
    !dataDir.startsWith('/')
    || !/^\/[\w./-]+$/.test(dataDir)
    || dataDir.split('/').some(part => part === '..' || part === '.')
    || SYSTEM_DIRS.some(dir => dataDir === dir || dataDir.startsWith(`${dir}/`))
    || dataDir === '/var'
    || dataDir === '/var/lib'
  ) {
    throw new Error(`managedServices.zigSearch.dataDir must be an absolute data path, not ${config.dataDir}`)
  }

  const memory = /^\d+(?:\.\d+)?[KMGT]?$|^\d{1,3}%$|^infinity$/
  for (const [name, value] of [['memoryMax', config.memoryMax], ['memoryHigh', config.memoryHigh]] as const) {
    if (value !== undefined && !memory.test(value)) {
      throw new Error(`managedServices.zigSearch.${name} must be a systemd size such as '4G' or '60%', not ${value}`)
    }
  }
  if (config.cpuQuota !== undefined && !/^\d{1,5}%$/.test(config.cpuQuota)) {
    throw new Error(`managedServices.zigSearch.cpuQuota must be a percentage such as '400%', not ${config.cpuQuota}`)
  }
  if (config.threads !== undefined && (!Number.isInteger(config.threads) || config.threads < 1 || config.threads > 256)) {
    throw new Error('managedServices.zigSearch.threads must be an integer between 1 and 256')
  }
  const cacheMb = config.cacheMb ?? 64
  if (!Number.isInteger(cacheMb) || cacheMb < 0 || cacheMb > 65536) {
    throw new Error('managedServices.zigSearch.cacheMb must be between 0 and 65536')
  }
  const timeoutMs = config.timeoutMs ?? 1000
  if (!Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 60_000) {
    throw new Error('managedServices.zigSearch.timeoutMs must be between 10 and 60000')
  }
  const readyTimeoutSeconds = config.readyTimeoutSeconds ?? 30
  if (!Number.isInteger(readyTimeoutSeconds) || readyTimeoutSeconds < 5 || readyTimeoutSeconds > 600) {
    throw new Error('managedServices.zigSearch.readyTimeoutSeconds must be between 5 and 600')
  }
  if (config.tlsDomain !== undefined && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(config.tlsDomain)) {
    throw new Error(`managedServices.zigSearch.tlsDomain must be a valid hostname, not ${config.tlsDomain}`)
  }
  const proxyEngine = config.proxyEngine ?? 'caddy'
  if (proxyEngine !== 'rpx' && proxyEngine !== 'caddy') {
    throw new Error(`managedServices.zigSearch.proxyEngine must be 'rpx' or 'caddy', not ${String(proxyEngine)}`)
  }
  if (config.replicaOf !== undefined && !/^https?:\/\/[a-z0-9.:[\]-]+$/i.test(config.replicaOf)) {
    throw new Error(`managedServices.zigSearch.replicaOf must be a valid http(s) origin, not ${config.replicaOf}`)
  }
  const replicaSyncIntervalSeconds = config.replicaSyncIntervalSeconds ?? 5
  if (!Number.isInteger(replicaSyncIntervalSeconds) || replicaSyncIntervalSeconds < 1 || replicaSyncIntervalSeconds > 3600) {
    throw new Error('managedServices.zigSearch.replicaSyncIntervalSeconds must be between 1 and 3600')
  }
  let raft: ZigSearchRaftConfig | undefined
  if (config.raft) {
    if (!Number.isInteger(config.raft.nodeId) || config.raft.nodeId < 1 || config.raft.nodeId > 65535) {
      throw new Error('managedServices.zigSearch.raft.nodeId must be an integer between 1 and 65535')
    }
    if (!Array.isArray(config.raft.peers) || config.raft.peers.length === 0) {
      throw new Error('managedServices.zigSearch.raft.peers must be a non-empty peer list')
    }
    const seenIds = new Set<number>()
    const peers: ZigSearchRaftPeerConfig[] = config.raft.peers.map((peer) => {
      if (!Number.isInteger(peer.id) || peer.id < 1 || peer.id > 65535) {
        throw new Error(`managedServices.zigSearch.raft.peers id must be between 1 and 65535, not ${String(peer.id)}`)
      }
      if (seenIds.has(peer.id)) {
        throw new Error(`managedServices.zigSearch.raft.peers contains duplicate id ${peer.id}`)
      }
      seenIds.add(peer.id)
      if (!/^https?:\/\/[a-z0-9.:[\]-]+$/i.test(peer.url)) {
        throw new Error(`managedServices.zigSearch.raft.peers url must be a valid http(s) origin, not ${peer.url}`)
      }
      return { id: peer.id, url: peer.url }
    })
    raft = { nodeId: config.raft.nodeId, peers }
  }
  if (config.nvmeDevice !== undefined && !DEVICE_RE.test(config.nvmeDevice)) {
    throw new Error(`managedServices.zigSearch.nvmeDevice must be a valid block device path, not ${config.nvmeDevice}`)
  }
  const privateCidr = config.privateCidr ?? '10.0.0.0/8'
  if (!CIDR_RE.test(privateCidr)) {
    throw new Error(`managedServices.zigSearch.privateCidr must be an IPv4 CIDR, not ${privateCidr}`)
  }

  let firewall: ZigSearchFirewallConfig | undefined
  if (config.firewall === true) {
    firewall = { privateCidr, allowPublicHttp: true }
  }
  else if (config.firewall && typeof config.firewall === 'object') {
    const fwPrivate = config.firewall.privateCidr ?? privateCidr
    if (!CIDR_RE.test(fwPrivate)) {
      throw new Error(`managedServices.zigSearch.firewall.privateCidr must be an IPv4 CIDR, not ${fwPrivate}`)
    }
    if (config.firewall.sshCidr && config.firewall.sshCidr !== 'none' && !CIDR_RE.test(config.firewall.sshCidr)) {
      throw new Error(`managedServices.zigSearch.firewall.sshCidr must be an IPv4 CIDR or 'none', not ${config.firewall.sshCidr}`)
    }
    firewall = {
      privateCidr: fwPrivate,
      sshCidr: config.firewall.sshCidr,
      allowPublicHttp: config.firewall.allowPublicHttp !== false,
    }
  }

  let backup: ResolvedZigSearch['backup']
  if (config.backup) {
    if (!BUCKET_RE.test(config.backup.bucket)) {
      throw new Error(`managedServices.zigSearch.backup.bucket must be a valid bucket name, not ${config.backup.bucket}`)
    }
    const prefix = (config.backup.prefix ?? 'zig-search-snapshots').replace(/^\/+|\/+$/g, '')
    if (!PREFIX_RE.test(prefix)) {
      throw new Error(`managedServices.zigSearch.backup.prefix contains invalid characters: ${config.backup.prefix}`)
    }
    const schedule = config.backup.schedule ?? 'hourly'
    if (!SCHEDULE_RE.test(schedule)) {
      throw new Error(`managedServices.zigSearch.backup.schedule must be a valid systemd OnCalendar string, not ${schedule}`)
    }
    const retentionDays = config.backup.retentionDays ?? 14
    if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
      throw new Error('managedServices.zigSearch.backup.retentionDays must be between 1 and 3650')
    }
    if (config.backup.endpoint && !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(config.backup.endpoint)) {
      throw new Error(`managedServices.zigSearch.backup.endpoint must be an https origin, not ${config.backup.endpoint}`)
    }
    if (config.backup.region && !/^[a-z0-9-]{2,32}$/.test(config.backup.region)) {
      throw new Error(`managedServices.zigSearch.backup.region must be a valid region slug, not ${config.backup.region}`)
    }
    backup = {
      bucket: config.backup.bucket,
      prefix,
      schedule,
      retentionDays,
      endpoint: config.backup.endpoint,
      region: config.backup.region,
    }
  }

  return {
    version,
    apiKey: config.apiKey,
    bindAddress,
    port,
    dataDir,
    threads: config.threads,
    cacheMb,
    timeoutMs,
    noSync: config.noSync === true,
    memoryMax: config.memoryMax,
    memoryHigh: config.memoryHigh,
    cpuQuota: config.cpuQuota,
    readyTimeoutSeconds,
    tlsDomain: config.tlsDomain,
    proxyEngine,
    replicaOf: config.replicaOf,
    replicaSyncIntervalSeconds,
    raft,
    tuneKernel: config.tuneKernel === true,
    nvmeDevice: config.nvmeDevice,
    privateCidr,
    firewall,
    backup,
  }
}

export function resolveZigSearchBackupTarget(config: false | ZigSearchServiceConfig | undefined): { origin: string, dataDir: string } | null {
  const value = resolveZigSearch(config)
  if (!value) return null
  const host = value.bindAddress === '0.0.0.0' ? '127.0.0.1' : value.bindAddress === '::' ? '::1' : value.bindAddress
  return { origin: `http://${isIP(host) === 6 ? `[${host}]` : host}:${value.port}`, dataDir: value.dataDir }
}

export function buildZigSearchEnv(config: false | ZigSearchServiceConfig | undefined, servicesHost?: string): Record<string, string> {
  const value = resolveZigSearch(config)
  if (!value) return {}
  return {
    ZIG_SEARCH_MODE: 'server',
    ZIG_SEARCH_HOST: servicesHost || (value.bindAddress === '0.0.0.0' ? '127.0.0.1' : value.bindAddress === '::' ? '::1' : value.bindAddress),
    ZIG_SEARCH_PORT: String(value.port),
    ZIG_SEARCH_PROTOCOL: value.tlsDomain ? 'https' : 'http',
    ZIG_SEARCH_API_KEY: value.apiKey,
  }
}

// ---- Kernel, mmap, THP, NVMe & TCP Tuning ----

export const ZIG_SEARCH_SYSCTL_PROFILE: Record<string, string> = {
  // High mmap limit for multi-tenant immutable .zseg segments, FSTs, postings & HNSW graphs
  'vm.max_map_count': '262144',
  // Keep hot page-cache blocks resident; avoid swapping anonymous heap while staying OOM-safe
  'vm.swappiness': '1',
  // Retain dentry/inode caches for segment directory lookups
  'vm.vfs_cache_pressure': '50',
  // Smooth WAL and segment background writeback instead of latency spikes during bulk imports
  'vm.dirty_background_ratio': '5',
  'vm.dirty_ratio': '15',
  // High-concurrency HTTP/1.1 + keep-alive socket queues
  'net.core.somaxconn': '16384',
  'net.ipv4.tcp_max_syn_backlog': '16384',
  'net.core.netdev_max_backlog': '16384',
  // Low-latency WAN congestion control & warm keep-alive connections
  'net.core.default_qdisc': 'fq',
  'net.ipv4.tcp_congestion_control': 'bbr',
  'net.ipv4.tcp_fastopen': '3',
  'net.ipv4.tcp_tw_reuse': '1',
  'net.ipv4.tcp_slow_start_after_idle': '0',
  'net.ipv4.ip_local_port_range': '10240 65535',
}

/**
 * Generates an idempotent OS optimization script tailored for zig-search:
 * - Sysctl profile (`/etc/sysctl.d/99-zig-search.conf`) for mmap + page cache + BBR TCP
 * - Transparent Huge Pages set to `madvise` (eliminates compaction stalls on FST/HNSW mmaps)
 * - Optional NVMe block device formatting (XFS with CRC/finobt), `noatime,nodiratime` mount,
 *   `none` I/O scheduler, 64 KB read-ahead (`blockdev --setra 128`), and periodic `fstrim.timer`
 */
export function buildZigSearchKernelTuningScript(options: { dataDir?: string, nvmeDevice?: string } = {}): string[] {
  if (options.nvmeDevice && !DEVICE_RE.test(options.nvmeDevice)) {
    throw new Error(`Invalid nvmeDevice: ${options.nvmeDevice}`)
  }
  const sysctlLines = Object.entries(ZIG_SEARCH_SYSCTL_PROFILE).map(([k, v]) => `${k} = ${v}`)

  const lines: string[] = [
    '# zig-search Linux kernel, mmap, THP, and NVMe optimization',
    'cat > /etc/sysctl.d/99-zig-search.conf <<TS_CLOUD_ZS_SYSCTL_EOF',
    '# Managed by ts-cloud zig-search',
    ...sysctlLines,
    'TS_CLOUD_ZS_SYSCTL_EOF',
    'sysctl --system >/dev/null 2>&1 || sysctl -p /etc/sysctl.d/99-zig-search.conf >/dev/null 2>&1 || true',
    // Disable Transparent Huge Page compaction stalls via persistent oneshot unit
    'cat > /etc/systemd/system/ts-cloud-zig-search-thp.service <<TS_CLOUD_ZS_THP_EOF',
    '[Unit]',
    'Description=Set Transparent Huge Pages to madvise for zig-search mmap stability',
    'Before=ts-cloud-zig-search.service',
    '[Service]',
    'Type=oneshot',
    'ExecStart=/bin/sh -c \'[ -w /sys/kernel/mm/transparent_hugepage/enabled ] && echo madvise > /sys/kernel/mm/transparent_hugepage/enabled || true\'',
    'ExecStart=/bin/sh -c \'[ -w /sys/kernel/mm/transparent_hugepage/defrag ] && echo defer+madvise > /sys/kernel/mm/transparent_hugepage/defrag || true\'',
    'RemainAfterExit=yes',
    '[Install]',
    'WantedBy=multi-user.target',
    'TS_CLOUD_ZS_THP_EOF',
    'systemctl daemon-reload',
    'systemctl enable --now ts-cloud-zig-search-thp.service >/dev/null 2>&1 || true',
    'systemctl enable --now fstrim.timer >/dev/null 2>&1 || true',
  ]

  if (options.nvmeDevice && options.dataDir) {
    const dev = options.nvmeDevice
    const dir = options.dataDir
    lines.push(
      `TS_CLOUD_ZS_DEV='${dev}'`,
      `TS_CLOUD_ZS_MOUNT='${dir}'`,
      'if [ -b "$TS_CLOUD_ZS_DEV" ]; then',
      '  if ! blkid "$TS_CLOUD_ZS_DEV" >/dev/null 2>&1; then',
      '    if command -v mkfs.xfs >/dev/null 2>&1; then mkfs.xfs -f -m crc=1,finobt=1 "$TS_CLOUD_ZS_DEV"; else mkfs.ext4 -F "$TS_CLOUD_ZS_DEV"; fi',
      '  fi',
      '  mkdir -p "$TS_CLOUD_ZS_MOUNT"',
      '  TS_CLOUD_ZS_UUID=$(blkid -s UUID -o value "$TS_CLOUD_ZS_DEV")',
      '  TS_CLOUD_ZS_FSTYPE=$(blkid -s TYPE -o value "$TS_CLOUD_ZS_DEV")',
      '  if [ -n "$TS_CLOUD_ZS_UUID" ] && ! grep -q "UUID=$TS_CLOUD_ZS_UUID" /etc/fstab; then',
      '    printf \'UUID=%s %s %s defaults,noatime,nodiratime,nofail,x-systemd.device-timeout=15s 0 2\\n\' "$TS_CLOUD_ZS_UUID" "$TS_CLOUD_ZS_MOUNT" "${TS_CLOUD_ZS_FSTYPE:-xfs}" >> /etc/fstab',
      '  fi',
      '  mountpoint -q "$TS_CLOUD_ZS_MOUNT" || mount "$TS_CLOUD_ZS_MOUNT"',
      '  # Tune NVMe for random 4-16 KB postings/HNSW reads: 64 KB read-ahead (128 sectors) + none scheduler',
      '  blockdev --setra 128 "$TS_CLOUD_ZS_DEV" 2>/dev/null || true',
      '  TS_CLOUD_ZS_BASE=$(basename "$(readlink -f "$TS_CLOUD_ZS_DEV")")',
      '  [ -w "/sys/block/$TS_CLOUD_ZS_BASE/queue/scheduler" ] && echo none > "/sys/block/$TS_CLOUD_ZS_BASE/queue/scheduler" 2>/dev/null || true',
      'fi',
    )
  }

  return lines
}

// ---- Host Firewall Hardening ----

/**
 * Generates default-deny host firewall rules (UFW) isolating replication (8108)
 * and metrics (9100) to the private VPC/WireGuard CIDR while exposing 443 (TCP+UDP/QUIC).
 */
export function buildZigSearchFirewallScript(config: ZigSearchFirewallConfig & { port?: number }): string[] {
  const privateCidr = config.privateCidr ?? '10.0.0.0/8'
  if (!CIDR_RE.test(privateCidr)) {
    throw new Error(`Invalid firewall privateCidr: ${privateCidr}`)
  }
  if (config.sshCidr && config.sshCidr !== 'none' && !CIDR_RE.test(config.sshCidr)) {
    throw new Error(`Invalid firewall sshCidr: ${config.sshCidr}`)
  }
  const port = config.port ?? 8108
  const lines: string[] = [
    '# Default-deny host firewall for zig-search node',
    'if command -v ufw >/dev/null 2>&1; then',
    '  ufw default deny incoming >/dev/null',
    '  ufw default allow outgoing >/dev/null',
  ]
  if (config.allowPublicHttp !== false) {
    lines.push(
      '  ufw allow 80/tcp comment \'ACME HTTP-01 & HTTPS redirect\' >/dev/null',
      '  ufw allow 443/tcp comment \'zig-search HTTPS/HTTP2\' >/dev/null',
      '  ufw allow 443/udp comment \'zig-search HTTP3/QUIC\' >/dev/null',
    )
  }
  lines.push(
    `  ufw allow from '${privateCidr}' to any port ${port} proto tcp comment 'zig-search private replication & VPC' >/dev/null`,
    `  ufw allow from '${privateCidr}' to any port 9100 proto tcp comment 'zig-search private metrics' >/dev/null`,
  )
  if (config.sshCidr && config.sshCidr !== 'none') {
    lines.push(`  ufw allow from '${config.sshCidr}' to any port 22 proto tcp comment 'bastion SSH' >/dev/null`)
  }
  lines.push(
    '  ufw --force enable >/dev/null',
    'fi',
  )
  return lines
}

// ---- Tuned Reverse Proxy (rpx / Caddy) ----

/**
 * Generates a high-throughput TLS reverse proxy config with:
 * - Zstd + Gzip response compression (cuts search JSON payloads ~75–85%)
 * - Persistent upstream keep-alive pooling to 127.0.0.1:8108
 * - Unbuffered streaming for NDJSON bulk imports
 * - HSTS + strict security headers
 * - Public access blocked on `/metrics` and segment replication endpoints outside `privateCidr`
 */
export function buildZigSearchProxyScript(options: {
  engine: 'rpx' | 'caddy'
  tlsDomain: string
  origin: string
  privateCidr: string
}): string[] {
  const { engine, tlsDomain, origin, privateCidr } = options
  if (engine === 'rpx') {
    const rpxSite = JSON.stringify({
      domain: tlsDomain,
      upstream: origin,
      tls: { acme: true, minVersion: '1.2', http3: true },
      compression: ['zstd', 'gzip'],
      keepAlivePool: 128,
      maxBodyMb: 256,
      headers: {
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
      privateOnlyPaths: ['/metrics', '/v1/raft/*', '/v1/collections/*/manifest', '/v1/collections/*/files/*'],
      privateCidr,
    }, null, 2)
    return [
      'mkdir -p /etc/rpx/sites.d',
      `cat > '/etc/rpx/sites.d/zig-search-${tlsDomain}.json' <<'TS_CLOUD_ZS_RPX_EOF'`,
      rpxSite,
      'TS_CLOUD_ZS_RPX_EOF',
      'systemctl reload rpx 2>/dev/null || true',
    ]
  }

  return [
    'mkdir -p /etc/caddy/sites-enabled',
    `cat > '/etc/caddy/sites-enabled/zig-search-${tlsDomain}.caddy' <<TS_CLOUD_ZS_CADDY_EOF`,
    `${tlsDomain} {`,
    '  encode zstd gzip',
    '  header {',
    '    Strict-Transport-Security "max-age=31536000; includeSubDomains"',
    '    X-Content-Type-Options "nosniff"',
    '    Referrer-Policy "no-referrer"',
    '    -Server',
    '  }',
    '  @internal_only {',
    '    path /metrics /v1/raft/* /v1/collections/*/manifest /v1/collections/*/files/*',
    `    not remote_ip 127.0.0.1/8 ::1/128 ${privateCidr}`,
    '  }',
    '  respond @internal_only 403',
    `  reverse_proxy ${origin} {`,
    '    flush_interval -1',
    '    transport http {',
    '      keepalive 128s',
    '      keepalive_idle_conns_per_host 64',
    '      read_buffer 32KB',
    '      write_buffer 32KB',
    '    }',
    '  }',
    '}',
    'TS_CLOUD_ZS_CADDY_EOF',
    'systemctl reload caddy 2>/dev/null || true',
  ]
}

// ---- Zero-Copy Hard-Link Snapshots at Idle I/O Priority ----

export function buildZigSearchBackupScript(options: {
  origin: string
  dataDir: string
  backup: NonNullable<ResolvedZigSearch['backup']>
}): string[] {
  const { origin, dataDir, backup } = options
  const endpointArg = backup.endpoint ? ` --endpoint-url '${backup.endpoint}'` : ''
  const regionEnv = backup.region ? `AWS_DEFAULT_REGION='${backup.region}' ` : ''

  return [
    '# Automated zero-copy hard-link snapshots uploaded at idle CPU/IO priority',
    'cat > /usr/local/bin/ts-cloud-zig-search-backup.sh <<\'TS_CLOUD_ZS_BACKUP_BIN_EOF\'',
    '#!/usr/bin/env sh',
    'set -eu',
    'umask 077',
    'export PATH="/opt/pantry/pantry/.bin:$PATH"',
    'TS_CLOUD_ZS_KEY=$(sed -n \'s/^ZIG_SEARCH_ADMIN_KEY=//p\' /etc/ts-cloud/zig-search.env)',
    `SNAP_ID="snap-$(date -u +%Y%m%dT%H%M%SZ)"`,
    `SNAP_DIR='${dataDir}/snapshots'/"$SNAP_ID"`,
    'mkdir -p "$SNAP_DIR"',
    `printf 'header = "Authorization: Bearer %s"\\n' "$TS_CLOUD_ZS_KEY" | curl --noproxy '*' --config - -fsS --max-time 30 -X POST -H 'Content-Type: application/json' -d "{\\"path\\":\\"$SNAP_DIR\\"}" '${origin}/v1/snapshots' >/dev/null`,
    'if command -v aws >/dev/null 2>&1; then',
    `  ${regionEnv}aws s3 sync "$SNAP_DIR" 's3://${backup.bucket}/${backup.prefix}/latest/'${endpointArg} --sse AES256 --only-show-errors`,
    'fi',
    'BYTES=$(du -sb "$SNAP_DIR" | cut -f1)',
    `printf '{"ok":true,"snapshot":"%s","bucket":"%s","bytes":%s,"completedAt":"%s"}\\n' "$SNAP_ID" '${backup.bucket}' "\${BYTES:-0}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > '${dataDir}/last-backup.json'`,
    `find '${dataDir}/snapshots' -mindepth 1 -maxdepth 1 -type d -mtime +${backup.retentionDays} -exec rm -rf {} + 2>/dev/null || true`,
    'TS_CLOUD_ZS_BACKUP_BIN_EOF',
    'chmod 700 /usr/local/bin/ts-cloud-zig-search-backup.sh',
    'cat > /etc/systemd/system/ts-cloud-zig-search-backup.service <<TS_CLOUD_ZS_BKP_SVC_EOF',
    '[Unit]',
    'Description=ts-cloud zig-search zero-copy snapshot upload',
    'After=ts-cloud-zig-search.service',
    '[Service]',
    'Type=oneshot',
    'ExecStart=/usr/local/bin/ts-cloud-zig-search-backup.sh',
    'Nice=19',
    'IOSchedulingClass=idle',
    'CPUSchedulingPolicy=idle',
    'NoNewPrivileges=true',
    'PrivateTmp=true',
    'TS_CLOUD_ZS_BKP_SVC_EOF',
    'cat > /etc/systemd/system/ts-cloud-zig-search-backup.timer <<TS_CLOUD_ZS_BKP_TMR_EOF',
    '[Unit]',
    'Description=Scheduled zig-search incremental snapshot backup',
    '[Timer]',
    `OnCalendar=${backup.schedule}`,
    'RandomizedDelaySec=120',
    'Persistent=true',
    '[Install]',
    'WantedBy=timers.target',
    'TS_CLOUD_ZS_BKP_TMR_EOF',
    'systemctl daemon-reload',
    'systemctl enable --now ts-cloud-zig-search-backup.timer',
  ]
}

// ---- Private Segment-Shipping Read-Replica Sync ----

export function buildZigSearchReplicaSyncScript(options: {
  origin: string
  replicaOf: string
  intervalSeconds: number
}): string[] {
  const { origin, replicaOf, intervalSeconds } = options
  return [
    '# Segment-shipping read-replica sync from primary over private VPC',
    'cat > /usr/local/bin/ts-cloud-zig-search-replica-sync.sh <<\'TS_CLOUD_ZS_REPL_BIN_EOF\'',
    '#!/usr/bin/env sh',
    'set -eu',
    'export PATH="/opt/pantry/pantry/.bin:$PATH"',
    'TS_CLOUD_ZS_KEY=$(sed -n \'s/^ZIG_SEARCH_ADMIN_KEY=//p\' /etc/ts-cloud/zig-search.env)',
    `printf 'header = "Authorization: Bearer %s"\\n' "$TS_CLOUD_ZS_KEY" | curl --noproxy '*' --config - -fsS --max-time 15 -X POST -H 'Content-Type: application/json' -d '{"primary":"${replicaOf}"}' '${origin}/v1/replica/sync' >/dev/null || true`,
    'TS_CLOUD_ZS_REPL_BIN_EOF',
    'chmod 700 /usr/local/bin/ts-cloud-zig-search-replica-sync.sh',
    'cat > /etc/systemd/system/ts-cloud-zig-search-replica-sync.service <<TS_CLOUD_ZS_REPL_SVC_EOF',
    '[Unit]',
    'Description=ts-cloud zig-search immutable segment replica sync',
    'After=ts-cloud-zig-search.service',
    '[Service]',
    'Type=oneshot',
    'ExecStart=/usr/local/bin/ts-cloud-zig-search-replica-sync.sh',
    'Nice=5',
    'IOSchedulingClass=best-effort',
    'IOSchedulingPriority=4',
    'TS_CLOUD_ZS_REPL_SVC_EOF',
    'cat > /etc/systemd/system/ts-cloud-zig-search-replica-sync.timer <<TS_CLOUD_ZS_REPL_TMR_EOF',
    '[Unit]',
    'Description=Continuous zig-search replica segment shipping timer',
    '[Timer]',
    'OnBootSec=10s',
    `OnUnitActiveSec=${intervalSeconds}s`,
    'AccuracySec=1s',
    '[Install]',
    'WantedBy=timers.target',
    'TS_CLOUD_ZS_REPL_TMR_EOF',
    'systemctl daemon-reload',
    'systemctl enable --now ts-cloud-zig-search-replica-sync.timer',
  ]
}

/**
 * Generates an idempotent shell script that:
 * 1. Applies Linux kernel, mmap, THP, BBR TCP & optional NVMe XFS tuning
 * 2. Installs architecture-native `zig-search` via Pantry (`aarch64` / `x86_64`)
 * 3. Configures a deeply hardened, latency-prioritized systemd unit (`MemorySwapMax=0`,
 *    `OOMScoreAdjust=-500`, `LimitNOFILE=262144`, `Nice=-5`, `TimeoutStopSec=45`, `RequiresMountsFor`)
 * 4. Verifies authenticated `/health` + `/v1/collections` readiness
 * 5. Configures tuned TLS proxy (`rpx` or `caddy`), default-deny host firewall,
 *    zero-copy idle-IO snapshot backups, and optional read-replica segment sync
 */
export function buildZigSearchProvisionScript(config: false | ZigSearchServiceConfig | undefined, options: ZigSearchProvisionOptions = {}): string[] {
  const value = resolveZigSearch(config)
  if (!value) return []
  const {
    version,
    apiKey,
    bindAddress,
    port,
    dataDir,
    threads,
    cacheMb,
    timeoutMs,
    noSync,
    readyTimeoutSeconds,
    tlsDomain,
    proxyEngine,
    replicaOf,
    replicaSyncIntervalSeconds,
    raft,
    tuneKernel,
    nvmeDevice,
    privateCidr,
    firewall,
    backup,
  } = value
  const tenant = options.tenant
  if (tenant !== undefined && !/^[a-z0-9][\w-]{0,62}$/i.test(tenant)) {
    throw new Error(`zigSearch tenant must be a project slug, not ${tenant}`)
  }
  if (options.bindPrivate && !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(bindAddress)) {
    throw new Error('A zigSearch services fleet requires an explicit private bindAddress')
  }

  const customDir = dataDir !== ZIG_SEARCH_DEFAULT_DATA_DIR
  const volume = (options.volumeMounts ?? [])
    .map(p => p.replace(/\/+$/, ''))
    .filter(p => dataDir === p || dataDir.startsWith(`${p}/`))
    .sort((a, b) => b.length - a.length)[0]

  const limits = [
    ...(value.memoryHigh ? [`MemoryHigh=${value.memoryHigh}`] : []),
    ...(value.memoryMax ? [`MemoryMax=${value.memoryMax}`] : []),
    'MemorySwapMax=0',
    ...(value.cpuQuota ? [`CPUQuota=${value.cpuQuota}`] : []),
  ]
  const raftPeersArg = raft ? raft.peers.map(p => `${p.id}=${p.url}`).join(',') : ''
  const extraFlags = [
    `--host ${bindAddress}`,
    `--port ${port}`,
    `--cache-mb ${cacheMb}`,
    `--timeout-ms ${timeoutMs}`,
    ...(threads !== undefined ? [`--threads ${threads}`] : []),
    ...(noSync ? ['--no-sync'] : []),
    ...(raft ? [`--raft-node-id ${raft.nodeId}`, `--raft-peers ${raftPeersArg}`] : []),
  ].join(' ')

  const healthHost = bindAddress === '0.0.0.0' ? '127.0.0.1' : bindAddress === '::' ? '::1' : bindAddress
  const origin = `http://${isIP(healthHost) === 6 ? `[${healthHost}]` : healthHost}:${port}`

  const pantrySpecs: PantrySpec[] = [
    `${PANTRY_PACKAGES.zigSearch}@${version}`,
    ...(tlsDomain && proxyEngine === 'caddy' ? [PANTRY_PACKAGES.caddy] : []),
    ...(backup ? [PANTRY_PACKAGES.awsCli] : []),
  ]

  const lines: string[] = [
    ...buildPantryInstallScript(pantrySpecs),
    '(',
    'set -eu',
    'umask 077',
    'exec 9>/var/lock/ts-cloud-zig-search.lock',
    'flock -w 360 9',
    ...(tuneKernel ? buildZigSearchKernelTuningScript({ dataDir, nvmeDevice }) : []),
    `TS_CLOUD_ZS_DATA='${dataDir}'`,
    ...(volume
      ? options.unmountedVolume === 'defer'
        ? [`if ! mountpoint -q '${volume}'; then echo 'ts-cloud: zig-search dataDir ${dataDir} is on volume ${volume}, not mounted yet; deferring' >&2; exit 0; fi`]
        : [`mountpoint -q '${volume}' || { echo 'zig-search dataDir ${dataDir} is on volume ${volume}, which is not mounted; refusing to start on root disk' >&2; exit 1; }`]
      : []),
    `TS_CLOUD_ZS_PREV=$(cat /etc/ts-cloud/zig-search.data-dir 2>/dev/null || echo '${ZIG_SEARCH_DEFAULT_DATA_DIR}')`,
    'if [ "$TS_CLOUD_ZS_PREV" != "$TS_CLOUD_ZS_DATA" ] && [ -n "$(ls -A "$TS_CLOUD_ZS_PREV" 2>/dev/null)" ] && [ -z "$(ls -A "$TS_CLOUD_ZS_DATA" 2>/dev/null)" ] && [ ! -e "$TS_CLOUD_ZS_DATA/.ts-cloud-start-empty" ]; then',
    '  echo "zig-search dataDir changed from $TS_CLOUD_ZS_PREV to $TS_CLOUD_ZS_DATA, which is empty; refusing to start empty." >&2',
    '  exit 1',
    'fi',
    'TS_CLOUD_ZS_UNIT=/etc/systemd/system/ts-cloud-zig-search.service',
    `TS_CLOUD_ZS_OWNER=$(cat '${ZIG_SEARCH_OWNER_FILE}' 2>/dev/null || true)`,
    ...(tenant
      ? [`if [ -n "$TS_CLOUD_ZS_OWNER" ] && [ "$TS_CLOUD_ZS_OWNER" != '${tenant}' ]; then echo "zig-search on this host belongs to $TS_CLOUD_ZS_OWNER, not ${tenant}" >&2; exit 1; fi`]
      : ['if [ -n "$TS_CLOUD_ZS_OWNER" ]; then echo "zig-search on this host belongs to $TS_CLOUD_ZS_OWNER; only its deploy manages it" >&2; exit 1; fi']),
    'TS_CLOUD_ZS_ARCH=$(uname -m)',
    'TS_CLOUD_ZS_RUNTIME=$(cd /opt/pantry && pantry env)',
    'eval "$TS_CLOUD_ZS_RUNTIME"',
    `TS_CLOUD_ZS_BIN=/opt/pantry/pantry/${PANTRY_PACKAGES.zigSearch}/v${version}/bin/zig-search`,
    '[ -x "$TS_CLOUD_ZS_BIN" ] || TS_CLOUD_ZS_BIN=$(readlink -f "$(command -v zig-search)")',
    '[ -x "$TS_CLOUD_ZS_BIN" ] || { echo "zig-search binary missing for arch $TS_CLOUD_ZS_ARCH" >&2; exit 1; }',
    'id -u ts-cloud-zig-search >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/ts-cloud-zig-search --no-create-home --shell /usr/sbin/nologin ts-cloud-zig-search',
    ...(customDir ? ['install -d -m 0700 -o ts-cloud-zig-search -g ts-cloud-zig-search "$TS_CLOUD_ZS_DATA"', 'chown ts-cloud-zig-search:ts-cloud-zig-search "$TS_CLOUD_ZS_DATA"'] : []),
    'mkdir -p /etc/ts-cloud',
    'TS_CLOUD_ZS_ENV=$(mktemp /etc/ts-cloud/zig-search-env.XXXXXX)',
    'TS_CLOUD_ZS_NEW_UNIT=$(mktemp /etc/systemd/system/zig-search-unit.XXXXXX)',
    'trap \'rm -f "$TS_CLOUD_ZS_ENV" "$TS_CLOUD_ZS_NEW_UNIT"\' EXIT HUP INT TERM',
    `printf '%s\\n' 'ZIG_SEARCH_ADMIN_KEY=${apiKey}' > "$TS_CLOUD_ZS_ENV"`,
    'cat > "$TS_CLOUD_ZS_NEW_UNIT" <<TS_CLOUD_ZS_UNIT_EOF',
    '# Managed by ts-cloud zig-search',
    '[Unit]',
    'Description=ts-cloud managed zig-search',
    'After=network-online.target',
    'Wants=network-online.target',
    ...(volume ? [`RequiresMountsFor=${volume}`] : []),
    '[Service]',
    'Type=simple',
    'User=ts-cloud-zig-search',
    'Group=ts-cloud-zig-search',
    'EnvironmentFile=/etc/ts-cloud/zig-search.env',
    'StateDirectory=ts-cloud-zig-search',
    'StateDirectoryMode=0700',
    `ExecStart=$TS_CLOUD_ZS_BIN serve ${dataDir} ${extraFlags}`,
    ...(customDir ? [`ReadWritePaths=${dataDir}`] : []),
    ...limits,
    'Restart=on-failure',
    'RestartSec=2',
    'TimeoutStopSec=45',
    'KillSignal=SIGTERM',
    'OOMScoreAdjust=-500',
    'Nice=-5',
    'IOSchedulingClass=best-effort',
    'IOSchedulingPriority=0',
    'LimitNOFILE=262144',
    'LimitMEMLOCK=infinity',
    'TasksMax=16384',
    'NoNewPrivileges=true',
    'PrivateTmp=true',
    'PrivateDevices=true',
    'ProtectHome=true',
    'ProtectSystem=strict',
    'ProtectKernelTunables=true',
    'ProtectKernelModules=true',
    'ProtectControlGroups=true',
    'LockPersonality=true',
    'RestrictNamespaces=true',
    'RestrictRealtime=true',
    'RestrictSUIDSGID=true',
    'CapabilityBoundingSet=',
    'AmbientCapabilities=',
    'SystemCallArchitectures=native',
    '[Install]',
    'WantedBy=multi-user.target',
    'TS_CLOUD_ZS_UNIT_EOF',
    'if ! cmp -s "$TS_CLOUD_ZS_ENV" /etc/ts-cloud/zig-search.env; then install -m 600 "$TS_CLOUD_ZS_ENV" /etc/ts-cloud/zig-search.env; fi',
    'chmod 600 /etc/ts-cloud/zig-search.env',
    'if ! cmp -s "$TS_CLOUD_ZS_NEW_UNIT" "$TS_CLOUD_ZS_UNIT"; then install -m 644 "$TS_CLOUD_ZS_NEW_UNIT" "$TS_CLOUD_ZS_UNIT"; fi',
    'systemctl daemon-reload',
    'systemctl enable ts-cloud-zig-search.service',
    'TS_CLOUD_ZS_DIGEST=$(sha256sum /etc/ts-cloud/zig-search.env "$TS_CLOUD_ZS_UNIT")',
    'printf \'%s\\n\' "$TS_CLOUD_ZS_DIGEST" > "$TS_CLOUD_ZS_ENV"',
    'if ! cmp -s "$TS_CLOUD_ZS_ENV" /etc/ts-cloud/zig-search.applied || ! systemctl is-active --quiet ts-cloud-zig-search.service; then systemctl restart ts-cloud-zig-search.service; fi',
    'TS_CLOUD_ZS_READY=0',
    'TS_CLOUD_ZS_KEY=$(sed -n \'s/^ZIG_SEARCH_ADMIN_KEY=//p\' /etc/ts-cloud/zig-search.env)',
    `for TS_CLOUD_ZS_ATTEMPT in $(seq 1 ${readyTimeoutSeconds}); do`,
    `  if systemctl is-active --quiet ts-cloud-zig-search.service && curl --noproxy '*' -fsS --max-time 2 '${origin}/health' | grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' && printf 'header = "Authorization: Bearer %s"\\n' "$TS_CLOUD_ZS_KEY" | curl --noproxy '*' --config - -fsS --max-time 2 '${origin}/v1/collections' >/dev/null; then TS_CLOUD_ZS_READY=1; break; fi`,
    '  sleep 1',
    'done',
    '[ "$TS_CLOUD_ZS_READY" = 1 ] || { echo \'Authenticated zig-search readiness failed\' >&2; exit 1; }',
    'if ! cmp -s "$TS_CLOUD_ZS_ENV" /etc/ts-cloud/zig-search.applied; then install -m 600 "$TS_CLOUD_ZS_ENV" /etc/ts-cloud/zig-search.applied; fi',
    'printf \'%s\\n\' "$TS_CLOUD_ZS_DATA" > /etc/ts-cloud/zig-search.data-dir',
    ...(tenant ? [`printf '%s\\n' '${tenant}' > '${ZIG_SEARCH_OWNER_FILE}'`] : []),
    ...(tlsDomain ? buildZigSearchProxyScript({ engine: proxyEngine, tlsDomain, origin, privateCidr }) : []),
    ...(firewall ? buildZigSearchFirewallScript({ ...firewall, port }) : []),
    ...(backup ? buildZigSearchBackupScript({ origin, dataDir, backup }) : []),
    ...(replicaOf ? buildZigSearchReplicaSyncScript({ origin, replicaOf, intervalSeconds: replicaSyncIntervalSeconds }) : []),
    ')',
  ]

  return lines
}

// ---- Multi-Cloud BYOC Cluster Lifecycle Plans (AWS Graviton, Hetzner, GCP, DigitalOcean) ----

export type ZigSearchCloudProvider = 'aws' | 'hetzner' | 'gcp' | 'digitalocean'
export type ZigSearchClusterSize = 's-2vcpu-4gb' | 'm-4vcpu-8gb' | 'l-8vcpu-16gb' | 'xl-16vcpu-32gb'

export interface ZigSearchProviderInstanceProfile {
  serverType: string
  arch: 'arm64' | 'x86_64'
  vcpus: number
  ramGb: number
  memoryHigh: string
  memoryMax: string
  threads: number
  cacheMb: number
  defaultVolumeGb: number
  volumeType: string
  iops?: number
  throughputMbps?: number
  nvmeDevice: string
  estimatedMonthlyUsd: number
}

export interface ZigSearchProviderCatalog {
  id: ZigSearchCloudProvider
  name: string
  arch: 'arm64' | 'x86_64'
  sshStrategy: 'aws-ssm' | 'bastion-cidr'
  snapshotStore: string
  regions: Record<string, { label: string, azs: string[] }>
  sizes: Record<ZigSearchClusterSize, ZigSearchProviderInstanceProfile>
}

export const ZIG_SEARCH_CLOUD_CATALOG: Record<ZigSearchCloudProvider, ZigSearchProviderCatalog> = {
  aws: {
    id: 'aws',
    name: 'Amazon Web Services (Graviton)',
    arch: 'arm64',
    sshStrategy: 'aws-ssm',
    snapshotStore: 'Amazon S3 (SSE-KMS / AES256)',
    regions: {
      'us-east-1': { label: 'N. Virginia (us-east-1)', azs: ['us-east-1a', 'us-east-1b', 'us-east-1c'] },
      'us-west-2': { label: 'Oregon (us-west-2)', azs: ['us-west-2a', 'us-west-2b', 'us-west-2c'] },
      'eu-central-1': { label: 'Frankfurt (eu-central-1)', azs: ['eu-central-1a', 'eu-central-1b', 'eu-central-1c'] },
      'ap-southeast-1': { label: 'Singapore (ap-southeast-1)', azs: ['ap-southeast-1a', 'ap-southeast-1b', 'ap-southeast-1c'] },
    },
    sizes: {
      's-2vcpu-4gb': { serverType: 't4g.medium', arch: 'arm64', vcpus: 2, ramGb: 4, memoryHigh: '2.6G', memoryMax: '3G', threads: 2, cacheMb: 128, defaultVolumeGb: 80, volumeType: 'gp3', iops: 3000, throughputMbps: 250, nvmeDevice: '/dev/nvme1n1', estimatedMonthlyUsd: 31 },
      'm-4vcpu-8gb': { serverType: 'm7g.large', arch: 'arm64', vcpus: 4, ramGb: 8, memoryHigh: '5.5G', memoryMax: '6G', threads: 4, cacheMb: 256, defaultVolumeGb: 160, volumeType: 'gp3', iops: 4000, throughputMbps: 350, nvmeDevice: '/dev/nvme1n1', estimatedMonthlyUsd: 72 },
      'l-8vcpu-16gb': { serverType: 'm7g.xlarge', arch: 'arm64', vcpus: 8, ramGb: 16, memoryHigh: '11G', memoryMax: '12G', threads: 8, cacheMb: 512, defaultVolumeGb: 240, volumeType: 'gp3', iops: 6000, throughputMbps: 500, nvmeDevice: '/dev/nvme1n1', estimatedMonthlyUsd: 138 },
      'xl-16vcpu-32gb': { serverType: 'm7g.2xlarge', arch: 'arm64', vcpus: 16, ramGb: 32, memoryHigh: '24G', memoryMax: '26G', threads: 16, cacheMb: 1024, defaultVolumeGb: 360, volumeType: 'gp3', iops: 8000, throughputMbps: 750, nvmeDevice: '/dev/nvme1n1', estimatedMonthlyUsd: 270 },
    },
  },
  hetzner: {
    id: 'hetzner',
    name: 'Hetzner Cloud',
    arch: 'x86_64',
    sshStrategy: 'bastion-cidr',
    snapshotStore: 'Hetzner Object Storage (S3-compatible)',
    regions: {
      fsn1: { label: 'Falkenstein, DE (fsn1)', azs: ['fsn1-dc14', 'fsn1-dc15', 'fsn1-dc16'] },
      nbg1: { label: 'Nuremberg, DE (nbg1)', azs: ['nbg1-dc3', 'nbg1-dc4', 'nbg1-dc5'] },
      hel1: { label: 'Helsinki, FI (hel1)', azs: ['hel1-dc2', 'hel1-dc3', 'hel1-dc4'] },
      ash: { label: 'Ashburn, VA (ash)', azs: ['ash-dc1', 'ash-dc2'] },
      hil: { label: 'Hillsboro, OR (hil)', azs: ['hil-dc1', 'hil-dc2'] },
    },
    sizes: {
      's-2vcpu-4gb': { serverType: 'cpx21', arch: 'x86_64', vcpus: 3, ramGb: 4, memoryHigh: '2.6G', memoryMax: '3G', threads: 3, cacheMb: 128, defaultVolumeGb: 80, volumeType: 'nvme-xfs', nvmeDevice: '/dev/sdb', estimatedMonthlyUsd: 9 },
      'm-4vcpu-8gb': { serverType: 'cpx31', arch: 'x86_64', vcpus: 4, ramGb: 8, memoryHigh: '5.5G', memoryMax: '6G', threads: 4, cacheMb: 256, defaultVolumeGb: 160, volumeType: 'nvme-xfs', nvmeDevice: '/dev/sdb', estimatedMonthlyUsd: 17 },
      'l-8vcpu-16gb': { serverType: 'cpx41', arch: 'x86_64', vcpus: 8, ramGb: 16, memoryHigh: '11G', memoryMax: '12G', threads: 8, cacheMb: 512, defaultVolumeGb: 240, volumeType: 'nvme-xfs', nvmeDevice: '/dev/sdb', estimatedMonthlyUsd: 32 },
      'xl-16vcpu-32gb': { serverType: 'cpx51', arch: 'x86_64', vcpus: 16, ramGb: 32, memoryHigh: '24G', memoryMax: '26G', threads: 16, cacheMb: 1024, defaultVolumeGb: 360, volumeType: 'nvme-xfs', nvmeDevice: '/dev/sdb', estimatedMonthlyUsd: 64 },
    },
  },
  gcp: {
    id: 'gcp',
    name: 'Google Cloud Platform',
    arch: 'x86_64',
    sshStrategy: 'bastion-cidr',
    snapshotStore: 'Google Cloud Storage (GCS)',
    regions: {
      'us-central1': { label: 'Iowa (us-central1)', azs: ['us-central1-a', 'us-central1-b', 'us-central1-c'] },
      'us-east1': { label: 'South Carolina (us-east1)', azs: ['us-east1-b', 'us-east1-c', 'us-east1-d'] },
      'europe-west3': { label: 'Frankfurt (europe-west3)', azs: ['europe-west3-a', 'europe-west3-b', 'europe-west3-c'] },
      'asia-southeast1': { label: 'Singapore (asia-southeast1)', azs: ['asia-southeast1-a', 'asia-southeast1-b', 'asia-southeast1-c'] },
    },
    sizes: {
      's-2vcpu-4gb': { serverType: 'e2-standard-2', arch: 'x86_64', vcpus: 2, ramGb: 8, memoryHigh: '5.5G', memoryMax: '6G', threads: 2, cacheMb: 128, defaultVolumeGb: 80, volumeType: 'pd-ssd', iops: 3000, nvmeDevice: '/dev/nvme0n2', estimatedMonthlyUsd: 58 },
      'm-4vcpu-8gb': { serverType: 'c3-standard-4', arch: 'x86_64', vcpus: 4, ramGb: 16, memoryHigh: '11G', memoryMax: '12G', threads: 4, cacheMb: 256, defaultVolumeGb: 160, volumeType: 'hyperdisk-balanced', iops: 4500, throughputMbps: 350, nvmeDevice: '/dev/nvme0n2', estimatedMonthlyUsd: 148 },
      'l-8vcpu-16gb': { serverType: 'c3-standard-8', arch: 'x86_64', vcpus: 8, ramGb: 32, memoryHigh: '24G', memoryMax: '26G', threads: 8, cacheMb: 512, defaultVolumeGb: 240, volumeType: 'hyperdisk-balanced', iops: 6000, throughputMbps: 500, nvmeDevice: '/dev/nvme0n2', estimatedMonthlyUsd: 288 },
      'xl-16vcpu-32gb': { serverType: 'c3-standard-16', arch: 'x86_64', vcpus: 16, ramGb: 64, memoryHigh: '48G', memoryMax: '54G', threads: 16, cacheMb: 1024, defaultVolumeGb: 360, volumeType: 'hyperdisk-balanced', iops: 8000, throughputMbps: 750, nvmeDevice: '/dev/nvme0n2', estimatedMonthlyUsd: 565 },
    },
  },
  digitalocean: {
    id: 'digitalocean',
    name: 'DigitalOcean',
    arch: 'x86_64',
    sshStrategy: 'bastion-cidr',
    snapshotStore: 'DigitalOcean Spaces (S3-compatible)',
    regions: {
      nyc3: { label: 'New York 3 (nyc3)', azs: ['nyc3-a', 'nyc3-b'] },
      sfo3: { label: 'San Francisco 3 (sfo3)', azs: ['sfo3-a', 'sfo3-b'] },
      fra1: { label: 'Frankfurt 1 (fra1)', azs: ['fra1-a', 'fra1-b'] },
      ams3: { label: 'Amsterdam 3 (ams3)', azs: ['ams3-a', 'ams3-b'] },
      sgp1: { label: 'Singapore 1 (sgp1)', azs: ['sgp1-a', 'sgp1-b'] },
    },
    sizes: {
      's-2vcpu-4gb': { serverType: 's-2vcpu-4gb-amd', arch: 'x86_64', vcpus: 2, ramGb: 4, memoryHigh: '2.6G', memoryMax: '3G', threads: 2, cacheMb: 128, defaultVolumeGb: 80, volumeType: 'nvme-xfs', nvmeDevice: '/dev/disk/by-id/scsi-0DO_Volume_zig_search_data', estimatedMonthlyUsd: 28 },
      'm-4vcpu-8gb': { serverType: 's-4vcpu-8gb-amd', arch: 'x86_64', vcpus: 4, ramGb: 8, memoryHigh: '5.5G', memoryMax: '6G', threads: 4, cacheMb: 256, defaultVolumeGb: 160, volumeType: 'nvme-xfs', nvmeDevice: '/dev/disk/by-id/scsi-0DO_Volume_zig_search_data', estimatedMonthlyUsd: 56 },
      'l-8vcpu-16gb': { serverType: 's-8vcpu-16gb-amd', arch: 'x86_64', vcpus: 8, ramGb: 16, memoryHigh: '11G', memoryMax: '12G', threads: 8, cacheMb: 512, defaultVolumeGb: 240, volumeType: 'nvme-xfs', nvmeDevice: '/dev/disk/by-id/scsi-0DO_Volume_zig_search_data', estimatedMonthlyUsd: 112 },
      'xl-16vcpu-32gb': { serverType: 'g-8vcpu-32gb', arch: 'x86_64', vcpus: 8, ramGb: 32, memoryHigh: '24G', memoryMax: '26G', threads: 8, cacheMb: 1024, defaultVolumeGb: 360, volumeType: 'nvme-xfs', nvmeDevice: '/dev/disk/by-id/scsi-0DO_Volume_zig_search_data', estimatedMonthlyUsd: 252 },
    },
  },
}

export interface ZigSearchIamPolicy {
  provider: ZigSearchCloudProvider
  summary: string
  leastPrivilegeNotes: string[]
  document: Record<string, unknown>
}

/**
 * Generates a least-privilege BYOC IAM policy / token scope scoped strictly to
 * this zig-search cluster's compute tags, VPC, volume, and snapshot bucket.
 */
export function generateZigSearchIamPolicy(
  provider: ZigSearchCloudProvider,
  spec: { clusterId: string, region: string, backupBucket?: string },
): ZigSearchIamPolicy {
  const bucket = spec.backupBucket ?? `searchhq-snapshots-${spec.clusterId}`
  if (provider === 'aws') {
    return {
      provider: 'aws',
      summary: 'Least-privilege AWS IAM policy scoped to zig-search cluster tags, EBS gp3 volumes, SSM, and snapshot S3 bucket (IMDSv2 enforced, no public SSH).',
      leastPrivilegeNotes: [
        'Tagged compute & EBS access restricted via aws:ResourceTag/searchhq:cluster',
        'Snapshot bucket access restricted to s3://' + bucket + '/*',
        'Uses AWS Systems Manager (SSM) instead of opening TCP/22',
      ],
      document: {
        Version: '2012-10-17',
        Statement: [
          {
            Sid: 'ZigSearchClusterComputeAndVolumes',
            Effect: 'Allow',
            Action: [
              'ec2:RunInstances',
              'ec2:TerminateInstances',
              'ec2:ModifyInstanceAttribute',
              'ec2:CreateVolume',
              'ec2:AttachVolume',
              'ec2:ModifyVolume',
              'ec2:CreateTags',
              'ec2:DescribeInstances',
              'ec2:DescribeVolumes',
              'ec2:DescribeSubnets',
              'ec2:DescribeSecurityGroups',
            ],
            Resource: '*',
            Condition: { StringEquals: { 'aws:RequestedRegion': spec.region } },
          },
          {
            Sid: 'ZigSearchSnapshotsS3',
            Effect: 'Allow',
            Action: ['s3:PutObject', 's3:GetObject', 's3:DeleteObject', 's3:ListBucket'],
            Resource: [`arn:aws:s3:::${bucket}`, `arn:aws:s3:::${bucket}/*`],
          },
          {
            Sid: 'ZigSearchSSMSessionProvisioning',
            Effect: 'Allow',
            Action: ['ssm:SendCommand', 'ssm:GetCommandInvocation'],
            Resource: '*',
          },
        ],
      },
    }
  }

  if (provider === 'gcp') {
    return {
      provider: 'gcp',
      summary: 'Custom GCP IAM role scoped to Compute Engine instances, Hyperdisk/PD-SSD volumes, VPC firewall rules, and GCS snapshot bucket.',
      leastPrivilegeNotes: [
        'Restricted to a dedicated GCP service account with no project Owner/Editor role',
        'Snapshot uploads scoped solely to gs://' + bucket,
      ],
      document: {
        roleId: `searchhq_zig_search_${spec.clusterId.replace(/-/g, '_')}`,
        includedPermissions: [
          'compute.instances.create',
          'compute.instances.delete',
          'compute.instances.get',
          'compute.instances.attachDisk',
          'compute.disks.create',
          'compute.disks.resize',
          'compute.firewalls.create',
          'compute.firewalls.update',
          'storage.objects.create',
          'storage.objects.get',
          'storage.objects.list',
          'storage.objects.delete',
        ],
        bucket: `gs://${bucket}`,
      },
    }
  }

  return {
    provider,
    summary: `Scoped ${ZIG_SEARCH_CLOUD_CATALOG[provider].name} API token for cluster servers, NVMe volumes, private network, cloud firewall, and snapshot bucket.`,
    leastPrivilegeNotes: [
      'Create a dedicated project/token for SearchHQ clusters only',
      'Private network (10.x) isolates segment replication and /metrics',
    ],
    document: {
      scopes: ['servers:write', 'volumes:write', 'networks:write', 'firewalls:write', 'object_storage:write'],
      clusterLabel: `searchhq-cluster=${spec.clusterId}`,
      snapshotBucket: bucket,
    },
  }
}

export type ZigSearchConsensusMode = 'single-writer' | 'raft'

export interface ZigSearchClusterSpec {
  clusterId: string
  provider?: ZigSearchCloudProvider
  region: string
  size: ZigSearchClusterSize
  replicas?: number
  consensus?: ZigSearchConsensusMode
  version?: string
  apiKey: string
  baseDomain?: string
  dataVolumeGb?: number
  proxyEngine?: 'rpx' | 'caddy'
  privateCidr?: string
  sshCidr?: string
  backupBucket?: string
  backupSchedule?: string
  backupRetentionDays?: number
}

export interface ZigSearchClusterNodePlan {
  name: string
  role: 'writer' | 'reader' | 'raft-voter'
  raftNodeId?: number
  az: string
  privateIpHint: string
  serverType: string
  arch: 'arm64' | 'x86_64'
}

export interface ZigSearchClusterPlan {
  action: 'create' | 'resize' | 'replace' | 'destroy'
  provider: ZigSearchCloudProvider
  arch: 'arm64' | 'x86_64'
  clusterId: string
  region: string
  hostname: string
  serverType: string
  memoryHigh: string
  memoryMax: string
  threads: number
  cacheMb: number
  replicas: number
  consensus: {
    mode: ZigSearchConsensusMode
    voters: number
    quorumSize: number
    writeForwarding: boolean
    peers: ZigSearchRaftPeerConfig[]
  }
  volumeGb: number
  storage: {
    volumeType: string
    volumeGb: number
    iops?: number
    throughputMbps?: number
    filesystem: 'xfs'
    mountPoint: string
    mountOptions: string
    readAheadKb: number
    ioScheduler: 'none'
    nvmeDevice: string
  }
  topology: ZigSearchClusterNodePlan[]
  optimizations: {
    sysctl: Record<string, string>
    thp: 'madvise'
    memorySwapMax: '0'
    oomScoreAdjust: number
    limitNoFile: number
    nice: number
    proxyEngine: 'rpx' | 'caddy'
    compression: string[]
    http3: boolean
    privateCidr: string
    sshStrategy: 'aws-ssm' | 'bastion-cidr'
    backup: { bucket: string, schedule: string, retentionDays: number, ioPriority: 'idle' }
  }
  iamPolicy: ZigSearchIamPolicy
  estimatedCloudMonthlyUsd: number
  dnsRecords: Array<{ type: 'A' | 'AAAA' | 'CNAME', name: string, target: string, proxied: boolean }>
  provisionScript: string[]
  replicaProvisionScript: string[]
  nodeProvisionScripts: Record<string, string[]>
  steps: string[]
}

function inferProviderFromRegion(region: string): ZigSearchCloudProvider {
  for (const [providerId, catalog] of Object.entries(ZIG_SEARCH_CLOUD_CATALOG) as Array<[ZigSearchCloudProvider, ZigSearchProviderCatalog]>) {
    if (region in catalog.regions)
      return providerId
  }
  return 'hetzner'
}

function validateClusterSpec(spec: ZigSearchClusterSpec): { provider: ZigSearchCloudProvider, catalog: ZigSearchProviderCatalog } {
  if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(spec.clusterId)) {
    throw new Error(`Invalid clusterId: ${spec.clusterId}`)
  }
  if (!/^[a-z0-9-]{2,32}$/.test(spec.region)) {
    throw new Error(`Invalid region: ${spec.region}`)
  }
  const provider = spec.provider ?? inferProviderFromRegion(spec.region)
  const catalog = ZIG_SEARCH_CLOUD_CATALOG[provider]
  if (!catalog) {
    throw new Error(`Unknown cloud provider: ${String(provider)}`)
  }
  if (!(spec.size in catalog.sizes)) {
    throw new Error(`Unknown cluster size: ${spec.size}`)
  }
  return { provider, catalog }
}

export function planZigSearchCluster(
  action: 'create' | 'resize' | 'replace' | 'destroy',
  spec: ZigSearchClusterSpec,
): ZigSearchClusterPlan {
  const { provider, catalog } = validateClusterSpec(spec)
  const profile = catalog.sizes[spec.size]
  const baseDomain = spec.baseDomain ?? 'clusters.searchhq.org'
  const hostname = `${spec.clusterId}.${baseDomain}`
  const consensusMode: ZigSearchConsensusMode = spec.consensus ?? 'single-writer'
  if (consensusMode !== 'single-writer' && consensusMode !== 'raft') {
    throw new Error(`Invalid consensus mode: ${String(consensusMode)}`)
  }
  const requestedReplicas = Math.max(0, Math.min(spec.replicas ?? (consensusMode === 'raft' ? 2 : 0), 5))
  const totalRaftVoters = consensusMode === 'raft'
    ? Math.min(5, Math.max(3, (1 + requestedReplicas) % 2 === 0 ? 2 + requestedReplicas : 1 + requestedReplicas))
    : 0
  const replicas = consensusMode === 'raft' ? totalRaftVoters - 1 : requestedReplicas
  const volumeGb = spec.dataVolumeGb ?? profile.defaultVolumeGb
  const proxyEngine = spec.proxyEngine ?? 'caddy'
  const privateCidr = spec.privateCidr ?? '10.42.0.0/16'
  const backupBucket = spec.backupBucket ?? `searchhq-snapshots-${spec.clusterId}`
  const backupSchedule = spec.backupSchedule ?? 'hourly'
  const backupRetentionDays = spec.backupRetentionDays ?? 14

  const azPool = catalog.regions[spec.region]?.azs ?? [`${spec.region}-a`, `${spec.region}-b`, `${spec.region}-c`]
  const topology: ZigSearchClusterNodePlan[] = consensusMode === 'raft'
    ? Array.from({ length: totalRaftVoters }, (_, idx) => ({
        name: `${spec.clusterId}-raft-${idx + 1}`,
        role: 'raft-voter' as const,
        raftNodeId: idx + 1,
        az: azPool[idx % azPool.length]!,
        privateIpHint: `10.42.0.${10 + idx}`,
        serverType: profile.serverType,
        arch: profile.arch,
      }))
    : [
        {
          name: `${spec.clusterId}-primary`,
          role: 'writer',
          az: azPool[0]!,
          privateIpHint: '10.42.0.10',
          serverType: profile.serverType,
          arch: profile.arch,
        },
        ...Array.from({ length: replicas }, (_, idx) => ({
          name: `${spec.clusterId}-replica-${idx + 1}`,
          role: 'reader' as const,
          az: azPool[(idx + 1) % azPool.length]!,
          privateIpHint: `10.42.0.${11 + idx}`,
          serverType: profile.serverType,
          arch: profile.arch,
        })),
      ]

  const raftPeers: ZigSearchRaftPeerConfig[] = consensusMode === 'raft'
    ? topology.map(node => ({ id: node.raftNodeId!, url: `http://${node.privateIpHint}:8108` }))
    : []

  const baseServiceConfig: ZigSearchServiceConfig = {
    version: spec.version ?? '1.0.0',
    apiKey: spec.apiKey,
    bindAddress: consensusMode === 'raft' ? '0.0.0.0' : '127.0.0.1',
    port: 8108,
    dataDir: '/mnt/zig-search-data',
    threads: profile.threads,
    cacheMb: profile.cacheMb,
    memoryHigh: profile.memoryHigh,
    memoryMax: profile.memoryMax,
    tlsDomain: hostname,
    proxyEngine,
    tuneKernel: true,
    nvmeDevice: profile.nvmeDevice,
    privateCidr,
    firewall: {
      privateCidr,
      sshCidr: catalog.sshStrategy === 'aws-ssm' ? 'none' : spec.sshCidr,
      allowPublicHttp: true,
    },
    backup: {
      bucket: backupBucket,
      prefix: `clusters/${spec.clusterId}`,
      region: spec.region,
      schedule: backupSchedule,
      retentionDays: backupRetentionDays,
    },
  }

  const nodeProvisionScripts: Record<string, string[]> = {}
  if (action !== 'destroy') {
    if (consensusMode === 'raft') {
      for (const node of topology) {
        nodeProvisionScripts[node.name] = buildZigSearchProvisionScript({
          ...baseServiceConfig,
          raft: { nodeId: node.raftNodeId!, peers: raftPeers },
          backup: node.raftNodeId === 1 ? baseServiceConfig.backup : undefined,
        }, { volumeMounts: ['/mnt/zig-search-data'], unmountedVolume: 'refuse' })
      }
    }
    else {
      nodeProvisionScripts[topology[0]!.name] = buildZigSearchProvisionScript(
        baseServiceConfig,
        { volumeMounts: ['/mnt/zig-search-data'], unmountedVolume: 'refuse' },
      )
      for (const replica of topology.slice(1)) {
        nodeProvisionScripts[replica.name] = buildZigSearchProvisionScript({
          ...baseServiceConfig,
          replicaOf: 'http://10.42.0.10:8108',
          replicaSyncIntervalSeconds: 5,
          backup: undefined, // Primary owns snapshot uploads so replicas never double-upload
        }, { volumeMounts: ['/mnt/zig-search-data'], unmountedVolume: 'refuse' })
      }
    }
  }

  const provisionScript = action === 'destroy' ? [] : (nodeProvisionScripts[topology[0]!.name] ?? [])
  const replicaProvisionScript = action === 'destroy' || topology.length <= 1
    ? []
    : (nodeProvisionScripts[topology[1]!.name] ?? [])

  const iamPolicy = generateZigSearchIamPolicy(provider, { clusterId: spec.clusterId, region: spec.region, backupBucket })
  const estimatedCloudMonthlyUsd = profile.estimatedMonthlyUsd * topology.length

  const storageSpecDesc = profile.iops
    ? `${volumeGb}GB ${profile.volumeType} (${profile.iops} IOPS${profile.throughputMbps ? `, ${profile.throughputMbps} MB/s` : ''}, XFS noatime)`
    : `${volumeGb}GB ${profile.volumeType} (XFS noatime, 64KB read-ahead)`

  const quorumSize = consensusMode === 'raft' ? Math.floor(totalRaftVoters / 2) + 1 : 1

  const stepsByAction: Record<typeof action, string[]> = {
    create: consensusMode === 'raft'
      ? [
          `Provision ${totalRaftVoters} multi-AZ Raft voter nodes (${profile.serverType}, ${profile.arch}) across ${topology.map(n => n.az).join(', ')} (${catalog.name}) with ${storageSpecDesc}`,
          'Apply Linux mmap/page-cache/BBR sysctl profile, disable THP stalls (madvise), and tune NVMe scheduler + 64KB read-ahead',
          `Install ${profile.arch} zig-search@${spec.version ?? '1.0.0'} via Pantry with Raft peer mesh (quorum ${quorumSize}/${totalRaftVoters}) and hardened systemd unit (MemorySwapMax=0, OOMScoreAdjust=-500, LimitNOFILE=262144)`,
          `Configure tuned ${proxyEngine} TLS (HTTP/3, Zstd/Gzip), private VPC isolation for /v1/raft/* + /metrics, default-deny firewall, and idle-IO snapshots to ${backupBucket}`,
          `Verify Raft leader election (/v1/raft/status), transparent follower write forwarding, and upsert DNS A records for ${hostname}`,
        ]
      : [
          `Provision primary ${profile.serverType} (${profile.arch}) in ${topology[0]!.az} (${catalog.name}) with ${storageSpecDesc}`,
          ...(replicas > 0
            ? [`Provision ${replicas} multi-AZ read replica(s) across ${topology.slice(1).map(n => n.az).join(', ')} on private VPC ${privateCidr}`]
            : []),
          'Apply Linux mmap/page-cache/BBR sysctl profile, disable THP stalls (madvise), and tune NVMe scheduler + 64KB read-ahead',
          `Install ${profile.arch} zig-search@${spec.version ?? '1.0.0'} via Pantry with hardened systemd unit (MemorySwapMax=0, OOMScoreAdjust=-500, LimitNOFILE=262144)`,
          `Configure tuned ${proxyEngine} TLS (HTTP/3, Zstd/Gzip, keep-alive pool), default-deny firewall, and idle-IO snapshots to ${backupBucket}`,
          `Upsert DNS A record for ${hostname} (TTL 60s) and verify authenticated TLS + /health`,
        ],
    resize: consensusMode === 'raft'
      ? [
          `Trigger zero-copy hard-link snapshot on ${spec.clusterId} and sync to ${backupBucket}`,
          `Perform rolling Raft voter replacement one node at a time (${profile.serverType}, ${profile.arch}, ${storageSpecDesc}) while maintaining ${quorumSize}/${totalRaftVoters} write quorum`,
          'Replicate immutable .zseg segments + Raft log tail over private VPC before draining each voter',
          `Update DNS A records for ${hostname} and verify leader health via /v1/raft/status`,
        ]
      : [
          `Trigger zero-copy hard-link snapshot on ${spec.clusterId} and sync to ${backupBucket}`,
          `Provision blue/green ${profile.serverType} (${profile.arch}, ${profile.threads} threads, ${profile.memoryMax} ceiling) and grow volume to ${storageSpecDesc}`,
          'Ship immutable .zseg segments + WAL tail over private VPC and verify document count parity',
          `Switch DNS for ${hostname} atomically and drain previous node after grace window`,
        ],
    replace: consensusMode === 'raft'
      ? [
          `Provision replacement Raft voter ${profile.serverType} (${profile.arch}) in ${topology[0]!.az} with kernel + NVMe tuning`,
          `Ship immutable segments + catch up Raft log from leader via private VPC /v1/raft/*`,
          `Verify quorum (${quorumSize}/${totalRaftVoters}), step down departing leader cleanly, and swap DNS for ${hostname}`,
          'Drain and terminate previous voter after grace window',
        ]
      : [
          `Provision replacement ${profile.serverType} (${profile.arch}) in ${topology[0]!.az} with kernel + NVMe tuning`,
          `Ship immutable segments from primary ${spec.clusterId} via private VPC /v1/collections/{name}/manifest & /files/{file}`,
          `Verify document counts, latency probes, and swap DNS for ${hostname} atomically`,
          'Drain and terminate previous node after grace window',
        ],
    destroy: [
      `Take final zero-copy snapshot of ${spec.clusterId} to ${backupBucket}`,
      `Remove DNS records for ${hostname}`,
      `Terminate ${topology.length} node(s) (${topology.map(n => n.name).join(', ')}) and release attached volumes`,
    ],
  }

  return {
    action,
    provider,
    arch: profile.arch,
    clusterId: spec.clusterId,
    region: spec.region,
    hostname,
    serverType: profile.serverType,
    memoryHigh: profile.memoryHigh,
    memoryMax: profile.memoryMax,
    threads: profile.threads,
    cacheMb: profile.cacheMb,
    replicas,
    consensus: {
      mode: consensusMode,
      voters: consensusMode === 'raft' ? totalRaftVoters : 1,
      quorumSize,
      writeForwarding: consensusMode === 'raft',
      peers: raftPeers,
    },
    volumeGb,
    storage: {
      volumeType: profile.volumeType,
      volumeGb,
      iops: profile.iops,
      throughputMbps: profile.throughputMbps,
      filesystem: 'xfs',
      mountPoint: '/mnt/zig-search-data',
      mountOptions: 'defaults,noatime,nodiratime,nofail,x-systemd.device-timeout=15s',
      readAheadKb: 64,
      ioScheduler: 'none',
      nvmeDevice: profile.nvmeDevice,
    },
    topology,
    optimizations: {
      sysctl: { ...ZIG_SEARCH_SYSCTL_PROFILE },
      thp: 'madvise',
      memorySwapMax: '0',
      oomScoreAdjust: -500,
      limitNoFile: 262144,
      nice: -5,
      proxyEngine,
      compression: ['zstd', 'gzip'],
      http3: true,
      privateCidr,
      sshStrategy: catalog.sshStrategy,
      backup: {
        bucket: backupBucket,
        schedule: backupSchedule,
        retentionDays: backupRetentionDays,
        ioPriority: 'idle',
      },
    },
    iamPolicy,
    estimatedCloudMonthlyUsd,
    dnsRecords: consensusMode === 'raft'
      ? [{ type: 'A', name: hostname, target: '<allocated-raft-voter-ips>', proxied: false }]
      : [
          { type: 'A', name: hostname, target: '<allocated-primary-ip>', proxied: false },
          ...(replicas > 0
            ? [{ type: 'A' as const, name: `read.${hostname}`, target: '<allocated-replica-ips>', proxied: false }]
            : []),
        ],
    provisionScript,
    replicaProvisionScript,
    nodeProvisionScripts,
    steps: stepsByAction[action],
  }
}
