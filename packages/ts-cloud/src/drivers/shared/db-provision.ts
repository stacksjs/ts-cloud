/**
 * Provision on-box managed services (Forge single-server model) via **pantry**:
 * the database engine, cache, and search are installed from the pantry registry
 * and run as boot-time systemd services, plus the application database + user
 * are created. When the app points at a managed/external database instead,
 * install nothing and just wire `.env` — see {@link buildManagedDbEnv}.
 *
 * pantry services listen on TCP localhost ports (mysql/mariadb 3306, postgres
 * 5432, redis 6379, memcached 11211, meilisearch 7700) and the engine clients
 * are on PATH via `pantry env`. Admin commands (db setup, dumps, restores)
 * connect over the engine's local unix socket — see {@link pgAdminCommand}.
 */
import type { ComputeServicesConfig, DatabaseConfig, DatabaseUserConfig, ResolvedMailService } from '@ts-cloud/core'
import type { PantrySpec } from './package-manager'
import type { TypesenseProvisionOptions } from './typesense-provision'
import { buildMailProvisionScript } from './mail-provision'
import { buildPantryInstallScript, buildPantryServiceScript, PANTRY_PACKAGES, PANTRY_PROJECT_DIR, pantryEnvActivation } from './package-manager'
import { buildVitessProvisionScript } from './vitess-provision'
import { buildTypesenseProvisionScript } from './typesense-provision'
import { buildZigSearchProvisionScript } from './zigsearch-provision'
import { buildGuardianProvisionScript } from './guardian-provision'

/**
 * Engines whose APP DATABASE is always administered off-box.
 *
 * SingleStore is a managed service (Helios) with no self-hosted package.
 * Vitess now has one (`services.vitess` provisions a single-box cluster),
 * but it still belongs here: even when this box runs the daemons, the app's
 * keyspace is created through vtctld, not by `CREATE DATABASE` over a local
 * mysqld socket. The tablet's mysqld exists, and writing to it directly
 * bypasses Vitess entirely.
 *
 * This matters because {@link isLocalDatabase} decides "on-box or not" from
 * the HOST, and host is optional. Declaring `engine: 'singlestore'` without
 * a host therefore read as local and fell through to the MySQL branch of
 * {@link buildDatabaseSetupScript}, which shells out to
 * `mysql --socket=/var/lib/pantry/mysql/mysqld.sock` — a socket that cannot
 * exist, because nothing installed MySQL. The provision step failed with a
 * missing-socket error that named MySQL, an engine the user never asked for.
 */
const ALWAYS_EXTERNAL_ENGINES = new Set(['singlestore', 'vitess'])

/**
 * True when the database is co-located with the box (the managed-services
 * engine): no host configured, or an explicit loopback host. Anything else is
 * an external/managed database reached over TCP.
 *
 * An always-external engine is never local regardless of host — pointing one
 * at 127.0.0.1 means a tunnel or a local proxy, not an engine this box
 * installed and can administer over a unix socket.
 */
export function isLocalDatabase(database: DatabaseConfig | undefined): boolean {
  if (database?.engine && ALWAYS_EXTERNAL_ENGINES.has(database.engine))
    return false
  return !database?.host || database.host === '127.0.0.1' || database.host === 'localhost'
}

/**
 * Runs what follows as the `postgres` OS user when the script runs as root on
 * a box that has one, and as the current user otherwise.
 *
 * A distribution PostgreSQL (Ubuntu's, Debian's) authenticates the local
 * socket by `peer`: the database role must match the OS user. Run from root,
 * `psql -U postgres` is refused there, and every admin command failed: an
 * attached tenant's role and database were never created or updated, its
 * `createDatabases` was never granted, and the deploy still printed "ready".
 * As the `postgres` OS user the same command passes `peer`, and on a Pantry
 * engine, whose socket is `trust`, it connects exactly as before.
 */
export const PG_LOCAL_SUPERUSER_PREFIX = '$( [ "$(id -u)" = 0 ] && id -u postgres >/dev/null 2>&1 && command -v runuser >/dev/null 2>&1 && echo runuser -u postgres -- )'

/**
 * Build the connection prefix for a postgres admin command (`psql`/`pg_dump`)
 * run on the box.
 *
 * Against the co-located engine, admin clients use the local socket as the
 * `postgres` superuser ({@link PG_LOCAL_SUPERUSER_PREFIX}): Pantry grants
 * `trust` there, a distribution engine `peer`, and password-enforced hosts
 * require SCRAM over TCP loopback, where the superuser has no password. So
 * omit `-h` entirely: the client uses its compiled-in default socket dir,
 * which matches the server's by construction. Against an external/managed
 * host, use TCP with the configured credentials (`PGPASSWORD` inline + `-w`,
 * so a missing password fails fast instead of prompting forever).
 */
