import { describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildDatabaseSetupScript,
  buildManagedDbEnv,
  buildPostgresMajorGuardScript,
  buildServiceClientLinksScript,
  buildServicesProvisionScript,
  DEFAULT_POSTGRES_VERSION,
  DEFAULT_REDIS_VERSION,
  DEFAULT_VALKEY_VERSION,
  DEFAULT_DRAGONFLY_VERSION,
  isLocalDatabase,
  managedServicePackages,
  pgAdminCommand,
  PG_LOCAL_SUPERUSER_PREFIX,
} from '../../src/drivers/shared/db-provision'

describe('buildServicesProvisionScript', () => {
  it('installs and enables the requested engines via pantry', () => {
    const script = buildServicesProvisionScript({ mysql: true, redis: true }).join('\n')
    expect(script).toContain("pantry install 'mysql.com@8.0.43' 'redis.io@8.12.0'")
    expect(script).toContain("pantry enable 'mysql'")
    expect(script).toContain("pantry start 'mysql'")
    expect(script).toContain("pantry start 'redis'")
    expect(script).not.toContain('apt-get')
  })

  it('installs postgres + meilisearch when requested', () => {
    const script = buildServicesProvisionScript({ postgres: true, meilisearch: { version: '1.6' } }).join('\n')
    expect(script).toContain("pantry install 'postgresql.org@19.0' 'meilisearch.com'")
    expect(script).toContain("pantry start 'postgres'")
    expect(script).toContain("pantry start 'meilisearch'")
  })

  it('emits nothing for an empty config', () => {
    expect(buildServicesProvisionScript({})).toEqual([])
  })
})

