import { afterEach, describe, expect, it, mock } from 'bun:test'
import type { CloudConfig, CloudDriver, SiteConfig } from '@ts-cloud/core'
import { deriveManagementDashboardPort } from '@ts-cloud/core'
import {
  buildManagementDashboardServiceReconciliationScript,
  deployAllComputeSites,
  deploySiteRelease,
  reloadRpxGateway,
  renewRpxCertificates,
} from '../../src/drivers/shared/compute-deploy'
import { buildAttachedHostCleanupDeployScript } from '../../src/drivers/shared/host-cleanup'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const config: CloudConfig = {
  project: { name: 'App', slug: 'my-app', region: 'us-east-1' },
  environments: { production: { type: 'production' } },
  sites: {
    web: {
      domain: 'my-app.example.com',
      port: 3000,
      root: '.output',
      start: 'bun run server.ts',
      env: { NODE_ENV: 'production' },
    },
  },
}

function createMockDriver(overrides: Partial<CloudDriver> = {}): CloudDriver {
  return {
    name: 'aws',
    usesCloudFormation: true,
    getComputeOutputs: mock(async () => ({
      deployBucketName: 'my-app-production-deploy',
      appPublicIp: '203.0.113.1',
    })),
    uploadRelease: mock(async () => ({ artifactRef: 's3://my-app-production-deploy/releases/web/abc.tar.gz' })),
    // Role-aware like a real single-box driver: only the app role resolves —
    // there is no dedicated lb box for the gateway-reload fleet probe to find.
    findComputeTargets: mock(async (options?: { role?: string }) => {
      if (options?.role && options.role !== 'app') return []
      return [
        {
          id: 'i-abc123',
          publicIp: '203.0.113.1',
          status: 'running',
        },
      ]
    }),
    runRemoteDeploy: mock(async () => ({
      success: true,
      instanceCount: 1,
      perInstance: [{ instanceId: 'i-abc123', status: 'Success' }],
    })),
    ...overrides,
  } as CloudDriver
}

