import { describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildUfwScript, UFW_BASE_PORTS } from '../../src/drivers/shared/ufw'
import { buildAutoUpdatesScript, buildStaggeredRestartDeployScript, buildStaggeredRestartExecutable, buildStaggeredRestartInstallScript } from '../../src/drivers/shared/maintenance'
import { buildMonitoringScript } from '../../src/drivers/shared/monitoring'
import { buildBackupProvisionScript, buildBackupsConfigTs } from '../../src/drivers/shared/backups'
import { readBackupConfig } from './backup-config-fixture'

describe('buildUfwScript', () => {
  it('allows SSH + 80/443 and extra ports, then enables', () => {
    const script = buildUfwScript({ allowedPorts: [8080] }).join('\n')
    expect(script).toContain('ufw allow OpenSSH')
    expect(script).toContain('ufw allow 80/tcp')
    expect(script).toContain('ufw allow 443/tcp')
    expect(script).toContain('ufw allow 8080/tcp')
    expect(script).toContain('ufw --force reset')
    expect(script).toContain('ufw --force enable')
  })

  it('is empty when disabled', () => {
    expect(buildUfwScript({ enabled: false })).toEqual([])
  })

  it('always includes the base web ports', () => {
    expect(UFW_BASE_PORTS).toEqual([80, 443])
  })
})

describe('buildAutoUpdatesScript', () => {
  it('installs and enables unattended-upgrades', () => {
    const script = buildAutoUpdatesScript(true).join('\n')
    expect(script).toContain('apt-get install -y unattended-upgrades')
    expect(script).toContain('APT::Periodic::Unattended-Upgrade "1";')
  })
  it('is empty when disabled', () => {
    expect(buildAutoUpdatesScript(false)).toEqual([])
  })

  // needrestart restarts every service mapping an upgraded library in one
  // command. On a box hosting many apps that takes them all down together.
  it('stops the package run restarting services and staggers them instead', () => {
    const script = buildAutoUpdatesScript(true).join('\n')
    expect(script).toContain('/etc/needrestart/conf.d/50-ts-cloud-staggered.conf')
    expect(script).toContain(`$nrconf{restart} = 'l';`)
    expect(script).toContain('systemctl enable --now ts-cloud-staggered-restart.timer')
    expect(script).toContain('OnCalendar=*-*-* 07:30:00')
  })

  it('restarts one service per command and waits for it to come up', () => {
    const lines = buildStaggeredRestartExecutable()
    const restarts = lines.filter(line => line.includes('systemctl restart'))
    expect(restarts).toEqual(['  if ! systemctl restart "$svc"; then'])
    expect(lines.join('\n')).toContain('systemctl is-active --quiet "$svc"')
    expect(lines.join('\n')).toContain('flock -n 9')
  })

  it('never restarts what would cut the box or the operator off', () => {
    const skip = buildStaggeredRestartExecutable().find(line => line.startsWith('SKIP='))!
    const pattern = new RegExp(skip.slice(`SKIP='`.length, -1))
    for (const unit of ['dbus.service', 'docker.service', 'containerd.service', 'systemd-logind.service', 'serial-getty@ttyS0.service', 'user@0.service', 'unattended-upgrades.service', 'networkd-dispatcher.service', 'ts-cloud-staggered-restart.service'])
      expect(pattern.test(unit)).toBe(true)
    for (const unit of ['cursio-main@e9cda38.service', 'rpx-gateway.service', 'postgresql@18-main.service', 'ssh.service'])
      expect(pattern.test(unit)).toBe(false)
  })

  it('emits scripts bash accepts, with every here-document terminator at column 0', () => {
    for (const lines of [buildStaggeredRestartExecutable(), buildStaggeredRestartInstallScript()]) {
      const check = Bun.spawnSync(['bash', '-n'], { stdin: Buffer.from(`${lines.join('\n')}\n`) })
      expect(check.stderr.toString()).toBe('')
      expect(check.exitCode).toBe(0)
    }
    const install = buildStaggeredRestartInstallScript()
    for (const delimiter of ['TS_CLOUD_NEEDRESTART_EOF', 'TS_CLOUD_STAGGERED_EOF', 'TS_CLOUD_STAGGERED_UNIT_EOF', 'TS_CLOUD_STAGGERED_TIMER_EOF'])
      expect(install).toContain(delimiter)
  })
})

