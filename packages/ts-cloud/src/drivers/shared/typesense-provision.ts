import type { TypesenseServiceConfig } from '@ts-cloud/core'
import { isIP } from 'node:net'
import { buildPantryInstallScript } from './package-manager'

interface ResolvedTypesense {
  version: string
  apiKey: string
  bindAddress: string
  port: number
  dataDir: string
  memoryMax?: string
  memoryHigh?: string
  cpuQuota?: string
  readyTimeoutSeconds: number
  /** Extra server arguments, already validated. */
  args: string[]
}

/** Where Typesense keeps its data unless `dataDir` says otherwise (systemd's StateDirectory). */
export const TYPESENSE_DEFAULT_DATA_DIR = '/var/lib/ts-cloud-typesense'

/**
 * Server flags `flags` may pass through. The ones ts-cloud sets itself
 * (api-key, data-dir, api/peering address and port, nodes) are not here.
 */
export const TYPESENSE_PASSTHROUGH_FLAGS: ReadonlySet<string> = new Set([
  'cors-domains', 'log-dir', 'log-slow-requests-time-ms', 'log-slow-searches-time-ms', 'enable-search-logging',
  'healthy-read-lag', 'healthy-write-lag', 'housekeeping-interval', 'db-compaction-interval',
  'num-collections-parallel-load', 'num-documents-parallel-load', 'snapshot-interval-seconds',
  'snapshot-max-byte-count-per-rpc', 'memory-used-max-percentage', 'disk-used-max-percentage',
  'max-per-page', 'filter-by-max-ops', 'max-group-limit', 'max-indexing-concurrency',
  'enable-lazy-filter', 'enable-search-analytics', 'analytics-dir', 'analytics-flush-interval',
  'skip-writes', 'reset-peers-on-error', 'ssl-certificate', 'ssl-certificate-key', 'ssl-refresh-interval-seconds',
])

const SYSTEM_DIRS = ['/etc', '/usr', '/bin', '/sbin', '/lib', '/boot', '/dev', '/proc', '/sys', '/run', '/root', '/tmp']

function resolveTypesense(config: false | TypesenseServiceConfig | undefined): ResolvedTypesense | null {
  if (config === undefined || config === false) return null
  if (!config || typeof config !== 'object' || !/^[A-Za-z0-9_-]{32,256}$/.test(config.apiKey || ''))
    throw new Error('managedServices.typesense requires a private apiKey of 32-256 URL-safe characters')
  const version = config.version ?? '30.2'
  if (!/^\d+(?:\.\d+){1,3}$/.test(version)) throw new Error('managedServices.typesense.version must pin a numeric release')
  const bindAddress = config.bindAddress ?? '127.0.0.1'
  if (!isIP(bindAddress) || bindAddress.includes('%')) throw new Error('managedServices.typesense.bindAddress must be an IP address without a zone suffix')
  const port = config.port ?? 8108
  if (!Number.isInteger(port) || port < 1025 || port > 65535) throw new Error('managedServices.typesense.port must leave an adjacent peering port')
  const dataDir = (config.dataDir ?? TYPESENSE_DEFAULT_DATA_DIR).replace(/\/+$/, '')
  if (!dataDir.startsWith('/') || !/^\/[\w./-]+$/.test(dataDir) || dataDir.split('/').some(part => part === '..' || part === '.')
    || SYSTEM_DIRS.some(dir => dataDir === dir || dataDir.startsWith(`${dir}/`)) || dataDir === '/var' || dataDir === '/var/lib')
    throw new Error(`managedServices.typesense.dataDir must be an absolute data path, not ${config.dataDir}`)
  const memory = /^\d+(?:\.\d+)?[KMGT]?$|^\d{1,3}%$|^infinity$/
  for (const [name, value] of [['memoryMax', config.memoryMax], ['memoryHigh', config.memoryHigh]] as const) {
    if (value !== undefined && !memory.test(value)) throw new Error(`managedServices.typesense.${name} must be a systemd size such as '9G' or '60%', not ${value}`)
  }
  const readyTimeoutSeconds = config.readyTimeoutSeconds ?? 60
  if (!Number.isInteger(readyTimeoutSeconds) || readyTimeoutSeconds < 10 || readyTimeoutSeconds > 7200)
    throw new Error('managedServices.typesense.readyTimeoutSeconds must be a whole number of seconds from 10 to 7200')
  if (config.cpuQuota !== undefined && !/^\d{1,5}%$/.test(config.cpuQuota))
    throw new Error(`managedServices.typesense.cpuQuota must be a percentage such as '200%', not ${config.cpuQuota}`)
  const args: string[] = []
  if (config.threadPoolSize !== undefined) {
    if (!Number.isInteger(config.threadPoolSize) || config.threadPoolSize < 1) throw new Error('managedServices.typesense.threadPoolSize must be a positive whole number')
    args.push(`--thread-pool-size ${config.threadPoolSize}`)
  }
  if (config.cacheNumEntries !== undefined) {
    if (!Number.isInteger(config.cacheNumEntries) || config.cacheNumEntries < 0) throw new Error('managedServices.typesense.cacheNumEntries must be a whole number')
    args.push(`--cache-num-entries ${config.cacheNumEntries}`)
  }
  if (config.enableCors) args.push('--enable-cors')
  for (const [flag, value] of Object.entries(config.flags ?? {})) {
    if (!TYPESENSE_PASSTHROUGH_FLAGS.has(flag)) throw new Error(`managedServices.typesense.flags: unknown or reserved Typesense flag '${flag}'`)
    if (typeof value === 'boolean') {
      if (value) args.push(`--${flag}`)
      continue
    }
    const text = String(value)
    if (!/^[\w.,:/@-]+$/.test(text)) throw new Error(`managedServices.typesense.flags.${flag}: unsafe value ${text}`)
    args.push(`--${flag} ${text}`)
  }
  return { version, apiKey: config.apiKey, bindAddress, port, dataDir, memoryMax: config.memoryMax, memoryHigh: config.memoryHigh, cpuQuota: config.cpuQuota, readyTimeoutSeconds, args }
}

