import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { parseDeployHistory } from '../../src/deploy/dashboard-data-server'
import { buildSiteDeployScript, buildStaticSiteDeployScript } from '../../src/drivers/shared/deploy-script'
import { buildDeployHistoryHeader, deployHistoryPath } from '../../src/drivers/shared/releases'

// Whole deploys, several to a test: about a second when idle, longer on a loaded runner.
setDefaultTimeout(20_000)

/**
 * Runs the whole emitted deploy, the history header and the artifact together.
 *
 * Each passed its own tests while no deploy that got as far as unpacking was
 * ever recorded: both set `trap ... EXIT`, and bash keeps only the last one.
 */
const dirs: string[] = []

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ts-cloud-history-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

// GNU `mv -T`, `flock` and systemd do not exist on a developer's Mac; the boxes have them.
const SHIMS = [
  'flock() { :; }',
  'mv() { case "$1" in -Tf) rm -f "$3"; command mv "$2" "$3" ;; *) command mv "$@" ;; esac; }',
]

interface Steps { preStartCommands?: string[], postActivateCommands?: string[] }

/** Everything `deploySite` sends for a static site, up to the web server. */
function deployScript(base: string, commit: string, steps: Steps = {}): string {
  const slug = base.split('/').pop()!
  const art = join(base, 'art')
  mkdirSync(art, { recursive: true })
  writeFileSync(join(art, 'index.html'), commit)
  return [
    ...SHIMS,
    ...buildDeployHistoryHeader(base, { releaseId: commit, commit, branch: 'main' }),
    ...buildStaticSiteDeployScript({
      slug,
      siteName: 'docs',
      appDir: base,
      releaseId: commit,
      artifactFetch: [`tar czf /tmp/${slug}-docs-${commit}-release.tar.gz -C ${art} .`],
      ...steps,
    }),
  ].join('\n')
}

function deploy(base: string, commit: string, steps?: Steps): number | null {
  return Bun.spawnSync(['bash', '-c', deployScript(base, commit, steps)], { stdout: 'ignore', stderr: 'ignore' }).exitCode
}

/** The history as the dashboard reads it, oldest first. */
function history(base: string): Array<Record<string, unknown>> {
  const file = deployHistoryPath(base)
  const lines = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []
  return lines.flatMap(line => parseDeployHistory(`DEPLOY=docs\t${line}`)).map(({ release, status, rc }) => ({ release, status, rc }))
}

describe('deploy history, executed with a deploy', () => {
  it('records a deploy that went live, under the folder it went live in', () => {
    const base = sandbox()

    expect(deploy(base, 'abc1234')).toBe(0)
    expect(deploy(base, 'def5678')).toBe(0)
    expect(deploy(base, 'def5678')).toBe(0)

    expect(history(base)).toEqual([
      { release: 'abc1234', status: 'success', rc: '0' },
      { release: 'def5678', status: 'success', rc: '0' },
      { release: 'def5678-redeploy', status: 'success', rc: '0' },
    ])
  })

  it('records a deploy that failed while building, and still removes what it built', () => {
    const base = sandbox()
    deploy(base, 'abc1234')

    expect(deploy(base, 'def5678', { preStartCommands: ['exit 7'] })).toBe(7)

    expect(history(base).at(-1)).toEqual({ release: 'def5678', status: 'failed', rc: '7' })
    expect(readdirSync(join(base, 'releases'))).toEqual(['abc1234'])
    expect(readlinkSync(join(base, 'current'))).toEndWith('/abc1234')
  })

  it('records a deploy that failed after going live, and keeps the live release', () => {
    const base = sandbox()

    expect(deploy(base, 'abc1234', { postActivateCommands: ['exit 3'] })).toBe(3)

    expect(history(base)).toEqual([{ release: 'abc1234', status: 'failed', rc: '3' }])
    expect(readFileSync(join(base, 'current', 'index.html'), 'utf8')).toBe('abc1234')
  })

  // Bash runs the EXIT trap of a killed script with `$?` at 0. SIGPIPE is a lost connection.
  for (const [signal, code] of [['SIGTERM', 143], ['SIGHUP', 129], ['SIGPIPE', 141]] as const) {
    it(`records a deploy stopped by ${signal} as failed, and removes what it built`, async () => {
      const base = sandbox()
      deploy(base, 'abc1234')
      const building = join(base, 'building')
      const child = Bun.spawn(['bash', '-c', deployScript(base, 'def5678', { preStartCommands: [`sh -c 'touch ${building}; exec sleep 20'`] })], { stdout: 'ignore', stderr: 'ignore', detached: true })
      for (let tries = 0; !existsSync(building) && tries < 200; tries++) await Bun.sleep(25)
      // The whole group, as GNU `timeout` does when a deploy runs out of time.
      process.kill(-child.pid, signal)
      // The group includes the log writer, so bash may see its broken pipe first.
      const exited = await child.exited
      expect([code, 141]).toContain(exited)

      expect(history(base).at(-1)).toEqual({ release: 'def5678', status: 'failed', rc: String(exited) })
      expect(readdirSync(join(base, 'releases'))).toEqual(['abc1234'])
    })
  }

  it('leaves room for one exit handler only, in an app deploy as well', () => {
    const script = [
      ...buildDeployHistoryHeader('/var/www/app', { releaseId: 'abc1234' }),
      ...buildSiteDeployScript({ slug: 'fixture', siteName: 'app', appDir: '/var/www/app', releaseId: 'abc1234', artifactFetch: [], execStart: 'bun app.ts', envEntries: {}, port: 3000 }),
    ].join('\n')

    expect([...new Set(script.match(/^\s*trap [^-].* EXIT$/gm))]).toEqual(['trap ts_cloud_on_exit EXIT'])
  })
})