export function pgAdminCommand(database: DatabaseConfig | undefined, tool: 'psql' | 'pg_dump' = 'psql'): string {
  const port = database?.port ?? 5432
  if (isLocalDatabase(database)) return `${PG_LOCAL_SUPERUSER_PREFIX} ${tool} -p ${port} -U postgres`
  const user = database?.username || 'postgres'
  const env = database?.password ? `PGPASSWORD='${database.password.replace(/'/g, `'\\''`)}' ` : ''
  return `${env}${tool} -h ${database!.host} -p ${port} -U ${user} -w`
}

type ServiceSpec = boolean | { version?: string } | undefined

function enabled(spec: ServiceSpec): boolean {
  return spec === true || (typeof spec === 'object' && spec != null)
}

/** Map a service flag set to the pantry package domains + service names to run. */
interface ServicePlan {
  packages: PantrySpec[]
  services: string[]
}

/**
 * The PostgreSQL and Redis releases a box installs when `managedServices` names
 * none. Unpinned, Pantry would hand each box the newest release it publishes,
 * so a box provisioned later could run a newer major than the ones before it.
 * These are the releases ts-cloud is tested against, with builds for both
 * linux architectures.
 */
export const DEFAULT_POSTGRES_VERSION = '19.0'
export const DEFAULT_REDIS_VERSION = '8.12.0'
export const DEFAULT_VALKEY_VERSION = '9.2.1'
export const DEFAULT_DRAGONFLY_VERSION = '2.1'

const EXACT_RELEASE = /^\d+\.\d+(?:\.\d+)?$/

function pinnedRelease(service: 'postgres' | 'redis' | 'valkey' | 'dragonfly', spec: ServiceSpec, fallback: string): string {
  const version = typeof spec === 'object' && spec ? spec.version : undefined
  if (version === undefined) return fallback
  if (typeof version !== 'string' || !EXACT_RELEASE.test(version))
    throw new Error(`managedServices.${service}.version must be an exact release such as ${fallback}, got ${JSON.stringify(version)}`)
  return version
}

/** The exact `postgresql.org` release a config installs. */
export function managedPostgresVersion(services: ComputeServicesConfig = {}): string {
  return pinnedRelease('postgres', services.postgres, DEFAULT_POSTGRES_VERSION)
}

/** The exact `redis.io` release a config installs. */
export function managedRedisVersion(services: ComputeServicesConfig = {}): string {
  return pinnedRelease('redis', services.redis, DEFAULT_REDIS_VERSION)
}

/** The exact `valkey.io` release a config installs. */
export function managedValkeyVersion(services: ComputeServicesConfig = {}): string {
  return pinnedRelease('valkey', services.valkey, DEFAULT_VALKEY_VERSION)
}

/** The exact `dragonflydb.io` release a config installs. */
export function managedDragonflyVersion(services: ComputeServicesConfig = {}): string {
  return pinnedRelease('dragonfly', services.dragonfly, DEFAULT_DRAGONFLY_VERSION)
}

/**
 * Stop before installing a PostgreSQL release of another major than the one a
 * box already runs. A new major's server cannot open the old major's data
 * directory: installing over it would leave the database down after the
 * deploy. The engine in use is asked first (`server_version_num`); with the
 * server stopped, the releases Pantry has installed stand in for it. A box
 * with nothing installed, or already on the wanted major, passes untouched.
 */
export function buildPostgresMajorGuardScript(version: string): string[] {
  const want = version.split('.')[0]
  const root = `${PANTRY_PROJECT_DIR}/pantry/postgresql.org`
  const explanation = [
    `[ts-cloud] PostgreSQL $TS_CLOUD_PG_HAVE_MAJOR runs on this box and managedServices.postgres.version asks for ${version} (major ${want}).`,
    'ts-cloud does not change a PostgreSQL major version in place: the new server cannot read the old data directory, so the database would not come back up.',
    `To keep deploying, pin managedServices.postgres.version to the installed $TS_CLOUD_PG_HAVE_MAJOR.x release. To upgrade, dump and restore:`,
    '  1. pg_dumpall -p 5432 -U postgres > /root/postgres-$TS_CLOUD_PG_HAVE_MAJOR.sql   (with the release still serving, or after stopping writes)',
    '  2. (cd /opt/pantry && pantry stop postgres), then move the old data directory aside',
    `  3. set managedServices.postgres.version to ${version} and deploy, which installs it and initialises an empty cluster`,
    '  4. psql -p 5432 -U postgres -f /root/postgres-$TS_CLOUD_PG_HAVE_MAJOR.sql, then remove the old directory once the data is verified',
  ]
  return [
    'TS_CLOUD_PG_HAVE_MAJOR=""',
    `if [ -d ${root} ]; then`,
    `  TS_CLOUD_PG_HAVE_NUM="$( (${pantryEnvActivation()}; psql -p 5432 -U postgres -tAc 'SHOW server_version_num') 2>/dev/null || true)"`,
    '  case "$TS_CLOUD_PG_HAVE_NUM" in',
    '    \'\'|*[!0-9]*)',
    // Not answering: the installed releases are the engine its data belongs to.
    // One that already includes the wanted major means the move was made.
    `      TS_CLOUD_PG_MAJORS="$(for d in ${root}/v*; do [ -d "$d" ] && basename "$d" | sed -n 's/^v\\([0-9][0-9]*\\)\\..*/\\1/p'; done | sort -u)"`,
    `      if [ -n "$TS_CLOUD_PG_MAJORS" ] && ! printf '%s\\n' "$TS_CLOUD_PG_MAJORS" | grep -Fx '${want}' >/dev/null; then TS_CLOUD_PG_HAVE_MAJOR="$(printf '%s\\n' "$TS_CLOUD_PG_MAJORS" | tail -n 1)"; fi ;;`,
    '    *) TS_CLOUD_PG_HAVE_MAJOR=$((TS_CLOUD_PG_HAVE_NUM / 10000)) ;;',
    '  esac',
    'fi',
    `if [ -n "$TS_CLOUD_PG_HAVE_MAJOR" ] && [ "$TS_CLOUD_PG_HAVE_MAJOR" != '${want}' ]; then`,
    ...explanation.map(line => `  echo "${line}" >&2`),
    '  exit 1',
    'fi',
  ]
}

function planServices(services: ComputeServicesConfig): ServicePlan {
  const packages: PantrySpec[] = []
  const names: string[] = []
  if (enabled(services.mysql)) {
    // Pin the version pantry actually source-builds + publishes for both arches.
    // The catalog's newest tags are "innovation" releases (9.x) with no source
    // tarball; 8.0.43 is the latest GA whose bundled-boost source builds cleanly.
    // (MariaDB is the default MySQL-compatible engine; mysql.com is opt-in.)
    packages.push(
      typeof services.mysql === 'object' && services.mysql.version
        ? `mysql.com@${services.mysql.version}`
        : 'mysql.com@8.0.43',
    )
    names.push('mysql')
  } else if (enabled(services.mariadb)) {
    packages.push(PANTRY_PACKAGES.mariadb)
    names.push('mariadb')
  }
  if (enabled(services.postgres)) {
    packages.push(`postgresql.org@${managedPostgresVersion(services)}`)
    names.push('postgres')
  }
  if (enabled(services.dragonfly)) {
    packages.push(`dragonflydb.io@${managedDragonflyVersion(services)}`)
    names.push('dragonfly')
  } else if (enabled(services.valkey)) {
    packages.push(`valkey.io@${managedValkeyVersion(services)}`)
    names.push('valkey')
  } else if (enabled(services.redis)) {
    packages.push(`redis.io@${managedRedisVersion(services)}`)
    names.push('redis')
  }
  if (enabled(services.memcached)) {
    packages.push('memcached.org')
    names.push('memcached')
  }
  if (enabled(services.meilisearch)) {
    packages.push('meilisearch.com')
    names.push('meilisearch')
  }
  return { packages, services: names }
}

/**
 * Every Pantry package the managed services install, with the version each
 * one is pinned to (if any): what the architecture preflight checks.
 */
export function managedServicePackages(services: ComputeServicesConfig = {}): PantrySpec[] {
  const typesense = services.typesense
  return [
    ...planServices(services).packages,
    ...(typesense && typeof typesense === 'object' ? [`typesense.org@${typesense.version ?? '30.2'}` as PantrySpec] : []),
  ]
}

/**
 * The client tools of each managed service that ts-cloud links onto the
 * system PATH: what an app's own commands (`db:backup`, `db:restore-test`)
 * and an operator's `sudo ./buddy db:restore` run.
 */
export const SERVICE_CLIENT_TOOLS: Readonly<Record<string, readonly string[]>> = {
  postgres: ['psql', 'pg_dump', 'pg_dumpall', 'pg_restore', 'pg_isready'],
  mysql: ['mysql', 'mysqldump'],
  mariadb: ['mariadb', 'mariadb-dump', 'mysql', 'mysqldump'],
  redis: ['redis-cli'],
  valkey: ['valkey-cli', 'redis-cli'],
}

/** The Pantry services `services` declares, by the name `pantry start` takes. */
export function managedServiceNames(services: ComputeServicesConfig = {}): string[] {
  return planServices(services).services
}

/**
 * Link each installed service's client tools into `/usr/local/bin`.
 *
 * Pantry puts them only in `<project>/pantry/.bin`, which is on PATH after
 * `pantry env`. The deploy evaluates that; the app's systemd units
 * (`/usr/local/bin:/usr/bin:/bin`) and `sudo` (`secure_path`) do not. So on a
 * box whose Postgres came from Pantry, the scheduled `db:backup` and
 * `db:restore-test` could not find `pg_dump` or `psql`, and neither could the
 * restore runbook's `sudo ./buddy db:restore`. Pantry's launchers resolve
 * their own symlinks, so a link runs the same binary.
 *
 * Only these tools are linked: `.bin` also holds general ones (`openssl`,
 * `tput`) that must not shadow the system's. A file already at the link's
 * place that is not a link into Pantry (a distribution package's, an
 * operator's) is left alone.
 */
export function buildServiceClientLinksScript(
  services: readonly string[],
  options: { binDir?: string, linkDir?: string } = {},
): string[] {
  const tools = [...new Set(services.flatMap(service => SERVICE_CLIENT_TOOLS[service] ?? []))]
  if (tools.length === 0) return []
  const binDir = options.binDir ?? `${PANTRY_PROJECT_DIR}/pantry/.bin`
  const linkDir = options.linkDir ?? '/usr/local/bin'
  return [
    `mkdir -p ${linkDir}`,
    `for ts_cloud_tool in ${tools.join(' ')}; do`
    + ` ts_cloud_src="${binDir}/$ts_cloud_tool"; ts_cloud_dst="${linkDir}/$ts_cloud_tool";`
    + ` [ -e "$ts_cloud_src" ] || continue;`
    + ` if [ -L "$ts_cloud_dst" ]; then case "$(readlink "$ts_cloud_dst")" in "${binDir}"/*) ;; *) continue ;; esac;`
    + ` elif [ -e "$ts_cloud_dst" ]; then continue; fi;`
    + ` ln -sfn "$ts_cloud_src" "$ts_cloud_dst";`
    + ' done',
  ]
}

/**
 * Build pantry install + enable/start commands for each requested on-box
 * service. Idempotent (pantry install/enable/start are no-ops when satisfied).
 * `options.bindPrivate` is accepted for fleet compatibility; pantry's services
 * already bind all interfaces behind the firewall.
 */
export function buildServicesProvisionScript(
  services: ComputeServicesConfig = {},
  options: { bindPrivate?: boolean, mail?: ResolvedMailService } & Pick<TypesenseProvisionOptions, 'volumeMounts' | 'unmountedVolume'> = {},
): string[] {
  const plan = planServices(services)
  // Vitess is appended rather than folded into `planServices` because it is
  // not a `pantry start <name>` service: its daemons need explicit systemd
  // units with an ordering graph, its own topology bootstrap, and a health
  // gate. See `./vitess-provision`.
  const vitess = buildVitessProvisionScript(services.vitess)
  // Mail is likewise not a `pantry start` service: it needs a generated TOML,
  // an environment file, a DKIM key that must survive re-provisioning, and a
  // unit whose capabilities depend on which ports it was given. It also comes
  // in already resolved, because `services.mail: true` means different things
  // in production and in a preview — see `resolveMailService`.
  const mail = options.mail ? buildMailProvisionScript(options.mail) : []
  const typesense = buildTypesenseProvisionScript(services.typesense, options)
  const zigSearch = buildZigSearchProvisionScript(services.zigSearch, options)
  const guardian = buildGuardianProvisionScript(services.guardian)
  if (plan.packages.length === 0) return [...vitess, ...mail, ...typesense, ...zigSearch, ...guardian]
  return [
    ...(enabled(services.postgres) ? buildPostgresMajorGuardScript(managedPostgresVersion(services)) : []),
    ...buildPantryInstallScript(plan.packages),
    ...buildPantryServiceScript(plan.services),
    ...buildServiceClientLinksScript(plan.services),
    ...vitess,
    ...mail,
    ...typesense,
    ...zigSearch,
    ...guardian,
  ]
}

/**
 * Build the commands that create the application database + user on the on-box
 * engine. Idempotent (uses IF NOT EXISTS / existence guards). Returns `[]` when
 * the database points at a managed host or lacks a name. The engine client is
 * put on PATH via `pantry env` and connects over TCP localhost.
 */
export function buildDatabaseSetupScript(
  database: DatabaseConfig | undefined,
  services: ComputeServicesConfig = {},
): string[] {
  if (database?.requireLocalPasswordAuth && (database.engine !== 'postgres' || !isLocalDatabase(database) || !database.name || !database.username || !database.password || database.users?.some(user => !user.password)))
    throw new Error('Password authentication requires a named local PostgreSQL database and nonempty login passwords')
  if (!database?.name) return []
  // A managed/external DB is created out-of-band; nothing to do on the box.
  if (!isLocalDatabase(database)) return []

  const name = database.name
  const user = database.username || name
  const pass = database.password || ''

  const usePostgres = enabled(services.postgres) || database.engine === 'postgres'
  const useMariadb = enabled(services.mariadb) || database.engine === 'mariadb'
  const useMysql = enabled(services.mysql) || database.engine === 'mysql'

  if (usePostgres && !useMysql && !useMariadb) {
    // Create role + database via a psql heredoc over the local unix socket
    // (pg_hba `trust`; password-enforced TCP rejects the passwordless superuser —
    // see pgAdminCommand). Identifiers are double-quoted (Postgres treats
    // single-quoted as string literals, which is a syntax error for a role/db
    // name); string literals (the password, existence-check comparisons) are
    // single-quoted. Idempotent: a DO block guards the role, and `\gexec`
    // conditionally creates the database (which can't run inside a DO block /
    // transaction). The heredoc is quoted so the shell leaves the SQL untouched.
    const pgIdent = (v: string): string => `"${v.replace(/"/g, '""')}"`
    const pgLit = (v: string): string => `'${v.replace(/'/g, "''")}'`
    // Idempotently ensure a login role exists with the given password.
    const pgEnsureRole = (u: string, p: string): string[] => [
      ...(database.requireLocalPasswordAuth ? ["SET password_encryption = 'scram-sha-256';"] : []),
      'DO $$ BEGIN',
      `  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = ${pgLit(u)}) THEN`,
      `    CREATE ROLE ${pgIdent(u)} LOGIN PASSWORD ${pgLit(p)};`,
      '  ELSE',
      `    ALTER ROLE ${pgIdent(u)} LOGIN PASSWORD ${pgLit(p)};`,
      '  END IF;',
      'END $$;',
    ]
    // Grant a role access to a database. `readonly` gets connect + SELECT on
    // existing and future tables; `all` gets full privileges on the database.
    const pgGrant = (u: DatabaseUserConfig): string[] => {
      const dbs = u.databases && u.databases.length > 0 ? u.databases : [name]
      const lines: string[] = []
      for (const db of dbs) {
        if (u.access === 'readonly') {
          lines.push(
            `GRANT CONNECT ON DATABASE ${pgIdent(db)} TO ${pgIdent(u.username)};`,
            // Per-database object grants must run connected to that database.
            `\\connect ${pgIdent(db)}`,
            `GRANT USAGE ON SCHEMA public TO ${pgIdent(u.username)};`,
            `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${pgIdent(u.username)};`,
            // Default privileges bind to the CREATING role — without FOR ROLE
            // they would only cover tables made by the superuser running this
            // script, leaving every table the app role creates (migrations)
            // invisible to the read-only user.
            `ALTER DEFAULT PRIVILEGES FOR ROLE ${pgIdent(user)} IN SCHEMA public GRANT SELECT ON TABLES TO ${pgIdent(u.username)};`,
            '\\connect postgres',
          )
        } else {
          lines.push(`GRANT ALL PRIVILEGES ON DATABASE ${pgIdent(db)} TO ${pgIdent(u.username)};`)
        }
      }
      return lines
    }
    const extraUsers = database.users || []
    const pgPort = database.port ?? 5432
    return [
      pantryEnvActivation(),
      // The engine service was just started; wait until it accepts connections
      // (first boot runs initdb, which takes a few seconds) before setup. Probe
      // over the local socket (no -h), same trust path as the setup itself.
      `for i in $(seq 1 30); do pg_isready -p ${pgPort} -q && break; sleep 2; done`,
      // A failed statement fails the step: the role, its password, its
      // CREATEDB and the database are what the app connects with, so a setup
      // that half ran must not report the database ready.
      `${pgAdminCommand(database)} -v ON_ERROR_STOP=1 <<'TS_CLOUD_PG_EOF' || exit 1`,
      ...pgEnsureRole(user, pass),
      // A restore test creates and drops its own scratch database.
      ...(database.createDatabases === undefined ? [] : [`ALTER ROLE ${pgIdent(user)} ${database.createDatabases ? 'CREATEDB' : 'NOCREATEDB'};`]),
      `SELECT 'CREATE DATABASE ${pgIdent(name)} OWNER ${pgIdent(user)}' ` +
        `WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = ${pgLit(name)})\\gexec`,
      // Additional users (read-only / extra logins) with their own grants.
      ...extraUsers.flatMap((u) => [...pgEnsureRole(u.username, u.password), ...pgGrant(u)]),
      'TS_CLOUD_PG_EOF',
      ...(database.requireLocalPasswordAuth ? [
        `TS_CLOUD_PG_HBA=$(${pgAdminCommand(database)} -Atc 'SHOW hba_file')`,
        'case "$TS_CLOUD_PG_HBA" in /*) ;; *) echo "Invalid PostgreSQL authentication path" >&2; exit 1 ;; esac',
        '[ -f "$TS_CLOUD_PG_HBA.before-ts-cloud-password-auth" ] || cp -p "$TS_CLOUD_PG_HBA" "$TS_CLOUD_PG_HBA.before-ts-cloud-password-auth"',
        'TS_CLOUD_PG_AUTH=$(mktemp "$TS_CLOUD_PG_HBA.ts-cloud.XXXXXXXX")',
        '{',
        "  printf '%s\\n' '# BEGIN ts-cloud password authentication' 'host all all 127.0.0.1/32 scram-sha-256' 'host all all ::1/128 scram-sha-256' 'host replication all 127.0.0.1/32 scram-sha-256' 'host replication all ::1/128 scram-sha-256' '# END ts-cloud password authentication'",
        "  sed '/^# BEGIN ts-cloud password authentication$/,/^# END ts-cloud password authentication$/d' \"$TS_CLOUD_PG_HBA\"",
        '} > "$TS_CLOUD_PG_AUTH"',
        'chown --reference="$TS_CLOUD_PG_HBA" "$TS_CLOUD_PG_AUTH"',
        'chmod --reference="$TS_CLOUD_PG_HBA" "$TS_CLOUD_PG_AUTH"',
        'mv -f "$TS_CLOUD_PG_AUTH" "$TS_CLOUD_PG_HBA"',
        `${pgAdminCommand(database)} -v ON_ERROR_STOP=1 -c 'SELECT pg_reload_conf()'`,
      ] : []),
      ...buildPostgresSettingsScript(database, services),
      ...pgConnectionCapacityWarning(database),
    ]
  }

  // MySQL / MariaDB share the same client + SQL. Connect as root via the UNIX
  // SOCKET — a freshly-initialized pantry engine grants passwordless root only
  // from localhost (socket); a TCP root@127.0.0.1 doesn't exist, so a TCP setup
  // would fail and the app user would never be created. The socket lives in the
  // engine's system-scope data dir. Create the app user for both `%` (TCP from
  // the app) and `localhost` (socket) so either connection path authenticates.
  const sock = useMariadb ? '/var/lib/pantry/mariadb/mariadbd.sock' : '/var/lib/pantry/mysql/mysqld.sock'
  const ident = (v: string): string => v.replace(/`/g, '``')
  const lit = (v: string): string => v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  // Create a user for both `%` (TCP) and `localhost` (socket), then grant the
  // given privilege list on each database. `ALTER USER` keeps the password in
  // sync on a re-provision (a Forge-style password reset).
  const mysqlUser = (
    u: DatabaseUserConfig | { username: string; password: string; databases?: string[]; access?: 'all' | 'readonly' },
  ): string[] => {
    const dbs = u.databases && u.databases.length > 0 ? u.databases : [name]
    const priv = u.access === 'readonly' ? 'SELECT' : 'ALL PRIVILEGES'
    const lines = [
      `CREATE USER IF NOT EXISTS '${lit(u.username)}'@'%' IDENTIFIED BY '${lit(u.password)}';`,
      `CREATE USER IF NOT EXISTS '${lit(u.username)}'@'localhost' IDENTIFIED BY '${lit(u.password)}';`,
      `ALTER USER '${lit(u.username)}'@'%' IDENTIFIED BY '${lit(u.password)}';`,
      `ALTER USER '${lit(u.username)}'@'localhost' IDENTIFIED BY '${lit(u.password)}';`,
    ]
    for (const db of dbs) {
      lines.push(
        `GRANT ${priv} ON \`${ident(db)}\`.* TO '${lit(u.username)}'@'%';`,
        `GRANT ${priv} ON \`${ident(db)}\`.* TO '${lit(u.username)}'@'localhost';`,
      )
    }
    return lines
  }
  const extraUsers = database.users || []
  return [
    pantryEnvActivation(),
    // Wait until the just-started engine accepts socket connections before setup.
    `for i in $(seq 1 30); do mysqladmin --socket=${sock} -u root ping 2>/dev/null | grep -q alive && break; sleep 2; done`,
    `mysql --socket=${sock} -u root <<'TS_CLOUD_SQL_EOF'`,
    `CREATE DATABASE IF NOT EXISTS \`${ident(name)}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
    ...mysqlUser({ username: user, password: pass }),
    // Additional users (read-only / extra logins) with their own grants.
    ...extraUsers.flatMap(mysqlUser),
    'FLUSH PRIVILEGES;',
    'TS_CLOUD_SQL_EOF',
  ]
}

/**
 * `.env` key/value pairs wiring a Laravel app at the (on-box or managed)
 * database. Merge into a site's `env` so `DB_*` is set without hand-copying
 * credentials. Returns `{}` when there's nothing to wire.
 */
const PG_SETTING_NAME = /^[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?$/

/** A setting's value as Postgres reads it from a string literal; milliseconds when a bare number. */
function pgSettingValue(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Invalid PostgreSQL setting value: ${value}`)
    return String(value)
  }
  return value
}