/** Where a declared Typesense answers and keeps its data, for backups. Null when none is declared. */
export function resolveTypesenseBackupTarget(config: false | TypesenseServiceConfig | undefined): { origin: string, dataDir: string } | null {
  const value = resolveTypesense(config)
  if (!value) return null
  const host = value.bindAddress === '0.0.0.0' ? '127.0.0.1' : value.bindAddress === '::' ? '::1' : value.bindAddress
  return { origin: `http://${isIP(host) === 6 ? `[${host}]` : host}:${value.port}`, dataDir: value.dataDir }
}

/** How the script treats a dataDir on a declared volume that is not mounted. */
export interface TypesenseProvisionOptions {
  bindPrivate?: boolean
  /** Mount paths of declared `compute.volumes`. */
  volumeMounts?: string[]
  /**
   * `defer` (first boot, before volumes are attached): skip with a notice;
   * the reconcile that follows mounting installs it. `refuse` (default):
   * fail, so a deploy never starts Typesense on the root disk underneath.
   */
  unmountedVolume?: 'defer' | 'refuse'
  /**
   * The slug of a project that attaches to this host and owns its Typesense
   * (`tenantOwned`). The host records it in {@link TYPESENSE_OWNER_FILE}; a
   * Typesense the host owner or another project runs is refused. A unit
   * written by hand in ts-cloud's shape before ownership was recorded (its
   * description and data directory match) is taken over.
   */
  tenant?: string
}

/** Which attached project owns a host's Typesense, when one does. */
export const TYPESENSE_OWNER_FILE = '/etc/ts-cloud/typesense.owner'

/** How long a deploy may spend reconciling a declared Typesense, readiness wait included. */
export function typesenseReconcileTimeoutSeconds(config: false | TypesenseServiceConfig | undefined): number {
  // Installing the package and waiting for the lock come on top of readiness.
  return (resolveTypesense(config)?.readyTimeoutSeconds ?? 60) + 900
}

/** Applications receive the same key and port; explicit site.env values still win. */
export function buildTypesenseEnv(config: false | TypesenseServiceConfig | undefined, servicesHost?: string): Record<string, string> {
  const value = resolveTypesense(config)
  if (!value) return {}
  return {
    TYPESENSE_HOST: servicesHost || (value.bindAddress === '0.0.0.0' ? '127.0.0.1' : value.bindAddress === '::' ? '::1' : value.bindAddress),
    TYPESENSE_PORT: String(value.port), TYPESENSE_PROTOCOL: 'http', TYPESENSE_API_KEY: value.apiKey,
  }
}

/**
 * Pantry supplies the binary and library paths. A dedicated systemd unit keeps
 * the key in a root-only EnvironmentFile, outside argv and the public
 * systemctl Environment property. systemd owns durable data as a service user.
 */