describe('deploySiteRelease', () => {
  it('passes the configured retention to app and static releases', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'site-retention-'))
    const tarball = join(directory, 'release.tar.gz')
    writeFileSync(tarball, 'fixture release')
    try {
      const sites: SiteConfig[] = [
        { ...config.sites!.web, keepReleases: 7 },
        { root: 'dist', deploy: 'server', keepReleases: 7 },
      ]
      for (const site of sites) {
        const driver = createMockDriver()
        const result = await deploySiteRelease(driver, {
          config, environment: 'production', siteName: 'web', site,
          slug: 'my-app', sha: 'abc123', runtime: 'bun', localTarballPath: tarball,
        })
        expect(result.success).toBe(true)
        const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
        expect(commands).toContain('tail -n +8 | while read -r TS_CLOUD_OLD')
      }
    }
    finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('ships the managed Typesense connection to local and fleet application releases', async () => {
    const key = 'fixture-managed-typesense-administrator-key-012345'
    const directory = mkdtempSync(join(tmpdir(), 'typesense-release-'))
    const tarball = join(directory, 'release.tar.gz')
    writeFileSync(tarball, 'fixture release')
    try {
      for (const servicesPrivateIp of [undefined, '10.0.0.4']) {
        const driver = createMockDriver({ getComputeOutputs: mock(async () => ({ deployBucketName: 'fixture-bucket', servicesPrivateIp })) })
        const application: CloudConfig = { ...config, infrastructure: { compute: { managedServices: { typesense: { apiKey: key, port: 8208 } } } } }
        const result = await deploySiteRelease(driver, {
          config: application, environment: 'production', siteName: 'web', site: application.sites!.web,
          slug: 'my-app', sha: 'abc123', runtime: 'bun', localTarballPath: tarball,
        })
        expect(result.success).toBe(true)
        const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
        expect(commands).toContain(`TYPESENSE_HOST="${servicesPrivateIp || '127.0.0.1'}"`)
        expect(commands).toContain('TYPESENSE_PORT="8208"')
        expect(commands).toContain(`TYPESENSE_API_KEY="${key}"`)
      }
    }
    finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('uploads artifact and runs remote deploy script on targets', async () => {
    const driver = createMockDriver()
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    const result = await deploySiteRelease(driver, {
      config,
      environment: 'production',
      siteName: 'web',
      site: config.sites!.web,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    expect(result.success).toBe(true)
    expect(result.instanceCount).toBe(1)
    expect(driver.uploadRelease).toHaveBeenCalled()
    expect(driver.runRemoteDeploy).toHaveBeenCalled()

    const deployCall = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0]
    const deployScript = deployCall.commands.join('\n')
    expect(deployScript).toContain('APP_ENV="production"')
    expect(deployScript).toContain('NODE_ENV="production"')
    expect(deployCall.tags).toEqual({
      Project: 'my-app',
      Environment: 'production',
      Role: 'app',
    })
    expect(deployCall.commands.join('\n')).toContain(
      'aws s3 cp "s3://my-app-production-deploy/releases/web/abc123.tar.gz"',
    )
    expect(deployCall.commands.join('\n')).toContain('systemctl restart my-app-web@${TS_CLOUD_RELEASE_ID}.service')
    expect(deployCall.commands.join('\n')).toContain('/var/www/my-app-web/.ts-cloud/deploy-history.log')
    expect(deployCall.commands.join('\n')).toContain('ts_cloud_record_deploy')
  })

  it('uses local artifact fetch for hetzner driver', async () => {
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      getComputeOutputs: mock(async () => ({
        deployStoragePath: '/var/ts-cloud/staging',
      })),
      uploadRelease: mock(async () => ({ artifactRef: '/var/ts-cloud/staging/web-abc.tar.gz' })),
    })

    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    await deploySiteRelease(driver, {
      config,
      environment: 'production',
      siteName: 'web',
      site: config.sites!.web,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    const deployCall = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0]
    expect(deployCall.commands.join('\n')).toContain(
      'mv "/var/ts-cloud/staging/web-abc.tar.gz" /tmp/my-app-web-abc123-release.tar.gz',
    )
    expect(deployCall.commands.join('\n')).toContain('[ts-cloud] host cleanup (disk before)')
    expect(deployCall.commands.join('\n')).not.toContain('aws s3 cp')
  })

  it('serves a static site (e.g. the UI) behind nginx + htpasswd', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    const uiConfig: CloudConfig = {
      project: { name: 'App', slug: 'my-app', region: 'us-east-1' },
      environments: { production: { type: 'production' } },
      infrastructure: { compute: { webServer: 'nginx' } },
      sites: {
        dashboard: {
          root: 'packages/ui/dist',
          deploy: 'server',
          type: 'static',
          domain: 'dashboard.my-app.example.com',
          auth: { username: 'admin', password: 's3cret' },
        },
      },
    }

    await deploySiteRelease(driver, {
      config: uiConfig,
      environment: 'production',
      siteName: 'dashboard',
      site: uiConfig.sites!.dashboard,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
    expect(commands).toContain('/etc/nginx/sites-available/dashboard')
    expect(commands).toContain('auth_basic_user_file /etc/nginx/.htpasswd-dashboard;')
    expect(commands).toContain("openssl passwd -apr1 's3cret'")
    expect(commands).toContain('--nginx')
  })

  it('returns failure when no compute targets exist', async () => {
    const driver = createMockDriver({
      findComputeTargets: mock(async () => []),
    })

    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    const result = await deploySiteRelease(driver, {
      config,
      environment: 'production',
      siteName: 'web',
      site: config.sites!.web,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    expect(result.success).toBe(false)
    expect(result.error).toContain('no EC2 instances tagged')
  })

  it('wires DB/Redis/Meilisearch env at the services box private IP for bun fleet deploys', async () => {
    // Regression: only PHP deploys got the fleet services env — a bun app on a
    // fleet (whose app boxes run no local services) was left looking for its
    // database on localhost.
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      getComputeOutputs: mock(async () => ({
        deployStoragePath: '/var/ts-cloud/staging',
        servicesPrivateIp: '10.0.0.99',
      })),
    })
    const fleetConfig: CloudConfig = {
      ...config,
      infrastructure: {
        appDatabase: { engine: 'mysql', name: 'appdb', username: 'app', password: 's3cret' },
      },
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    const result = await deploySiteRelease(driver, {
      config: fleetConfig,
      environment: 'production',
      siteName: 'web',
      site: fleetConfig.sites!.web,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    expect(result.success).toBe(true)
    const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
    expect(commands).toContain('REDIS_HOST="10.0.0.99"')
    expect(commands).toContain('MEILISEARCH_HOST="http://10.0.0.99:7700"')
    expect(commands).toContain('DB_CONNECTION="mysql"')
    expect(commands).toContain('DB_HOST="10.0.0.99"')
    expect(commands).toContain('DB_DATABASE="appdb"')
    expect(commands).toContain('DB_PASSWORD="s3cret"')
  })

  it('lets an explicit site.env value override the auto-wired services env', async () => {
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      getComputeOutputs: mock(async () => ({
        deployStoragePath: '/var/ts-cloud/staging',
        servicesPrivateIp: '10.0.0.99',
      })),
    })
    const overrideConfig: CloudConfig = {
      ...config,
      sites: {
        web: { ...config.sites!.web, env: { REDIS_HOST: 'cache.internal' } },
      },
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    await deploySiteRelease(driver, {
      config: overrideConfig,
      environment: 'production',
      siteName: 'web',
      site: overrideConfig.sites!.web,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
    expect(commands).toContain('REDIS_HOST="cache.internal"')
    expect(commands).not.toContain('REDIS_HOST="10.0.0.99"')
  })

  it('binds rpx-fronted app services to loopback unless explicitly overridden', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const rpxConfig: CloudConfig = {
      ...config,
      infrastructure: { compute: { webServer: 'rpx', proxy: { engine: 'rpx' } } },
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    await deploySiteRelease(driver, {
      config: rpxConfig,
      environment: 'production',
      siteName: 'web',
      site: rpxConfig.sites!.web,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
    expect(commands).toContain('HOST="127.0.0.1"')
  })

  it('wires the managed/on-box database env for bun apps when there is no services box', async () => {
    const driver = createMockDriver()
    const dbConfig: CloudConfig = {
      ...config,
      infrastructure: {
        appDatabase: { engine: 'postgres', name: 'appdb' },
      },
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    await deploySiteRelease(driver, {
      config: dbConfig,
      environment: 'production',
      siteName: 'web',
      site: dbConfig.sites!.web,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
    expect(commands).toContain('DB_CONNECTION="pgsql"')
    expect(commands).toContain('DB_HOST="127.0.0.1"')
    expect(commands).toContain('DB_PORT="5432"')
  })
})

/** stacksjs/ts-cloud#195: cleanup is a property of the host, not only of a successful deploy. */
describe('deploySiteRelease host cleanup', () => {
  const deploy = async (driver: CloudDriver, hostCleanup?: unknown, attachTo?: string) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')
    const withCleanup = hostCleanup === undefined
      ? config
      : { ...config, infrastructure: { compute: { hostCleanup } } } as CloudConfig
    try {
      return await deploySiteRelease(driver, {
        config: attachTo ? { ...withCleanup, cloud: { provider: 'hetzner', attachTo } } : withCleanup,
        environment: 'production',
        siteName: 'web',
        site: config.sites!.web,
        slug: 'my-app',
        sha: 'abc123',
        runtime: 'bun',
        localTarballPath: tarball,
      })
    }
    finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }
  const calls = (driver: CloudDriver) => (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls.map(call => call[0])

  it('installs the cleanup timer and starts the cleanup at the end of every deploy', async () => {
    const driver = createMockDriver()
    await deploy(driver)
    expect(calls(driver)).toHaveLength(1)
    const script = calls(driver)[0].commands.join('\n')
    expect(script).toContain('OnCalendar=daily')
    expect(script).toContain('systemctl enable --now ts-cloud-host-cleanup.timer')
    const tail = script.slice(script.lastIndexOf('if [ -x /usr/local/bin/ts-cloud-host-cleanup.sh ]; then'))
    expect(tail).toContain('systemctl start --no-block ts-cloud-host-cleanup.service')
    expect(tail).toContain('/usr/local/bin/ts-cloud-host-cleanup.sh < /dev/null')
    expect(script.trimEnd().split('\n').at(-1)).toBe('fi')
  })

  it('passes compute.hostCleanup through', async () => {
    const driver = createMockDriver()
    await deploy(driver, { schedule: 'hourly', retention: { artifactMaxAgeDays: 1 } })
    const script = calls(driver)[0].commands.join('\n')
    expect(script).toContain('OnCalendar=hourly')
    expect(script).toContain('TS_CLOUD_HC_ARTIFACT_DAYS=1 ')
  })

  it('runs the cleanup again on its own when the deploy fails, without masking the failure', async () => {
    let call = 0
    const driver = createMockDriver({
      runRemoteDeploy: mock(async () => {
        call++
        return call === 1
          ? { success: false, error: 'health gate failed', instanceCount: 1, perInstance: [{ instanceId: 'i-abc123', status: 'Failed' as const }] }
          : { success: true, instanceCount: 1, perInstance: [{ instanceId: 'i-abc123', status: 'Success' as const }] }
      }),
    })
    const result = await deploy(driver)
    expect(result).toMatchObject({ success: false, error: 'health gate failed' })
    expect(calls(driver)).toHaveLength(2)
    const cleanup = calls(driver)[1]
    expect(cleanup.targets).toEqual([{ id: 'i-abc123', publicIp: '203.0.113.1', status: 'running' }])
    expect(cleanup.commands.join('\n')).toContain('/usr/local/bin/ts-cloud-host-cleanup.sh < /dev/null')
    expect(cleanup.commands.join('\n')).not.toContain('systemctl restart')
  })

  it('keeps the deploy error when the failure-path cleanup itself throws', async () => {
    let call = 0
    const driver = createMockDriver({
      runRemoteDeploy: mock(async () => {
        call++
        if (call === 2) throw new Error('ssh: connection refused')
        return { success: false, error: 'extract failed', instanceCount: 1, perInstance: [] }
      }),
    })
    expect(await deploy(driver)).toMatchObject({ success: false, error: 'extract failed' })
  })

  it('rejects an invalid hostCleanup before uploading anything', async () => {
    const driver = createMockDriver()
    await expect(deploy(driver, { retention: { stagingMaxAgeMinutes: 1 } })).rejects.toThrow('stagingMaxAgeMinutes')
    expect(driver.uploadRelease).not.toHaveBeenCalled()
  })

  it('with hostCleanup: false runs no cleanup and removes an earlier timer', async () => {
    const driver = createMockDriver()
    await deploy(driver, false)
    const script = calls(driver)[0].commands.join('\n')
    expect(script).not.toContain('ts-cloud-host-cleanup.sh < /dev/null')
    expect(script).toContain('systemctl disable --now ts-cloud-host-cleanup.timer')
  })

  it('installs only the default cleanup on attached deployments, and only where the owner has none', async () => {
    const driver = createMockDriver()
    await deploy(driver, { schedule: 'hourly', retention: { artifactMaxAgeDays: 1 } }, 'owner')
    expect(calls(driver)).toHaveLength(1)
    const script = calls(driver)[0].commands.join('\n')
    const cleanup = buildAttachedHostCleanupDeployScript().join('\n')
    expect(script).toEndWith(cleanup)
    expect(script.slice(0, -cleanup.length)).not.toContain('ts-cloud-host-cleanup')
    expect(script).not.toContain('OnCalendar=hourly')
  })

  it('leaves host cleanup alone when an attached deployment fails with cleanup disabled', async () => {
    const driver = createMockDriver({
      runRemoteDeploy: mock(async () => ({ success: false, error: 'health gate failed', instanceCount: 1, perInstance: [] })),
    })
    await expect(deploy(driver, false, 'owner')).resolves.toMatchObject({ success: false, error: 'health gate failed' })
    expect(calls(driver)).toHaveLength(1)
    expect(calls(driver)[0].commands.join('\n')).not.toContain('ts-cloud-host-cleanup')
  })
})

describe('reloadRpxGateway', () => {
  const rpxConfig: CloudConfig = {
    project: { name: 'App', slug: 'my-app', region: 'fsn1' },
    environments: { production: { type: 'production' } },
    sites: {
      web: { domain: 'my-app.example.com', port: 3000, root: '.output', start: 'bun run server.ts' },
    },
    infrastructure: {
      compute: { runtime: 'bun', proxy: { engine: 'rpx' } },
    },
  }

  it('is a no-op when no proxy engine is configured', async () => {
    const driver = createMockDriver()
    const ok = await reloadRpxGateway({
      config,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      tarballForSite: () => '/tmp/x.tar.gz',
    })
    expect(ok).toBe(true)
    expect(driver.runRemoteDeploy).not.toHaveBeenCalled()
  })

  it('regenerates and reloads the rpx gateway when engine is rpx', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const ok = await reloadRpxGateway({
      config: rpxConfig,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      tarballForSite: () => '/tmp/x.tar.gz',
    })
    expect(ok).toBe(true)
    expect(driver.runRemoteDeploy).toHaveBeenCalled()
    const call = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0]
    expect(call.commands.join('\n')).toContain('bun add @stacksjs/rpx')
    expect(call.commands.join('\n')).toContain('rpx-gateway.service')
    expect(call.commands.join('\n')).toContain('localhost:3000')
  })

  it('reloads attached routes without on-demand publication or renewal during a public TLS hold', async () => {
    const attached: CloudConfig = {
      ...rpxConfig,
      cloud: { attachTo: 'gateway-owner' },
      infrastructure: { compute: { runtime: 'bun', proxy: { engine: 'rpx', onDemandTls: true } } },
    }
    for (const holdPublicTls of [true, false]) {
      const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
      const ok = await reloadRpxGateway({
        config: attached,
        environment: 'production',
        driver,
        sha: 'abc',
        runtime: 'bun',
        holdPublicTls,
        tarballForSite: () => '/tmp/x.tar.gz',
      })
      expect(ok).toBe(true)
      const script = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
      expect(script).toContain('my-app.example.com')
      expect(script).toContain('localhost:3000')
      expect(script).toContain('"acmeChallengeWebroot"')
      expect(script.includes('"onDemandTls"')).toBe(!holdPublicTls)
      expect(script.includes('systemctl enable --now rpx-cert-renew-my-app.timer')).toBe(!holdPublicTls)
      expect(script.includes('renew-certs-my-app.sh || true')).toBe(!holdPublicTls)
    }
  })

  // Production-incident regression: a single-site deploy passes a `config`
  // narrowed to that one site, but the rpx gateway MUST be regenerated from the
  // FULL site model (`rpxConfig`) or it drops every other site's route.
  it('regenerates the gateway from the full rpxConfig, never the narrowed config', async () => {
    const full: CloudConfig = {
      ...rpxConfig,
      sites: {
        web: rpxConfig.sites!.web,
        api: { domain: 'api.example.com', port: 3008, root: '.output', start: 'bun run api.ts' },
        docs: { domain: 'docs.example.com', port: 3001, root: '.output', start: 'bun run docs.ts' },
      },
    }
    // Simulate `--site web`: config carries only the one site being shipped.
    const narrowed: CloudConfig = { ...full, sites: { web: full.sites!.web } }
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const ok = await reloadRpxGateway({
      config: narrowed,
      rpxConfig: full,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      tarballForSite: () => '/tmp/x.tar.gz',
    })
    expect(ok).toBe(true)
    const script = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
    // All three upstreams present — the other sites' routes are NOT dropped.
    expect(script).toContain('localhost:3000')
    expect(script).toContain('localhost:3008')
    expect(script).toContain('localhost:3001')
  })

  it('preserves the live dashboard route on a narrowed app-only reload', async () => {
    const full: CloudConfig = {
      ...rpxConfig,
      sites: {
        web: rpxConfig.sites!.web,
        dashboard: {
          domain: 'dashboard.example.com',
          port: 31999,
          root: '.dashboard',
          start: 'bun dashboard-server.js',
        },
      },
    }
    const narrowed: CloudConfig = { ...full, sites: { web: full.sites!.web } }
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })

    const ok = await reloadRpxGateway({
      config: narrowed,
      rpxConfig: full,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      managementDashboard: false,
      tarballForSite: () => '/tmp/x.tar.gz',
    })

    expect(ok).toBe(true)
    const script = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n')
    expect(script).toContain('TS_CLOUD_RPX_CURRENT_FRAGMENT=/etc/rpx/sites.d/my-app.json')
    expect(script).toContain('candidate.proxies = [...next, ...retained]')
  })

  // Fleet regression: the reload used to run the single-box provision script on
  // the APP targets — installing a pointless gateway on boxes designed to run
  // none — while the dedicated LB box kept its first-boot routes forever.
  it('refreshes the dedicated load balancer with the multi-upstream fragment when an lb target exists', async () => {
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      findComputeTargets: mock(async (options?: { role?: string }) => {
        if (options?.role === 'lb') {
          return [
            {
              id: '55',
              name: 'my-app-production-lb',
              publicIp: '203.0.113.55',
              privateIp: '10.0.0.55',
              status: 'running',
            },
          ]
        }
        return [
          {
            id: '51',
            name: 'my-app-production-app-1',
            publicIp: '203.0.113.51',
            privateIp: '10.0.0.51',
            status: 'running',
          },
          {
            id: '52',
            name: 'my-app-production-app-2',
            publicIp: '203.0.113.52',
            privateIp: '10.0.0.52',
            status: 'running',
          },
        ]
      }),
    })

    const ok = await reloadRpxGateway({
      config: rpxConfig,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      tarballForSite: () => '/tmp/x.tar.gz',
    })

    expect(ok).toBe(true)
    expect(driver.runRemoteDeploy).toHaveBeenCalledTimes(1)
    const call = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0]
    // Only the LB box is targeted — never the app boxes.
    expect(call.targets).toHaveLength(1)
    expect(call.targets[0].id).toBe('55')
    expect(call.tags).toEqual({ Project: 'my-app', Environment: 'production', Role: 'lb' })
    const script = call.commands.join('\n')
    // The LB's fragment is rewritten with one upstream per app box (private IPs).
    expect(script).toContain('/etc/rpx/sites.d/my-app.json')
    expect(script).toContain('10.0.0.51:3000')
    expect(script).toContain('10.0.0.52:3000')
    expect(script).not.toContain('localhost:3000')
    expect(script).toContain('systemctl restart rpx-gateway.service')
    // A reload, not a reinstall: the gateway stack itself is left untouched.
    expect(script).not.toContain('bun add @stacksjs/rpx')
    expect(script).not.toContain('/etc/systemd/system/rpx-gateway.service')
  })

  it('falls back to the single-box app-target reload when no lb target exists', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const ok = await reloadRpxGateway({
      config: rpxConfig,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      tarballForSite: () => '/tmp/x.tar.gz',
    })
    expect(ok).toBe(true)
    // The lb probe ran first (and found nothing on a single-box driver)…
    const findCalls = (driver.findComputeTargets as ReturnType<typeof mock>).mock.calls.map((c) => c[0])
    expect(findCalls[0]).toMatchObject({ role: 'lb' })
    expect(findCalls.some((c) => c?.role === 'app')).toBe(true)
    // …then the full provision script ran on the app targets, as before.
    const call = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0]
    expect(call.targets[0].id).toBe('i-abc123')
    expect(call.tags.Role).toBe('app')
    expect(call.commands.join('\n')).toContain('bun add @stacksjs/rpx')
    expect(call.commands.join('\n')).toContain('localhost:3000')
  })
})

describe('renewRpxCertificates', () => {
  const tlsConfig: CloudConfig = {
    project: { name: 'App', slug: 'my-app', region: 'fsn1' },
    environments: { production: { type: 'production' } },
    sites: {
      web: { domain: 'my-app.example.com', port: 3000, root: '.output', start: 'bun run server.ts' },
    },
    infrastructure: {
      compute: { runtime: 'bun', proxy: { engine: 'rpx', onDemandTls: true } },
    },
  }

  it('starts the project renewal unit on the single-box gateway', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const ok = await renewRpxCertificates({
      config: tlsConfig,
      environment: 'production',
      driver,
    })

    expect(ok).toBe(true)
    const call = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0]
    expect(call.targets[0].id).toBe('i-abc123')
    expect(call.commands[0]).toContain('if [ -f /etc/systemd/system/rpx-cert-renew-my-app.service ]; then')
    expect(call.commands[0]).toContain('systemctl start rpx-cert-renew-my-app.service')
    expect(call.commands[0]).toContain('systemctl enable --now rpx-cert-renew-my-app.timer')
    expect(call.commands[1]).toBe("test -s '/etc/rpx/certs/my-app.example.com.crt'")
    expect(Bun.spawnSync(['bash', '-n'], { stdin: Buffer.from(call.commands.join('\n')) }).exitCode).toBe(0)
    expect(call.tags.Role).toBe('app')
  })

  describe('with a wildcard alias', () => {
    const wildcardConfig: CloudConfig = {
      ...tlsConfig,
      sites: {
        web: { domain: 'my-app.example.com', aliases: ['*.my-app.example.com'], port: 3000, root: '.output', start: 'bun run server.ts' },
      },
    }
    const file = '/etc/ts-cloud/dns-credentials/my-app.env'
    const held = { PORKBUN_API_KEY: process.env.PORKBUN_API_KEY, PORKBUN_SECRET_KEY: process.env.PORKBUN_SECRET_KEY, PORKBUN_SECRET_API_KEY: process.env.PORKBUN_SECRET_API_KEY }
    const setEnv = (values: Record<string, string | undefined>) => {
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
    afterEach(() => setEnv(held))

    it('hands the renewal unit the DNS keys in a root-only file, whether or not the unit exists yet', async () => {
      const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
      const ok = await renewRpxCertificates({
        config: wildcardConfig,
        environment: 'production',
        driver,
        dnsCredentials: { porkbunApiKey: 'pk1_passed', porkbunSecretKey: 'sk1_passed' },
      })

      expect(ok).toBe(true)
      const script = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands[0] as string
      expect(script).toContain('PORKBUN_API_KEY=pk1_passed\nPORKBUN_SECRET_KEY=sk1_passed')
      expect(script).toContain(`chmod 0600 ${file}`)
      // Before the branch on the unit: an existing unit is only started, and it
      // must find the file too.
      expect(script.indexOf(`chmod 0600 ${file}`)).toBeLessThan(script.indexOf('if [ -f /etc/systemd/system/rpx-cert-renew-my-app.service ]; then'))
      expect(script.split('pk1_passed').length).toBe(2)
      expect(Bun.spawnSync(['bash', '-n'], { stdin: Buffer.from(script) }).exitCode).toBe(0)
    })

    it('falls back to the deploying process\'s own environment', async () => {
      setEnv({ PORKBUN_API_KEY: 'pk1_env', PORKBUN_SECRET_KEY: 'sk1_env' })
      const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
      await renewRpxCertificates({ config: wildcardConfig, environment: 'production', driver })
      const script = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands[0] as string
      expect(script).toContain('PORKBUN_API_KEY=pk1_env\nPORKBUN_SECRET_KEY=sk1_env')
    })

    it('writes no keys for a project without a wildcard, even when the deploy holds them', async () => {
      setEnv({ PORKBUN_API_KEY: 'pk1_env', PORKBUN_SECRET_KEY: 'sk1_env' })
      const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
      await renewRpxCertificates({ config: tlsConfig, environment: 'production', driver })
      const script = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n') as string
      expect(script).not.toContain('pk1_env')
      expect(script).not.toContain('sk1_env')
    })

    it('writes them on a gateway reload as well, the step every deploy runs', async () => {
      setEnv({ PORKBUN_API_KEY: undefined, PORKBUN_SECRET_KEY: undefined, PORKBUN_SECRET_API_KEY: undefined })
      const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
      const ok = await reloadRpxGateway({
        config: wildcardConfig,
        environment: 'production',
        driver,
        sha: 'abc',
        runtime: 'bun',
        tarballForSite: () => '',
        dnsCredentials: { porkbunApiKey: 'pk1_passed', porkbunSecretKey: 'sk1_passed' },
      })
      expect(ok).toBe(true)
      const script = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands.join('\n') as string
      expect(script).toContain('PORKBUN_API_KEY=pk1_passed\nPORKBUN_SECRET_KEY=sk1_passed')
      expect(script).toContain(`chmod 0600 ${file}`)
    })
  })

  it('makes no remote calls when public TLS is held', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    expect(await renewRpxCertificates({ config: tlsConfig, environment: 'production', driver, holdPublicTls: true })).toBe(true)
    expect(driver.findComputeTargets).not.toHaveBeenCalled()
    expect(driver.runRemoteDeploy).not.toHaveBeenCalled()
  })

  it('uses the dedicated load balancer when one fronts the app fleet', async () => {
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      findComputeTargets: mock(async (options?: { role?: string }) =>
        options?.role === 'lb'
          ? [{ id: 'lb-1', publicIp: '203.0.113.10', status: 'running' }]
          : [{ id: 'app-1', publicIp: '203.0.113.11', status: 'running' }],
      ),
    })
    const ok = await renewRpxCertificates({
      config: tlsConfig,
      environment: 'production',
      driver,
    })

    expect(ok).toBe(true)
    const call = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0]
    expect(call.targets[0].id).toBe('lb-1')
    expect(call.tags.Role).toBe('lb')
  })
})

