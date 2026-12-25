import type { SiteConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import {
  buildSiteServicesScript,
  queueUnitName,
  schedulerCronPath,
  siteHasServices,
} from '../../src/drivers/shared/app-services'

const base = { slug: 'acme', siteName: 'app' }

describe('buildSiteServicesScript — Stacks (default framework)', () => {
  it('loads the active release environment in every queue and scheduler unit', () => {
    const site: SiteConfig = { root: '.', scheduler: true, queues: [{ queue: 'emails', processes: 2 }] }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script.match(/^EnvironmentFile=-\/var\/www\/app\/current\/\.env$/gm)).toHaveLength(3)
  })

  it('runs the Stacks scheduler as an always-on systemd unit, not cron', () => {
    const site: SiteConfig = { root: '.', scheduler: true }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain('/etc/systemd/system/acme-app-scheduler.service')
    expect(script).toContain(
      '/usr/local/bin/bun node_modules/@stacksjs/ts-cloud/dist/bin/stacks-scheduler.js',
    )
    expect(script).toContain('systemctl enable acme-app-scheduler.service')
    expect(script).not.toContain('php artisan')
    // Stacks scheduler is a daemon → no cron.d entry.
    expect(script).toContain(`rm -f ${schedulerCronPath('acme', 'app')}`)
  })

  it('bounds the scheduler as config says, and lets that outrank a hand-set override', () => {
    const declared: SiteConfig = { root: '.', scheduler: { memoryHigh: '1G', memoryMax: '1536M' } }
    const script = buildSiteServicesScript({ ...base, site: declared }).join('\n')
    expect(script).toContain('MemoryHigh=1G')
    expect(script).toContain('MemoryMax=1536M')
    expect(script).toContain('rm -f /etc/systemd/system.control/acme-app-scheduler.service.d/50-MemoryHigh.conf')
    expect(script).toContain('rm -f /etc/systemd/system.control/acme-app-scheduler.service.d/50-MemoryMax.conf')

    // Undeclared: the 2G default in the unit, and nothing on the box removed.
    const plain = buildSiteServicesScript({ ...base, site: { root: '.', scheduler: true } }).join('\n')
    expect(plain).toContain('MemoryHigh=2G')
    expect(plain).not.toContain('MemoryMax=')
    expect(plain).not.toContain('system.control')
  })

  it('bounds swap on every service unit so its memory limits bind', () => {
    // Unbounded swap let a scheduler and a watcher daemon page out past their
    // MemoryMax and fill a shared host's swap. Workers get the bound too.
    const site: SiteConfig = { root: '.', scheduler: true, queues: [{ queue: 'default' }] }
    const script = buildSiteServicesScript({ ...base, site })
    expect(script.join('\n').match(/^MemorySwapMax=512M$/gm)?.length).toBe(2)

    const declared: SiteConfig = { root: '.', scheduler: { memoryMax: '1536M', memorySwapMax: '256M' } }
    expect(buildSiteServicesScript({ ...base, site: declared }).join('\n')).toContain('MemorySwapMax=256M')
  })

  it('runs the queue worker from the installed package, with a bare ExecStart + Environment= (no shell wrapper)', () => {
    const site: SiteConfig = { root: '.', queues: [{ queue: 'default', tries: 5 }] }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain(
      'ExecStart=/usr/local/bin/bun /var/www/app/current/node_modules/@stacksjs/ts-cloud/dist/bin/stacks-queue-worker.js --queue=default',
    )
    // The monorepo-only source path an installed app never has.
    expect(script).not.toContain('storage/framework/core/buddy')
    expect(script).toContain('--tries=5')
    expect(script).toContain('Environment="BUN_INSTALL=/opt/ts-cloud/bun"')
    expect(script).toContain('Environment="APP_ENV=production"')
    expect(script).toContain('Environment="NODE_ENV=production"')
    // No login-shell wrapper (that would hang `systemctl restart` over SSH).
    expect(script).not.toContain('/bin/sh -lc')
    expect(script).not.toContain('pantry env')
  })

  it('hands each worker the memory it may use before it restarts', () => {
    const site: SiteConfig = { root: '.', queues: [{ queue: 'emails', memory: 256 }, { queue: 'default', memory: 300.5 }] }
    const started = buildSiteServicesScript({ ...base, site }).join('\n').match(/^ExecStart=.*$/gm)
    expect(started).toHaveLength(2)
    expect(started![0]).toEndWith('--queue=emails --sleep=3 --tries=3 --timeout=60 --memory=256')
    // The worker refuses a fraction and exits, which systemd would repeat for ever.
    expect(started![1]).toEndWith(' --memory=301')
  })

  it('sets no worker memory limit of its own: the 128 MB default is sized for PHP', () => {
    for (const worker of [{ queue: 'default' }, { queue: 'default', memory: 0 }]) {
      const script = buildSiteServicesScript({ ...base, site: { root: '.', queues: [worker] } }).join('\n')
      expect(script).not.toContain('--memory')
      expect(script).toContain('MemoryHigh=2G')
    }
  })

  it('keeps the unit limits separate from the restart limit', () => {
    const site: SiteConfig = { root: '.', queues: [{ queue: 'default', memory: 256, memoryHigh: '384M', memoryMax: '512M' }] }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain(' --memory=256\n')
    expect(script).toContain('\nMemoryHigh=384M\n')
    expect(script).toContain('\nMemoryMax=512M\n')
  })

  it('honors an explicit framework: laravel override (cron scheduler)', () => {
    const site: SiteConfig = { root: '.', framework: 'laravel', scheduler: true }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain('php artisan schedule:run')
    expect(script).toContain(`cat > ${schedulerCronPath('acme', 'app')}`)
    expect(script).not.toContain('/etc/systemd/system/acme-app-scheduler.service')
  })
})

