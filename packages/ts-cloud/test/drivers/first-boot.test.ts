/**
 * A failed first boot is reported where it happens (live run 8: a box whose
 * bootstrap never installed Bun failed later, at the storage step, with only
 * "requires Bun on the host"), and one failed Bun download does not fail it.
 * Both scripts run in bash against stub `cloud-init` and `curl` commands.
 */
import { describe, expect, it } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AWS_FIRST_BOOT_WAIT_SCRIPT } from '../../src/drivers/aws/driver'
import { buildUbuntuBootstrapScript } from '../../src/drivers/shared/ubuntu-bootstrap'

function stubs(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'ts-cloud-first-boot-'))
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`)
    chmodSync(join(dir, name), 0o755)
  }
  return dir
}

function run(script: string, bin: string) {
  const result = Bun.spawnSync(['bash', '-c', script], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: bin } })
  return { code: result.exitCode, stderr: result.stderr.toString() }
}

describe('waiting for first boot on AWS', () => {
  const wait = AWS_FIRST_BOOT_WAIT_SCRIPT.join('\n')
  const cloudInit = (code: number) => stubs({ 'cloud-init': `if [ "$2" = "--long" ]; then echo "status: error"; echo "errors: scripts_user failed"; fi; exit ${code}` })

  it('passes a finished boot, including one that finished with recoverable errors', () => {
    expect(run(wait, cloudInit(0)).code).toBe(0)
    expect(run(wait, cloudInit(2)).code).toBe(0)
  })

  it("fails a failed boot with cloud-init's own account of it", () => {
    const result = run(wait, cloudInit(1))
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('First boot failed (cloud-init status exited 1)')
    expect(result.stderr).toContain('scripts_user failed')
  })

  it('has nothing to wait for on a box without cloud-init', () => {
    expect(run(wait, stubs({})).code).toBe(0)
  })
})

describe('installing Bun on a fresh box', () => {
  // Only the install loop: the rest of the bootstrap needs root and apt.
  const script = buildUbuntuBootstrapScript({ runtime: 'bun' })
  const loop = script.slice(script.indexOf('for attempt in 1 2 3 4 5'), script.indexOf('chmod 755 /opt/ts-cloud/bun/bin/bun'))
  const withPaths = (bin: string) => loop.replaceAll('/opt/ts-cloud/bun', `${bin}/bun-home`)

  it('retries a failed download until the binary is there', () => {
    // curl fails twice (piping nothing, so bash exits 0), then the installer works.
    const bin = stubs({
      curl: `n=$(cat "$HOME/tries" 2>/dev/null || echo 0); echo $((n+1)) > "$HOME/tries"; [ "$n" -ge 2 ] || exit 22; echo 'mkdir -p "$HOME/bun-home/bin" && touch "$HOME/bun-home/bin/bun" && chmod +x "$HOME/bun-home/bin/bun"'`,
      sleep: 'exit 0',
    })
    expect(run(withPaths(bin), bin).code).toBe(0)
    expect(Number(readFileSync(join(bin, 'tries'), 'utf8'))).toBe(3)
  })

  it('fails the boot when Bun never arrives', () => {
    const bin = stubs({ curl: 'exit 22', sleep: 'exit 0' })
    const result = run(withPaths(bin), bin)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Installing Bun failed after 5 attempts')
  })
})
