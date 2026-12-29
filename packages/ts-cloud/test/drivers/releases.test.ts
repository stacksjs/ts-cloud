import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildActivateRelease,
  buildDisableStaleInstances,
  buildDeployHistoryHeader,
  buildEnsureReleaseLayout,
  buildLinkSharedPaths,
  buildPruneReleases,
  buildRetireSupersededFailedInstances,
  buildRollbackScript,
  buildSiteOwnerGuard,
  DEFAULT_SHARED_PATHS,
  deployHistoryPath,
  deployLogPath,
  previousReleasePath,
  releasePaths,
  siteOwnerPath,
} from '../../src/drivers/shared/releases'
import { buildGitCheckoutScript } from '../../src/drivers/shared/git-deploy'

const paths = releasePaths('/var/www/app', '20240601120000')

describe('buildRollbackScript', () => {
  it('rolls back to the previous release atomically when no target given', () => {
    const s = buildRollbackScript(paths).join('\n')
    expect(s).toContain('readlink -f /var/www/app/current')
    expect(s).toContain('no release to roll back to')
    expect(s).toContain('mv -Tf /var/www/app/current.tmp /var/www/app/current')
  })

  it('rolls back to a specific release id, guarding for existence', () => {
    const s = buildRollbackScript(paths, { to: 'r-old' }).join('\n')
    expect(s).toContain('TS_CLOUD_RB_TARGET=/var/www/app/releases/r-old')
    expect(s).toContain('[ -d "$TS_CLOUD_RB_TARGET" ]')
    expect(s).toContain('ln -sfn "$TS_CLOUD_RB_TARGET" /var/www/app/current.tmp')
    expect(s).toContain('mv -Tf /var/www/app/current.tmp /var/www/app/current')
  })

  it('guards the retire-instances grep so an empty match list cannot fail the rollback under set -euo pipefail', () => {
    const script = buildRollbackScript(paths, { unitBase: 'myapp-web' })
    const joined = script.join('\n')
    // The instance-retire pipeline wraps grep in a brace group so `|| true`
    // guards only the grep — otherwise grep exits 1 when there is nothing to
    // retire and fails the rollback after current has already flipped.
    expect(joined).toContain(
      '| { grep -v "^myapp-web@${TS_CLOUD_RB_ID}.service$" || true; } | while read -r TS_CLOUD_U',
    )
    for (const line of script) {
      if (line.includes('grep -v')) expect(line).toContain('|| true')
    }
  })
})

describe('releasePaths', () => {
  it('derives the standard layout', () => {
    expect(paths.releases).toBe('/var/www/app/releases')
    expect(paths.shared).toBe('/var/www/app/shared')
    expect(paths.current).toBe('/var/www/app/current')
    expect(paths.release).toBe('/var/www/app/releases/20240601120000')
  })

  it('strips a trailing slash from the base', () => {
    expect(releasePaths('/var/www/app/', 'r1').release).toBe('/var/www/app/releases/r1')
  })
})

describe('buildEnsureReleaseLayout', () => {
  it('creates the Laravel storage skeleton and a shared .env placeholder', () => {
    const script = buildEnsureReleaseLayout(paths, DEFAULT_SHARED_PATHS).join('\n')
    expect(script).toContain('mkdir -p /var/www/app/releases /var/www/app/shared')
    expect(script).toContain('/var/www/app/shared/storage/framework/views')
    expect(script).toContain('touch /var/www/app/shared/.env')
  })
})

describe('buildLinkSharedPaths', () => {
  it('symlinks shared storage and .env into the release', () => {
    const script = buildLinkSharedPaths(paths, DEFAULT_SHARED_PATHS).join('\n')
    expect(script).toContain('ln -sfn /var/www/app/shared/storage /var/www/app/releases/20240601120000/storage')
    expect(script).toContain('ln -sfn /var/www/app/shared/.env /var/www/app/releases/20240601120000/.env')
    expect(script).toContain('rm -rf /var/www/app/releases/20240601120000/storage')
  })
})