describe('buildSiteServicesScript — queue workers', () => {
  const site: SiteConfig = {
    root: '.',
    type: 'laravel',
    phpVersion: '8.3',
    queues: [{ connection: 'redis', queue: 'default,emails', processes: 2, tries: 5, timeout: 90 }],
  }
  const script = buildSiteServicesScript({ ...base, site }).join('\n')

  it('writes one systemd unit per process', () => {
    expect(script).toContain('/etc/systemd/system/acme-app-queue-0.service')
    expect(script).toContain('/etc/systemd/system/acme-app-queue-1.service')
  })

  it('renders the queue:work command with tuning flags', () => {
    expect(script).toContain('exec php /var/www/app/current/artisan queue:work redis --queue=default,emails')
    expect(script).toContain('pantry env')
    expect(script).toContain('--tries=5')
    expect(script).toContain('--timeout=90')
    expect(script).not.toContain('EnvironmentFile=')
  })

  it('enables and restarts each unit', () => {
    expect(script).toContain('systemctl enable acme-app-queue-0.service')
    expect(script).toContain('systemctl restart acme-app-queue-1.service')
  })

  it('prunes stale units for the site', () => {
    expect(script).toContain("grep -E '^acme-app-((queue|daemon)-.*|scheduler)\\.service$'")
  })
})

describe('buildSiteServicesScript — Horizon', () => {
  it('uses artisan horizon when horizon is set', () => {
    const site: SiteConfig = { root: '.', type: 'laravel', queues: [{ horizon: true }] }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain('exec php /var/www/app/current/artisan horizon')
    expect(script).not.toContain('queue:work')
  })
})

describe('buildSiteServicesScript — scheduler', () => {
  it('writes a cron.d entry running schedule:run every minute', () => {
    const site: SiteConfig = { root: '.', type: 'laravel', scheduler: true }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain(`cat > ${schedulerCronPath('acme', 'app')}`)
    expect(script).toContain(
      'cd /var/www/app/current && eval "$(cd /opt/pantry && pantry env 2>/dev/null)" && php artisan schedule:run',
    )
  })

  it('removes the cron entry when scheduler is disabled', () => {
    const site: SiteConfig = { root: '.', type: 'laravel' }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain(`rm -f ${schedulerCronPath('acme', 'app')}`)
  })

  it('pings a heartbeat monitor only after a successful run', () => {
    const site: SiteConfig = {
      root: '.',
      type: 'laravel',
      scheduler: { heartbeatUrl: 'https://hc-ping.com/abc-123' },
    }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain(
      "php artisan schedule:run >> /dev/null 2>&1 && curl -fsS -m 10 'https://hc-ping.com/abc-123'",
    )
  })

  it('escapes cron % and honors a custom heartbeat method', () => {
    const site: SiteConfig = {
      root: '.',
      type: 'laravel',
      scheduler: { heartbeatUrl: 'https://example.com/ping?t=100%', heartbeatMethod: 'POST' },
    }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain('-X POST ')
    // `%` is escaped so cron doesn't treat it as a newline.
    expect(script).toContain('100\\%')
  })
})

describe('buildSiteServicesScript — daemons', () => {
  it('writes a daemon unit per process with the given command', () => {
    const site: SiteConfig = {
      root: '.',
      type: 'laravel',
      daemons: [{ command: 'php artisan reverb:start', name: 'reverb', processes: 1, restart: 'on-failure' }],
    }
    const script = buildSiteServicesScript({ ...base, site }).join('\n')
    expect(script).toContain('/etc/systemd/system/acme-app-daemon-reverb-0.service')
    expect(script).toContain("ExecStart=/bin/sh -lc '")
    expect(script).toContain('exec php artisan reverb:start')
    expect(script).toContain('Restart=on-failure')
  })
})

describe('helpers', () => {
  it('names queue units predictably', () => {
    expect(queueUnitName('acme', 'app', 0)).toBe('acme-app-queue-0')
  })

  it('detects whether a site declares services', () => {
    expect(siteHasServices({ root: '.', scheduler: true })).toBe(true)
    expect(siteHasServices({ root: '.', queues: [{}] })).toBe(true)
    expect(siteHasServices({ root: '.' })).toBe(false)
  })
})
