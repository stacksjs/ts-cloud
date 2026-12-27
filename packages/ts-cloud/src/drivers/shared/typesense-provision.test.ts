import type { TypesenseServiceConfig } from '@ts-cloud/core'
import type { TypesenseProvisionOptions } from './typesense-provision'
import { expect, it, setDefaultTimeout } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildServicesProvisionScript } from './db-provision'
import { buildOwnedServicesReconcileScript } from './compute-provision'
import { buildManagedServicesProbeScript, declaredManagedServices } from './managed-services-probe'
import { buildTypesenseEnv, buildTypesenseProvisionScript } from './typesense-provision'

// The fixtures run the generated provisioning in sh against shim commands:
// dozens of process starts per case, which a loaded runner stretches past 5s.
setDefaultTimeout(30_000)

const key = 'fixture-typesense-administrator-key-0123456789'

it('provisions the declared Typesense engine instead of silently ignoring it', () => {
  const script = buildServicesProvisionScript({ typesense: { version: '30.2', apiKey: key } }).join('\n')
  expect(script).toContain('typesense.org@30.2')
  expect(script).toContain('EnvironmentFile=/etc/ts-cloud/typesense.env')
  expect(script).toContain('--api-address 127.0.0.1')
})

it('reconciles declared search on reused owned hosts and leaves attached hosts alone', () => {
  const config = { environments: {}, project: { name: 'owned', slug: 'owned', region: 'fsn1' }, cloud: { provider: 'hetzner' as const }, infrastructure: { compute: { managedServices: { typesense: { apiKey: key, version: '30.2' } } } } }
  expect(buildOwnedServicesReconcileScript(config, 'production').join('\n')).toContain('EnvironmentFile=/etc/ts-cloud/typesense.env')
  expect(buildOwnedServicesReconcileScript({ ...config, cloud: { ...config.cloud, attachTo: 'another-owner' } }, 'production')).toEqual([])
  expect(buildOwnedServicesReconcileScript({ ...config, infrastructure: {} }, 'production')).toEqual([])
})

it('leaves undeclared search alone and rejects unsafe or unauthenticated declarations', () => {
  expect(buildTypesenseProvisionScript(undefined)).toEqual([])
  expect(buildTypesenseProvisionScript(false)).toEqual([])
  expect(buildTypesenseEnv(undefined)).toEqual({})
  for (const value of [true, {}, { apiKey: 'xyz' }, { apiKey: `${key}\nOTHER=1` }, { apiKey: key, version: '30.2;whoami' }, { apiKey: key, bindAddress: 'localhost;whoami' }, { apiKey: key, port: 1 }])
    expect(() => buildTypesenseProvisionScript(value as any)).toThrow('managedServices.typesense')
  expect(() => buildTypesenseProvisionScript({ apiKey: key }, { bindPrivate: true })).toThrow('explicit private bindAddress')
  expect(buildTypesenseProvisionScript({ apiKey: key, bindAddress: '10.0.0.4' }, { bindPrivate: true }).join('\n')).toContain('--api-address 10.0.0.4')
})

it('wires matching authenticated application settings and custom attach-mode probes', () => {
  const config = { apiKey: key, port: 8208 }
  expect(buildTypesenseEnv(config)).toEqual({ TYPESENSE_HOST: '127.0.0.1', TYPESENSE_PORT: '8208', TYPESENSE_PROTOCOL: 'http', TYPESENSE_API_KEY: key })
  expect(buildTypesenseEnv({ ...config, bindAddress: '10.0.0.4' }, '10.0.0.4').TYPESENSE_HOST).toBe('10.0.0.4')
  expect(declaredManagedServices({ typesense: config })).toEqual(['typesense'])
  expect(declaredManagedServices({ typesense: false })).toEqual([])
  expect(buildManagedServicesProbeScript(['typesense'], { typesense: config }).join('\n')).toContain('ts_cloud_probe typesense 8208 typesense-server')
})

/** Run the actual generated POSIX shell against owned files and simulated OS
 * commands. No system service, user, package or listener on the host is touched. */