describe('buildActivateRelease', () => {
  it('flips current atomically via a temp symlink + mv -T', () => {
    const script = buildActivateRelease(paths)
    expect(script[0]).toBe('ln -sfn /var/www/app/releases/20240601120000 /var/www/app/current.tmp')
    expect(script[1]).toBe('mv -Tf /var/www/app/current.tmp /var/www/app/current')
  })
})

describe('buildPruneReleases', () => {
  it('keeps the newest N releases and never deletes the live one', () => {
    expect(buildPruneReleases(paths, 4).join('\n')).toContain('tail -n +5')
    expect(buildPruneReleases(paths, 2).join('\n')).toContain('tail -n +3')
    expect(buildPruneReleases(paths, 4).join('\n')).toContain('readlink -f /var/www/app/current')
  })
})

describe('buildGitCheckoutScript', () => {
  it('shallow-clones the branch tip when no commit is pinned', () => {
    const script = buildGitCheckoutScript({
      repository: { url: 'git@github.com:acme/app.git', branch: 'main' },
      releaseDir: paths.release,
    }).join('\n')
    expect(script).toContain(
      "git clone -q --depth 1 --branch 'main' 'git@github.com:acme/app.git' /var/www/app/releases/20240601120000",
    )
    expect(script).toContain('rev-parse HEAD > /var/www/app/releases/20240601120000/.ts-cloud-sha')
  })

  it('fetches a pinned commit reproducibly', () => {
    const script = buildGitCheckoutScript({
      repository: { url: 'https://github.com/acme/app.git' },
      releaseDir: paths.release,
      commit: 'abc1234',
    }).join('\n')
    expect(script).toContain("fetch -q --depth 1 origin 'abc1234'")
    expect(script).toContain('checkout -q FETCH_HEAD')
    expect(script).not.toContain('git clone')
  })

  it('clones an explicit version tag', () => {
    const script = buildGitCheckoutScript({
      repository: { url: 'git@github.com:acme/app.git', strategy: 'tag', tag: 'v1.4.2' },
      releaseDir: paths.release,
    }).join('\n')
    expect(script).toContain("git clone -q --depth 1 --branch 'v1.4.2' 'git@github.com:acme/app.git'")
    expect(script).toContain('.ts-cloud-tag')
  })

  it('resolves the latest tag matching a pattern on the remote', () => {
    const script = buildGitCheckoutScript({
      repository: { url: 'git@github.com:acme/app.git', strategy: 'tag', tagPattern: 'v*' },
      releaseDir: paths.release,
    }).join('\n')
    expect(script).toContain('git ls-remote --tags --refs --sort=-v:refname')
    expect(script).toContain("'refs/tags/v*'")
    expect(script).toContain('git clone -q --depth 1 --branch "$TS_CLOUD_TAG"')
  })

  it('defaults the tag pattern to v* when none is given', () => {
    const script = buildGitCheckoutScript({
      repository: { url: 'git@github.com:acme/app.git', strategy: 'tag' },
      releaseDir: paths.release,
    }).join('\n')
    expect(script).toContain("'refs/tags/v*'")
  })
})

describe('buildDeployHistoryHeader', () => {
  it('captures output + records success/failure via the exit handler', () => {
    const script = buildDeployHistoryHeader('/var/www/app', {
      releaseId: 'abc123',
      commit: 'abc123',
      branch: 'main',
    }).join('\n')
    // Per-deploy output is teed to a log under the site's .ts-cloud dir.
    expect(script).toContain(`exec > >(tee -a ${deployLogPath('/var/www/app', 'abc123')}) 2>&1`)
    // History line appended on exit, for both success and failure.
    expect(script).toContain('trap ts_cloud_on_exit EXIT')
    expect(script).toContain(deployHistoryPath('/var/www/app'))
    expect(script).toContain('branch=main')
    expect(script).toContain('commit=abc123')
  })

  it('prunes old per-deploy logs to the keep count', () => {
    const script = buildDeployHistoryHeader('/var/www/app', { releaseId: 'r', keepLogs: 3 }).join('\n')
    expect(script).toContain('tail -n +4')
  })

  it('paths live outside releases/ so they survive pruning', () => {
    expect(deployHistoryPath('/var/www/app/')).toBe('/var/www/app/.ts-cloud/deploy-history.log')
    expect(deployLogPath('/var/www/app', '20240601')).toBe('/var/www/app/.ts-cloud/deploys/20240601.log')
  })
})

