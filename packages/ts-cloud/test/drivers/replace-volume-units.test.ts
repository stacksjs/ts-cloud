/**
 * Moving a volume off a box stops the services that need it and records them,
 * so they can be started when it comes back. Live run 9: the record held
 * nearly every service on the box (a reverse-dependency walk reaches
 * sysinit.target), and starting them all hung the rollback. These run the
 * real scripts in bash against a stub systemctl.
 */
import { describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildReleaseVolumeScript, buildRestartVolumeUnitsScript } from '../../src/drivers/aws/replace-transport'

/** A box whose running services are a file; stopping the archive mount stops `app.service`. */
function box(running: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'ts-cloud-units-'))
  writeFileSync(join(dir, 'running'), `${running.join('\n')}\n`)
  writeFileSync(join(dir, 'started'), '')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const stub = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755) }
  stub('systemd-escape', 'echo data-archive.mount')
  stub('mountpoint', 'exit 1')
  stub('sync', 'exit 0')
  stub('systemctl', `
case "$1" in
  list-units) sed 's/$/ loaded active running x/' "${dir}/running" ;;
  cat) exit 0 ;;
  stop) grep -v '^app.service$' "${dir}/running" > "${dir}/running.next"; mv "${dir}/running.next" "${dir}/running" ;;
  start) shift; for u in "$@"; do echo "$u" >> "${dir}/started"; echo "$u" >> "${dir}/running"; done ;;
  list-dependencies) printf 'local-fs.target\\nsysinit.target\\ncloud-final.service\\nssh.service\\napp.service\\n' ;;
esac`)
  const run = (lines: string[]) => {
    const script = lines.join('\n').replaceAll('/var/lib/ts-cloud', join(dir, 'state'))
    const result = Bun.spawnSync(['bash', '-c', script], { env: { PATH: `${bin}:/usr/bin:/bin` } })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  }
  const recorded = () => {
    const file = buildReleaseVolumeScript('archive', '/data/archive').join('\n').match(/\/var\/lib\/ts-cloud\/[^\s'"]+/)![0].replace('/var/lib/ts-cloud', join(dir, 'state'))
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : null
  }
  return { run, recorded, started: () => readFileSync(join(dir, 'started'), 'utf8').split('\n').filter(Boolean) }
}

describe('moving a volume off a box and back', () => {
  it('records only the services stopping the mount took down, and starts only those', () => {
    const b = box(['app.service', 'ssh.service', 'cron.service'])
    b.run(buildReleaseVolumeScript('archive', '/data/archive'))
    expect(b.recorded()).toEqual(['app.service'])
    b.run(buildRestartVolumeUnitsScript('archive'))
    expect(b.started()).toEqual(['app.service'])
    expect(b.recorded()).toBeNull()
  })

  it('keeps what an earlier release recorded when the volume leaves again before coming back', () => {
    const b = box(['app.service', 'ssh.service'])
    b.run(buildReleaseVolumeScript('archive', '/data/archive'))
    // It never came back up here (app.service stays stopped), and leaves again.
    b.run(buildReleaseVolumeScript('archive', '/data/archive'))
    expect(b.recorded()).toEqual(['app.service'])
  })
})
