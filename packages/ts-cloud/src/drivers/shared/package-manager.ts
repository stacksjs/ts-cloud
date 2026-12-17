/**
 * Pantry-based package manager for provisioned servers.
 *
 * Every server dependency ts-cloud installs — PHP, nginx, Composer, the
 * databases/caches/search engines, and the language runtimes — comes from the
 * pantry registry (`registry.pantry.dev`, Hetzner-backed object storage) via
 * the `pantry` CLI instead of apt/ppa/curl installers. Long-running services
 * are managed by pantry's own systemd integration, which runs in **system
 * scope** when provisioning as root (units under `/etc/systemd/system`, started
 * at boot) — see `PANTRY_SERVICE_SCOPE` in pantry's service controller.
 *
 * This module is the single chokepoint for "install package X" / "run service
 * Y" so the Hetzner and AWS bootstrap paths share one implementation. It only
 * emits shell command lines (the convention used across `drivers/shared`); the
 * caller splices them into the Ubuntu cloud-init / SSM bootstrap.
 */

/**
 * Pantry package domains for the dependencies ts-cloud provisions. Domains
 * (not aliases) are used because aliases aren't guaranteed in every released
 * pantry binary. The recipes live in pantry's `src/packages/*` (e.g. `php.net`
 * is a source build carrying the full Laravel extension matrix).
 */
export const PANTRY_PACKAGES = {
  php: 'php.net',
  nginx: 'nginx.org',
  composer: 'getcomposer.org',
  mysql: 'mysql.com',
  // The registry package that ships the mariadbd server + client for linux
  // (`mariadb.org` has no linux build).
  mariadb: 'mariadb.com/server',
  postgres: 'postgresql.org',
  // Vitess ships every daemon (vtgate, vttablet, vtctld, vtorc, vtcombo) in
  // one package; etcd backs its topology store.
  vitess: 'vitess.io',
  etcd: 'etcd.io',
  redis: 'redis.io',
  valkey: 'valkey.io',
  dragonfly: 'dragonflydb.io',
  memcached: 'memcached.org',
  meilisearch: 'meilisearch.com',
  typesense: 'typesense.org',
  // On-disk full-text & vector search engine, one static Zig binary.
  zigSearch: 'github.com/zig-utils/zig-search',
  caddy: 'caddyserver.com',
  awsCli: 'aws.amazon.com/cli',
  // The mail server (SMTP/IMAP/POP3 + webmail), one static Zig binary. Hosted
  // as a GitHub-source package rather than a domain because that is where its
  // releases are; pantry resolves `github.com/<org>/<repo>` the same way.
  mail: 'github.com/mail-os/mail',
  git: 'git-scm.com',
  certbot: 'certbot.eff.org',
  bun: 'bun.sh',
  node: 'nodejs.org',
  deno: 'deno.land',
} as const

/** Logical package key (`'php'`, `'nginx'`, …). */
export type PantryPackageKey = keyof typeof PANTRY_PACKAGES

/** A fully-qualified pantry package domain (`'php.net'`, `'nginx.org'`, …). */
export type PantryPackageDomain = (typeof PANTRY_PACKAGES)[PantryPackageKey]

/** A package to install: a known domain, optionally pinned with `@<version>`. */
export type PantrySpec = PantryPackageDomain | `${PantryPackageDomain}@${string}`

/** Where the `pantry` binary itself is installed (on PATH for all later steps). */
export const PANTRY_INSTALL_DIR = '/usr/local/bin'

/**
 * Server-side pantry project root. `pantry install` is project-scoped — it
 * writes packages under `<root>/pantry/` and exposes their binaries via
 * `<root>/pantry/.bin`. Provisioning installs everything into this one fixed
 * project so the env (and thus PATH) is stable across deploy/systemd steps.
 */
export const PANTRY_PROJECT_DIR = '/opt/pantry'

/** Single-quote a value for safe embedding in the generated shell. */
function sh(value: string): string {
  return `'${value.split("'").join("'\\''")}'`
}

export interface PantryBootstrapOptions {
  /** Pin the pantry CLI version (e.g. `'0.9.39'`). @default latest release */
  version?: string
  /** Where to put the CLI. @default {@link PANTRY_INSTALL_DIR} */
  installDir?: string
}

/**
 * Bootstrap or upgrade the `pantry` CLI on a server. Installs to
 * {@link PANTRY_INSTALL_DIR} and selects system-scope
 * service management so `pantry enable/start` provisions boot-time systemd
 * units rather than the per-user units that can't run headlessly.
 */