describe('buildSiteOwnerGuard', () => {
  /** Run the generated guard script with bash against a real temp dir. */
  function runGuard(base: string, slug: string): { status: number | null; stderr: string } {
    const r = spawnSync('bash', ['-c', buildSiteOwnerGuard(base, slug).join('\n')], { encoding: 'utf8' })
    return { status: r.status, stderr: r.stderr }
  }

  it('first deploy claims the dir by stamping the project slug', () => {
    const base = mkdtempSync(join(tmpdir(), 'tscloud-owner-'))
    try {
      expect(runGuard(base, 'acme').status).toBe(0)
      expect(readFileSync(siteOwnerPath(base), 'utf8').trim()).toBe('acme')
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('same project deploys again without friction', () => {
    const base = mkdtempSync(join(tmpdir(), 'tscloud-owner-'))
    try {
      expect(runGuard(base, 'acme').status).toBe(0)
      expect(runGuard(base, 'acme').status).toBe(0)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('a DIFFERENT project is refused loudly instead of overwriting releases', () => {
    const base = mkdtempSync(join(tmpdir(), 'tscloud-owner-'))
    try {
      expect(runGuard(base, 'acme').status).toBe(0)
      const other = runGuard(base, 'intruder')
      expect(other.status).toBe(1)
      expect(other.stderr).toContain('REFUSING deploy')
      expect(other.stderr).toContain(`belongs to project 'acme'`)
      // The original owner marker is untouched.
      expect(readFileSync(siteOwnerPath(base), 'utf8').trim()).toBe('acme')
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('stamps the marker under the site meta dir', () => {
    expect(siteOwnerPath('/var/www/dashboard-acme-com')).toBe('/var/www/dashboard-acme-com/.ts-cloud/owner')
  })
})

// An enabled instance is a symlink in a `*.wants` directory. `systemctl
// list-unit-files "<base>@*.service"` prints only the template, so the sweep
// built on it disabled nothing and a pruned release's unit crash-looped after
// the next reboot.
describe('buildDisableStaleInstances', () => {
  const run = (keep: string, env: Record<string, string> = {}) => {
    const root = mkdtempSync(join(tmpdir(), 'ts-cloud-stale-'))
    const wants = join(root, 'systemd', 'multi-user.target.wants')
    const bin = join(root, 'bin')
    mkdirSync(wants, { recursive: true })
    mkdirSync(bin)
    for (const unit of ['app-main@aaa111.service', 'app-main@bbb222.service', 'app-main@ccc333.service', 'app-main-scheduler.service', 'other-main@ddd444.service'])
      symlinkSync('/dev/null', join(wants, unit))
    writeFileSync(join(root, 'systemd', 'app-main@.service'), '[Service]\n')
    writeFileSync(join(bin, 'systemctl'), `#!/bin/sh\necho "$@" >> ${join(root, 'calls')}\n`, { mode: 0o755 })
    const line = buildDisableStaleInstances('app-main', keep, join(root, 'systemd'))
    const result = Bun.spawnSync(['bash', '-euo', 'pipefail', '-c', line], { env: { ...process.env, ...env, PATH: `${bin}:${process.env.PATH}` } })
    const calls = existsSync(join(root, 'calls')) ? readFileSync(join(root, 'calls'), 'utf8').trim().split('\n').sort() : []
    rmSync(root, { recursive: true, force: true })
    return { exitCode: result.exitCode, calls }
  }

  it('disables every enabled instance of the family except the live one', () => {
    const { exitCode, calls } = run('app-main@ccc333.service')
    expect(exitCode).toBe(0)
    expect(calls).toEqual(['disable app-main@aaa111.service', 'disable app-main@bbb222.service'])
  })

  it('keeps the instance named through a shell variable, as rollback does', () => {
    const { calls } = run('app-main@${TS_CLOUD_RB_ID}.service', { TS_CLOUD_RB_ID: 'aaa111' })
    expect(calls).toEqual(['disable app-main@bbb222.service', 'disable app-main@ccc333.service'])
  })

  it('never names the template, another family, or a sibling unit', () => {
    const { calls } = run('app-main@none.service')
    expect(calls.join('\n')).not.toContain('app-main@.service')
    expect(calls.join('\n')).not.toContain('other-main')
    expect(calls.join('\n')).not.toContain('scheduler')
  })

  it('succeeds under pipefail when the systemd directory does not exist', () => {
    const line = buildDisableStaleInstances('app-main', 'app-main@x.service', '/nonexistent/ts-cloud-systemd')
    expect(Bun.spawnSync(['bash', '-euo', 'pipefail', '-c', line]).exitCode).toBe(0)
  })

  it('does not rely on list-unit-files, which lists no instances', () => {
    expect(buildDisableStaleInstances('app-main', 'app-main@x.service')).not.toContain('list-unit-files')
  })
})

describe('buildRetireSupersededFailedInstances (#278, stacks#3702)', () => {
  interface FakeUnit {
    activeState: string
    subState?: string
    unitFileState?: string
    mainPid: number
    workingDirectory?: string
  }

  function runRetire(options: {
    unitBase?: string
    currentId: string | null
    previousId?: string | null
    retainedDirs?: string[]
    units: Record<string, FakeUnit>
  }) {
    const unitBase = options.unitBase ?? 'smakelo-api'
    const root = mkdtempSync(join(tmpdir(), 'ts-cloud-retire-failed-'))
    const base = join(root, 'site')
    const bin = join(root, 'bin')
    mkdirSync(join(base, 'releases'), { recursive: true })
    mkdirSync(join(base, '.ts-cloud'), { recursive: true })
    mkdirSync(bin, { recursive: true })

    for (const dir of options.retainedDirs ?? [])
      mkdirSync(join(base, 'releases', dir), { recursive: true })

    if (options.currentId) {
      mkdirSync(join(base, 'releases', options.currentId), { recursive: true })
      symlinkSync(join(base, 'releases', options.currentId), join(base, 'current'))
    }
    if (options.previousId)
      writeFileSync(previousReleasePath(base), `${options.previousId}\n`)

    const resolvedUnits: Record<string, FakeUnit> = {}
    for (const [name, info] of Object.entries(options.units)) {
      resolvedUnits[name] = {
        ...info,
        workingDirectory: info.workingDirectory?.replaceAll('__RELEASES__', join(base, 'releases')),
      }
    }

    const stateFile = join(root, 'units.json')
    const callsFile = join(root, 'reset-calls')
    writeFileSync(stateFile, JSON.stringify(resolvedUnits))

    const fakeSystemctl = `#!/usr/bin/env bun
import { appendFileSync, readFileSync } from 'node:fs'
const units = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, 'utf8'))
const args = process.argv.slice(2)
const cmd = args[0]
if (cmd === 'list-units') {
  const pattern = args[args.length - 1]
  const prefix = pattern.split('*')[0]
  const suffix = pattern.split('*')[1] || ''
  for (const [name, info] of Object.entries(units)) {
    if (info.activeState === 'failed' && name.startsWith(prefix) && name.endsWith(suffix)) {
      console.log(\`\${name} loaded failed failed\`)
    }
  }
  process.exit(0)
}
if (cmd === 'show') {
  const unit = args[args.length - 1]
  const info = units[unit]
  if (!info) process.exit(0)
  console.log(\`ActiveState=\${info.activeState}\`)
  console.log(\`SubState=\${info.subState ?? ''}\`)
  console.log(\`UnitFileState=\${info.unitFileState ?? ''}\`)
  console.log(\`MainPID=\${info.mainPid}\`)
  console.log(\`WorkingDirectory=\${info.workingDirectory ?? ''}\`)
  process.exit(0)
}
if (cmd === 'reset-failed') {
  const unit = args[args.length - 1]
  appendFileSync(${JSON.stringify(callsFile)}, \`\${unit}\\n\`)
  process.exit(0)
}
`
    writeFileSync(join(bin, 'systemctl'), fakeSystemctl, { mode: 0o755 })

    const script = ['set -euo pipefail', ...buildRetireSupersededFailedInstances(releasePaths(base, options.currentId ?? 'rel'), unitBase)].join('\n')
    const result = Bun.spawnSync(['bash', '-euo', 'pipefail', '-c', script], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    })
    const calls = existsSync(callsFile)
      ? readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).sort()
      : []
    const stderr = result.stderr.toString()
    rmSync(root, { recursive: true, force: true })
    return { exitCode: result.exitCode, calls, stderr, script }
  }

  it('retires only stale failed disabled MainPID=0 instances whose release directory is pruned', () => {
    const { exitCode, calls, script } = runRetire({
      currentId: 'rel-live',
      previousId: 'rel-prev',
      retainedDirs: ['rel-retained'],
      units: {
        'smakelo-api@rel-live.service': {
          activeState: 'active',
          subState: 'running',
          unitFileState: 'enabled',
          mainPid: 4242,
          workingDirectory: '__RELEASES__/rel-live',
        },
        // Eligible: pruned dir, failed, disabled, MainPID=0, matching WorkingDirectory
        'smakelo-api@rel-stale-1.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-stale-1',
        },
        'smakelo-api@rel-stale-2.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-stale-2/',
        },
        // Must NOT reset: previous-release rollback target
        'smakelo-api@rel-prev.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-prev',
        },
        // Must NOT reset: release dir still retained on disk
        'smakelo-api@rel-retained.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-retained',
        },
        // Must NOT reset: still enabled
        'smakelo-api@rel-enabled.service': {
          activeState: 'failed',
          unitFileState: 'enabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-enabled',
        },
        // Must NOT reset: non-zero MainPID
        'smakelo-api@rel-pid.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 999,
          workingDirectory: '__RELEASES__/rel-pid',
        },
        // Must NOT reset: WorkingDirectory does not match site release dir
        'smakelo-api@rel-wrong-wd.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '/var/www/other-site/releases/rel-wrong-wd',
        },
        // Must NOT reset: different template family
        'other-app@rel-other.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-other',
        },
        // Must NOT reset: bare template
        'smakelo-api@.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/',
        },
      },
    })

    expect(exitCode).toBe(0)
    expect(calls).toEqual([
      'smakelo-api@rel-stale-1.service',
      'smakelo-api@rel-stale-2.service',
    ])
    // Preserves systemd journal evidence (never vacuums or deletes logs).
    expect(script).not.toContain('journalctl')
  })

  it('resets nothing when the current release unit is not confirmed active/running with MainPID > 0', () => {
    const failedCurrent = runRetire({
      currentId: 'rel-live',
      units: {
        'smakelo-api@rel-live.service': {
          activeState: 'failed',
          subState: 'failed',
          unitFileState: 'enabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-live',
        },
        'smakelo-api@rel-stale.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-stale',
        },
      },
    })
    expect(failedCurrent.exitCode).toBe(0)
    expect(failedCurrent.calls).toEqual([])

    const zeroPidCurrent = runRetire({
      currentId: 'rel-live',
      units: {
        'smakelo-api@rel-live.service': {
          activeState: 'active',
          subState: 'running',
          unitFileState: 'enabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-live',
        },
        'smakelo-api@rel-stale.service': {
          activeState: 'failed',
          unitFileState: 'disabled',
          mainPid: 0,
          workingDirectory: '__RELEASES__/rel-stale',
        },
      },
    })
    expect(zeroPidCurrent.exitCode).toBe(0)
    expect(zeroPidCurrent.calls).toEqual([])
  })

  it('wires failed-instance retirement into buildPruneReleases only when unitBase is supplied', () => {
    const withoutUnit = buildPruneReleases(paths, 4).join('\n')
    const withUnit = buildPruneReleases(paths, 4, { unitBase: 'smakelo-api' }).join('\n')
    expect(withoutUnit).not.toContain('reset-failed')
    expect(withUnit).toContain('systemctl reset-failed -- "$TS_CLOUD_U"')
    expect(withUnit).toContain('smakelo-api@*.service')
  })
})