describe('deployAllComputeSites with an environment\'s site overrides', () => {
  const replicaConfig: CloudConfig = {
    project: { name: 'App', slug: 'my-app', region: 'us-east-1' },
    environments: {
      'production': { type: 'production' },
      'eu-replica': {
        type: 'production',
        region: 'eu-central-1',
        sites: { web: { preStart: ['bun install --frozen-lockfile'], scheduler: false, queues: [{ queue: 'eu-releases' }] } },
      },
    },
    sites: {
      web: {
        domain: 'my-app.example.com',
        port: 3000,
        root: '.output',
        start: 'bun run server.ts',
        framework: 'stacks',
        preStart: ['bun install --frozen-lockfile', 'bun x buddy migrate --force'],
        scheduler: true,
        queues: [{ queue: 'default,releases' }],
      },
    },
  }

  async function deployed(environment: string): Promise<string> {
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')
    const driver = createMockDriver()
    process.env.TS_CLOUD_UI_DISABLE = '1'
    try {
      const ok = await deployAllComputeSites({ config: replicaConfig, environment: environment as never, driver, sha: 'abc', runtime: 'bun', tarballForSite: () => tarball, managementDashboard: false })
      expect(ok).toBe(true)
    }
    finally {
      delete process.env.TS_CLOUD_UI_DISABLE
      rmSync(tempDir, { recursive: true, force: true })
    }
    return (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls.map(call => call[0].commands.join('\n')).join('\n')
  }

  it('runs the replica without the primary\'s migrations and scheduler, on its own queue', async () => {
    const primary = await deployed('production')
    expect(primary).toContain('buddy migrate --force')
    expect(primary).toContain('my-app-web-scheduler')
    expect(primary).toContain('default,releases')

    const replica = await deployed('eu-replica')
    expect(replica).not.toContain('buddy migrate --force')
    expect(replica).not.toMatch(/my-app-web-scheduler\.service\b[^\n]*(enable|start)/)
    expect(replica).toContain('eu-releases')
    expect(replica).not.toContain('default,releases')
    // The configuration itself is untouched, so the next deploy of the primary is too.
    expect(replicaConfig.sites!.web!.scheduler).toBe(true)
  })
})

describe('deployAllComputeSites with rpx gateway', () => {
  const rpxConfig: CloudConfig = {
    project: { name: 'App', slug: 'my-app', region: 'fsn1' },
    environments: { production: { type: 'production' } },
    sites: {
      web: { domain: 'my-app.example.com', port: 3000, root: '.output', start: 'bun run server.ts' },
    },
    infrastructure: {
      compute: { runtime: 'bun', proxy: { engine: 'rpx' } },
    },
  }

  it('reloads the gateway after shipping sites', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    // Keep this test focused on the gateway reload — opt out of the auto-injected
    // management dashboard so the call count stays deterministic.
    process.env.TS_CLOUD_UI_DISABLE = '1'
    let ok: boolean
    try {
      ok = await deployAllComputeSites({
        config: rpxConfig,
        environment: 'production',
        driver,
        sha: 'abc',
        runtime: 'bun',
        tarballForSite: () => tarball,
      })
    } finally {
      delete process.env.TS_CLOUD_UI_DISABLE
    }
    expect(ok).toBe(true)
    // One dashboard reconciliation, one site deploy, and one gateway reload.
    const calls = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls
    expect(calls.length).toBe(3)
    expect(calls[2][0].commands.join('\n')).toContain('rpx-gateway.service')
  })
})