export function buildPantryBootstrapScript(options: PantryBootstrapOptions = {}): string[] {
  const installDir = options.installDir ?? PANTRY_INSTALL_DIR
  const versionLine = options.version
    ? `export PANTRY_VERSION=${sh(options.version)}`
    : 'export PANTRY_VERSION="${PANTRY_VERSION:-latest}"'
  return [
    'export DEBIAN_FRONTEND=noninteractive',
    // Manage services as system (boot-time) systemd units, not `--user` units.
    'export PANTRY_SERVICE_SCOPE=system',
    `export PANTRY_INSTALL_DIR=${installDir}`,
    versionLine,
    // The installer needs curl + unzip; everything else comes from pantry.
    'command -v curl >/dev/null 2>&1 || (apt-get update -y && apt-get install -y curl ca-certificates)',
    'command -v unzip >/dev/null 2>&1 || (apt-get update -y && apt-get install -y unzip)',
    // Install the pantry CLI from its GitHub release. The old
    // `curl -fsSL https://pantry.dev | bash` installer is DEAD — pantry.dev now
    // 404s (and pantry.sh is just a landing page), and under `set -e` that 404
    // aborted the ENTIRE bootstrap before bun/postgres/rpx were ever set up, so
    // the deploy failed with "bun runtime did not appear". Platform-detect and
    // fetch the matching release zip, mirroring the framework's ./bootstrap.
    `OS=$(uname -s | tr '[:upper:]' '[:lower:]'); ARCH=$(uname -m); ` +
      `case "$ARCH" in x86_64|amd64) ARCH=x64 ;; arm64|aarch64) ARCH=arm64 ;; esac; ` +
      `ZIP="pantry-\${OS}-\${ARCH}.zip"; ` +
      `if [ "\${PANTRY_VERSION:-latest}" = latest ]; then REL='latest/download'; else REL="download/v\${PANTRY_VERSION}"; fi; ` +
      `TMP=$(mktemp -d); ` +
      `curl -fsSL -o "\${TMP}/\${ZIP}" "https://github.com/pantry-pm/pantry/releases/\${REL}/\${ZIP}"; ` +
      `mkdir -p ${installDir}; unzip -o "\${TMP}/\${ZIP}" -d ${installDir}; ` +
      `chmod +x ${installDir}/pantry; rm -rf "\${TMP}"`,
    // The pantry CLI lives in PANTRY_INSTALL_DIR; put it on PATH for later steps.
    `export PATH="${installDir}:$PATH"`,
    `mkdir -p ${PANTRY_PROJECT_DIR}`,
  ]
}

/**
 * Shell snippet that puts the project's pantry-installed binaries (php,
 * composer, …) on PATH for a deploy step. `pantry env` is project-scoped, so it
 * is evaluated from {@link PANTRY_PROJECT_DIR}. Returns a single line to
 * `eval`/source before invoking those binaries.
 */
export function pantryEnvActivation(): string {
  return `eval "$(cd ${PANTRY_PROJECT_DIR} && pantry env 2>/dev/null)" || true`
}

/**
 * Install one or more pantry packages in a single resolve pass. Accepts known
 * domains (optionally `domain@version`). Returns `[]` for an empty list.
 */
export function buildPantryInstallScript(specs: readonly PantrySpec[]): string[] {
  if (specs.length === 0) return []
  const unique = [...new Set(specs)]
  // Package files are public executables, also used by unprivileged services.
  // Reconcile only their known ancestor directories, never credential trees.
  const ancestors = new Set([PANTRY_PROJECT_DIR, `${PANTRY_PROJECT_DIR}/pantry`])
  for (const spec of unique) {
    let path = `${PANTRY_PROJECT_DIR}/pantry`
    for (const segment of spec.split('@')[0].split('/')) {
      if (!/^[a-zA-Z0-9._-]+$/.test(segment)) throw new Error('Invalid pantry package domain')
      path += `/${segment}`
      ancestors.add(path)
    }
  }
  const directories = [...ancestors].map(sh).join(' ')
  // `pantry install` is project-scoped; install into the fixed project root.
  return [`(umask 022; mkdir -p ${directories} && chmod 0755 ${directories} && cd ${PANTRY_PROJECT_DIR} && pantry install ${unique.map(sh).join(' ')})`]
}

/** The Pantry binary registry `pantry install` resolves packages from. */
export const PANTRY_REGISTRY_URL = 'https://registry.pantry.dev'

/**
 * Before anything is installed, check that Pantry publishes a build of every
 * package for this host's architecture (`linux-arm64` on Graviton or a Pi,
 * `linux-x86-64` otherwise): a complete artifact of the pinned version, or,
 * unpinned, of some stable version. A missing one stops the bootstrap at the
 * start, naming the package and architecture, instead of half way through
 * when that package's `pantry install` fails after the others are set up.
 *
 * Best effort on anything else: a host without python3, or a registry that
 * cannot be reached, skips the check with a notice and the install decides.
 */