function withProvisionFixture(run: (fixture: { root: string, execute: (config?: TypesenseServiceConfig, options?: TypesenseProvisionOptions) => Bun.SyncSubprocess<'pipe', 'pipe'>, calls: () => string }) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'typesense-provision-'))
  const bin = join(root, 'bin')
  const writeCommand = (name: string, body: string): void => {
    const file = join(bin, name)
    writeFileSync(file, `#!/bin/sh\nset -eu\n${body}\n`)
    chmodSync(file, 0o755)
  }
  try {
    mkdirSync(bin)
    mkdirSync(join(root, 'etc/systemd/system'), { recursive: true })
    mkdirSync(join(root, 'opt/pantry'), { recursive: true })
    mkdirSync(join(root, 'var/lock'), { recursive: true })
    writeCommand('pantry', 'if [ "$1" = env ]; then printf \'export LD_LIBRARY_PATH=%s\\n\' "$(cat "$FIXTURE_ROOT/libs" 2>/dev/null || echo /fixture/libs)"; fi')
    writeCommand('typesense-server', 'exit 0')
    // The fixture binary is already a regular file; the Linux resolver's
    // contract here is just to return its absolute executable path.
    writeCommand('readlink', 'printf \'%s\\n\' "$2"')
    writeCommand('ss', 'cat "$FIXTURE_ROOT/listeners" 2>/dev/null || true')
    writeCommand('id', 'exit 0')
    writeCommand('sleep', 'exit 0')
    // The readiness loop is a 60-attempt budget (`seq 1 60` with `sleep 1`).
    // `sleep` is frozen above and no fixture command changes its answer between
    // attempts, so attempts past the third only repeat it; running all 60
    // spawned hundreds of shims and timed out on a loaded runner.
    writeCommand('seq', 'first=1; last="$1"; if [ $# -ge 2 ]; then first="$1"; last="$2"; fi; [ "$last" -gt 3 ] && last=3; exec /usr/bin/seq "$first" "$last"')
    writeCommand('flock', 'exit 0')
    writeCommand('chown', 'exit 0')
    writeCommand('mountpoint', 'test -f "$FIXTURE_ROOT/mounted"')
    // The service user does not exist on the test host: drop ownership flags.
    writeCommand('install', 'args=""; skip=0; for a in "$@"; do if [ "$skip" = 1 ]; then skip=0; continue; fi; case "$a" in -o|-g) skip=1 ;; *) args="$args \"$a\"" ;; esac; done; eval exec /usr/bin/install $args')
    writeCommand('sha256sum', process.platform === 'darwin' ? 'exec /usr/bin/shasum -a 256 "$@"' : 'exec /usr/bin/sha256sum "$@"')
    writeCommand('systemctl', `printf '%s\\n' "$*" >> "$FIXTURE_ROOT/calls"
case "$1" in
  is-active) test -f "$FIXTURE_ROOT/active" ;;
  show) if [ -f "$FIXTURE_ROOT/active" ]; then echo 111; else echo 0; fi ;;
  restart) sed -n 's/^TYPESENSE_API_KEY=//p' "$FIXTURE_ROOT/etc/ts-cloud/typesense.env" > "$FIXTURE_ROOT/active-key"; touch "$FIXTURE_ROOT/active" ;;
esac`)
    writeCommand('curl', `case "$*" in
  */health) printf '{"ok":true}'; exit 0 ;;
  *) input=$(cat); test ! -f "$FIXTURE_ROOT/auth-failure"; expected=$(cat "$FIXTURE_ROOT/active-key"); test "$input" = "header = \\"X-TYPESENSE-API-KEY: $expected\\"" ;;
esac`)
    const calls = (): string => existsSync(join(root, 'calls')) ? readFileSync(join(root, 'calls'), 'utf8') : ''
    const execute = (config: TypesenseServiceConfig = { apiKey: key }, options: TypesenseProvisionOptions = {}): Bun.SyncSubprocess<'pipe', 'pipe'> => {
      const script = buildTypesenseProvisionScript(config, options).join('\n')
        .replaceAll('/etc/', `${root}/etc/`).replaceAll('/opt/pantry', `${root}/opt/pantry`)
        .replaceAll('/var/lock/', `${root}/var/lock/`).replaceAll('/var/lib/', `${root}/var/lib/`)
        .replaceAll('/data', `${root}/data`)
      return Bun.spawnSync(['sh', '-c', script], { env: { PATH: `${bin}:/usr/bin:/bin`, FIXTURE_ROOT: root }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    }
    run({ root, execute, calls })
  }
  finally { rmSync(root, { recursive: true, force: true }) }
}

it('installs private credentials once, preserves them on replay and keeps them out of units and output', () => {
  withProvisionFixture(({ root, execute, calls }) => {
    const first = execute()
    expect(first.exitCode).toBe(0)
    const environment = join(root, 'etc/ts-cloud/typesense.env')
    expect(statSync(environment).mode & 0o777).toBe(0o600)
    expect(statSync(join(root, 'etc/ts-cloud/typesense.applied')).mode & 0o777).toBe(0o600)
    const before = statSync(environment).ino
    expect(readFileSync(environment, 'utf8')).toContain(`TYPESENSE_API_KEY=${key}`)
    const unit = readFileSync(join(root, 'etc/systemd/system/ts-cloud-typesense.service'), 'utf8')
    expect(unit).not.toContain(key)
    expect(unit).toContain('StateDirectoryMode=0700')
    expect(unit).toContain('User=ts-cloud-typesense')
    expect(Buffer.from(first.stdout).toString() + Buffer.from(first.stderr).toString()).not.toContain(key)
    expect(execute().exitCode).toBe(0)
    expect(statSync(environment).ino).toBe(before)
    expect(calls().match(/restart ts-cloud-typesense.service/g)).toHaveLength(1)
  })
})

it('refuses foreign listeners and unknown units before writing a key or restarting anything', () => {
  withProvisionFixture(({ root, execute, calls }) => {
    writeFileSync(join(root, 'listeners'), 'LISTEN 0 128 127.0.0.1:8108 0.0.0.0:* users:(("foreign",pid=42,fd=1))\n')
    expect(execute().exitCode).not.toBe(0)
    expect(existsSync(join(root, 'etc/ts-cloud/typesense.env'))).toBe(false)
    expect(calls()).not.toContain('restart')
    writeFileSync(join(root, 'listeners'), '')
    writeFileSync(join(root, 'etc/systemd/system/ts-cloud-typesense.service'), '# another owner\n')
    expect(execute().exitCode).not.toBe(0)
    expect(calls()).not.toContain('restart')
  })
})

it('rejects a healthy listener that refuses the configured administrator key', () => {
  withProvisionFixture(({ root, execute }) => {
    writeFileSync(join(root, 'auth-failure'), '')
    const result = execute()
    expect(result.exitCode).not.toBe(0)
    expect(Buffer.from(result.stderr).toString()).toContain('Authenticated Typesense readiness failed')
    expect(Buffer.from(result.stderr).toString()).not.toContain(key)
  })
})

it('recovers a credential update interrupted before the service restarted', () => {
  withProvisionFixture(({ root, execute, calls }) => {
    expect(execute().exitCode).toBe(0)
    const nextKey = 'fixture-next-typesense-administrator-key-0123456789'
    const environment = join(root, 'etc/ts-cloud/typesense.env')
    // The first attempt installed its new file, then lost its process before
    // restarting. The old process still authenticates with its old key.
    writeFileSync(environment, readFileSync(environment, 'utf8').replace(key, nextKey))
    const result = execute({ apiKey: nextKey })
    expect(result.exitCode).toBe(0)
    expect(readFileSync(join(root, 'active-key'), 'utf8').trim()).toBe(nextKey)
    expect(calls().match(/restart ts-cloud-typesense.service/g)).toHaveLength(2)
  })
})

it('places data in dataDir, writable under the hardened unit, with resource limits and thread options', () => {
  const unit = buildTypesenseProvisionScript({ apiKey: key, dataDir: '/data/typesense', memoryMax: '9G', memoryHigh: '8G', cpuQuota: '200%', threadPoolSize: 8, cacheNumEntries: 2000, enableCors: true, flags: { 'snapshot-interval-seconds': 3600, 'enable-lazy-filter': true } }).join('\n')
  expect(unit).toContain('--data-dir /data/typesense --api-address 127.0.0.1 --api-port 8108 --peering-address 127.0.0.1 --peering-port 8107 --thread-pool-size 8 --cache-num-entries 2000 --enable-cors --snapshot-interval-seconds 3600 --enable-lazy-filter')
  expect(unit).toContain('ReadWritePaths=/data/typesense')
  expect(unit).toContain('MemoryMax=9G')
  expect(unit).toContain('MemoryHigh=8G')
  expect(unit).toContain('CPUQuota=200%')
  expect(unit).toContain('install -d -m 0700 -o ts-cloud-typesense -g ts-cloud-typesense "$TS_CLOUD_TYPESENSE_DATA"')
  const plain = buildTypesenseProvisionScript({ apiKey: key }).join('\n')
  expect(plain).toContain('--data-dir /var/lib/ts-cloud-typesense --api-address')
  expect(plain).not.toContain('ReadWritePaths')
  expect(plain).not.toContain('MemoryMax')
})

it('rejects relative or system data paths, malformed limits and unknown or reserved flags', () => {
  for (const config of [
    { dataDir: 'data/typesense' }, { dataDir: '/etc/typesense' }, { dataDir: '/data/../etc' }, { dataDir: '/data/ts;rm' },
    { memoryMax: '9 gigs' }, { cpuQuota: '2' }, { threadPoolSize: 0 }, { cacheNumEntries: -1 },
    { flags: { 'no-such-flag': 1 } }, { flags: { 'api-key': 'x' } }, { flags: { 'data-dir': '/x' } }, { flags: { 'log-dir': '/var/log/ts;rm' } },
  ]) expect(() => buildTypesenseProvisionScript({ apiKey: key, ...config } as TypesenseServiceConfig)).toThrow('managedServices.typesense')
})

it('runs with its data in a custom directory and records it', () => {
  withProvisionFixture(({ root, execute }) => {
    const result = execute({ apiKey: key, dataDir: '/data/typesense' })
    expect(Buffer.from(result.stderr).toString()).toBe('')
    expect(result.exitCode).toBe(0)
    expect(existsSync(join(root, 'data/typesense'))).toBe(true)
    expect(readFileSync(join(root, 'etc/ts-cloud/typesense.data-dir'), 'utf8').trim()).toBe(`${root}/data/typesense`)
  })
})

it('stops with migration steps instead of starting an empty index when dataDir changes', () => {
  withProvisionFixture(({ root, execute, calls }) => {
    expect(execute().exitCode).toBe(0)
    mkdirSync(join(root, 'var/lib/ts-cloud-typesense'), { recursive: true })
    writeFileSync(join(root, 'var/lib/ts-cloud-typesense/meta'), 'index')
    const restartsBefore = calls().match(/restart/g)?.length ?? 0
    const result = execute({ apiKey: key, dataDir: '/data/typesense' })
    expect(result.exitCode).not.toBe(0)
    const stderr = Buffer.from(result.stderr).toString()
    expect(stderr).toContain('not starting on an empty index')
    expect(stderr).toContain('rsync -a')
    expect(calls().match(/restart/g)?.length ?? 0).toBe(restartsBefore)
    // Once the operator has copied the data across, the deploy proceeds.
    mkdirSync(join(root, 'data/typesense'), { recursive: true })
    writeFileSync(join(root, 'data/typesense/meta'), 'index')
    expect(execute({ apiKey: key, dataDir: '/data/typesense' }).exitCode).toBe(0)
  })
})

it('refuses, or at first boot defers, a dataDir on a declared volume that is not mounted', () => {
  withProvisionFixture(({ root, execute, calls }) => {
    const refused = execute({ apiKey: key, dataDir: '/data/typesense' }, { volumeMounts: ['/data'] })
    expect(refused.exitCode).not.toBe(0)
    expect(Buffer.from(refused.stderr).toString()).toContain('which is not mounted')
    const deferred = execute({ apiKey: key, dataDir: '/data/typesense' }, { volumeMounts: ['/data'], unmountedVolume: 'defer' })
    expect(deferred.exitCode).toBe(0)
    expect(calls()).not.toContain('restart')
    writeFileSync(join(root, 'mounted'), '')
    expect(execute({ apiKey: key, dataDir: '/data/typesense' }, { volumeMounts: ['/data'] }).exitCode).toBe(0)
  })
})

/** The unit a host was given by hand before ts-cloud recorded ownership: ts-cloud's description and data directory, no marker. */
const handWrittenUnit = (dataDir: string): string => `[Unit]
Description=ts-cloud managed Typesense
After=network-online.target

[Service]
Type=simple
User=ts-cloud-typesense
EnvironmentFile=/etc/ts-cloud/typesense.env
ExecStart=/usr/local/bin/typesense-server --data-dir ${dataDir} --api-address 127.0.0.1 --api-port 8108 --api-key \${TYPESENSE_API_KEY}
Restart=always
`

it('lets the attached project that owns it take over a hand-written Typesense and records it as owner', () => {
  withProvisionFixture(({ root, execute, calls }) => {
    const unitPath = join(root, 'etc/systemd/system/ts-cloud-typesense.service')
    writeFileSync(unitPath, handWrittenUnit(`${root}/data/typesense`))
    writeFileSync(join(root, 'active'), '')
    writeFileSync(join(root, 'listeners'), 'LISTEN 0 128 127.0.0.1:8108 0.0.0.0:* users:(("typesense-serve",pid=111,fd=1))\n')
    const config = { apiKey: key, dataDir: '/data/typesense', memoryHigh: '3300M', memoryMax: '3800M' }
    const result = execute(config, { tenant: 'mapshq' })
    expect(Buffer.from(result.stderr).toString()).toBe('')
    expect(result.exitCode).toBe(0)
    const unit = readFileSync(unitPath, 'utf8')
    expect(unit).toContain('# Managed by ts-cloud Typesense')
    expect(unit).toContain('LimitNOFILE=65536')
    expect(unit).toContain(`ReadWritePaths=${root}/data/typesense`)
    expect(unit).toContain('MemoryHigh=3300M')
    expect(unit).not.toContain('--api-key')
    expect(readFileSync(join(root, 'etc/ts-cloud/typesense.owner'), 'utf8').trim()).toBe('mapshq')
    expect(calls().match(/restart ts-cloud-typesense.service/g)).toHaveLength(1)
    // The next deploy finds it current and leaves the running index alone.
    expect(execute(config, { tenant: 'mapshq' }).exitCode).toBe(0)
    expect(calls().match(/restart ts-cloud-typesense.service/g)).toHaveLength(1)
  })
})

it('refuses a Typesense that the host owner or another project runs, in both directions', () => {
  withProvisionFixture(({ root, execute, calls }) => {
    const unitPath = join(root, 'etc/systemd/system/ts-cloud-typesense.service')
    // A hand-written unit over different data is not this project's.
    writeFileSync(unitPath, handWrittenUnit(`${root}/data/other`))
    expect(execute({ apiKey: key, dataDir: '/data/typesense' }, { tenant: 'mapshq' }).exitCode).not.toBe(0)
    rmSync(unitPath)
    // The host owner's own Typesense: marked, with no tenant recorded.
    expect(execute().exitCode).toBe(0)
    const owners = execute({ apiKey: key }, { tenant: 'mapshq' })
    expect(owners.exitCode).not.toBe(0)
    expect(Buffer.from(owners.stderr).toString()).toContain('belongs to the host owner')
    // Another tenant's, and the host owner's reconcile over a tenant's.
    writeFileSync(join(root, 'etc/ts-cloud/typesense.owner'), 'bughq\n')
    const other = execute({ apiKey: key }, { tenant: 'mapshq' })
    expect(Buffer.from(other.stderr).toString()).toContain('belongs to bughq, not mapshq')
    const owner = execute()
    expect(owner.exitCode).not.toBe(0)
    expect(Buffer.from(owner.stderr).toString()).toContain('belongs to bughq, which attaches to it')
    expect(calls().match(/restart/g)).toHaveLength(1)
  })
})

it('waits as long as readyTimeoutSeconds for a large index to load, and bounds it', () => {
  expect(buildTypesenseProvisionScript({ apiKey: key }).join('\n')).toContain('$(seq 1 60)')
  expect(buildTypesenseProvisionScript({ apiKey: key, readyTimeoutSeconds: 1200 }).join('\n')).toContain('$(seq 1 1200)')
  for (const readyTimeoutSeconds of [0, 5, 7201, 1.5])
    expect(() => buildTypesenseProvisionScript({ apiKey: key, readyTimeoutSeconds })).toThrow('readyTimeoutSeconds')
  expect(() => buildTypesenseProvisionScript({ apiKey: key }, { tenant: "x'; rm -rf /" })).toThrow('project slug')
})

it('keeps the engine as it is when unrelated packages change, and runs the pinned release', () => {
  withProvisionFixture(({ root, execute, calls }) => {
    const pinned = join(root, 'opt/pantry/pantry/typesense.org/v30.2/bin')
    mkdirSync(pinned, { recursive: true })
    writeFileSync(join(pinned, 'typesense-server'), '#!/bin/sh\n')
    chmodSync(join(pinned, 'typesense-server'), 0o755)
    expect(execute().exitCode).toBe(0)
    expect(readFileSync(join(root, 'etc/ts-cloud/typesense.env'), 'utf8')).toBe(`TYPESENSE_API_KEY=${key}\n`)
    expect(readFileSync(join(root, 'etc/systemd/system/ts-cloud-typesense.service'), 'utf8')).toContain(`ExecStart=${pinned}/typesense-server --data-dir`)
    // Another package arrives on the box: its library path changes, Typesense does not.
    writeFileSync(join(root, 'libs'), '/opt/pantry/pantry/sqlite.org/v3.56.0/lib')
    expect(execute().exitCode).toBe(0)
    expect(calls().match(/restart ts-cloud-typesense.service/g)).toHaveLength(1)
  })
})
