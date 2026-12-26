import type { ComputeProxyConfig, SiteConfig } from '@ts-cloud/core'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRpxConfig, buildRpxFragmentRefreshScript, buildRpxProvisionScript, renderRpxAssembler } from '../../src/drivers/shared/rpx-gateway'
import { buildDrainSourceScript } from '../../src/operations/site-move'

const proxy: ComputeProxyConfig = { engine: 'rpx' }

/**
 * Runs the real generated launcher as a process, and the real generated deploy
 * scripts against it. Only rpx itself, systemd and flock are stand-ins.
 */
describe('route changes on a running gateway', () => {
  let root: string
  let bin: string
  let gateway: Bun.Subprocess | undefined

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'rpx-live-')))
    bin = join(root, 'bin')
    await Promise.all([mkdir(bin), mkdir(join(root, 'etc/sites.d'), { recursive: true }), mkdir(join(root, 'node_modules/@stacksjs/rpx'), { recursive: true })])
    // Accepts a new configuration the way rpx does, and records what it serves.
    await writeFile(join(root, 'node_modules/@stacksjs/rpx/index.ts'), `
import { appendFileSync, existsSync } from 'node:fs'
const root = ${JSON.stringify(root)}
const record = (how, config) => appendFileSync(root + '/served', how + ' ' + config.proxies.map(p => p.to + '=' + p.from).join(',') + '\\n')
export async function startProxies(config) {
  Bun.serve({ port: 0, fetch: () => new Response() })
  record('start', config)
  if (existsSync(root + '/old-rpx')) return undefined
  return {
    async reload(next) {
      if (existsSync(root + '/needs-restart')) return { status: 'restart', reason: 'new certificate for a.com' }
      if (next.proxies.some(p => String(p.from).endsWith(':666'))) throw new Error('bad upstream')
      record('reload', next)
      return { status: 'applied' }
    },
  }
}
`)
    await writeFile(join(bin, 'flock'), '#!/bin/bash\nexit 0\n', { mode: 0o755 })
    await writeFile(join(bin, 'systemctl'), `#!/bin/bash
case "$1" in
  is-active) kill -0 "$(cat ${root}/pid 2>/dev/null)" 2>/dev/null ;;
  show) case "$*" in *MainPID*) cat ${root}/pid ;; *) echo RPX_HTTP2=0 ;; esac ;;
  restart) echo restart >> ${root}/restarts ;;
esac
`, { mode: 0o755 })
  })

  afterEach(async () => {
    gateway?.kill('SIGKILL')
    await gateway?.exited
    gateway = undefined
    await rm(root, { recursive: true, force: true })
  })

  const local = (script: string) => script
    .replaceAll('/run/rpx-gateway.status', `${root}/status`)
    .replaceAll('/opt/rpx-gateway', `${root}/install`)
    .replaceAll('/etc/systemd/system', `${root}/units`)
    .replaceAll('/etc/rpx', `${root}/etc`)
    .replaceAll('/usr/local/bin/bun', process.execPath)

  /** Relocating the paths changes the files, so it has to change their digest as well. */
  function relocated(script: string): string {
    const digest = (text: string) => new Bun.CryptoHasher('sha256').update(['TS_CLOUD_RPX_EOF', 'TS_CLOUD_RPX_UNIT_EOF']
      .map(end => text.split(`<<'${end}'\n`)[1].split(`${end}\n`)[0]).join('')).digest('hex')
    expect(script).toContain(digest(script))
    return local(script).replaceAll(digest(script), digest(local(script)))
  }

  async function run(commands: string[] | string): Promise<{ code: number, output: string }> {
    const child = Bun.spawn(['bash', '-c', local(Array.isArray(commands) ? commands.join('\n') : commands)], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, stdout: 'pipe', stderr: 'pipe' })
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    return { code: await child.exited, output: out + err }
  }

  function deploy(slug: string, port: number) {
    const sites = { main: { root: '.', domain: `${slug}.com`, start: 'bun run start', port } as SiteConfig }
    return run(buildRpxFragmentRefreshScript({ slug, config: buildRpxConfig(sites, { proxy }) }))
  }

  async function start(): Promise<void> {
    await writeFile(join(root, 'gateway.ts'), local(renderRpxAssembler()))
    gateway = Bun.spawn([process.execPath, join(root, 'gateway.ts')], { stdout: Bun.file(join(root, 'log')), stderr: Bun.file(join(root, 'log')) })
    await writeFile(join(root, 'pid'), String(gateway.pid))
    for (let i = 0; i < 100 && !existsSync(join(root, 'served')); i++) await Bun.sleep(50)
    await Bun.sleep(100)
  }

  const read = (file: string) => readFile(join(root, file), 'utf8').catch(() => '')
  const served = async () => (await read('served')).trim().split('\n').at(-1)!

  it('swaps routes in the running process, for one site at a time', async () => {
    await deploy('a', 3000)
    await rm(join(root, 'restarts'), { force: true })
    await start()

    const moved = await deploy('a', 3001)
    expect(moved.code, moved.output).toBe(0)
    expect(moved.output).toContain('without a restart')
    expect(await served()).toContain('a.com=localhost:3001')
    await deploy('b', 4000)
    expect(await served()).toStartWith('reload ')
    expect(await served()).toContain('a.com=localhost:3001')
    expect(await served()).toContain('b.com=localhost:4000')
    expect((await deploy('b', 4000)).output).toContain('unchanged')

    expect(await read('restarts')).toBe('')
    expect((await readdir(join(root, 'etc/sites.d'))).sort()).toEqual(['a.json', 'b.json'])
  })

  it('answers every deploy that lands at the same moment', async () => {
    await start()
    const outcomes = await Promise.all(['a', 'b', 'c', 'd'].map((slug, i) => deploy(slug, 3000 + i)))
    for (const { code, output } of outcomes) {
      expect(code, output).toBe(0)
      expect(output).toContain('without a restart')
    }
    for (const slug of ['a', 'b', 'c', 'd']) expect(await served()).toContain(`${slug}.com=`)
    expect(await read('restarts')).toBe('')
  })

  it('refuses a configuration the gateway cannot serve, and puts the old routes back', async () => {
    await deploy('a', 3000)
    await start()
    const good = await read('etc/sites.d/a.json')
    const before = await read('restarts')

    const bad = await deploy('a', 666)
    expect(bad.code).toBe(1)
    expect(bad.output).toContain('refused the new routes: Error: bad upstream')
    expect(await read('etc/sites.d/a.json')).toBe(good)
    expect((await deploy('new', 666)).code).toBe(1)
    expect(await readdir(join(root, 'etc/sites.d'))).toEqual(['a.json'])
    expect(await read('restarts')).toBe(before)
    expect((await deploy('a', 3002)).output).toContain('without a restart')
  })

  it('keeps a site on its previous routes while its fragment is corrupt', async () => {
    await deploy('a', 3000)
    await start()
    await writeFile(join(root, 'etc/sites.d/a.json'), '{ not json')
    expect((await deploy('b', 4000)).output).toContain('without a restart')
    expect(await served()).toContain('a.com=localhost:3000')
    expect(await served()).toContain('b.com=localhost:4000')
  })

  it('restarts when a new certificate has to be loaded', async () => {
    await start()
    await writeFile(join(root, 'needs-restart'), '')
    const outcome = await deploy('a', 3000)
    expect(outcome.code, outcome.output).toBe(0)
    expect(outcome.output).toContain('restarting the shared gateway: new certificate for a.com')
    expect(outcome.output).not.toContain('gateway:upgrade')
    expect(await read('restarts')).toBe('restart\n')
  })

  it('restarts a gateway whose rpx cannot reload', async () => {
    await writeFile(join(root, 'old-rpx'), '')
    await start()
    expect((await deploy('a', 3000)).code).toBe(0)
    expect(await read('restarts')).toBe('restart\n')
    expect(gateway!.exitCode).toBeNull()
  })

  it('never signals a gateway that did not say it can reload', async () => {
    gateway = Bun.spawn(['sleep', '60'])
    await writeFile(join(root, 'pid'), String(gateway.pid))
    await writeFile(join(root, 'status'), '1 0 ready\n\n')
    const outcome = await deploy('a', 3000)
    expect(outcome.code, outcome.output).toBe(0)
    expect(outcome.output).toContain('[ts-cloud] this gateway cannot change routes while running')
    expect(outcome.output).toContain('cloud gateway:upgrade')
    expect(await read('restarts')).toBe('restart\n')
    expect(gateway.exitCode).toBeNull()
  })

  it('takes a moved site out of the running gateway', async () => {
    await deploy('hq', 3000)
    await deploy('b', 4000)
    await start()
    await rm(join(root, 'restarts'), { force: true })
    const outcome = await run(buildDrainSourceScript('hq', 'main'))
    expect(outcome.code, outcome.output).toBe(0)
    expect(await served()).not.toContain('hq.com')
    expect(await served()).toContain('b.com=')
    expect(await read('restarts')).toBe('')
  })

  it('lets the owner publish routes without replacing an unchanged runtime', async () => {
    const tools = `
fuser() { :; }
bun() {
  case "$1" in
    add) mkdir -p node_modules/@stacksjs/rpx; cat ${root}/lock > bun.lock ;;
    build) echo built >> ${root}/builds; while [ "$1" != --outfile ]; do shift; done; echo binary > "$2" ;;
    --version) echo 1.0.0 ;;
    *) command ${process.execPath} "$@" ;;
  esac
}
`
    await Promise.all([mkdir(join(root, 'install')), mkdir(join(root, 'units')), writeFile(join(root, 'lock'), 'rpx 1')])
    const provision = async (port: number, custom: ComputeProxyConfig = proxy) => {
      const sites = { main: { root: '.', domain: 'a.com', start: 'bun run start', port } as SiteConfig }
      const { onDemandTls: _tls, ...config } = buildRpxConfig(sites, { proxy: custom })
      const outcome = await run(tools + relocated(buildRpxProvisionScript({ proxy: custom, config, slug: 'a', bunBin: 'bun' }).join('\n')))
      expect(outcome.code, outcome.output).toBe(0)
      return (await read('restarts')).split('\n').length - 1
    }

    expect(await provision(3000)).toBe(1)
    await start()
    expect(await provision(3000)).toBe(1)
    expect(await provision(3001)).toBe(1)
    expect(await served()).toStartWith('reload a.com=localhost:3001')
    expect(await read('builds')).toBe('built\n')

    await writeFile(join(root, 'lock'), 'rpx 2')
    expect(await provision(3001)).toBe(2)
    expect(await provision(3001, { ...proxy, memoryMax: '900M' })).toBe(3)
    expect(await provision(3001, { ...proxy, memoryMax: '900M' })).toBe(3)
  })
})