describe('deployAllComputeSites auto-injects the management dashboard', () => {
  it('removes only superseded dashboard units while preserving releases and state', () => {
    const script = buildManagementDashboardServiceReconciliationScript('white-paper', [
      'dashboard-whitepaper-stacksjs-com',
    ]).join('\n')
    expect(script).toContain('white-paper-dashboard-whitepaper-stacksjs-com.service')
    expect(script).toContain('systemctl disable --now "$TS_CLOUD_UNIT"')
    expect(script).toContain('rm -f "$TS_CLOUD_UNIT_FILE"')
    expect(script).not.toContain('/var/www')
    expect(script).not.toContain('rm -rf')
  })

  it('keeps server-owner dashboard cleanup scoped to its project', () => {
    const script = buildManagementDashboardServiceReconciliationScript(
      'stacks',
      ['dashboard-stacksjs-com'],
      true,
      ['dashboard.stacksjs.com'],
    ).join('\n')
    expect(script).toContain('TS_CLOUD_DASHBOARD_PREFIX=\'stacks-dashboard-\'')
    expect(script).toContain('"$TS_CLOUD_DASHBOARD_PREFIX"*.service')
    expect(script).toContain('stacks-dashboard-stacksjs-com.service')
    expect(script).toContain('TS_CLOUD_DASHBOARD_KEEP_DOMAINS')
    expect(script).toContain('dashboard.stacksjs.com')
    expect(script).toContain('/etc/rpx/sites.d')
    expect(script).toContain('/var/www/')
    expect(script).toContain('systemctl restart rpx-gateway.service')
  })

  function baseConfig(): CloudConfig {
    return {
      project: { name: 'App', slug: 'my-app', region: 'fsn1' },
      environments: { production: { type: 'production' } },
      sites: { web: { domain: 'my-app.example.com', port: 3000, root: '.output', start: 'bun run server.ts' } },
      infrastructure: { compute: { runtime: 'bun', webServer: 'rpx', proxy: { engine: 'rpx' } } },
    }
  }

  afterEach(() => {
    delete process.env.TS_CLOUD_UI_DISABLE
  })

  it('injects, builds, and ships the dashboard for a driver-API consumer (e.g. Stacks)', async () => {
    // The repo root has packages/ui, so resolveUiSource finds + builds it. The
    // consumer never injects nor builds the dashboard — the shared path must.
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const webTar = join(tempDir, 'web.tar.gz')
    writeFileSync(webTar, 'fake tarball')

    const config = baseConfig()
    const ok = await deployAllComputeSites({
      config,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      cwd: process.cwd(),
      // The consumer only knows about its own sites — not the dashboard.
      tarballForSite: (name) => {
        if (name === 'web') return webTar
        throw new Error(`Missing tarball for site '${name}'`)
      },
    })

    expect(ok).toBe(true)
    // Domain-keyed site key — never the bare `dashboard`, which would collide
    // across tenants sharing a box via attachTo.
    expect((config.sites as any)['dashboard-my-app-example-com']?.domain).toBe('dashboard.my-app.example.com')
    expect((config.sites as any).dashboard).toBeUndefined()
    const allCommands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls.map((c) =>
      c[0].commands.join('\n'),
    )
    expect(allCommands.some(commands => commands.includes('TS_CLOUD_DASHBOARD_KEEP_DOMAINS') && commands.includes('my-app-web.service'))).toBe(true)
    expect(allCommands.some((c) => c.includes('/var/www/my-app-dashboard-my-app-example-com'))).toBe(true)
    // Every site deploy is ownership-guarded so another attachTo tenant deriving
    // the same site key is refused instead of overwriting releases.
    expect(allCommands.some((c) => c.includes('/var/www/my-app-web/.ts-cloud/owner'))).toBe(true)
    expect(allCommands.some((c) => c.includes('/var/www/my-app-dashboard-my-app-example-com/.ts-cloud/owner'))).toBe(
      true,
    )
  }, 60_000)

  it('uses one staging dashboard for the release and the full gateway during a site deploy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ts-cloud-staging-dashboard-'))
    try {
      const apiTarball = join(dir, 'api.tar.gz')
      writeFileSync(apiTarball, 'fake tarball')
      const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
      const base = baseConfig()
      const gateway: CloudConfig = {
        ...base,
        environments: { ...base.environments, staging: { type: 'staging' } },
        infrastructure: { ...base.infrastructure, dns: { domain: 'example.com' } },
        sites: {
          web: { ...base.sites!.web!, domain: 'staging.example.com' },
          api: { ...base.sites!.web!, domain: 'api.staging.example.com', port: 3008 },
        },
      }
      const config: CloudConfig = { ...gateway, sites: { api: gateway.sites!.api! } }
      const ok = await deployAllComputeSites({
        config,
        rpxConfig: gateway,
        environment: 'staging',
        driver,
        sha: 'abc',
        runtime: 'bun',
        cwd: dir,
        tarballForSite: () => apiTarball,
      })

      expect(ok).toBe(true)
      const dashboards = (sites: CloudConfig['sites']) => Object.keys(sites ?? {}).filter(name => name.startsWith('dashboard-'))
      expect(dashboards(config.sites)).toEqual(['dashboard-staging-example-com'])
      expect(dashboards(gateway.sites)).toEqual(dashboards(config.sites))
      const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls
        .map(call => call[0].commands.join('\n'))
        .join('\n')
      expect(commands).toContain('dashboard.staging.example.com')
      expect(commands).not.toContain('dashboard.example.com')
      expect(commands).not.toContain('dashboard.api.staging.example.com')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('reconciles an attached project to the server owner dashboard', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const webTar = join(tempDir, 'web.tar.gz')
    writeFileSync(webTar, 'fake tarball')

    const config = baseConfig()
    config.cloud = { provider: 'hetzner', attachTo: 'stacks' }
    const ok = await deployAllComputeSites({
      config,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      cwd: process.cwd(),
      tarballForSite: () => webTar,
    })

    expect(ok).toBe(true)
    expect(Object.keys(config.sites ?? {}).filter(name => name.startsWith('dashboard'))).toEqual([])
    const allCommands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls.map(call =>
      call[0].commands.join('\n'),
    )
    const reconciliation = allCommands.find(commands =>
      commands.includes('TS_CLOUD_DASHBOARD_PREFIX') && commands.includes('my-app-dashboard-'),
    )
    expect(reconciliation).not.toContain('TS_CLOUD_DASHBOARD_KEEP_DOMAINS')
    expect(reconciliation).toContain('systemctl disable --now "$TS_CLOUD_UNIT"')
    expect(allCommands.some(commands => commands.includes('/var/www/my-app-web'))).toBe(true)
    expect(allCommands.some(commands => commands.includes('/var/www/my-app-dashboard-'))).toBe(false)
  })

  it('is a no-op when TS_CLOUD_UI_DISABLE is set', async () => {
    process.env.TS_CLOUD_UI_DISABLE = '1'
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const webTar = join(tempDir, 'web.tar.gz')
    writeFileSync(webTar, 'fake tarball')

    const config = baseConfig()
    const ok = await deployAllComputeSites({
      config,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      cwd: process.cwd(),
      tarballForSite: () => webTar,
    })

    expect(ok).toBe(true)
    expect((config.sites as any)['dashboard-my-app-example-com']).toBeUndefined()
  })

  it('does not add the dashboard back to a caller-narrowed single-site deploy', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const webTar = join(tempDir, 'web.tar.gz')
    writeFileSync(webTar, 'fake tarball')

    const config = baseConfig()
    const ok = await deployAllComputeSites({
      config,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      cwd: process.cwd(),
      managementDashboard: false,
      tarballForSite: () => webTar,
    })

    expect(ok).toBe(true)
    expect((config.sites as any)['dashboard-my-app-example-com']).toBeUndefined()
    const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls
      .map(call => call[0].commands.join('\n'))
      .join('\n')
    expect(commands).toContain('/var/www/my-app-web')
    expect(commands).not.toContain('/var/www/my-app-dashboard-my-app-example-com')
  })

  it('deploys the dashboard as a live service by default', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'ts-cloud-liveui-'))
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const webTar = join(tempDir, 'web.tar.gz')
    writeFileSync(webTar, 'fake tarball')

    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const config = baseConfig()
    const ok = await deployAllComputeSites({
      config,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      cwd: repo,
      tarballForSite: () => webTar,
    })

    expect(ok).toBe(true)
    const dashboard = (config.sites as any)['dashboard-my-app-example-com']
    expect(dashboard).toBeTruthy()
    // A service, not static files behind htpasswd. Port is derived per dashboard
    // host so two apps on one box never collide.
    expect(dashboard.port).toBe(deriveManagementDashboardPort(dashboard.domain))
    expect(dashboard.auth).toBeUndefined()

    const allCommands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls.map((c) =>
      c[0].commands.join('\n'),
    )
    const dashboardCommands = allCommands.filter((c) => c.includes('dashboard-my-app-example-com'))
    expect(dashboardCommands.length).toBeGreaterThan(0)
    const text = dashboardCommands.join('\n')
    // Installs the CLI, runs it by module path, and keeps its state in shared/.
    expect(text).toContain('bun install --production --no-save')
    expect(text).toContain('node_modules/@stacksjs/ts-cloud/dist/bin/dashboard-server.js --box')
    expect(text).toContain('shared/.ts-cloud')
    rmSync(repo, { recursive: true, force: true })
  }, 60_000)

  it('skips the dashboard gracefully (deploy still succeeds) when its UI cannot be built (static mode)', async () => {
    // A fake packages/ui (no real stx/deps) so injection happens but the build
    // fails — the dashboard must be dropped without failing the app deploy.
    process.env.TS_CLOUD_UI_STATIC = '1'
    const fakeRepo = mkdtempSync(join(tmpdir(), 'ts-cloud-fakeui-'))
    mkdirSync(join(fakeRepo, 'packages', 'ui', 'pages'), { recursive: true })
    writeFileSync(join(fakeRepo, 'packages', 'ui', 'package.json'), '{"name":"@ts-cloud/ui"}')
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const webTar = join(tempDir, 'web.tar.gz')
    writeFileSync(webTar, 'fake tarball')

    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const config = baseConfig()
    const ok = await deployAllComputeSites({
      config,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      cwd: fakeRepo,
      tarballForSite: (name) => {
        if (name === 'web') return webTar
        throw new Error(`Missing tarball for site '${name}'`)
      },
    })

    expect(ok).toBe(true)
    // Injected then dropped because the build failed → no dashboard left behind.
    expect((config.sites as any)['dashboard-my-app-example-com']).toBeUndefined()
    const allCommands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls.map((c) =>
      c[0].commands.join('\n'),
    )
    expect(allCommands.some((c) => c.includes('/var/www/dashboard'))).toBe(false)
    rmSync(fakeRepo, { recursive: true, force: true })
    delete process.env.TS_CLOUD_UI_STATIC
  }, 60_000)
})

