import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'bun:test'
import { buildStaticSiteDeployScript } from '../../src/drivers/shared/deploy-script'
import { DEFAULT_KEEP_RELEASES, buildIsReleaseLive, buildPruneReleases, buildRecordPreviousRelease, buildRemoveTwinRelease, buildResetReleaseDir, buildRollbackPlanScript, buildSelectRelease, buildStrandedReleaseTrap, previousReleasePath, releasePaths, SELECTED_RELEASE_ID } from '../../src/drivers/shared/releases'

/**
 * These run the emitted shell instead of asserting on its text.
 *
 * The string assertions elsewhere in this suite passed against a version of
 * `buildResetReleaseDir` that deleted the live release: it compared a
 * `readlink -f`'d `current` against the *literal* release path, and on any
 * machine where an ancestor is a symlink (macOS `/tmp` → `/private/tmp`, or a
 * `/var/www` moved onto a data volume) the two spellings differ, so the guard
 * missed and the else-branch wiped the directory the site was served from.
 * Only executing it catches that.
 */
const dirs: string[] = []

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ts-cloud-release-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

/** Put releases on disk, oldest first, and make one of them live. */
function deployed(base: string, ids: string[], live: string): void {
  ids.forEach((id, index) => {
    const dir = join(base, 'releases', id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'marker.txt'), id)
    utimesSync(dir, 1000 + index, 1000 + index)
  })
  symlinkSync(join(base, 'releases', live), join(base, 'current'))
}