describe('the staggered restart a deploy installs', () => {
  const CONF = 'etc/needrestart/conf.d/50-ts-cloud-staggered.conf'

  /** Runs the script against a directory standing in for `/`, with only these commands besides the system's. */
  function onBox(options: { attached?: boolean, needrestart?: boolean, files?: Record<string, string> }) {
    const root = mkdtempSync(join(tmpdir(), 'ts-cloud-staggered-'))
    try {
      for (const dir of ['etc/systemd/system', 'etc/needrestart/conf.d', 'usr/local/sbin', 'bin'])
        mkdirSync(join(root, dir), { recursive: true })
      writeFileSync(join(root, 'etc/needrestart/needrestart.conf'), "# Restart mode\n#$nrconf{restart} = 'i';\n")
      for (const [file, text] of Object.entries(options.files ?? {})) writeFileSync(join(root, file), text)
      const log = join(root, 'systemctl.log')
      const stubs = { systemctl: `#!/bin/sh\necho "$*" >> ${log}\n`, ...(options.needrestart === false ? {} : { needrestart: '#!/bin/sh\n' }) }
      for (const [name, text] of Object.entries(stubs)) {
        writeFileSync(join(root, 'bin', name), text)
        chmodSync(join(root, 'bin', name), 0o755)
      }
      const script = buildStaggeredRestartDeployScript({ attached: options.attached }).join('\n').replaceAll('/etc/', `${root}/etc/`).replaceAll('/usr/local/sbin/', `${root}/usr/local/sbin/`)
      const run = Bun.spawnSync(['bash', '-e'], { stdin: Buffer.from(`${script}\n`), env: { PATH: `${root}/bin:/usr/bin:/bin` } })
      expect(run.stderr.toString()).toBe('')
      expect(run.exitCode).toBe(0)
      return {
        conf: existsSync(join(root, CONF)) ? readFileSync(join(root, CONF), 'utf8') : null,
        script: existsSync(join(root, 'usr/local/sbin/ts-cloud-staggered-restart')),
        systemctl: existsSync(log) ? readFileSync(log, 'utf8') : '',
      }
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  it('goes on every box with needrestart, whether or not updates were turned on for it', () => {
    for (const attached of [false, true]) {
      const box = onBox({ attached })
      expect(box.conf).toContain("$nrconf{restart} = 'l';")
      expect(box.script).toBe(true)
      expect(box.systemctl).toContain('enable --now ts-cloud-staggered-restart.timer')
    }
  })

  it('does nothing without needrestart', () => {
    expect(onBox({ needrestart: false })).toEqual({ conf: null, script: false, systemctl: '' })
  })

  it('leaves what the owner of the box has when the project is only attached to it', () => {
    const own = onBox({ attached: true, files: { [CONF]: '# the owner\'s\n' } })
    expect(own).toEqual({ conf: '# the owner\'s\n', script: false, systemctl: '' })
    const byHand = onBox({ attached: true, files: { 'etc/needrestart/conf.d/10-mine.conf': "$nrconf{restart} = 'a';\n" } })
    expect(byHand).toEqual({ conf: null, script: false, systemctl: '' })
    // The owner's own deploy keeps its version current.
    expect(onBox({ files: { [CONF]: '# older\n' } }).conf).toContain("$nrconf{restart} = 'l';")
  })
})

describe('buildMonitoringScript', () => {
  it('installs a metrics collector + minute timer', () => {
    const script = buildMonitoringScript(true).join('\n')
    expect(script).toContain('/usr/local/bin/ts-cloud-metrics.sh')
    expect(script).toContain('ts-cloud-metrics.timer')
    expect(script).toContain('OnCalendar=*-*-* *:*:00')
    expect(script).toContain('Persistent=true')
  })
  it('is empty when disabled', () => {
    expect(buildMonitoringScript(false)).toEqual([])
  })
})

describe('backups (ts-backups integration)', () => {
  const database = { engine: 'mysql' as const, name: 'forge', username: 'forge', password: 'pw' }

  it('generates a ts-backups config from the database', () => {
    const cfg = buildBackupsConfigTs(database, { enabled: true, retentionCount: 7 })
    expect(cfg).toContain("import type { BackupConfig } from 'ts-backups'")
    const config = readBackupConfig(cfg)
    expect(config.databases[0]).toMatchObject({ type: 'mysql', connection: { database: 'forge' } })
    expect(config.retention.count).toBe(7)
  })

  it('configures a native S3 destination (no aws-cli sync) when a bucket is set', () => {
    const cfg = buildBackupsConfigTs(database, {
      enabled: true,
      bucket: 'my-backups',
      endpoint: 'https://hel1.your-objectstorage.com',
    })
    expect(readBackupConfig(cfg).destinations).toEqual([expect.objectContaining({ type: 's3', bucket: 'my-backups', endpoint: 'https://hel1.your-objectstorage.com', optional: false })])
  })

  it('installs Bun + ts-backups and schedules a cron (native upload, no aws-cli)', () => {
    const script = buildBackupProvisionScript({
      database,
      backups: {
        enabled: true,
        bucket: 'my-backups',
        endpoint: 'https://hel1.your-objectstorage.com',
        schedule: '0 3 * * *',
      },
    }).join('\n')
    expect(script).toContain('https://github.com/stacksjs/ts-backups/releases/download/v0.1.6/ts-backups-0.1.6.tgz')
    expect(script).toContain('sha256sum --check --status')
    expect(script).toContain('bun add --cwd /opt/ts-cloud/backups --no-save /opt/ts-cloud/backups/release.tgz')
    expect(script).toContain('chmod 600 /etc/ts-cloud/backups.config.ts /etc/ts-cloud/backups.env')
    expect(script).toContain('ts-backups start --config /etc/ts-cloud/backups.config.ts')
    expect(script).not.toContain('aws s3 sync')
    expect(script).toContain('0 3 * * * root /usr/local/bin/ts-cloud-backup.sh')
  })

  it('is empty when disabled', () => {
    expect(buildBackupProvisionScript({ backups: { enabled: false } })).toEqual([])
  })
})