describe('deployAllComputeSites attach-mode database ensure', () => {
  function attachConfig(database: 'canonical' | 'legacy' | 'none', attachTo?: string): CloudConfig {
    const config: CloudConfig = {
      project: { name: 'Training', slug: 'training', region: 'fsn1' },
      cloud: attachTo ? { provider: 'hetzner', attachTo } : { provider: 'hetzner' },
      environments: { production: { type: 'production' } },
      sites: {
        web: { domain: 'hq.training', port: 3000, root: '.output', start: 'bun run server.ts' },
      },
      infrastructure: {
        compute: {
          runtime: 'bun',
          managedServices: { postgres: true },
          // bughq's older shape — the deprecated alias.
          ...(database === 'legacy'
            ? { database: { engine: 'postgres' as const, name: 'training', username: 'training', password: 'pw' } }
            : {}),
        },
        ...(database === 'canonical'
          ? { appDatabase: { engine: 'postgres' as const, name: 'training', username: 'training', password: 'pw' } }
          : {}),
      },
    }
    return config
  }

  async function deploy(config: CloudConfig, driverOverrides: Partial<CloudDriver> = {}) {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false, ...driverOverrides })
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-deploy-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')
    process.env.TS_CLOUD_UI_DISABLE = '1'
    let ok: boolean
    try {
      ok = await deployAllComputeSites({
        config,
        environment: 'production',
        driver,
        sha: 'abc',
        runtime: 'bun',
        tarballForSite: () => tarball,
      })
    } finally {
      delete process.env.TS_CLOUD_UI_DISABLE
    }
    return { ok, driver }
  }

  it('ensures the tenant role + database BEFORE shipping sites (canonical appDatabase)', async () => {
    const { ok, driver } = await deploy(attachConfig('canonical', 'stacks'))
    expect(ok).toBe(true)
    const calls = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls
    // One dashboard reconciliation, one managed-services preflight, one ensure,
    // and one site deploy call.
    expect(calls.length).toBe(4)
    expect(calls[1][0].commands.join('\n')).toContain('ts_cloud_probe postgres')
    const ensure = calls[2][0]
    const sql = ensure.commands.join('\n')
    // Same idempotent script the provisioning path runs at first boot.
    expect(sql).toContain("IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'training')")
    expect(sql).toContain('CREATE ROLE "training" LOGIN PASSWORD \'pw\'')
    expect(sql).toContain('CREATE DATABASE "training" OWNER "training"')
    // Local pantry engine: admin psql over the unix socket (pg_hba trust),
    // never `-h 127.0.0.1` (TCP loopback demands md5, which postgres lacks).
    expect(sql).toContain('psql -p 5432 -U postgres')
    expect(sql).not.toContain('psql -h')
    expect(ensure.comment).toBe('ts-cloud ensure database training/training')
    // The ensure strictly precedes the site deploy so the app's first boot
    // already finds its database.
    expect(calls[3][0].commands.join('\n')).toContain('systemctl restart training-web@${TS_CLOUD_RELEASE_ID}.service')
  })

  it('honors the deprecated infrastructure.compute.database alias (bughq shape)', async () => {
    const { ok, driver } = await deploy(attachConfig('legacy', 'stacks'))
    expect(ok).toBe(true)
    const calls = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls
    expect(calls.length).toBe(4)
    const sql = calls[2][0].commands.join('\n')
    expect(sql).toContain('CREATE ROLE "training" LOGIN PASSWORD \'pw\'')
    expect(sql).toContain('CREATE DATABASE "training" OWNER "training"')
  })

  it('does NOT create databases on a self-provisioned deploy (no attachTo)', async () => {
    const { ok, driver } = await deploy(attachConfig('canonical'))
    expect(ok).toBe(true)
    const calls = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls
    // Dashboard reconciliation plus the site deploy. Cloud-init already ran DB setup.
    expect(calls.length).toBe(2)
    expect(calls[0][0].commands.join('\n')).not.toContain('CREATE DATABASE')
  })

  it('is a no-op in attach mode when no database is configured', async () => {
    const { ok, driver } = await deploy(attachConfig('none', 'stacks'))
    expect(ok).toBe(true)
    const calls = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls
    // Dashboard reconciliation, the managed-services preflight, and the site
    // deploy — no ensure, because there is no database to ensure.
    expect(calls.length).toBe(3)
    expect(calls.map((call: any[]) => call[0].commands.join('\n')).join('\n')).not.toContain('CREATE DATABASE')
  })

  it('fails the deploy (shipping nothing) when the database ensure fails', async () => {
    let call = 0
    const { ok, driver } = await deploy(attachConfig('canonical', 'stacks'), {
      runRemoteDeploy: mock(async () => {
        call++
        return call === 1
          ? {
              success: false,
              instanceCount: 1,
              error: 'psql: connection refused',
              perInstance: [{ instanceId: '42', status: 'Failed', error: 'psql: connection refused' }],
            }
          : { success: true, instanceCount: 1, perInstance: [{ instanceId: '42', status: 'Success' }] }
      }),
    })
    expect(ok).toBe(false)
    // The site deploy must never run after a failed ensure.
    expect((driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls.length).toBe(1)
  })
})