export function buildTypesenseProvisionScript(config: false | TypesenseServiceConfig | undefined, options: TypesenseProvisionOptions = {}): string[] {
  const value = resolveTypesense(config)
  if (!value) return []
  const { version, apiKey, bindAddress, port, dataDir, readyTimeoutSeconds } = value
  const tenant = options.tenant
  if (tenant !== undefined && !/^[a-z0-9][\w-]{0,62}$/i.test(tenant)) throw new Error(`Typesense tenant must be a project slug, not ${tenant}`)
  const customDir = dataDir !== TYPESENSE_DEFAULT_DATA_DIR
  const volume = (options.volumeMounts ?? []).map(path => path.replace(/\/+$/, '')).filter(path => dataDir === path || dataDir.startsWith(`${path}/`)).sort((a, b) => b.length - a.length)[0]
  const limits = [
    ...(value.memoryHigh ? [`MemoryHigh=${value.memoryHigh}`] : []),
    ...(value.memoryMax ? [`MemoryMax=${value.memoryMax}`] : []),
    ...(value.cpuQuota ? [`CPUQuota=${value.cpuQuota}`] : []),
  ]
  const extraArgs = value.args.length ? ` ${value.args.join(' ')}` : ''
  if (options.bindPrivate && !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(bindAddress))
    throw new Error('A Typesense services fleet requires an explicit private bindAddress')
  const healthHost = bindAddress === '0.0.0.0' ? '127.0.0.1' : bindAddress === '::' ? '::1' : bindAddress
  const origin = `http://${isIP(healthHost) === 6 ? `[${healthHost}]` : healthHost}:${port}`
  return [
    ...buildPantryInstallScript([`typesense.org@${version}`]),
    '(', 'set -eu', 'umask 077',
    'exec 9>/var/lock/ts-cloud-typesense.lock',
    'flock -w 360 9',
    `TS_CLOUD_TYPESENSE_DATA='${dataDir}'`,
    ...(volume
      ? options.unmountedVolume === 'defer'
        ? [`if ! mountpoint -q '${volume}'; then echo 'ts-cloud: Typesense data directory ${dataDir} is on volume ${volume}, not mounted yet; installing Typesense once it is' >&2; exit 0; fi`]
        : [`mountpoint -q '${volume}' || { echo 'Typesense data directory ${dataDir} is on volume ${volume}, which is not mounted; refusing to start Typesense on the disk underneath' >&2; exit 1; }`]
      : []),
    // A changed dataDir on a box that has data is a migration, not a fresh
    // start: stop with the steps instead of serving an empty index.
    `TS_CLOUD_TYPESENSE_PREVIOUS=$(cat /etc/ts-cloud/typesense.data-dir 2>/dev/null || echo '${TYPESENSE_DEFAULT_DATA_DIR}')`,
    'if [ "$TS_CLOUD_TYPESENSE_PREVIOUS" != "$TS_CLOUD_TYPESENSE_DATA" ] && [ -n "$(ls -A "$TS_CLOUD_TYPESENSE_PREVIOUS" 2>/dev/null)" ] && [ -z "$(ls -A "$TS_CLOUD_TYPESENSE_DATA" 2>/dev/null)" ] && [ ! -e "$TS_CLOUD_TYPESENSE_DATA/.ts-cloud-start-empty" ]; then',
    '  echo "Typesense dataDir changed from $TS_CLOUD_TYPESENSE_PREVIOUS to $TS_CLOUD_TYPESENSE_DATA, which is empty; not starting on an empty index." >&2',
    '  echo "To migrate: systemctl stop ts-cloud-typesense && mkdir -p $TS_CLOUD_TYPESENSE_DATA && rsync -a $TS_CLOUD_TYPESENSE_PREVIOUS/ $TS_CLOUD_TYPESENSE_DATA/ && chown -R ts-cloud-typesense: $TS_CLOUD_TYPESENSE_DATA, then deploy again." >&2',
    '  echo "To start empty on purpose: touch $TS_CLOUD_TYPESENSE_DATA/.ts-cloud-start-empty, then deploy again." >&2',
    '  exit 1',
    'fi',
    'TS_CLOUD_TYPESENSE_UNIT=/etc/systemd/system/ts-cloud-typesense.service',
    `TS_CLOUD_TYPESENSE_OWNER=$(cat '${TYPESENSE_OWNER_FILE}' 2>/dev/null || true)`,
    ...(tenant
      ? [
          `if [ -n "$TS_CLOUD_TYPESENSE_OWNER" ] && [ "$TS_CLOUD_TYPESENSE_OWNER" != '${tenant}' ]; then echo "Typesense on this host belongs to $TS_CLOUD_TYPESENSE_OWNER, not ${tenant}" >&2; exit 1; fi`,
          'if [ -f "$TS_CLOUD_TYPESENSE_UNIT" ]; then',
          '  if grep -qFx \'# Managed by ts-cloud Typesense\' "$TS_CLOUD_TYPESENSE_UNIT"; then',
          `    [ "$TS_CLOUD_TYPESENSE_OWNER" = '${tenant}' ] || { echo 'Typesense on this host belongs to the host owner; only its deploy manages it' >&2; exit 1; }`,
          // Written by hand in ts-cloud's shape before ownership was recorded:
          // the same service over the same data, so this deploy takes it over.
          `  elif ! { grep -qFx 'Description=ts-cloud managed Typesense' "$TS_CLOUD_TYPESENSE_UNIT" && grep -qF -- '--data-dir ${dataDir} ' "$TS_CLOUD_TYPESENSE_UNIT"; }; then`,
          '    echo \'Typesense unit belongs to another service\' >&2; exit 1',
          '  fi',
          'fi',
        ]
      : [
          'if [ -n "$TS_CLOUD_TYPESENSE_OWNER" ]; then echo "Typesense on this host belongs to $TS_CLOUD_TYPESENSE_OWNER, which attaches to it; only its deploy manages it" >&2; exit 1; fi',
          'if [ -f "$TS_CLOUD_TYPESENSE_UNIT" ] && ! grep -qFx \'# Managed by ts-cloud Typesense\' "$TS_CLOUD_TYPESENSE_UNIT"; then echo \'Typesense unit belongs to another service\' >&2; exit 1; fi',
        ]),
    'TS_CLOUD_TYPESENSE_LISTENERS=$(ss -ltnpH)',
    `TS_CLOUD_TYPESENSE_PORTS=$(printf '%s\\n' "$TS_CLOUD_TYPESENSE_LISTENERS" | awk '$4 ~ /[:.](${port}|${port - 1})$/')`,
    'if [ -n "$TS_CLOUD_TYPESENSE_PORTS" ]; then',
    '  TS_CLOUD_TYPESENSE_PID=$(systemctl show --property=MainPID --value ts-cloud-typesense.service 2>/dev/null || true)',
    '  case "$TS_CLOUD_TYPESENSE_PID" in \'\'|0|*[!0-9]*) echo \'Typesense ports belong to another service\' >&2; exit 1 ;; esac',
    '  if printf \'%s\\n\' "$TS_CLOUD_TYPESENSE_PORTS" | grep -qv "pid=$TS_CLOUD_TYPESENSE_PID,"; then echo \'Typesense ports belong to another service\' >&2; exit 1; fi',
    'fi',
    'TS_CLOUD_TYPESENSE_RUNTIME=$(cd /opt/pantry && pantry env)',
    'eval "$TS_CLOUD_TYPESENSE_RUNTIME"',
    // The pinned release's own directory, so a newer release Pantry installs
    // for another reason never swaps the binary under a running index.
    `TS_CLOUD_TYPESENSE_BIN=/opt/pantry/pantry/typesense.org/v${version}/bin/typesense-server`,
    '[ -x "$TS_CLOUD_TYPESENSE_BIN" ] || TS_CLOUD_TYPESENSE_BIN=$(readlink -f "$(command -v typesense-server)")',
    '[ -x "$TS_CLOUD_TYPESENSE_BIN" ]',
    'id -u ts-cloud-typesense >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/ts-cloud-typesense --no-create-home --shell /usr/sbin/nologin ts-cloud-typesense',
    ...(customDir ? ['install -d -m 0700 -o ts-cloud-typesense -g ts-cloud-typesense "$TS_CLOUD_TYPESENSE_DATA"', 'chown ts-cloud-typesense:ts-cloud-typesense "$TS_CLOUD_TYPESENSE_DATA"'] : []),
    'mkdir -p /etc/ts-cloud',
    'TS_CLOUD_TYPESENSE_ENV=$(mktemp /etc/ts-cloud/typesense-env.XXXXXX)',
    'TS_CLOUD_TYPESENSE_NEW_UNIT=$(mktemp /etc/systemd/system/typesense-unit.XXXXXX)',
    'trap \'rm -f "$TS_CLOUD_TYPESENSE_ENV" "$TS_CLOUD_TYPESENSE_NEW_UNIT"\' EXIT HUP INT TERM',
    // Only the key. The engine links against libc alone, and the box-wide
    // library path Pantry reports lists every package on the box: carrying it
    // here restarted Typesense, and reloaded its whole index, whenever any
    // unrelated package changed.
    `printf '%s\\n' 'TYPESENSE_API_KEY=${apiKey}' > "$TS_CLOUD_TYPESENSE_ENV"`,
    'cat > "$TS_CLOUD_TYPESENSE_NEW_UNIT" <<TS_CLOUD_TYPESENSE_UNIT_EOF',
    '# Managed by ts-cloud Typesense',
    '[Unit]', 'Description=ts-cloud managed Typesense', 'After=network-online.target', 'Wants=network-online.target',
    '[Service]', 'Type=simple', 'User=ts-cloud-typesense', 'Group=ts-cloud-typesense',
    'EnvironmentFile=/etc/ts-cloud/typesense.env',
    'StateDirectory=ts-cloud-typesense', 'StateDirectoryMode=0700',
    `ExecStart=$TS_CLOUD_TYPESENSE_BIN --data-dir ${dataDir} --api-address ${bindAddress} --api-port ${port} --peering-address ${bindAddress} --peering-port ${port - 1}${extraArgs}`,
    ...(customDir ? [`ReadWritePaths=${dataDir}`] : []),
    ...limits,
    'Restart=on-failure', 'RestartSec=2', 'LimitNOFILE=65536',
    'NoNewPrivileges=true', 'PrivateTmp=true', 'ProtectHome=true', 'ProtectSystem=strict',
    '[Install]', 'WantedBy=multi-user.target', 'TS_CLOUD_TYPESENSE_UNIT_EOF',
    'if ! cmp -s "$TS_CLOUD_TYPESENSE_ENV" /etc/ts-cloud/typesense.env; then install -m 600 "$TS_CLOUD_TYPESENSE_ENV" /etc/ts-cloud/typesense.env; fi',
    'chmod 600 /etc/ts-cloud/typesense.env',
    'if ! cmp -s "$TS_CLOUD_TYPESENSE_NEW_UNIT" "$TS_CLOUD_TYPESENSE_UNIT"; then install -m 644 "$TS_CLOUD_TYPESENSE_NEW_UNIT" "$TS_CLOUD_TYPESENSE_UNIT"; fi',
    'systemctl daemon-reload', 'systemctl enable ts-cloud-typesense.service',
    // A previous process can die after installing the new key but before its
    // restart. File equality alone does not prove that the live engine adopted
    // it; only record the applied configuration after authenticated readiness.
    'TS_CLOUD_TYPESENSE_DIGEST=$(sha256sum /etc/ts-cloud/typesense.env "$TS_CLOUD_TYPESENSE_UNIT")',
    'printf \'%s\\n\' "$TS_CLOUD_TYPESENSE_DIGEST" > "$TS_CLOUD_TYPESENSE_ENV"',
    'if ! cmp -s "$TS_CLOUD_TYPESENSE_ENV" /etc/ts-cloud/typesense.applied || ! systemctl is-active --quiet ts-cloud-typesense.service; then systemctl restart ts-cloud-typesense.service; fi',
    'TS_CLOUD_TYPESENSE_READY=0',
    'TS_CLOUD_TYPESENSE_KEY=$(sed -n \'s/^TYPESENSE_API_KEY=//p\' /etc/ts-cloud/typesense.env)',
    `for TS_CLOUD_TYPESENSE_ATTEMPT in $(seq 1 ${readyTimeoutSeconds}); do`,
    `  if systemctl is-active --quiet ts-cloud-typesense.service && curl --noproxy '*' -fsS --max-time 2 '${origin}/health' | grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' && printf 'header = "X-TYPESENSE-API-KEY: %s"\\n' "$TS_CLOUD_TYPESENSE_KEY" | curl --noproxy '*' --config - -fsS --max-time 2 '${origin}/collections' >/dev/null; then TS_CLOUD_TYPESENSE_READY=1; break; fi`,
    '  sleep 1', 'done',
    '[ "$TS_CLOUD_TYPESENSE_READY" = 1 ] || { echo \'Authenticated Typesense readiness failed\' >&2; exit 1; }',
    'if ! cmp -s "$TS_CLOUD_TYPESENSE_ENV" /etc/ts-cloud/typesense.applied; then install -m 600 "$TS_CLOUD_TYPESENSE_ENV" /etc/ts-cloud/typesense.applied; fi',
    'printf \'%s\\n\' "$TS_CLOUD_TYPESENSE_DATA" > /etc/ts-cloud/typesense.data-dir',
    ...(tenant ? [`printf '%s\\n' '${tenant}' > '${TYPESENSE_OWNER_FILE}'`] : []),
    ')',
  ]
}
