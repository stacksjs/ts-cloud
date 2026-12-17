import type { ZigSearchServiceConfig } from '@ts-cloud/core'
import { isIP } from 'node:net'
import { buildPantryInstallScript } from './package-manager'

export const ZIG_SEARCH_DEFAULT_DATA_DIR = '/var/lib/ts-cloud-zig-search'
export const ZIG_SEARCH_OWNER_FILE = '/etc/ts-cloud/zig-search.owner'

const SYSTEM_DIRS = ['/etc', '/usr', '/bin', '/sbin', '/lib', '/boot', '/dev', '/proc', '/sys', '/run', '/root', '/tmp']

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
  replicaOf?: string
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
    replicaOf: config.replicaOf,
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

/**
 * Generates an idempotent shell script that installs `zig-search` via Pantry,
 * configures a hardened systemd service (`ts-cloud-zig-search.service`) with a
 * root-only `EnvironmentFile` holding `ZIG_SEARCH_ADMIN_KEY`, enforces volume
 * mounts and dataDir migration safety, and verifies authenticated readiness.
 */
export function buildZigSearchProvisionScript(config: false | ZigSearchServiceConfig | undefined, options: ZigSearchProvisionOptions = {}): string[] {
  const value = resolveZigSearch(config)
  if (!value) return []
  const { version, apiKey, bindAddress, port, dataDir, threads, cacheMb, timeoutMs, noSync, readyTimeoutSeconds, tlsDomain } = value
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
    ...(value.cpuQuota ? [`CPUQuota=${value.cpuQuota}`] : []),
  ]
  const extraFlags = [
    `--host ${bindAddress}`,
    `--port ${port}`,
    `--cache-mb ${cacheMb}`,
    `--timeout-ms ${timeoutMs}`,
    ...(threads !== undefined ? [`--threads ${threads}`] : []),
    ...(noSync ? ['--no-sync'] : []),
  ].join(' ')

  const healthHost = bindAddress === '0.0.0.0' ? '127.0.0.1' : bindAddress === '::' ? '::1' : bindAddress
  const origin = `http://${isIP(healthHost) === 6 ? `[${healthHost}]` : healthHost}:${port}`

  const lines: string[] = [
    ...buildPantryInstallScript([`zig-search@${version}`]),
    '(',
    'set -eu',
    'umask 077',
    'exec 9>/var/lock/ts-cloud-zig-search.lock',
    'flock -w 360 9',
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
    'TS_CLOUD_ZS_RUNTIME=$(cd /opt/pantry && pantry env)',
    'eval "$TS_CLOUD_ZS_RUNTIME"',
    `TS_CLOUD_ZS_BIN=/opt/pantry/pantry/zig-search/v${version}/bin/zig-search`,
    '[ -x "$TS_CLOUD_ZS_BIN" ] || TS_CLOUD_ZS_BIN=$(readlink -f "$(command -v zig-search)")',
    '[ -x "$TS_CLOUD_ZS_BIN" ]',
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
    'LimitNOFILE=65536',
    'NoNewPrivileges=true',
    'PrivateTmp=true',
    'ProtectHome=true',
    'ProtectSystem=strict',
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
    ...(tlsDomain
      ? [
          `mkdir -p /etc/caddy/sites-enabled`,
          `cat > '/etc/caddy/sites-enabled/zig-search-${tlsDomain}.caddy' <<TS_CLOUD_ZS_CADDY_EOF`,
          `${tlsDomain} {`,
          `  reverse_proxy ${origin}`,
          `}`,
          `TS_CLOUD_ZS_CADDY_EOF`,
          'systemctl reload caddy 2>/dev/null || true',
        ]
      : []),
    ')',
  ]

  return lines
}

// ---- Dedicated Cluster Lifecycle Plans (create, resize, replace, destroy, DNS & TLS) ----

export type ZigSearchClusterSize = 's-2vcpu-4gb' | 'm-4vcpu-8gb' | 'l-8vcpu-16gb' | 'xl-16vcpu-32gb'

export interface ZigSearchClusterSpec {
  clusterId: string
  region: string
  size: ZigSearchClusterSize
  replicas?: number
  version?: string
  apiKey: string
  baseDomain?: string
  dataVolumeGb?: number
}

export interface ZigSearchClusterPlan {
  action: 'create' | 'resize' | 'replace' | 'destroy'
  clusterId: string
  region: string
  hostname: string
  serverType: string
  memoryMax: string
  threads: number
  cacheMb: number
  replicas: number
  volumeGb: number
  dnsRecords: Array<{ type: 'A' | 'AAAA' | 'CNAME', name: string, target: string, proxied: boolean }>
  provisionScript: string[]
  steps: string[]
}

