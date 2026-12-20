import type { SiteConfig } from '@ts-cloud/core'
import { describe, expect, test } from 'bun:test'
import { buildSiteServicesScript } from '../../src/drivers/shared/app-services'

/**
 * Queue workers and daemons could not say how much memory they need: every
 * one was written with `MemoryHigh=2G`. On the shared HQ box that was seven
 * queue units at 2G apiece, each living at 150-210M, and most of why the
 * deploy reported the box as twice committed.
 */
describe('queue worker and daemon ceilings', () => {
  const unitOf = (script: string, unit: string): string => {
    const start = script.indexOf(`cat > /etc/systemd/system/${unit}.service`)
    expect(start).toBeGreaterThanOrEqual(0)
    return script.slice(start, script.indexOf('TS_CLOUD_UNIT_EOF\n', script.indexOf('[Install]', start)))
  }

  test('are written into each process\'s unit when declared', () => {
    const site: SiteConfig = {
      root: '.',
      queues: [{ queue: 'emails,default', processes: 2, memoryHigh: '384M', memoryMax: '768M', memorySwapMax: '0' }],
      daemons: [{ name: 'ingest', command: 'bun ingest.ts', memoryHigh: '256M' }],
    }
    const script = buildSiteServicesScript({ slug: 'acme', siteName: 'main', site }).join('\n')

    for (const unit of ['acme-main-queue-0', 'acme-main-queue-1']) {
      const body = unitOf(script, unit)
      expect(body).toContain('MemoryHigh=384M')
      expect(body).toContain('MemoryMax=768M')
      expect(body).toContain('MemorySwapMax=0')
    }
    const daemon = unitOf(script, 'acme-main-daemon-ingest-0')
    expect(daemon).toContain('MemoryHigh=256M')
    expect(daemon).not.toContain('MemoryMax=')
  })

  test('clear a hand-set override only for the limit that was declared', () => {
    const site: SiteConfig = { root: '.', queues: [{ memoryHigh: '384M' }] }
    const script = buildSiteServicesScript({ slug: 'acme', siteName: 'main', site }).join('\n')
    expect(script).toContain('/etc/systemd/system.control/acme-main-queue-0.service.d/50-MemoryHigh.conf')
    expect(script).not.toContain('acme-main-queue-0.service.d/50-MemoryMax.conf')
  })

  test('keep the 2G default when nothing is declared', () => {
    const site: SiteConfig = { root: '.', queues: [{}], daemons: [{ command: 'bun worker.ts' }] }
    const script = buildSiteServicesScript({ slug: 'acme', siteName: 'main', site }).join('\n')
    expect(script.match(/^MemoryHigh=2G$/gm)).toHaveLength(2)
    expect(script).not.toContain('50-MemoryHigh.conf')
  })
})
