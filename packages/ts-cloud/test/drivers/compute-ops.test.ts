import type { CloudDriver } from '@ts-cloud/core'
import { describe, expect, it, mock } from 'bun:test'
import { getComputeDeployHistory, latestRpxVersion, rollbackComputeSite, runComputeRecipe, upgradeRpxGateway } from '../../src/drivers/shared/compute-ops'

function mockDriver(targets = [{ id: 'srv-1', publicIp: '203.0.113.1', status: 'running' }]) {
  return {
    name: 'hetzner',
    usesCloudFormation: false,
    getComputeOutputs: mock(async () => ({})),
    uploadRelease: mock(async () => ({ artifactRef: '' })),
    findComputeTargets: mock(async () => targets),
    runRemoteDeploy: mock(async () => ({
      success: true,
      instanceCount: targets.length,
      perInstance: targets.map((t) => ({ instanceId: t.id, status: 'Success', output: 'ok' })),
    })),
  } as unknown as CloudDriver
}

const ctx = (driver: CloudDriver) => ({ driver, slug: 'acme', environment: 'production' as const })

describe('rollbackComputeSite', () => {
  it('discovers the owner fleet and keeps the tenant release during an attached rollback', async () => {
    const driver = mockDriver()
    const res = await rollbackComputeSite({ ...ctx(driver), attachTo: 'shared', stackName: 'acme-prod-v2' }, { siteName: 'main', dryRun: true })
    expect(res.success).toBe(true)
    expect(driver.findComputeTargets).toHaveBeenCalledWith({ slug: 'acme', environment: 'production', role: 'app', attachTo: 'shared', stackName: 'acme-prod-v2', region: undefined })
    const cmd = (driver.runRemoteDeploy as any).mock.calls[0][0].commands.join('\n')
    expect(cmd).toContain('/var/www/acme-main/releases')
    expect(cmd).not.toContain('/var/www/shared-main/')
  })

  it('rolls back a declared PHP site and propagates runtime restart failures', async () => {
    const driver = mockDriver()
    const res = await rollbackComputeSite(ctx(driver), { siteName: 'main', site: { type: 'laravel', domain: 'example.com' } })
    expect(res.success).toBe(true)
    const cmd = (driver.runRemoteDeploy as any).mock.calls[0][0].commands.join('\n')
    expect(cmd).toContain('no release to roll back to')
    expect(cmd).toContain('pantry restart php-fpm')
    expect(cmd).toContain('php artisan queue:restart')
    expect(cmd).toContain('if [ -f /var/www/acme-main/current/artisan ]')
    expect(cmd).toContain('set -euo pipefail')
    expect(cmd).not.toContain('pantry restart php-fpm) 2>/dev/null || true')
  })

  it('never starts PHP services for Bun, static or unspecified sites', async () => {
    for (const site of [undefined, { start: 'bun run server.ts' }, { deploy: 'server' as const, root: 'dist' }]) {
      const driver = mockDriver()
      await rollbackComputeSite(ctx(driver), { siteName: 'main', site })
      const cmd = (driver.runRemoteDeploy as any).mock.calls[0][0].commands.join('\n')
      expect(cmd).not.toContain('php-fpm')
      expect(cmd).not.toContain('artisan')
      expect(cmd).toContain('acme-main')
    }
  })

  it('does not restart PHP during a preview, even for a PHP site', async () => {
    const driver = mockDriver()
    await rollbackComputeSite(ctx(driver), { siteName: 'main', dryRun: true, site: { type: 'laravel', domain: 'example.com' } })
    const cmd = (driver.runRemoteDeploy as any).mock.calls[0][0].commands.join('\n')
    expect(cmd).not.toContain('php-fpm')
    expect(cmd).not.toContain('artisan')
  })

  it('returns a failed PHP restart instead of executing the rest and reporting success', async () => {
    const driver = mockDriver()
    await rollbackComputeSite(ctx(driver), { siteName: 'main', site: { type: 'laravel', domain: 'example.com' } })
    const commands: string[] = (driver.runRemoteDeploy as any).mock.calls[0][0].commands
    // Exercise the actual generated runtime commands in a shell with a failing
    // command-boundary fixture. No service, release or host path is changed.
    const script = ['set -euo pipefail', 'cd() { return 0; }', 'pantry() { return 41; }', ...commands.slice(-2), 'printf unexpected-success'].join('\n')
    const child = Bun.spawn(['bash', '-c', script], { stdout: 'pipe', stderr: 'pipe' })
    expect(await child.exited).toBe(41)
    expect(await new Response(child.stdout).text()).not.toContain('unexpected-success')
  })

  it('targets a specific release id when --to is given', async () => {
    const driver = mockDriver()
    await rollbackComputeSite(ctx(driver), { siteName: 'main', to: 'r-42' })
    const cmd = (driver.runRemoteDeploy as any).mock.calls[0][0].commands.join('\n')
    expect(cmd).toContain('TS_CLOUD_RB_TARGET=/var/www/acme-main/releases/r-42')
    expect(cmd).toContain('mv -Tf /var/www/acme-main/current.tmp /var/www/acme-main/current')
  })

  it('errors clearly when no servers are found', async () => {
    const driver = mockDriver([])
    const res = await rollbackComputeSite(ctx(driver), { siteName: 'main' })
    expect(res.success).toBe(false)
    expect(res.error).toContain("No 'app' servers found")
  })
})