const SIZE_TABLE: Record<ZigSearchClusterSize, { serverType: string, memoryMax: string, threads: number, cacheMb: number, defaultVolumeGb: number }> = {
  's-2vcpu-4gb': { serverType: 'cpx21', memoryMax: '3G', threads: 2, cacheMb: 128, defaultVolumeGb: 40 },
  'm-4vcpu-8gb': { serverType: 'cpx31', memoryMax: '6G', threads: 4, cacheMb: 256, defaultVolumeGb: 100 },
  'l-8vcpu-16gb': { serverType: 'cpx41', memoryMax: '12G', threads: 8, cacheMb: 512, defaultVolumeGb: 250 },
  'xl-16vcpu-32gb': { serverType: 'cpx51', memoryMax: '26G', threads: 16, cacheMb: 1024, defaultVolumeGb: 500 },
}

function validateClusterSpec(spec: ZigSearchClusterSpec): void {
  if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(spec.clusterId)) {
    throw new Error(`Invalid clusterId: ${spec.clusterId}`)
  }
  if (!/^[a-z0-9-]{2,32}$/.test(spec.region)) {
    throw new Error(`Invalid region: ${spec.region}`)
  }
  if (!(spec.size in SIZE_TABLE)) {
    throw new Error(`Unknown cluster size: ${spec.size}`)
  }
}

export function planZigSearchCluster(
  action: 'create' | 'resize' | 'replace' | 'destroy',
  spec: ZigSearchClusterSpec,
): ZigSearchClusterPlan {
  validateClusterSpec(spec)
  const profile = SIZE_TABLE[spec.size]
  const baseDomain = spec.baseDomain ?? 'clusters.searchhq.org'
  const hostname = `${spec.clusterId}.${baseDomain}`
  const replicas = Math.max(0, Math.min(spec.replicas ?? 0, 5))
  const volumeGb = spec.dataVolumeGb ?? profile.defaultVolumeGb

  const provisionScript = action === 'destroy'
    ? []
    : buildZigSearchProvisionScript({
        version: spec.version ?? '1.0.0',
        apiKey: spec.apiKey,
        bindAddress: '127.0.0.1',
        port: 8108,
        dataDir: '/mnt/zig-search-data',
        threads: profile.threads,
        cacheMb: profile.cacheMb,
        memoryMax: profile.memoryMax,
        tlsDomain: hostname,
      }, { volumeMounts: ['/mnt/zig-search-data'], unmountedVolume: 'refuse' })

  const stepsByAction: Record<typeof action, string[]> = {
    create: [
      `Provision primary ${profile.serverType} in ${spec.region} with ${volumeGb}GB NVMe volume`,
      ...(replicas > 0 ? [`Provision ${replicas} read replica(s) syncing immutable segments from primary`] : []),
      'Run zig-search systemd & Caddy TLS provisioning script',
      `Create DNS A record for ${hostname} and verify TLS + /health`,
    ],
    resize: [
      `Create hard-link snapshot on ${spec.clusterId} and sync to S3`,
      `Resize server to ${profile.serverType} (${profile.threads} threads, ${profile.memoryMax} ceiling) and grow volume to ${volumeGb}GB`,
      'Re-apply zig-search systemd limits and verify authenticated /health',
    ],
    replace: [
      `Provision replacement ${profile.serverType} node in ${spec.region}`,
      `Ship immutable segments from primary ${spec.clusterId} via /v1/collections/{name}/manifest & /files/{file}`,
      `Verify document counts and swap DNS for ${hostname} atomically`,
      'Drain and destroy previous node after grace window',
    ],
    destroy: [
      `Take final S3 snapshot of ${spec.clusterId}`,
      `Remove DNS record for ${hostname}`,
      `Destroy compute node(s) and detach/delete volume(s) for ${spec.clusterId}`,
    ],
  }

  return {
    action,
    clusterId: spec.clusterId,
    region: spec.region,
    hostname,
    serverType: profile.serverType,
    memoryMax: profile.memoryMax,
    threads: profile.threads,
    cacheMb: profile.cacheMb,
    replicas,
    volumeGb,
    dnsRecords: [{ type: 'A', name: hostname, target: '<allocated-ip>', proxied: false }],
    provisionScript,
    steps: stepsByAction[action],
  }
}
