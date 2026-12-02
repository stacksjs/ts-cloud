import { expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildBackupProvisionScript, buildBackupsConfigTs, buildTypesenseRestoreScript, buildTypesenseSnapshotRunnerLines } from './backups'
it('keeps encrypted backup secrets root-only and generates valid shell and config', async () => {
  const password = "secret' with\nnewlines and $(printf should-not-run)"
  const backups = { enabled: true, version: '0.1.6', bucket: 'owned-backups', endpoint: 'https://fsn1.your-objectstorage.com', region: 'fsn1', encryptionKey: `${password} recovery key`, credentials: { accessKeyId: 'own-key', secretAccessKey: password }, files: [{ name: 'uploads', path: '/var/www/owned-shared/storage/app' }] }
  const database = { engine: 'postgres' as const, name: 'owned', username: 'owned', password }
  const code = buildBackupsConfigTs(database, backups)
  expect(() => new Bun.Transpiler({ loader: 'ts' }).transformSync(code)).not.toThrow()
  expect(code).not.toContain(backups.encryptionKey)
  expect(code).not.toContain('own-key')
  expect(code).toContain('TS_CLOUD_BACKUP_ENCRYPTION_KEY')
  expect(code).toContain('"keepDays": 30')
  expect(code).toContain('"path": "/var/www/owned-shared/storage/app"')
  const script = buildBackupProvisionScript({ database, backups }).join('\n')
  expect(spawnSync('bash', ['-n'], { input: script }).status).toBe(0)
  expect(script).toContain('chmod 600 /etc/ts-cloud/backups.config.ts /etc/ts-cloud/backups.env')
  expect(script).toContain('flock -n 9')
  expect(script).toContain('ts-backups@0.1.6')
  expect(script).toContain('chmod 700 /var/backups/ts-cloud')
  expect(script).not.toContain('|| true\nbun')
})
it('fails before provisioning with incomplete secrets, unpinned tools or injected schedules', () => {
  for (const backups of [
    { enabled: true, encryptionKey: 'too short', bucket: 'owned' },
    { enabled: true, credentials: { accessKeyId: 'a', secretAccessKey: '' }, bucket: 'owned' },
    { enabled: true, version: 'latest' },
    { enabled: true, schedule: '* * * * *\nroot injected' },
  ]) expect(() => buildBackupProvisionScript({ backups })).toThrow()
  expect(buildBackupProvisionScript({ backups: { enabled: false } })).toEqual([])
})

it('reconciles declared backups on reused owned hosts and never changes an attached host', async () => {
  const { buildOwnedServicesReconcileScript } = await import('./compute-provision')
  const config = { environments: {}, project: { name: 'owned', slug: 'owned', region: 'fsn1' }, cloud: { provider: 'hetzner' as const }, infrastructure: { appDatabase: { engine: 'postgres' as const, name: 'owned' }, compute: { backups: { enabled: true, version: '0.1.6' } } } }
  expect(buildOwnedServicesReconcileScript(config, 'production').join('\n')).toContain('/etc/cron.d/ts-cloud-backups')
  expect(buildOwnedServicesReconcileScript({ ...config, cloud: { ...config.cloud, attachTo: 'another-owner' } }, 'production')).toEqual([])
  expect(buildOwnedServicesReconcileScript({ ...config, infrastructure: {} }, 'production')).toEqual([])
})

it('backs up a managed Typesense with the scheduled run: snapshot, archive as a file source, clean up', () => {
  const typesense = { apiKey: 'fixture-typesense-administrator-key-0123456789', dataDir: '/data/typesense' }
  const backups = { enabled: true, version: '0.1.6', bucket: 'owned-backups', retentionDays: 14 }
  const code = buildBackupsConfigTs(undefined, backups, typesense)
  expect(code).toContain('"name": "typesense"')
  expect(code).toContain('"path": "/data/typesense/.ts-cloud-snapshot"')
  expect(code).toContain('"optional": true')
  expect(code).toContain('"keepDays": 14')
  const script = buildBackupProvisionScript({ backups, typesense }).join('\n')
  expect(spawnSync('bash', ['-n'], { input: script }).status).toBe(0)
  expect(script).toContain("/operations/snapshot?snapshot_path=/data/typesense/.ts-cloud-snapshot")
  expect(script).toContain('trap \'rm -rf "$TS_CLOUD_TS_SNAPSHOT"\' EXIT')
  expect(script).toContain('skipping the Typesense snapshot')
  // The key is read on the box from the root-only file, never written into the runner.
  expect(script).not.toContain(typesense.apiKey)
  expect(script.indexOf('/operations/snapshot')).toBeLessThan(script.indexOf('ts-backups start'))
  expect(buildBackupProvisionScript({ backups }).join('\n')).not.toContain('/operations/snapshot')
})

it('skips the snapshot with a log line when the data directory lacks the space', () => {
  const lines = buildTypesenseSnapshotRunnerLines({ apiKey: 'fixture-typesense-administrator-key-0123456789', dataDir: '/data/typesense' })
  const bin = mkdtempSync(join(tmpdir(), 'ts-snapshot-'))
  try {
    const stub = (name: string, body: string): void => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
      chmodSync(join(bin, name), 0o755)
    }
    stub('du', 'printf "1000000000\\t/data/typesense\\n"')
    stub('df', 'printf "Avail\\n500000000\\n"')
    stub('curl', 'echo called >> "$CALLS"; echo \'{"success":true}\'')
    stub('sed', 'echo key')
    const result = spawnSync('bash', ['-c', ['set -euo pipefail', 'notify() { echo "notified: $1"; }', ...lines, 'echo after'].join('\n')], { env: { PATH: `${bin}:/usr/bin:/bin`, CALLS: join(bin, 'calls') }, encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('skipping the Typesense snapshot: it needs about 1100000000 bytes and /data/typesense has 500000000 free')
    expect(result.stdout).toContain('notified: ts-cloud backup: Typesense snapshot skipped')
    expect(existsSync(join(bin, 'calls'))).toBe(false)
  }
  finally { rmSync(bin, { recursive: true, force: true }) }
})

it('restores by stopping, setting the current data aside, replacing it and waiting for readiness', () => {
  const typesense = { apiKey: 'fixture-typesense-administrator-key-0123456789', dataDir: '/data/typesense' }
  const script = buildTypesenseRestoreScript(typesense, '/var/backups/ts-cloud/typesense.tar.gz').join('\n')
  expect(spawnSync('bash', ['-n'], { input: script }).status).toBe(0)
  const order = ['systemctl stop ts-cloud-typesense.service', 'mv "$TS_CLOUD_TS_DATA" "$TS_CLOUD_TS_ASIDE"', 'tar -xzf', 'chown -R ts-cloud-typesense:ts-cloud-typesense', 'systemctl start ts-cloud-typesense.service', '/collections']
  const positions = order.map(step => script.indexOf(step))
  expect(positions.every(position => position >= 0)).toBe(true)
  expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  expect(script).not.toContain('rm -rf "$TS_CLOUD_TS_DATA"\n')
  expect(() => buildTypesenseRestoreScript(typesense, 'relative/path')).toThrow(/absolute path/)
  expect(buildTypesenseRestoreScript(undefined, '/x')).toEqual([])
})
