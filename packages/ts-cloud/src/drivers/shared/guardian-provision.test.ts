import { describe, expect, test } from 'bun:test'
import {
  buildGuardianClamdConf,
  buildGuardianEnv,
  buildGuardianPingCheck,
  buildGuardianProvisionScript,
  buildGuardianUnit,
  buildGuardianUpdateUnits,
  GUARDIAN_DEFAULT_GROUP,
  GUARDIAN_DEFAULT_MEMORY_HIGH,
  GUARDIAN_DEFAULT_MEMORY_MAX,
  GUARDIAN_DEFAULT_SOCKET,
  GUARDIAN_DEFAULT_VERSION,
  resolveGuardianService,
} from './guardian-provision'
import {
  buildManagedServicesProbeScript,
  declaredManagedServices,
  parseMissingManagedServices,
} from './managed-services-probe'
import { buildServicesProvisionScript } from './db-provision'
import { buildCommitmentReport } from './deploy-script'

describe('guardian-provision (P12.01)', () => {
  test('returns null/empty when guardian is omitted or false', () => {
    expect(resolveGuardianService(undefined)).toBeNull()
    expect(resolveGuardianService(false)).toBeNull()
    expect(buildGuardianEnv(undefined)).toEqual({})
    expect(buildGuardianProvisionScript(false)).toEqual([])
  })

  test('resolves defaults cleanly when guardian is true', () => {
    const resolved = resolveGuardianService(true)!
    expect(resolved.version).toBe(GUARDIAN_DEFAULT_VERSION)
    expect(resolved.socketPath).toBe(GUARDIAN_DEFAULT_SOCKET)
    expect(resolved.socketGroup).toBe(GUARDIAN_DEFAULT_GROUP)
    expect(resolved.memoryMax).toBe(GUARDIAN_DEFAULT_MEMORY_MAX)
    expect(resolved.memoryHigh).toBe(GUARDIAN_DEFAULT_MEMORY_HIGH)
    expect(resolved.tcpPort).toBeUndefined()
    expect(resolved.allowUnsigned).toBe(false)
  })

  test('generates hardened zavd systemd unit with small MemoryMax and shared socket group', () => {
    const resolved = resolveGuardianService({
      version: '0.5.0',
      socketPath: '/run/zav/zavd.sock',
      socketGroup: 'zav',
      memoryMax: '128M',
      memoryHigh: '96M',
      maxThreads: 8,
    })!
    const unit = buildGuardianUnit(resolved)
    expect(unit).toContain('# Managed by ts-cloud Guardian (zavd)')
    expect(unit).toContain('User=zav')
    expect(unit).toContain('Group=zav')
    expect(unit).toContain('RuntimeDirectory=zav')
    expect(unit).toContain('RuntimeDirectoryMode=0750')
    expect(unit).toContain('MemoryHigh=96M')
    expect(unit).toContain('MemoryMax=128M')
    expect(unit).toContain('MemorySwapMax=0')
    expect(unit).toContain('NoNewPrivileges=yes')
    expect(unit).toContain('ProtectSystem=strict')
    expect(unit).toContain('ExecStart=/usr/local/lib/zav/current/zavd --db /var/lib/zav/current.zavdb --clamd-conf /etc/zav/clamd.conf')
  })

  test('generates out-of-process signature update service and timer units', () => {
    const resolved = resolveGuardianService({ updateSchedule: '*-*-* 02:00:00' })!
    const { service, timer } = buildGuardianUpdateUnits(resolved)
    expect(service).toContain('Type=oneshot')
    expect(service).toContain('ExecStart=/usr/local/lib/zav/current/zav update --dir /var/lib/zav/feeds --db /var/lib/zav/current.zavdb --reload-socket /run/zav/zavd.sock')
    expect(timer).toContain('OnCalendar=*-*-* 02:00:00')
    expect(timer).toContain('Persistent=true')
  })

  test('generates clamd.conf with Unix socket and optional loopback TCP listener', () => {
    const unixOnly = buildGuardianClamdConf(resolveGuardianService(true)!)
    expect(unixOnly).toContain('LocalSocket /run/zav/zavd.sock')
    expect(unixOnly).toContain('LocalSocketMode 0660')
    expect(unixOnly).not.toContain('TCPSocket')

    const withTcp = buildGuardianClamdConf(resolveGuardianService({ tcpPort: 3310 })!)
    expect(withTcp).toContain('TCPAddr 127.0.0.1')
    expect(withTcp).toContain('TCPSocket 3310')

    expect(buildGuardianEnv({ tcpPort: 3310 })).toEqual({
      GUARDIAN_SOCKET: '/run/zav/zavd.sock',
      ZAV_SOCKET: '/run/zav/zavd.sock',
      GUARDIAN_TCP: '127.0.0.1:3310',
    })
  })

  test('install script downloads platform release, adds tenant users, probes PING, and rolls back on failure', () => {
    const script = buildGuardianProvisionScript({
      version: '0.5.0',
      socketGroup: 'zav',
      tenantUsers: ['tenant-app', 'tenant-worker'],
    }).join('\n')

    expect(script).toContain('TS_CLOUD_ZAV_VERSION=\'0.5.0\'')
    expect(script).toContain('linux-x64')
    expect(script).toContain('linux-arm64')
    expect(script).toContain('zig-utils/zig-anti-virus/releases/download/v${TS_CLOUD_ZAV_VERSION}/zav-${TS_CLOUD_ZAV_SLUG}.tar.gz')
    expect(script).toContain('usermod -aG "$TS_CLOUD_ZAV_GROUP" \'tenant-app\'')
    expect(script).toContain('usermod -aG "$TS_CLOUD_ZAV_GROUP" \'tenant-worker\'')
    expect(script).toContain('zPING')
    expect(script).toContain('PONG')
    expect(script).toContain('rolling back zav to previous release')
    expect(script).toContain('$TS_CLOUD_ZAV_BASE/previous')
    expect(script).toContain('systemctl enable ts-cloud-zavd.service ts-cloud-zav-update.timer')
  })

  test('validates unsafe inputs cleanly', () => {
    expect(() => resolveGuardianService({ version: '0.5.0; rm -rf /' })).toThrow(/semver/)
    expect(() => resolveGuardianService({ socketPath: '/etc/zav.sock' })).toThrow(/\/run\//)
    expect(() => resolveGuardianService({ tcpPort: 3310, tcpAddr: '0.0.0.0' })).toThrow(/loopback/)
    expect(() => resolveGuardianService({ tcpPort: 80 })).toThrow(/unprivileged/)
    expect(() => resolveGuardianService({ memoryMax: 'huge' })).toThrow(/memoryMax/)
    expect(() => resolveGuardianService({ tenantUsers: ['bad;user'] })).toThrow(/POSIX user/)
  })

  test('wires guardian into buildServicesProvisionScript and managed-services-probe', () => {
    const provision = buildServicesProvisionScript({ guardian: true }).join('\n')
    expect(provision).toContain('ts-cloud-zavd.service')
    expect(provision).toContain('ts-cloud-zav-update.timer')

    const declared = declaredManagedServices({ guardian: true, postgres: true })
    expect(declared).toContain('guardian')
    expect(declared).toContain('postgres')

    const probe = buildManagedServicesProbeScript(declared, { guardian: true, postgres: true }).join('\n')
    expect(probe).toContain(buildGuardianPingCheck('/run/zav/zavd.sock'))
    expect(probe).toContain('ts-cloud-service:guardian:present')

    expect(parseMissingManagedServices('ts-cloud-service:guardian:present\nts-cloud-service:postgres:present\n', declared)).toEqual([])
    expect(parseMissingManagedServices('ts-cloud-service:guardian:missing\nts-cloud-service:postgres:present\n', declared)).toEqual(['guardian'])
  })

  test('commitment report counts ts-cloud-zavd.service MemoryHigh alongside app and legacy units (P12.02)', () => {
    const unit = buildGuardianUnit(resolveGuardianService(true)!)
    expect(unit).toContain('MemoryHigh=96M')
    const report = buildCommitmentReport().join('\n')
    expect(report).toContain('/sys/fs/cgroup/system.slice/*.service/memory.high')
    expect(report).not.toContain('clamav-daemon')
  })
})