/**
 * Attach mode rides a box its OWNER provisioned and provisions nothing itself,
 * so `managedServices` here is a claim about the host rather than a request.
 * When the host does not honour it, every later step is built on an engine that
 * is not there — which is how a deploy shipped both releases and then died on
 * "Ensuring database 'loghq' failed" with nothing else to go on.
 */
describe('deployAllComputeSites attach-mode service preflight', () => {
  function attachedConfig(): CloudConfig {
    return {
      project: { name: 'Log HQ', slug: 'loghq', region: 'fsn1' },
      environments: { production: { type: 'production' } },
      cloud: { provider: 'hetzner', attachTo: 'uptime-status' },
      sites: { web: { domain: 'loghq.example.com', port: 3000, root: '.output', start: 'bun run server.ts' } },
      infrastructure: {
        appDatabase: { engine: 'postgres', name: 'loghq', username: 'loghq', password: 'secret' },
        compute: { runtime: 'bun', managedServices: { postgres: true }, proxy: { engine: 'rpx' } },
      },
    }
  }

  function run(driver: CloudDriver, config: CloudConfig, errors: string[]): Promise<boolean> {
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-attach-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')
    process.env.TS_CLOUD_UI_DISABLE = '1'
    return deployAllComputeSites({
      config,
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      tarballForSite: () => tarball,
      logger: {
        info: () => {},
        warn: () => {},
        error: (message: string) => errors.push(message),
        step: () => {},
        success: () => {},
      },
    }).finally(() => {
      delete process.env.TS_CLOUD_UI_DISABLE
      rmSync(tempDir, { recursive: true, force: true })
    })
  }

  it('refuses before shipping anything when the host has no postgres', async () => {
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      runRemoteDeploy: mock(async (options: { commands: string[] }) => ({
        success: true,
        instanceCount: 1,
        perInstance: [
          {
            instanceId: 'i-abc123',
            status: 'Success',
            output: options.commands.join('\n').includes('ts_cloud_probe postgres')
              ? 'ts-cloud-service:postgres:missing'
              : '',
          },
        ],
      })),
    })
    const errors: string[] = []
    expect(await run(driver, attachedConfig(), errors)).toBe(false)
    expect(errors.join('\n')).toContain('managedServices.postgres')
    expect(errors.join('\n')).toContain("'uptime-status'")
    // The probe ran; the release upload never did.
    expect(driver.uploadRelease).not.toHaveBeenCalled()
  })

  it('installs a Typesense the project owns on the host before checking for it, and stops when the host refuses', async () => {
    const commands: string[][] = []
    const options: Record<string, unknown>[] = []
    const refuse = { value: false }
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      runRemoteDeploy: mock(async (run: { commands: string[], comment?: string }) => {
        commands.push(run.commands)
        options.push(run as Record<string, unknown>)
        const reconcile = run.comment?.startsWith('ts-cloud reconcile tenant Typesense')
        return {
          success: !(reconcile && refuse.value),
          error: reconcile && refuse.value ? 'Typesense on this host belongs to the host owner' : undefined,
          instanceCount: 1,
          perInstance: [{ instanceId: 'i-abc123', status: 'Success', output: 'ts-cloud-service:postgres:present\nts-cloud-service:typesense:present' }],
        }
      }),
    })
    const config = attachedConfig()
    config.infrastructure!.compute!.managedServices = { postgres: true, typesense: { apiKey: 'fixture-typesense-administrator-key-0123456789', dataDir: '/data/typesense', readyTimeoutSeconds: 1200, tenantOwned: true } }
    const errors: string[] = []
    expect(await run(driver, config, errors)).toBe(true)
    const reconcileAt = options.findIndex(run => String(run.comment).startsWith('ts-cloud reconcile tenant Typesense loghq'))
    const probeAt = commands.findIndex(run => run.join('\n').includes('ts_cloud_probe typesense'))
    expect(reconcileAt).toBeGreaterThanOrEqual(0)
    expect(reconcileAt).toBeLessThan(probeAt)
    expect(commands[reconcileAt].join('\n')).toContain("printf '%s\\n' 'loghq' > '/etc/ts-cloud/typesense.owner'")
    expect(options[reconcileAt].timeoutSeconds).toBe(2100)

    refuse.value = true
    const refused: string[] = []
    expect(await run(driver, config, refused)).toBe(false)
    expect(refused.join('\n')).toContain("Reconciling Typesense on 'uptime-status' failed")
    expect(refused.join('\n')).toContain('belongs to the host owner')

    // Declared without tenantOwned, the host's Typesense stays the owner's business.
    commands.length = 0
    options.length = 0
    refuse.value = false
    delete (config.infrastructure!.compute!.managedServices!.typesense as { tenantOwned?: boolean }).tenantOwned
    expect(await run(driver, config, [])).toBe(true)
    expect(options.some(run => String(run.comment).startsWith('ts-cloud reconcile tenant Typesense'))).toBe(false)
  })

  it('proceeds when the host provides what was declared', async () => {
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      runRemoteDeploy: mock(async () => ({
        success: true,
        instanceCount: 1,
        perInstance: [{ instanceId: 'i-abc123', status: 'Success', output: 'ts-cloud-service:postgres:present' }],
      })),
    })
    const errors: string[] = []
    expect(await run(driver, attachedConfig(), errors)).toBe(true)
    expect(errors).toEqual([])
  })

  /**
   * A preflight that cannot get an answer must not become a gate: an older box
   * or a truncated capture would otherwise block deploys that are perfectly
   * fine.
   */
  it('does not block when the probe returns nothing', async () => {
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      runRemoteDeploy: mock(async () => ({
        success: true,
        instanceCount: 1,
        perInstance: [{ instanceId: 'i-abc123', status: 'Success' }],
      })),
    })
    const errors: string[] = []
    expect(await run(driver, attachedConfig(), errors)).toBe(true)
  })

  it('probes nothing for a project that owns its box', async () => {
    const config = attachedConfig()
    delete config.cloud
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    const errors: string[] = []
    expect(await run(driver, config, errors)).toBe(true)
    const commands = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls
      .map((call: any[]) => call[0].commands.join('\n'))
      .join('\n')
    expect(commands).not.toContain('ts_cloud_probe')
  })
})