describe('buildServiceClientLinksScript', () => {
  it('links the client tools of the installed services onto the system PATH', () => {
    const script = buildServicesProvisionScript({ postgres: true, redis: true }).join('\n')
    expect(script).toContain('for ts_cloud_tool in psql pg_dump pg_dumpall pg_restore pg_isready redis-cli; do')
    expect(script).toContain('/opt/pantry/pantry/.bin/$ts_cloud_tool')
    expect(script).toContain('/usr/local/bin/$ts_cloud_tool')
  })

  it('links them on a box built before they were linked, when it is reused', async () => {
    const { buildOwnedServicesReconcileScript } = await import('../../src/drivers/shared/compute-provision')
    const config = { environments: {}, project: { name: 'owned', slug: 'owned', region: 'us-east-1' }, cloud: { provider: 'aws' as const }, infrastructure: { compute: { managedServices: { postgres: true, redis: true } } } } as any
    const script = buildOwnedServicesReconcileScript(config, 'production').join('\n')
    expect(script).toContain('for ts_cloud_tool in psql pg_dump pg_dumpall pg_restore pg_isready redis-cli; do')
    expect(Bun.spawnSync(['bash', '-n'], { stdin: new TextEncoder().encode(script) }).exitCode).toBe(0)
    // A host shared with another app is that app's: nothing is changed on it.
    expect(buildOwnedServicesReconcileScript({ ...config, cloud: { ...config.cloud, attachTo: 'hq' } }, 'production')).toEqual([])
    expect(buildOwnedServicesReconcileScript({ ...config, infrastructure: { compute: {} } }, 'production').join('\n')).not.toContain('ts_cloud_tool')
  })

  it('links nothing for services with no client tools', () => {
    expect(buildServiceClientLinksScript(['meilisearch', 'memcached'])).toEqual([])
    expect(buildServicesProvisionScript({ meilisearch: true }).join('\n')).not.toContain('ts_cloud_tool')
  })

  it('links what pantry installed, and leaves anyone else\'s file alone', () => {
    const root = mkdtempSync(join(tmpdir(), 'ts-cloud-client-links-'))
    try {
      const binDir = join(root, 'pantry', '.bin')
      const linkDir = join(root, 'usr-local-bin')
      const other = join(root, 'elsewhere')
      mkdirSync(binDir, { recursive: true })
      mkdirSync(linkDir, { recursive: true })
      mkdirSync(other, { recursive: true })
      for (const tool of ['psql', 'pg_dump', 'pg_restore', 'redis-cli']) {
        writeFileSync(join(binDir, tool), `#!/bin/sh\necho pantry-${tool}\n`)
        chmodSync(join(binDir, tool), 0o755)
      }
      // A distribution's own pg_dump, and an operator's link elsewhere: kept.
      writeFileSync(join(linkDir, 'pg_dump'), '#!/bin/sh\necho distro\n')
      writeFileSync(join(other, 'redis-cli'), '#!/bin/sh\necho mine\n')
      symlinkSync(join(other, 'redis-cli'), join(linkDir, 'redis-cli'))
      // A link a previous provision made into pantry: refreshed.
      symlinkSync(join(binDir, 'gone'), join(linkDir, 'pg_restore'))

      const script = buildServiceClientLinksScript(['postgres', 'redis'], { binDir, linkDir }).join('\n')
      const run = Bun.spawnSync(['sh', '-ec', script])
      expect(run.exitCode).toBe(0)
      // Running it again changes nothing and still succeeds.
      expect(Bun.spawnSync(['sh', '-ec', script]).exitCode).toBe(0)

      expect(readlinkSync(join(linkDir, 'psql'))).toBe(join(binDir, 'psql'))
      expect(readlinkSync(join(linkDir, 'pg_restore'))).toBe(join(binDir, 'pg_restore'))
      expect(lstatSync(join(linkDir, 'pg_dump')).isSymbolicLink()).toBe(false)
      expect(readFileSync(join(linkDir, 'pg_dump'), 'utf8')).toContain('distro')
      expect(readlinkSync(join(linkDir, 'redis-cli'))).toBe(join(other, 'redis-cli'))
      // Tools pantry did not install are not linked.
      expect(existsSync(join(linkDir, 'pg_isready'))).toBe(false)
      expect(Bun.spawnSync([join(linkDir, 'psql')]).stdout.toString().trim()).toBe('pantry-psql')
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('Postgres and Redis version pins', () => {
  it('pins the tested releases by default, so a later box gets the same major', () => {
    expect(DEFAULT_POSTGRES_VERSION).toBe('19.0')
    expect(DEFAULT_REDIS_VERSION).toBe('8.12.0')
    const script = buildServicesProvisionScript({ postgres: true, redis: true }).join('\n')
    expect(script).toContain("pantry install 'postgresql.org@19.0' 'redis.io@8.12.0'")
    expect(managedServicePackages({ postgres: { settings: {} }, redis: {} })).toEqual(['postgresql.org@19.0', 'redis.io@8.12.0'])
  })

  it('passes a declared exact release to Pantry and the architecture preflight', () => {
    const services = { postgres: { version: '18.6.1' }, redis: { version: '8.10.2' } }
    expect(buildServicesProvisionScript(services).join('\n')).toContain("pantry install 'postgresql.org@18.6.1' 'redis.io@8.10.2'")
    expect(managedServicePackages(services)).toEqual(['postgresql.org@18.6.1', 'redis.io@8.10.2'])
  })

  it('rejects anything but an exact release', () => {
    for (const version of ['18', 'latest', '^18', '18.7;whoami', '']) {
      expect(() => buildServicesProvisionScript({ postgres: { version } })).toThrow('managedServices.postgres.version must be an exact release')
      expect(() => buildServicesProvisionScript({ redis: { version } })).toThrow('managedServices.redis.version must be an exact release')
    }
  })

  it('supports managed Valkey (BSD Redis-compatible fork) pinned to 9.2.1 by default', () => {
    expect(DEFAULT_VALKEY_VERSION).toBe('9.2.1')
    const script = buildServicesProvisionScript({ postgres: true, valkey: true }).join('\n')
    expect(script).toContain("pantry install 'postgresql.org@19.0' 'valkey.io@9.2.1'")
    expect(script).toContain("pantry start 'valkey'")
    expect(managedServicePackages({ postgres: true, valkey: {} })).toEqual(['postgresql.org@19.0', 'valkey.io@9.2.1'])
    expect(() => buildServicesProvisionScript({ valkey: { version: 'latest' } })).toThrow('managedServices.valkey.version must be an exact release')
  })

  it('supports managed Dragonfly pinned to 2.1 by default', () => {
    expect(DEFAULT_DRAGONFLY_VERSION).toBe('2.1')
    const script = buildServicesProvisionScript({ postgres: true, dragonfly: true }).join('\n')
    expect(script).toContain("pantry install 'postgresql.org@19.0' 'dragonflydb.io@2.1'")
    expect(script).toContain("pantry start 'dragonfly'")
    expect(managedServicePackages({ postgres: true, dragonfly: {} })).toEqual(['postgresql.org@19.0', 'dragonflydb.io@2.1'])
    expect(() => buildServicesProvisionScript({ dragonfly: { version: 'latest' } })).toThrow('managedServices.dragonfly.version must be an exact release')
  })

  it('guards the install with the major-upgrade check only when Postgres is declared', () => {
    const script = buildServicesProvisionScript({ postgres: true, redis: true }).join('\n')
    expect(script.indexOf('server_version_num')).toBeGreaterThan(-1)
    expect(script.indexOf('server_version_num')).toBeLessThan(script.indexOf('pantry install'))
    expect(buildServicesProvisionScript({ redis: true }).join('\n')).not.toContain('server_version_num')
  })
})

/**
 * Run the generated guard in bash against a fake Pantry root. `psql` answers
 * with a fixture server version, or fails as a stopped server does.
 */
function runMajorGuard(version: string, box: { serverVersionNum?: string, installed?: string[] }): { code: number, stderr: string } {
  const root = mkdtempSync(join(tmpdir(), 'ts-cloud-pg-guard-'))
  try {
    const bin = join(root, 'bin')
    mkdirSync(bin)
    const command = (name: string, body: string): void => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
      chmodSync(join(bin, name), 0o755)
    }
    command('pantry', 'exit 0')
    command('psql', box.serverVersionNum ? `echo ${box.serverVersionNum}` : 'echo "could not connect to server" >&2; exit 2')
    for (const release of box.installed ?? []) mkdirSync(join(root, 'opt/pantry/pantry/postgresql.org', `v${release}`), { recursive: true })
    const script = buildPostgresMajorGuardScript(version).join('\n').replaceAll('/opt/pantry', join(root, 'opt/pantry'))
    const result = Bun.spawnSync(['bash', '-c', `set -euo pipefail\n${script}`], { env: { PATH: `${bin}:/usr/bin:/bin` }, stdout: 'pipe', stderr: 'pipe' })
    return { code: result.exitCode ?? -1, stderr: result.stderr.toString() }
  }
  finally { rmSync(root, { recursive: true, force: true }) }
}

describe('PostgreSQL major-upgrade guard', () => {
  it('passes a fresh box and a box already on the wanted major', () => {
    expect(runMajorGuard('18.7', {}).code).toBe(0)
    expect(runMajorGuard('18.7', { serverVersionNum: '180006', installed: ['18.6'] }).code).toBe(0)
    expect(runMajorGuard('18.7', { installed: ['18.6'] }).code).toBe(0)
  })

  it('refuses an in-place major upgrade reported by the running server and explains dump and restore', () => {
    const result = runMajorGuard('19.0', { serverVersionNum: '180007', installed: ['18.7'] })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('PostgreSQL 18 runs on this box and managedServices.postgres.version asks for 19.0 (major 19)')
    expect(result.stderr).toContain('pg_dumpall -p 5432 -U postgres > /root/postgres-18.sql')
    expect(result.stderr).toContain('psql -p 5432 -U postgres -f /root/postgres-18.sql')
  })

  it('refuses a downgrade too', () => {
    expect(runMajorGuard('18.7', { serverVersionNum: '190000', installed: ['19.0'] }).code).toBe(1)
  })

  it('falls back to the installed releases when the server is stopped', () => {
    const result = runMajorGuard('19.0', { installed: ['18.7'] })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('PostgreSQL 18 runs on this box')
    // The wanted major is already installed beside the old one: the move was made.
    expect(runMajorGuard('19.0', { installed: ['18.7', '19.0'] }).code).toBe(0)
  })
})

describe('buildDatabaseSetupScript', () => {
  it('creates a MySQL database + user', () => {
    const script = buildDatabaseSetupScript(
      { name: 'forge', username: 'forge', password: 'secret' },
      { mysql: true },
    ).join('\n')
    expect(script).toContain('CREATE DATABASE IF NOT EXISTS')
    expect(script).toContain("CREATE USER IF NOT EXISTS 'forge'@'%' IDENTIFIED BY 'secret'")
    expect(script).toContain("CREATE USER IF NOT EXISTS 'forge'@'localhost' IDENTIFIED BY 'secret'")
    expect(script).toContain('GRANT ALL PRIVILEGES')
    // Connects as root via the unix socket (fresh root is socket/localhost-only).
    expect(script).toContain('mysql --socket=/var/lib/pantry/mysql/mysqld.sock -u root')
  })

  it('creates a MariaDB database via the mariadb socket', () => {
    const script = buildDatabaseSetupScript({ name: 'app', username: 'app', password: 'pw' }, { mariadb: true }).join(
      '\n',
    )
    expect(script).toContain('mysql --socket=/var/lib/pantry/mariadb/mariadbd.sock -u root')
    expect(script).toContain("CREATE USER IF NOT EXISTS 'app'@'%' IDENTIFIED BY 'pw'")
  })

  it('grants or revokes CREATEDB only when createDatabases is declared', () => {
    const granted = buildDatabaseSetupScript({ name: 'app', username: 'app', password: 'pw', createDatabases: true }, { postgres: true }).join('\n')
    expect(granted).toContain('ALTER ROLE "app" CREATEDB;')
    expect(granted.indexOf('CREATEDB;')).toBeGreaterThan(granted.indexOf('CREATE ROLE "app"'))
    expect(buildDatabaseSetupScript({ name: 'app', username: 'app', password: 'pw', createDatabases: false }, { postgres: true }).join('\n')).toContain('ALTER ROLE "app" NOCREATEDB;')
    expect(buildDatabaseSetupScript({ name: 'app', username: 'app', password: 'pw' }, { postgres: true }).join('\n')).not.toContain('CREATEDB')
  })

  it('creates a Postgres role + database with existence guards', () => {
    const script = buildDatabaseSetupScript({ name: 'app', username: 'app', password: 'pw' }, { postgres: true }).join(
      '\n',
    )
    // Role guarded by a DO block; identifiers double-quoted, password literal.
    expect(script).toContain("IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app')")
    expect(script).toContain('CREATE ROLE "app" LOGIN PASSWORD \'pw\'')
    // Database created idempotently via \gexec.
    expect(script).toContain('CREATE DATABASE "app" OWNER "app"')
    expect(script).toContain('\\gexec')
  })

  // The pantry postgres pg_hba trusts the local unix socket but demands md5
  // over TCP loopback (and the postgres superuser has no password) — admin
  // commands against the co-located engine must NOT pass -h 127.0.0.1.
  it('connects the Postgres setup over the local unix socket, not TCP', () => {
    const script = buildDatabaseSetupScript({ name: 'app', username: 'app', password: 'pw' }, { postgres: true }).join(
      '\n',
    )
    expect(script).toContain(`${PG_LOCAL_SUPERUSER_PREFIX} psql -p 5432 -U postgres -v ON_ERROR_STOP=1 <<'TS_CLOUD_PG_EOF' || exit 1`)
    expect(script).not.toContain('psql -h')
    expect(script).toContain('pg_isready -p 5432 -q')
    expect(script).not.toContain('pg_isready -h')
  })

  it('creates extra MySQL users with read-only + full grants', () => {
    const script = buildDatabaseSetupScript(
      {
        name: 'forge',
        username: 'forge',
        password: 'secret',
        users: [
          { username: 'reporter', password: 'ro', access: 'readonly' },
          { username: 'svc', password: 'sv', databases: ['forge', 'analytics'] },
        ],
      },
      { mysql: true },
    ).join('\n')
    // Read-only user gets SELECT only on the app database.
    expect(script).toContain("CREATE USER IF NOT EXISTS 'reporter'@'%' IDENTIFIED BY 'ro'")
    expect(script).toContain("GRANT SELECT ON `forge`.* TO 'reporter'@'%'")
    // Re-provision keeps the password in sync (Forge-style reset).
    expect(script).toContain("ALTER USER 'reporter'@'localhost' IDENTIFIED BY 'ro'")
    // Full user with multiple databases.
    expect(script).toContain("GRANT ALL PRIVILEGES ON `forge`.* TO 'svc'@'%'")
    expect(script).toContain("GRANT ALL PRIVILEGES ON `analytics`.* TO 'svc'@'%'")
  })

  it('creates extra Postgres users with read-only grants', () => {
    const script = buildDatabaseSetupScript(
      {
        name: 'app',
        username: 'app',
        password: 'pw',
        users: [{ username: 'reporter', password: 'ro', access: 'readonly' }],
      },
      { postgres: true },
    ).join('\n')
    expect(script).toContain('CREATE ROLE "reporter" LOGIN PASSWORD \'ro\'')
    expect(script).toContain('GRANT CONNECT ON DATABASE "app" TO "reporter"')
    expect(script).toContain('GRANT SELECT ON ALL TABLES IN SCHEMA public TO "reporter"')
    expect(script).toContain(
      'ALTER DEFAULT PRIVILEGES FOR ROLE "app" IN SCHEMA public GRANT SELECT ON TABLES TO "reporter"',
    )
    expect(script).toContain('\\connect "app"')
  })

  it('skips creation for a managed (remote-host) database', () => {
    const script = buildDatabaseSetupScript({ name: 'app', host: 'db.internal.example.com' }, { mysql: true })
    expect(script).toEqual([])
  })

  it('skips when no database name is set', () => {
    expect(buildDatabaseSetupScript(undefined, { mysql: true })).toEqual([])
  })
})

describe('isLocalDatabase', () => {
  it('treats unset/loopback hosts as local, anything else as external', () => {
    expect(isLocalDatabase(undefined)).toBe(true)
    expect(isLocalDatabase({ name: 'app' })).toBe(true)
    expect(isLocalDatabase({ name: 'app', host: '127.0.0.1' })).toBe(true)
    expect(isLocalDatabase({ name: 'app', host: 'localhost' })).toBe(true)
    expect(isLocalDatabase({ name: 'app', host: 'db.internal.example.com' })).toBe(false)
    expect(isLocalDatabase({ name: 'app', host: '10.0.0.5' })).toBe(false)
  })
})

describe('pgAdminCommand', () => {
  // Regression: the pantry postgres pg_hba grants `trust` on the local unix
  // socket but requires md5 over TCP loopback — and the postgres superuser has
  // no password — so `-h 127.0.0.1` admin commands failed on the box.
  it('uses the default local socket (no -h) for a co-located engine', () => {
    expect(pgAdminCommand({ name: 'app' })).toBe(`${PG_LOCAL_SUPERUSER_PREFIX} psql -p 5432 -U postgres`)
    expect(pgAdminCommand({ name: 'app', host: '127.0.0.1' })).toBe(`${PG_LOCAL_SUPERUSER_PREFIX} psql -p 5432 -U postgres`)
    expect(pgAdminCommand({ name: 'app', host: 'localhost' })).toBe(`${PG_LOCAL_SUPERUSER_PREFIX} psql -p 5432 -U postgres`)
    expect(pgAdminCommand(undefined)).toBe(`${PG_LOCAL_SUPERUSER_PREFIX} psql -p 5432 -U postgres`)
  })

  it('honors a custom local port', () => {
    expect(pgAdminCommand({ name: 'app', port: 5433 })).toBe(`${PG_LOCAL_SUPERUSER_PREFIX} psql -p 5433 -U postgres`)
  })

  it('supports pg_dump for dump commands', () => {
    expect(pgAdminCommand({ name: 'app' }, 'pg_dump')).toBe(`${PG_LOCAL_SUPERUSER_PREFIX} pg_dump -p 5432 -U postgres`)
  })

  // A distribution engine authenticates the socket by `peer`, so from root the
  // superuser connects only as the `postgres` OS user. Off root there is no
  // one to switch to, and the prefix must leave the command as it was.
  it('switches to the postgres OS user only when running as root', () => {
    const run = Bun.spawnSync(['bash', '-c', `printf '[%s]' ${PG_LOCAL_SUPERUSER_PREFIX} psql`])
    const out = run.stdout.toString()
    if (process.getuid?.() === 0)
      expect(out).toMatch(/^(\[runuser\]\[-u\]\[postgres\]\[--\])?\[psql\]$/)
    else
      expect(out).toBe('[psql]')
  })

  it('stops the setup at the first failed statement and fails the step', () => {
    const script = buildDatabaseSetupScript({ engine: 'postgres', name: 'app', username: 'app', password: 'pw', createDatabases: true }, {}).join('\n')
    expect(script).toContain("-v ON_ERROR_STOP=1 <<'TS_CLOUD_PG_EOF' || exit 1")
    expect(script).toContain('ALTER ROLE "app" CREATEDB;')
  })

  it('keeps TCP with credentials for an external host', () => {
    expect(pgAdminCommand({ name: 'app', host: 'db.example.com', username: 'admin', password: 's3cret' })).toBe(
      `PGPASSWORD='s3cret' psql -h db.example.com -p 5432 -U admin -w`,
    )
  })

  it('omits PGPASSWORD for an external host without a password (still never prompts)', () => {
    expect(pgAdminCommand({ name: 'app', host: 'db.example.com', username: 'admin' })).toBe(
      'psql -h db.example.com -p 5432 -U admin -w',
    )
  })

  it('escapes a single quote in the external password', () => {
    expect(pgAdminCommand({ name: 'app', host: 'db.example.com', password: "a'b" })).toBe(
      `PGPASSWORD='a'\\''b' psql -h db.example.com -p 5432 -U postgres -w`,
    )
  })
})

describe('buildManagedDbEnv', () => {
  it('wires DB_* for MySQL', () => {
    const env = buildManagedDbEnv({ engine: 'mysql', name: 'forge', username: 'forge', password: 'pw' })
    expect(env.DB_CONNECTION).toBe('mysql')
    expect(env.DB_PORT).toBe('3306')
    expect(env.DB_DATABASE).toBe('forge')
    expect(env.DB_USERNAME).toBe('forge')
  })

  it('uses pgsql + 5432 for Postgres', () => {
    const env = buildManagedDbEnv({ engine: 'postgres', name: 'app' })
    expect(env.DB_CONNECTION).toBe('pgsql')
    expect(env.DB_PORT).toBe('5432')
    expect(env.DB_HOST).toBe('127.0.0.1')
  })

  it('returns nothing without a database name', () => {
    expect(buildManagedDbEnv(undefined)).toEqual({})
  })
})
