import { describe, expect, it } from 'bun:test'
import {
  buildPantryBootstrapScript,
  buildPantryInstallScript,
  buildPantryPlatformPreflightScript,
  buildPantryServiceScript,
  PANTRY_INSTALL_DIR,
  PANTRY_PACKAGES,
  PANTRY_PROJECT_DIR,
  pantryDomain,
  pantryEnvActivation,
} from '../../src/drivers/shared/package-manager'

describe('buildPantryBootstrapScript', () => {
  it('installs the pantry CLI headlessly in system service scope', () => {
    const script = buildPantryBootstrapScript().join('\n')
    expect(script).toContain('export PANTRY_SERVICE_SCOPE=system')
    expect(script).toContain(`export PANTRY_INSTALL_DIR=${PANTRY_INSTALL_DIR}`)
    // The pantry.dev pipe installer is dead (404s) — the CLI comes from its
    // GitHub release zip, platform-detected on the box.
    expect(script).toContain('https://github.com/pantry-pm/pantry/releases/')
    expect(script).toContain('pantry-${OS}-${ARCH}.zip')
    // Provisioning must upgrade old CLIs that do not know newer recipes.
    expect(script).not.toContain('command -v pantry >/dev/null 2>&1 ||')
    // curl + unzip are the only apt prerequisites.
    expect(script).toContain('apt-get install -y curl ca-certificates')
    expect(script).toContain('apt-get install -y unzip')
    expect(script).toContain(`mkdir -p ${PANTRY_PROJECT_DIR}`)
  })

  it('defaults to the latest release but can pin a version', () => {
    expect(buildPantryBootstrapScript().join('\n')).toContain('PANTRY_VERSION:-latest')
    const pinned = buildPantryBootstrapScript({ version: '0.9.39' }).join('\n')
    expect(pinned).toContain("export PANTRY_VERSION='0.9.39'")
  })
})

describe('buildPantryInstallScript', () => {
  it('resolves all packages in a single project-scoped pass', () => {
    const script = buildPantryInstallScript(['php.net', 'nginx.org', 'getcomposer.org'])
    expect(script).toHaveLength(1)
    expect(script[0]).toContain(`cd ${PANTRY_PROJECT_DIR} && pantry install 'php.net' 'nginx.org' 'getcomposer.org')`)
  })

  it('supports pinned versions and dedupes', () => {
    const script = buildPantryInstallScript(['php.net@8.3', 'php.net@8.3', 'redis.io']).join('\n')
    expect(script).toContain("'php.net@8.3'")
    expect(script).toContain("'redis.io'")
    // Deduped: php.net@8.3 appears once.
    expect(script.match(/php\.net@8\.3/g)?.length).toBe(1)
  })

  it('returns nothing for an empty list', () => {
    expect(buildPantryInstallScript([])).toEqual([])
  })
})

describe('buildPantryServiceScript', () => {
  it('starts then enables each service in the project', () => {
    expect(buildPantryServiceScript(['php-fpm', 'nginx'])).toEqual([
      `(cd ${PANTRY_PROJECT_DIR} && pantry start 'php-fpm')`,
      `(cd ${PANTRY_PROJECT_DIR} && pantry enable 'php-fpm')`,
      `(cd ${PANTRY_PROJECT_DIR} && pantry start 'nginx')`,
      `(cd ${PANTRY_PROJECT_DIR} && pantry enable 'nginx')`,
    ])
  })
})

describe('pantryEnvActivation', () => {
  it('activates the project env from the project dir', () => {
    expect(pantryEnvActivation()).toBe(`eval "$(cd ${PANTRY_PROJECT_DIR} && pantry env 2>/dev/null)" || true`)
  })
})

describe('pantryDomain', () => {
  it('maps logical keys to package domains', () => {
    expect(pantryDomain('php')).toBe('php.net')
    expect(pantryDomain('redis')).toBe('redis.io')
    expect(PANTRY_PACKAGES.meilisearch).toBe('meilisearch.com')
  })

  it('passes an explicit domain through unchanged', () => {
    expect(pantryDomain('nginx.org')).toBe('nginx.org')
  })
})

describe('buildPantryPlatformPreflightScript', () => {
  const python = Bun.which('python3')
  const complete = { tarball: 't', sha256: 'abc', size: 10 }
  const metadata: Record<string, unknown> = {
    'typesense.org': { versions: { '30.2': { platforms: { 'linux-arm64': complete, 'linux-x86-64': complete } } } },
    'postgresql.org': { versions: { '18.7': { platforms: { 'linux-arm64': complete } }, '19.0': { platforms: { 'darwin-arm64': complete } } } },
    'onlyx86.org': { versions: { '1.0': { platforms: { 'linux-x86-64': complete, 'linux-arm64': { tarball: 't', sha256: '', size: 0 } } } } },
  }

  async function run(specs: string[], arch: string): Promise<{ status: number | null, stderr: string }> {
    const server = Bun.serve({
      port: 0,
      fetch: (request) => {
        const domain = new URL(request.url).pathname.split('/')[2]!
        return metadata[domain] ? Response.json(metadata[domain]) : new Response('missing', { status: 404 })
      },
    })
    try {
      const script = buildPantryPlatformPreflightScript(specs).join('\n')
        .replace('https://registry.pantry.dev', `http://127.0.0.1:${server.port}`)
        .replace('"$(uname -m)"', arch)
      // Async: a synchronous spawn would block the server answering it.
      const child = Bun.spawn(['bash', '-c', script], { stderr: 'pipe' })
      const [status, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
      return { status, stderr }
    }
    finally { server.stop(true) }
  }

  it('passes when every package has a complete build for the host architecture', async () => {
    if (!python) return
    expect((await run(['typesense.org@30.2', 'postgresql.org'], 'aarch64')).status).toBe(0)
  })

  it('stops with the package and architecture when a build is missing or a placeholder', async () => {
    if (!python) return
    const result = await run(['typesense.org@30.2', 'onlyx86.org@1.0'], 'aarch64')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Pantry publishes no linux-arm64 build of: onlyx86.org@1.0')
    expect((await run(['onlyx86.org@1.0'], 'x86_64')).status).toBe(0)
  })

  it('leaves an unreachable package to the install instead of failing the preflight', async () => {
    if (!python) return
    const result = await run(['unknown.org'], 'aarch64')
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('could not read Pantry metadata for unknown.org')
  })

  it('rejects malformed specs and emits nothing for none', () => {
    expect(buildPantryPlatformPreflightScript([])).toEqual([])
    expect(() => buildPantryPlatformPreflightScript(['bad spec;rm' as any])).toThrow()
  })
})