function bash(lines: string[]): { code: number, stdout: string, stderr: string } {
  const proc = Bun.spawnSync(['bash', '-c', ['set -euo pipefail', ...lines].join('\n')], { stderr: 'pipe', stdout: 'pipe' })
  return { code: proc.exitCode ?? -1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
}

/** What a deploy of `commit` does to the release folders, up to going live. */
const stage = (base: string, commit: string): string[] => [
  ...buildSelectRelease(base, commit),
  ...buildResetReleaseDir(releasePaths(base, SELECTED_RELEASE_ID)),
  `printf NEW > ${releasePaths(base, SELECTED_RELEASE_ID).release}/marker.txt`,
]

const read = (base: string, id: string): string => readFileSync(join(base, 'releases', id, 'marker.txt'), 'utf8')

describe('choosing a release folder, executed', () => {
  it('unpacks the live commit beside itself, and leaves the live folder alone', () => {
    const base = sandbox()
    deployed(base, ['old999', 'abc123'], 'abc123')

    expect(bash(stage(base, 'abc123')).code).toBe(0)

    expect(read(base, 'abc123')).toBe('abc123')
    expect(read(base, 'abc123-redeploy')).toBe('NEW')
  })

  it('goes back to the plain name when the second copy is the live one', () => {
    const base = sandbox()
    deployed(base, ['abc123-redeploy'], 'abc123-redeploy')

    expect(bash(stage(base, 'abc123')).code).toBe(0)

    expect(read(base, 'abc123-redeploy')).toBe('abc123-redeploy')
    expect(read(base, 'abc123')).toBe('NEW')
  })

  it('names a commit that is not live after itself, whatever was there before', () => {
    const base = sandbox()
    deployed(base, ['abc123', 'old999'], 'old999')

    expect(bash(stage(base, 'abc123')).code).toBe(0)

    expect(read(base, 'abc123')).toBe('NEW')
    expect(existsSync(join(base, 'releases', 'abc123-redeploy'))).toBe(false)
    expect(read(base, 'old999')).toBe('old999')
  })

  it('works on a first deploy, with nothing live', () => {
    const base = sandbox()
    mkdirSync(join(base, 'releases'), { recursive: true })
    expect(bash(stage(base, 'abc123')).code).toBe(0)
    expect(read(base, 'abc123')).toBe('NEW')
  })

  it('knows the live release when an ancestor directory is a symlink', () => {
    const real = sandbox()
    const link = `${real}-link`
    symlinkSync(real, link)
    dirs.push(link)
    deployed(real, ['abc123'], 'abc123')

    // Deploy addressing the site through the symlinked path.
    expect(bash(stage(link, 'abc123')).code).toBe(0)

    expect(read(real, 'abc123')).toBe('abc123')
    expect(read(real, 'abc123-redeploy')).toBe('NEW')
  })

  it('refuses to empty the live folder even when it is asked to', () => {
    const base = sandbox()
    deployed(base, ['abc123'], 'abc123')

    const result = bash(buildResetReleaseDir(releasePaths(base, 'abc123')))

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('refusing to unpack over the live release')
    expect(read(base, 'abc123')).toBe('abc123')
  })

  it('keeps the live copy when a redeploy of it fails before going live', () => {
    const base = sandbox()
    deployed(base, ['abc123'], 'abc123')

    const result = bash([...stage(base, 'abc123'), buildStrandedReleaseTrap(releasePaths(base, SELECTED_RELEASE_ID)), 'false'])

    expect(result.code).toBe(1)
    expect(readdirSync(join(base, 'releases'))).toEqual(['abc123'])
    expect(readFileSync(join(base, 'current', 'marker.txt'), 'utf8')).toBe('abc123')
  })
})

describe('what a redeploy leaves behind, executed', () => {
  /** A finished redeploy of the live commit, keeping `keep` releases. */
  function redeploy(base: string, commit: string, keep: number): void {
    const paths = releasePaths(base, SELECTED_RELEASE_ID)
    const result = bash([
      `TS_CLOUD_PREV_CURRENT="$(readlink ${paths.current})"`,
      ...stage(base, commit),
      `ln -sfn ${paths.release} ${paths.current}`,
      ...buildRecordPreviousRelease(paths),
      ...buildPruneReleases(paths, keep),
      ...buildRemoveTwinRelease(paths),
    ])
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
  }

  it('removes the copy it replaced without taking a rollback slot', () => {
    const base = sandbox()
    deployed(base, ['one111', 'two222', 'abc123'], 'abc123')

    redeploy(base, 'abc123', 3)

    expect(readdirSync(join(base, 'releases')).sort()).toEqual(['abc123-redeploy', 'one111', 'two222'])
    expect(readFileSync(join(base, 'current', 'marker.txt'), 'utf8')).toBe('NEW')
  })

  it('still rolls back to different code, not to the copy it replaced', () => {
    const base = sandbox()
    deployed(base, ['one111', 'two222', 'abc123'], 'abc123')
    mkdirSync(join(base, '.ts-cloud'), { recursive: true })
    // Not the newest folder, so only the record can lead there.
    writeFileSync(previousReleasePath(base), 'one111\n')

    redeploy(base, 'abc123', 3)

    expect(readFileSync(previousReleasePath(base), 'utf8').trim()).toBe('one111')
    expect(bash(buildRollbackPlanScript(releasePaths(base, 'unused'))).stdout).toContain('would roll back from abc123-redeploy to one111')
  })

  it('keeps the live release and the one before it by default', () => {
    const base = sandbox()
    deployed(base, ['one111', 'two222', 'three333'], 'three333')

    redeploy(base, 'four444', DEFAULT_KEEP_RELEASES)

    expect(readdirSync(join(base, 'releases')).sort()).toEqual(['four444', 'three333'])
    expect(readFileSync(previousReleasePath(base), 'utf8').trim()).toBe('three333')
  })

  it('keeps the release that was serving after a rollback, though a newer one exists', () => {
    const base = sandbox()
    // `bad222` went out last and was rolled back, so `good111` is live and older.
    deployed(base, ['old000', 'good111', 'bad222'], 'good111')

    redeploy(base, 'fix333', DEFAULT_KEEP_RELEASES)

    expect(readdirSync(join(base, 'releases')).sort()).toEqual(['bad222', 'fix333', 'good111'])
    expect(bash(buildRollbackPlanScript(releasePaths(base, 'unused'))).stdout).toContain('would roll back from fix333 to good111')
  })

  it('finds a commit under its second name when asked to roll back to it', () => {
    const base = sandbox()
    deployed(base, ['abc123-redeploy', 'new777'], 'new777')

    expect(bash(buildRollbackPlanScript(releasePaths(base, 'unused'), { to: 'abc123' })).stdout).toContain('would roll back from new777 to abc123-redeploy')
  })

  it('says a commit is live already when its second copy is', () => {
    const base = sandbox()
    deployed(base, ['one111', 'abc123-redeploy'], 'abc123-redeploy')

    const result = bash(buildRollbackPlanScript(releasePaths(base, 'unused'), { to: 'abc123' }))
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('is already the live release')
  })
})

describe('a static site redeployed, executed', () => {
  // GNU `mv -T` and `flock` do not exist on a developer's Mac; the boxes have both.
  const SHIMS = [
    'flock() { :; }',
    'mv() { case "$1" in -Tf) rm -f "$3"; command mv "$2" "$3" ;; *) command mv "$@" ;; esac; }',
  ]

  it('serves the old files until the new ones are built, then the new ones', () => {
    const base = sandbox()
    const art = join(base, 'art')
    mkdirSync(art)
    const deploy = (body: string) => {
      writeFileSync(join(art, 'index.html'), body)
      const tarball = `/tmp/${base.split('/').pop()}-docs-abc123-release.tar.gz`
      const script = buildStaticSiteDeployScript({
        slug: base.split('/').pop(),
        siteName: 'docs',
        appDir: base,
        releaseId: 'abc123',
        artifactFetch: [`tar czf ${tarball} -C ${art} .`],
        // While the site is being built on the box, visitors see the last one.
        preStartCommands: [`cat ${base}/current/index.html > ${base}/during.txt 2>/dev/null || true`],
      })
      const result = bash([...SHIMS, ...script])
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      return { during: readFileSync(join(base, 'during.txt'), 'utf8'), after: readFileSync(join(base, 'current', 'index.html'), 'utf8'), live: readlinkSync(join(base, 'current')).split('/').pop() }
    }

    deploy('first')
    expect(deploy('second')).toEqual({ during: 'first', after: 'second', live: 'abc123-redeploy' })
    expect(deploy('third')).toEqual({ during: 'second', after: 'third', live: 'abc123' })
    expect(readdirSync(join(base, 'releases'))).toEqual(['abc123'])
  })
})

describe('is this release live, executed', () => {
  it('reports not-live when there is no current symlink at all', () => {
    const base = sandbox()
    const paths = releasePaths(base, 'abc123')

    const script = ['set -euo pipefail', ...buildIsReleaseLive(paths), 'printf %s "$TS_CLOUD_IS_LIVE"'].join('\n')
    const proc = Bun.spawnSync(['bash', '-c', script], { stdout: 'pipe', stderr: 'pipe' })

    expect(proc.stdout.toString()).toBe('no')
  })
})

/**
 * The trap that cleans up a half-built release has to decide "is this release
 * live?" when it fires, not when it is armed. A deploy arms it at the top and
 * activates the release much later; a value computed up front says "not live"
 * for the rest of the script, so a failure in any step after activation would
 * delete the release the site had just started serving.
 */
describe('stranded-release trap, executed', () => {
  async function runDeploy(base: string, releaseId: string, options: { activate: boolean, fail: boolean }): Promise<void> {
    const paths = releasePaths(base, releaseId)

    const script = [
      'set -euo pipefail',
      buildStrandedReleaseTrap(paths),
      `mkdir -p ${paths.release}`,
      `printf NEW > ${paths.release}/marker.txt`,
      ...(options.activate ? [`ln -sfn ${paths.release} ${paths.current}`] : []),
      ...(options.fail ? ['false'] : []),
    ].join('\n')

    Bun.spawnSync(['bash', '-c', script], { stderr: 'pipe', stdout: 'pipe' })
  }

  it('keeps a release that had already gone live when a later step fails', async () => {
    const base = sandbox()
    mkdirSync(join(base, 'releases'), { recursive: true })

    await runDeploy(base, 'abc123', { activate: true, fail: true })

    // The site is serving this release; the failure must not have taken it away.
    expect(existsSync(join(base, 'releases', 'abc123', 'marker.txt'))).toBe(true)
    expect(readFileSync(join(base, 'current', 'marker.txt'), 'utf8')).toBe('NEW')
  })

  it('removes a release that failed before it went live', async () => {
    const base = sandbox()
    mkdirSync(join(base, 'releases'), { recursive: true })

    await runDeploy(base, 'abc123', { activate: false, fail: true })

    // Nothing points at it and it never served: rollback must not find it.
    expect(existsSync(join(base, 'releases', 'abc123'))).toBe(false)
  })

  it('leaves a successful deploy alone', async () => {
    const base = sandbox()
    mkdirSync(join(base, 'releases'), { recursive: true })

    await runDeploy(base, 'abc123', { activate: true, fail: false })

    expect(readFileSync(join(base, 'releases', 'abc123', 'marker.txt'), 'utf8')).toBe('NEW')
  })
})