export function buildPantryPlatformPreflightScript(specs: readonly string[]): string[] {
  const unique = [...new Set(specs)]
  if (unique.length === 0) return []
  for (const spec of unique) {
    if (!/^[a-zA-Z0-9._/-]+(?:@[a-zA-Z0-9._+-]+)?$/.test(spec)) throw new Error(`Invalid pantry package spec: ${spec}`)
  }
  const check = [
    'import json, sys, urllib.request',
    'platform, registry = sys.argv[1], sys.argv[2]',
    'missing = []',
    'for spec in sys.argv[3:]:',
    '    domain, _, version = spec.partition("@")',
    '    try:',
    '        with urllib.request.urlopen(f"{registry}/binaries/{domain}/metadata.json", timeout=20) as answer:',
    '            versions = json.load(answer).get("versions", {})',
    '    except Exception as error:',
    '        print(f"ts-cloud: could not read Pantry metadata for {domain} ({error}); the install will decide", file=sys.stderr)',
    '        continue',
    '    def complete(info):',
    '        record = (info or {}).get("platforms", {}).get(platform) or {}',
    '        return bool(record.get("sha256")) and (record.get("size") or 1) > 0',
    '    if version:',
    '        ok = complete(versions.get(version))',
    '    else:',
    '        ok = any(complete(info) for name, info in versions.items() if not any(c.isalpha() for c in name.split("-")[0]))',
    '    if not ok:',
    '        missing.append(spec)',
    'if missing:',
    '    print(f"ts-cloud: Pantry publishes no {platform} build of: {chr(44).join(missing)}. Pin a version that has one, pick an instance type of the other architecture, or publish the build to Pantry first.", file=sys.stderr)',
    '    sys.exit(1)',
  ].join('\n')
  return [
    'case "$(uname -m)" in aarch64|arm64) TS_CLOUD_PANTRY_PLATFORM=linux-arm64 ;; *) TS_CLOUD_PANTRY_PLATFORM=linux-x86-64 ;; esac',
    'if command -v python3 >/dev/null 2>&1; then',
    `  python3 -c ${sh(check)} "$TS_CLOUD_PANTRY_PLATFORM" ${sh(PANTRY_REGISTRY_URL)} ${unique.map(sh).join(' ')} || exit 1`,
    'else',
    '  echo "ts-cloud: python3 not found; skipping the Pantry architecture preflight" >&2',
    'fi',
  ]
}

/**
 * Enable (start on boot) and start pantry-managed services now. Service names
 * are pantry's own (`'php-fpm'`, `'nginx'`, `'mysql'`, `'redis'`, …), not the
 * package domains.
 */
export function buildPantryServiceScript(services: readonly string[]): string[] {
  // Start before enable: `pantry start` writes the systemd unit (then runs it),
  // and `pantry enable` (boot persistence) needs that unit to already exist.
  return [...new Set(services)].flatMap((name) => [
    `(cd ${PANTRY_PROJECT_DIR} && pantry start ${sh(name)})`,
    `(cd ${PANTRY_PROJECT_DIR} && pantry enable ${sh(name)})`,
  ])
}

/** Resolve a logical key (or an explicit domain) to its package domain. */
export function pantryDomain(pkg: PantryPackageKey | PantryPackageDomain): PantryPackageDomain {
  return (PANTRY_PACKAGES as Record<string, PantryPackageDomain>)[pkg] ?? (pkg as PantryPackageDomain)
}

/**
 * Shell function `ts_cloud_pantry_real <path>`: print the real, versioned
 * binary behind an entry of pantry's `.bin` directory.
 *
 * A `.bin` entry used to be a symlink into the package tree
 * (`.bin/mysqld -> ../mysql.com/v8.0.43/bin/mysqld`), so `readlink -f` gave the
 * package root. Pantry now writes a small launcher script there instead, whose
 * last line is `exec "$d/../mysql.com/v8.0.43/bin/mysqld" "$@"`. `readlink -f`
 * on that returns the launcher itself, and anything deriving a package root
 * from it lands on `/opt/pantry/pantry`.
 *
 * Handles both: follows symlinks, and when the result is a launcher script
 * reads the target out of its `exec` line. POSIX sh; prints the input's
 * resolved path unchanged when it is neither.
 */
export const PANTRY_REAL_BIN_FUNCTION: string[] = [
  'ts_cloud_pantry_real() {',
  '  ts_cloud_pr="$(readlink -f "$1" 2>/dev/null || true)"',
  '  if [ -f "$ts_cloud_pr" ] && [ "$(head -c 2 "$ts_cloud_pr" 2>/dev/null)" = "#!" ]; then',
  String.raw`    ts_cloud_pr_target="$(sed -n 's|^exec "\$d/\(.*\)" "\$@"$|\1|p' "$ts_cloud_pr" | tail -n 1)"`,
  '    if [ -n "$ts_cloud_pr_target" ]; then ts_cloud_pr="$(readlink -f "$(dirname "$ts_cloud_pr")/$ts_cloud_pr_target" 2>/dev/null || true)"; fi',
  '  fi',
  String.raw`  printf '%s\n' "$ts_cloud_pr"`,
  '}',
]
