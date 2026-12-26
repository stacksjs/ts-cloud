import { describe, expect, it } from 'bun:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRpxUpgradeScript } from '../../src/drivers/shared/rpx-gateway'

describe('gateway upgrade transaction', () => {
  for (const failure of ['none', 'compile', 'start', 'routes']) {
    it(`preserves configuration and ${failure === 'none' ? 'installs the new runtime' : `restores the runtime after a ${failure} failure`}`, async () => {
      const root = await mkdtemp(join(tmpdir(), 'rpx-upgrade-'))
      try {
        const etc = join(root, 'etc')
        const install = join(root, 'install')
        const bin = join(root, 'bin')
        await Promise.all([mkdir(etc), mkdir(join(install, 'node_modules/@stacksjs/rpx'), { recursive: true }), mkdir(bin)])
        await writeFile(join(install, 'version'), 'old')
        await writeFile(join(etc, 'gateway'), 'old-binary', { mode: 0o755 })
        await writeFile(join(etc, 'gateway.ts'), 'original assembler')
        await writeFile(join(etc, 'service'), 'operator settings')
        const secret = 'guard-"secret'
        await mkdir(join(etc, 'sites.d'))
        await writeFile(join(etc, 'sites.d/a.json'), JSON.stringify({
          proxies: [{ to: 'a.test', from: 'localhost:1' }, { to: 'a.test', path: '/docs' }, { to: '*.a.test', from: 'localhost:1' }],
          originGuard: { header: 'X-Origin-Verify', value: secret, hosts: ['a.test'] },
        }))
        // Already down before the upgrade, so it must not undo it.
        await writeFile(join(etc, 'sites.d/b.json'), JSON.stringify({ proxies: [{ to: 'down.test', from: 'localhost:2' }] }))
        await writeFile(join(etc, 'sites.d/broken.json'), '{')
        await writeFile(join(bin, 'curl'), `#!/bin/bash
echo "$*" >> "$TEST_ROOT/arguments"
config=$(cat)
echo "$config" >> "$TEST_ROOT/asked"
case "$config" in
  *down.test*) echo -n 502 ;;
  */docs*) if [ "$FAILURE" = routes ] && [ "$(cat "$TEST_ROOT/etc/gateway")" = new-binary ]; then echo -n 404; else echo -n 301; fi ;;
  *) echo -n 200 ;;
esac
`, { mode: 0o755 })
        const bun = join(bin, 'bun')
        await writeFile(bun, `#!/bin/bash
set -eu
if [ "$1" = add ]; then
  mkdir -p node_modules/@stacksjs/rpx
  echo -n new > version
elif [ "$1" = -e ]; then
  exec "$REAL_BUN" "$@"
else
  [ "$FAILURE" != compile ] || exit 17
  while [ "$1" != --outfile ]; do shift; done
  echo -n new-binary > "$2"
fi
`, { mode: 0o755 })
        await writeFile(join(bin, 'flock'), '#!/bin/bash\nexit 0\n', { mode: 0o755 })
        await writeFile(join(bin, 'systemctl'), `#!/bin/bash
if [ "$1" = restart ] && [ "$FAILURE" = start ] && [ ! -f "$TEST_ROOT/restarted" ]; then
  touch "$TEST_ROOT/restarted"
  exit 1
fi
`, { mode: 0o755 })
        const commands = buildRpxUpgradeScript({ version: '0.11.61', bunBin: bun }).join('\n')
          .replaceAll('/opt/rpx-gateway', install).replaceAll('/etc/rpx', etc).replaceAll('Bun.sleep(2000)', 'Bun.sleep(1)').replace('\nsleep 2\n', '\n')
        const child = Bun.spawn(['bash', '-c', commands], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAILURE: failure, TEST_ROOT: root, REAL_BUN: process.execPath }, stdout: 'pipe', stderr: 'pipe' })
        const [said, complained] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
        expect(await child.exited).toBe(failure === 'none' ? 0 : failure === 'compile' ? 17 : 1)
        expect(await readFile(join(install, 'version'), 'utf8')).toBe(failure === 'none' ? 'new' : 'old')
        expect(await readFile(join(etc, 'gateway'), 'utf8')).toBe(failure === 'none' ? 'new-binary' : 'old-binary')
        expect(await readFile(join(etc, 'gateway.ts'), 'utf8')).toBe('original assembler')
        expect(await readFile(join(etc, 'service'), 'utf8')).toBe('operator settings')
        expect(await readFile(join(etc, 'sites.d/broken.json'), 'utf8')).toBe('{')
        expect(JSON.parse(await readFile(join(etc, 'sites.d/a.json'), 'utf8')).proxies).toHaveLength(3)
        if (failure === 'compile') return
        const asked = await readFile(join(root, 'asked'), 'utf8')
        expect(asked).toContain('url = "https://a.test/docs"')
        expect(asked).not.toContain('*.a.test')
        expect(asked).toContain('header = "X-Origin-Verify: guard-\\"secret"')
        expect(await readFile(join(root, 'arguments'), 'utf8')).not.toContain('secret')
        expect(said + complained).not.toContain('secret')
        if (failure === 'none') expect(said).toContain('all 3 routes answer as they did before')
        if (failure === 'routes') expect(complained).toContain('a.test/docs answered 301 before the upgrade and 404 after it')
      }
      finally { await rm(root, { recursive: true, force: true }) }
    }, 30_000)
  }

  it('leaves a gateway alone that already runs the version', async () => {
    const root = await mkdtemp(join(tmpdir(), 'rpx-upgrade-'))
    try {
      const packed = join(root, 'node_modules/@stacksjs/rpx')
      await mkdir(packed, { recursive: true })
      await writeFile(join(packed, 'package.json'), JSON.stringify({ version: '0.11.70' }, null, 2))
      await writeFile(join(root, 'gateway.ts'), '')
      await writeFile(join(root, 'gateway'), 'binary', { mode: 0o755 })
      await writeFile(join(root, 'flock'), '#!/bin/bash\nexit 0\n', { mode: 0o755 })
      const run = (version: string) => Bun.spawnSync(['bash', '-c', buildRpxUpgradeScript({ version, bunBin: '/bin/false' }).join('\n')
        .replaceAll('/opt/rpx-gateway', root).replaceAll('/etc/rpx', root)], { env: { ...process.env, PATH: `${root}:${process.env.PATH}` } })
      expect(run('0.11.70').stdout.toString()).toContain('already runs rpx 0.11.70')
      expect(run('0.11.7').exitCode).not.toBe(0)
    }
    finally { await rm(root, { recursive: true, force: true }) }
  })
})
