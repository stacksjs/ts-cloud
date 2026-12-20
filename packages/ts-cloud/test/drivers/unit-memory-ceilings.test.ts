import type { SiteConfig } from '@ts-cloud/core'
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSiteServicesScript } from '../../src/drivers/shared/app-services'
import { buildCommitmentReport } from '../../src/drivers/shared/deploy-script'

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

describe('the commitment report', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0))
      rmSync(dir, { recursive: true, force: true })
  })

  function box(units: Record<string, string>, ramMb: number): { root: string, meminfo: string } {
    const dir = mkdtempSync(join(tmpdir(), 'ts-cloud-commitment-'))
    dirs.push(dir)
    for (const [path, high] of Object.entries(units)) {
      mkdirSync(join(dir, 'system.slice', path), { recursive: true })
      writeFileSync(join(dir, 'system.slice', path, 'memory.high'), `${high}\n`)
    }
    const meminfo = join(dir, 'meminfo')
    writeFileSync(meminfo, `MemTotal:       ${ramMb * 1024} kB\n`)
    return { root: dir, meminfo }
  }

  async function report(units: Record<string, string>, ramMb: number): Promise<string> {
    const { root, meminfo } = box(units, ramMb)
    const proc = Bun.spawn(['bash', '-c', buildCommitmentReport(root, meminfo).join('\n')], { stdout: 'pipe', stderr: 'pipe' })
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
    expect(err).toBe('')
    expect(await proc.exited).toBe(0)
    return out.trim()
  }

  const MB = (n: number): string => String(n * 1048576)

  test('names the units holding the most, without their release', async () => {
    const out = await report({
      'ts-cloud-typesense.service': MB(7500),
      'system-reportshq\\x2dmain.slice/reportshq-main@f69b89c.service': MB(3935),
      'mapshq-main-queue-0.service': MB(2048),
      'mapshq-main-queue-1.service': MB(2048),
      'statushq-worker.service': MB(384),
      'infrahq-main.service': MB(64),
      'unbounded.service': 'max',
    }, 31486)

    expect(out).toBe('[ts-cloud] memory commitment: 15979M declared against 31486M RAM (50%). Largest: ts-cloud-typesense 7500M, reportshq-main 3935M, mapshq-main-queue-0 2048M, mapshq-main-queue-1 2048M, statushq-worker 384M.')
  })

  test('still warns past 300 per cent, naming the same units', async () => {
    const out = await report({ 'a.service': MB(4096), 'b.service': MB(4096) }, 2048)
    expect(out).toStartWith('[ts-cloud] WARNING: services on this box declare 8192M of MemoryHigh against 2048M of RAM (400% committed).')
    expect(out).toEndWith('Largest: a 4096M, b 4096M.')
  })

  test('says nothing when no unit declares a ceiling', async () => {
    expect(await report({ 'unbounded.service': 'max' }, 4096)).toBe('')
  })
})