/**
 * Write the box engine's declared server parameters (`managedServices.postgres.settings`)
 * and reload. See {@link PostgresServiceConfig}: `idle_session_timeout` also
 * ends sessions already idle past it, and restart-only parameters are reported
 * as pending, never applied by restarting the engine under a running release.
 * Returns `[]` with nothing declared, or for a managed/external database.
 */
export function buildPostgresSettingsScript(
  database: DatabaseConfig | undefined,
  services: ComputeServicesConfig = {},
): string[] {
  const spec = services.postgres
  const settings = typeof spec === 'object' && spec ? spec.settings : undefined
  if (!settings || Object.keys(settings).length === 0) return []
  if (!isLocalDatabase(database))
    throw new Error('PostgreSQL server settings can only be declared for the box\'s own engine')
  const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`
  const lines: string[] = []
  for (const [name, raw] of Object.entries(settings)) {
    if (!PG_SETTING_NAME.test(name)) throw new Error(`Invalid PostgreSQL setting name: ${name}`)
    const value = pgSettingValue(raw)
    lines.push(`ALTER SYSTEM SET ${name} = ${lit(value)};`)
  }
  lines.push('\\o /dev/null', 'SELECT pg_reload_conf();', '\\o')
  const idle = settings.idle_session_timeout
  if (idle !== undefined && idle !== 0 && idle !== '0') {
    const interval = typeof idle === 'number' ? `${idle} milliseconds` : String(idle)
    lines.push(
      `SELECT '[ts-cloud] ended ' || count(*) || ' PostgreSQL session(s) idle longer than ' || ${lit(String(idle))}`,
      'FROM (SELECT pg_terminate_backend(pid) FROM pg_stat_activity',
      `      WHERE state = 'idle' AND backend_type = 'client backend' AND pid <> pg_backend_pid()`,
      `        AND now() - state_change > ${lit(interval)}::interval) ended`,
      'HAVING count(*) > 0;',
    )
  }
  return [
    `${pgAdminCommand(database)} -tA -v ON_ERROR_STOP=1 <<'TS_CLOUD_PG_SETTINGS_EOF'`,
    '\\set QUIET on',
    ...lines,
    'TS_CLOUD_PG_SETTINGS_EOF',
    // A new session reads the reloaded configuration; the one that sent the
    // reload may not have processed it yet.
    `${pgAdminCommand(database)} -tA <<'TS_CLOUD_PG_PENDING_EOF' || true`,
    '\\set QUIET on',
    `SELECT '[ts-cloud] PostgreSQL settings waiting for a restart: ' || string_agg(name, ', ')`,
    'FROM pg_settings WHERE pending_restart HAVING count(*) > 0;',
    'TS_CLOUD_PG_PENDING_EOF',
  ]
}

/**
 * Say so, before the migration, when the server is nearly out of connections.
 *
 * A shared box fills up quietly: every co-located app holds a pool, the pools
 * idle rather than close, and one day a deploy's migration cannot get a slot.
 * What it reports then is Postgres' own message — `remaining connection slots
 * are reserved for roles with the SUPERUSER attribute` — which reads like a
 * permissions problem in the app that happened to deploy last, names none of
 * the apps actually holding the connections, and sends you looking in the wrong
 * repository. One box ran 29 projects against `max_connections = 100`, and 55
 * of the 100 had been idle for over an hour.
 *
 * This runs before the migration and prints the breakdown while there is still
 * something to read. Deliberately a warning, not a gate: a deploy that would
 * have worked must not start failing because a neighbour is noisy, and the
 * threshold is about telling you where the wall is before you hit it.
 */
export function pgConnectionCapacityWarning(database: DatabaseConfig | undefined): string[] {
  return [
    `${pgAdminCommand(database)} -tA <<'TS_CLOUD_PG_CAP_EOF' || true`,
    `\\set QUIET on`,
    `SELECT CASE WHEN used::float / NULLIF(cap, 0) >= 0.8`,
    `  THEN '[ts-cloud] postgres is at ' || used || '/' || cap || ' connections on this server.'`,
    `       || ' Raise max_connections (ALTER SYSTEM SET max_connections = ...; then restart) or'`,
    `       || ' set idle_session_timeout so abandoned pools are reclaimed.'`,
    `  ELSE NULL END`,
    `FROM (SELECT (SELECT count(*) FROM pg_stat_activity) AS used,`,
    `             (SELECT setting::int FROM pg_settings WHERE name = 'max_connections') AS cap) c`,
    `WHERE CASE WHEN used::float / NULLIF(cap, 0) >= 0.8 THEN true ELSE false END;`,
    `SELECT '[ts-cloud]   ' || coalesce(datname, '(background)') || ': ' || count(*) || ' connection(s), oldest idle ' ||`,
    `       coalesce(round(extract(epoch from max(now() - state_change)) / 60)::text || 'm', 'n/a')`,
    `FROM pg_stat_activity`,
    `WHERE (SELECT count(*)::float / NULLIF((SELECT setting::int FROM pg_settings WHERE name = 'max_connections'), 0) FROM pg_stat_activity) >= 0.8`,
    `GROUP BY datname ORDER BY count(*) DESC;`,
    'TS_CLOUD_PG_CAP_EOF',
  ]
}

export function buildManagedDbEnv(database: DatabaseConfig | undefined): Record<string, string> {
  if (!database?.name) return {}
  // SingleStore and Vitess both speak the MySQL wire protocol, but each keeps
  // its own DB_CONNECTION so the app selects the right driver: they share
  // MySQL's DML and diverge in DDL (SingleStore has distributed tables and no
  // foreign keys; Vitess additionally has no AUTO_INCREMENT and needs a
  // VSchema). Collapsing either to 'mysql' would emit DDL the engine rejects.
  // Postgres → 'pgsql'; everything else → 'mysql'.
  const isSingleStore = database.engine === 'singlestore'
  const isVitess = database.engine === 'vitess'
  const connection = database.engine === 'postgres'
    ? 'pgsql'
    : isSingleStore
      ? 'singlestore'
      : isVitess
        ? 'vitess'
        : 'mysql'
  // Vitess is reached through vtgate on 15306. Defaulting it to 3306 would
  // connect to a vttablet's underlying mysqld instead — a working connection
  // that silently bypasses sharding, which is worse than a failed one.
  const port = database.port ?? (database.engine === 'postgres' ? 5432 : isVitess ? 15306 : 3306)
  const env: Record<string, string> = {
    DB_CONNECTION: connection,
    DB_HOST: database.host || '127.0.0.1',
    DB_PORT: String(port),
    DB_DATABASE: database.name,
  }
  if (database.username) env.DB_USERNAME = database.username
  if (database.password) env.DB_PASSWORD = database.password
  // Managed SingleStore (Helios) requires TLS, and a managed Vitess endpoint
  // is likewise reached across a network boundary; default TLS on for both
  // unless explicitly disabled via `database.ssl === false`.
  if ((isSingleStore || isVitess) && database.ssl !== false) env.DB_SSL = 'true'
  return env
}