describe('getComputeDeployHistory', () => {
  it('tails the on-box deploy history log', async () => {
    const driver = mockDriver()
    const res = await getComputeDeployHistory(ctx(driver), { siteName: 'main', limit: 5 })
    expect(res.success).toBe(true)
    const cmd = (driver.runRemoteDeploy as any).mock.calls[0][0].commands.join('\n')
    expect(cmd).toContain('tail -n 5 /var/www/acme-main/.ts-cloud/deploy-history.log')
  })
})

describe('runComputeRecipe', () => {
  it('runs the recipe body across servers with markers', async () => {
    const driver = mockDriver()
    const res = await runComputeRecipe(ctx(driver), {
      name: 'clear-cache',
      script: ['php artisan cache:clear'],
      user: 'www-data',
    })
    expect(res.success).toBe(true)
    const cmd = (driver.runRemoteDeploy as any).mock.calls[0][0].commands.join('\n')
    expect(cmd).toContain('__TS_CLOUD_RECIPE_BEGIN__ clear-cache (user=www-data)')
    expect(cmd).toContain('php artisan cache:clear')
  })
})

describe('upgradeRpxGateway', () => {
  it('leaves a gateway others share alone unless told', async () => {
    const driver = mockDriver()
    const refused = await upgradeRpxGateway({ ...ctx(driver), attachTo: 'shared' }, { version: '0.11.70' })
    expect(refused).toMatchObject({ success: false, error: expect.stringContaining("belongs to 'shared'") })
    expect(driver.runRemoteDeploy).not.toHaveBeenCalled()

    expect((await upgradeRpxGateway({ ...ctx(driver), attachTo: 'shared' }, { version: '0.11.70', shared: true })).success).toBe(true)
    expect((await upgradeRpxGateway(ctx(driver), { version: '0.11.70' })).success).toBe(true)
    expect((driver.runRemoteDeploy as any).mock.calls[0][0].commands.join('\n')).toContain('@stacksjs/rpx@0.11.70')
  })

  it('takes an exact version only, and finds the newest one', async () => {
    expect(upgradeRpxGateway(ctx(mockDriver()), { version: 'latest' })).rejects.toThrow('exact published version')
    const npm = (body: object, status = 200) => (async () => Response.json(body, { status })) as unknown as typeof fetch
    expect(await latestRpxVersion(npm({ version: '0.11.70' }))).toBe('0.11.70')
    expect(latestRpxVersion(npm({}, 503))).rejects.toThrow('HTTP 503')
  })

  it('reports a server it cannot find', async () => {
    expect(await upgradeRpxGateway(ctx(mockDriver([])), { version: '0.11.70' })).toMatchObject({ success: false, error: expect.stringContaining('No \'app\' servers') })
  })
})