/**
 * Attaching resolves the owner's box by LISTING the provider with the ATTACHING
 * project's credential, so the owner's box must be visible to it — which on a
 * provider without per-resource scoping means write over every server in the
 * project. Reported so it is a decision rather than a discovery.
 */
describe('deployAllComputeSites attach-mode credential reach', () => {
  function attachedConfig(): CloudConfig {
    return {
      project: { name: 'Log HQ', slug: 'loghq', region: 'fsn1' },
      environments: { production: { type: 'production' } },
      cloud: { provider: 'hetzner', attachTo: 'statushq' },
      sites: { web: { domain: 'loghq.example.com', port: 3000, root: '.output', start: 'bun run server.ts' } },
      infrastructure: { compute: { runtime: 'bun', proxy: { engine: 'rpx' } } },
    }
  }

  async function deployWith(reachable: Array<{ name: string, labels?: Record<string, string> }> | Error) {
    const warnings: string[] = []
    const infos: string[] = []
    const driver = createMockDriver({
      name: 'hetzner',
      usesCloudFormation: false,
      listReachableResources: mock(async () => {
        if (reachable instanceof Error) throw reachable
        return reachable
      }),
    })
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-reach-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')
    process.env.TS_CLOUD_UI_DISABLE = '1'
    const ok = await deployAllComputeSites({
      config: attachedConfig(),
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      tarballForSite: () => tarball,
      logger: {
        info: (message: string) => infos.push(message),
        warn: (message: string) => warnings.push(message),
        error: () => {},
        step: () => {},
        success: () => {},
      },
    }).finally(() => {
      delete process.env.TS_CLOUD_UI_DISABLE
      rmSync(tempDir, { recursive: true, force: true })
    })
    return { ok, warnings: warnings.join('\n'), infos: infos.join('\n') }
  }

  const label = (project: string) => ({ 'ts-cloud/project': project })

  it('warns, naming the servers neither project owns', async () => {
    const { ok, warnings } = await deployWith([
      { name: 'statushq-production-app', labels: label('statushq') },
      { name: 'bughq-production-app', labels: label('bughq') },
      { name: 'stacks-production-app', labels: label('stacks') },
      { name: 'some-legacy-box' },
    ])
    expect(ok).toBe(true)
    expect(warnings).toContain('all 4 server(s)')
    expect(warnings).toContain('bughq: bughq-production-app')
    expect(warnings).toContain('stacks: stacks-production-app')
    expect(warnings).toContain('not managed by ts-cloud: some-legacy-box')
  })

  /**
   * A warning that fires every time is a warning nobody reads: when the reach is
   * exactly the two projects being joined there is nothing to decide.
   */
  it('stays quiet when the reach is only the two projects being joined', async () => {
    const { ok, warnings, infos } = await deployWith([
      { name: 'statushq-production-app', labels: label('statushq') },
      { name: 'loghq-production-app', labels: label('loghq') },
    ])
    expect(ok).toBe(true)
    expect(warnings).toBe('')
    expect(infos).toContain('Nothing outside the two projects being joined is reachable with it.')
  })

  it('never fails the deploy when the credential cannot enumerate', async () => {
    const { ok, warnings } = await deployWith(new Error('403 forbidden'))
    expect(ok).toBe(true)
    expect(warnings).toContain('403 forbidden')
  })

  it('reports nothing for a driver that cannot enumerate at all', async () => {
    const driver = createMockDriver({ name: 'hetzner', usesCloudFormation: false })
    expect(driver.listReachableResources).toBeUndefined()
    const warnings: string[] = []
    const tempDir = mkdtempSync(join(tmpdir(), 'ts-cloud-reach-'))
    const tarball = join(tempDir, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')
    process.env.TS_CLOUD_UI_DISABLE = '1'
    const ok = await deployAllComputeSites({
      config: attachedConfig(),
      environment: 'production',
      driver,
      sha: 'abc',
      runtime: 'bun',
      tarballForSite: () => tarball,
      logger: { info: () => {}, warn: (m: string) => warnings.push(m), error: () => {}, step: () => {}, success: () => {} },
    }).finally(() => {
      delete process.env.TS_CLOUD_UI_DISABLE
      rmSync(tempDir, { recursive: true, force: true })
    })
    expect(ok).toBe(true)
    expect(warnings.join('\n')).not.toContain('credential')
  })
})


describe('compute release background lifecycle', () => {
  for (const kind of ['app', 'static'] as const) for (const selected of [false, true]) it(`${kind} background services drain before pruning with ${selected ? 'selected' : 'default'} Bun`, async () => {
    const driver = createMockDriver()
    const site: SiteConfig = { root: '.', deploy: 'server', scheduler: true, queues: [{ queue: 'reports' }], ...(kind === 'app' ? { start: 'bun server.ts', port: 3000 } : {}), ...(selected ? { backgroundBun: 'runtime/bin/bun' } : {}) }
    const result = await deploySiteRelease(driver, { config, environment: 'production', siteName: 'background', site, slug: 'my-app', sha: 'abc123', runtime: 'bun', localTarballPath: '/tmp/fixture-release.tar.gz' })
    expect(result.success).toBe(true)
    const commands: string[] = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands
    const prune = commands.findIndex(line => line.startsWith('TS_CLOUD_CURRENT=$(readlink -f '))
    for (const unit of ['queue-0', 'scheduler']) {
      const command = `systemctl restart my-app-background-${unit}.service`
      const restart = commands.indexOf(command)
      expect(restart).toBeGreaterThan(-1)
      expect(prune).toBeGreaterThan(restart)
      expect(commands.filter(line => line === command)).toHaveLength(1)
    }
    expect(commands.join('\n')).toContain(selected ? 'ExecStart=/var/www/my-app-background/releases/TS_CLOUD_SELECTED_RELEASE/runtime/bin/bun' : 'ExecStart=/usr/local/bin/bun')
  })
})


describe('removing all managed background services', () => {
  for (const kind of ['app', 'static'] as const) for (const keepRuntimeOption of [false, true]) it(`${kind} removes stale units with runtime option ${keepRuntimeOption}`, async () => {
    const driver = createMockDriver()
    const site: SiteConfig = { root: '.', deploy: 'server', scheduler: false, queues: [], daemons: [], ...(kind === 'app' ? { start: 'bun server.ts', port: 3000 } : {}), ...(keepRuntimeOption ? { backgroundBun: 'runtime/bin/bun' } : {}) }
    const result = await deploySiteRelease(driver, { config, environment: 'production', siteName: 'background', site, slug: 'my-app', sha: 'abc123', runtime: 'bun', localTarballPath: '/tmp/fixture-release.tar.gz' })
    expect(result.success).toBe(true)
    const commands: string[] = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands
    const stop = commands.findIndex(line => line.includes('systemctl stop "$unit"') && line.includes('rm -f'))
    const prune = commands.findIndex(line => line.startsWith('TS_CLOUD_CURRENT=$(readlink -f '))
    expect(stop).toBeGreaterThan(-1)
    expect(prune).toBeGreaterThan(stop)
    expect(commands).toContain('TS_CLOUD_DESIRED=""')
    expect(commands.some(line => line.startsWith('cat > /etc/systemd/system/my-app-background-scheduler.service '))).toBe(false)
  })
})


describe('a commit deployed again', () => {
  it('a background recipe names the folder the box chose', async () => {
    const driver = createMockDriver()
    const site: SiteConfig = { root: '.', deploy: 'server', start: 'bun server.ts', port: 3000, scheduler: true, backgroundBun: 'runtime/bin/bun' }
    await deploySiteRelease(driver, { config, environment: 'production', siteName: 'background', site, slug: 'my-app', sha: 'abc123', runtime: 'bun', localTarballPath: '/tmp/fixture-release.tar.gz' })
    const commands: string[] = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands
    const from = commands.findIndex(line => line.startsWith('sed "s|TS_CLOUD_SELECTED_RELEASE|'))
    const to = commands.indexOf('TS_CLOUD_BACKGROUND_RECIPE_EOF', from)
    expect(from).toBeGreaterThan(-1)
    expect(to).toBeGreaterThan(from)

    const dir = mkdtempSync(join(tmpdir(), 'ts-cloud-recipe-'))
    try {
      const recipe = join(dir, 'recipe.sh')
      const script = ['set -euo pipefail', 'TS_CLOUD_RELEASE_ID=abc123-redeploy', `TS_CLOUD_BG_TMP=${recipe}`, ...commands.slice(from, to + 1)].join('\n')
      expect(Bun.spawnSync(['bash', '-c', script]).exitCode).toBe(0)
      const written = readFileSync(recipe, 'utf8')
      expect(written).toContain('ExecStart=/var/www/my-app-background/releases/abc123-redeploy/runtime/bin/bun')
      expect(written).not.toContain('TS_CLOUD_SELECTED_RELEASE')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a PHP site keeps the replaced copy until php-fpm and its workers restarted', async () => {
    const driver = createMockDriver()
    const site: SiteConfig = { root: '.', deploy: 'server', type: 'laravel', domain: 'app.test', repository: { url: 'git@github.com:acme/app.git' }, queues: [{ queue: 'default' }] }
    const result = await deploySiteRelease(driver, { config, environment: 'production', siteName: 'web', site, slug: 'my-app', sha: 'abc123', runtime: 'bun', localTarballPath: '/tmp/unused.tar.gz' })
    expect(result.success).toBe(true)
    const commands: string[] = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands
    const chosen = commands.indexOf('TS_CLOUD_RELEASE_ID=abc123')
    const wiped = commands.indexOf('rm -rf /var/www/my-app-web/releases/${TS_CLOUD_RELEASE_ID}')
    const fpm = commands.findIndex(line => line.includes('pantry restart php-fpm'))
    const worker = commands.findIndex(line => line.startsWith('systemctl restart my-app-web-queue-'))
    const removed = commands.findIndex(line => line.includes('rm -rf "$TS_CLOUD_TWIN"'))
    expect(chosen).toBeGreaterThan(-1)
    expect(wiped).toBeGreaterThan(chosen)
    expect(fpm).toBeGreaterThan(wiped)
    expect(worker).toBeGreaterThan(fpm)
    expect(removed).toBeGreaterThan(worker)
  })
})

describe('background drain before an existing release directory is replaced', () => {
  for (const kind of ['app', 'static'] as const) for (const selected of [false, true]) it(`${kind} drains existing units before reset with runtime option ${selected}`, async () => {
    const driver = createMockDriver()
    const site: SiteConfig = { root: '.', deploy: 'server', scheduler: true, ...(kind === 'app' ? { start: 'bun server.ts', port: 3000 } : {}), ...(selected ? { backgroundBun: 'runtime/bin/bun' } : {}) }
    const result = await deploySiteRelease(driver, { config, environment: 'production', siteName: 'background', site, slug: 'my-app', sha: 'abc123', runtime: 'bun', localTarballPath: '/tmp/fixture-release.tar.gz' })
    expect(result.success).toBe(true)
    const commands: string[] = (driver.runRemoteDeploy as ReturnType<typeof mock>).mock.calls[0][0].commands
    const stop = commands.findIndex(line => line.includes('systemctl stop "$unit"'))
    const reset = commands.indexOf('rm -rf /var/www/my-app-background/releases/${TS_CLOUD_RELEASE_ID}')
    const guard = commands.findIndex(line => line.startsWith('if [ -e "/var/www/my-app-background/releases/${TS_CLOUD_RELEASE_ID}" ]'))
    expect(guard).toBeGreaterThan(-1)
    expect(stop).toBeGreaterThan(guard)
    expect(reset).toBeGreaterThan(stop)
  })
})
