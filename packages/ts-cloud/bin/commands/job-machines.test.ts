import type { CloudConfig } from '@ts-cloud/core'
import type { JobMachineApi } from '../../src/drivers/aws/job-machine'
import { describe, expect, it } from 'bun:test'
import { JOB_RUN_TAG, JOB_TAG } from '../../src/drivers/aws/job-machine'
import { jobLogsCommand, jobReapCommand, jobRunCommand, jobStatusCommand } from './job-machines'

const NOW = Date.parse('2026-12-01T12:00:00Z')

function config(extra: Partial<CloudConfig> = {}): CloudConfig {
  const job = (region?: string) => ({
    script: 'build.sh',
    instanceTypes: ['c7g.4xlarge'],
    ...(region ? { region } : {}),
    artifact: { bucket: 'builds', prefix: 'index', accessKeyIdEnv: 'K', secretAccessKeyEnv: 'S' },
  })
  return {
    project: { name: 'Maps', slug: 'mapshq', region: 'us-west-2' },
    environments: { production: { type: 'production' } },
    jobMachines: { 'index-build': job(), 'routing-build': job('eu-central-1') },
    notifications: { discord: { webhookUrl: 'https://discord.example/hook' } },
    ...extra,
  } as CloudConfig
}

const record = (runId: string, state: string, extra: Record<string, unknown> = {}) => [`index/_runs/${runId}/status.json`, JSON.stringify({ state, job: 'index-build', runId, updatedAt: new Date(NOW - 60_000).toISOString(), step: 'job', line: `${state} line`, tail: ['one', 'two'], ...extra })] as const

function api(objects: Record<string, string>, calls: string[] = [], instances: unknown[] = []): JobMachineApi {
  const store = new Map(Object.entries(objects))
  return {
    ec2: {
      describeInstances: async () => { calls.push('describeInstances'); return { Reservations: [{ Instances: instances }] } },
      terminateInstances: async (ids: string[]) => { calls.push(`terminate ${ids.join(',')}`); return {} },
      describeSecurityGroups: async () => ({ SecurityGroups: [] }),
      describeKeyPairs: async () => ({ KeyPairs: [] }),
    } as any,
    image: async () => 'ami',
    store: {
      write: async (key, body) => { store.set(key, body) },
      read: async key => store.get(key) ?? null,
      delete: async (key) => { store.delete(key) },
      list: async prefix => [...store.keys()].filter(key => key.startsWith(prefix)),
    },
    ssh: async () => ({ code: 0, out: '' }),
    keygen: async () => ({ privateKeyPath: '/k', publicKey: 'ssh-ed25519 A', cleanup: () => {} }),
    launcherIp: async () => '198.51.100.1',
    readFile: () => 'true',
    env: {},
    now: () => NOW,
    sleep: async () => {},
  }
}

describe('job:run', () => {
  it('prints the plan on a dry run and touches nothing', async () => {
    const lines: string[] = []
    let built = false
    expect(await jobRunCommand(config(), 'index-build', { dryRun: true, log: line => lines.push(line), api: async () => { built = true; return api({}) } })).toBeNull()
    expect(built).toBe(false)
    expect(lines[0]).toBe('would check builds/index/ is writable with $K')
    expect(lines.some(line => line.includes('c7g.4xlarge (on-demand) in us-west-2'))).toBe(true)
  })

  it('names the declared jobs when asked for one that is not', async () => {
    await expect(jobRunCommand(config(), 'nope', { dryRun: true })).rejects.toThrow('declared: index-build, routing-build')
  })
})

describe('job:status and job:logs', () => {
  const objects = Object.fromEntries([record('20261130t120000z', 'DONE'), record('20261201t110000z', 'RUNNING')])

  it('lists runs newest first and reads one run', async () => {
    const lines: string[] = []
    const newest = await jobStatusCommand(config(), 'index-build', { log: line => lines.push(line), api: async () => api(objects) })
    expect(newest?.runId).toBe('20261201t110000z')
    expect(lines.map(line => line.split(' ')[0])).toEqual(['20261201t110000z', '20261130t120000z'])
    const one = await jobStatusCommand(config(), 'index-build', { run: '20261130t120000z', log: () => {}, api: async () => api(objects) })
    expect(one?.state).toBe('DONE')
  })

  it('prints the newest run\'s log tail', async () => {
    const lines: string[] = []
    expect(await jobLogsCommand(config(), 'index-build', { log: line => lines.push(line), api: async () => api(objects) })).toEqual(['one', 'two'])
    expect(lines.slice(1)).toEqual(['one', 'two'])
  })
})

describe('job:reap', () => {
  it('notifies a failed run to the project channels as job-failed and reports not ok', async () => {
    const posts: Array<{ url: string, body: any }> = []
    const fetchImpl = async (url: string, init?: { body?: string }) => { posts.push({ url, body: JSON.parse(init?.body ?? '{}') }); return { ok: true, status: 204 } }
    const lines: string[] = []
    const result = await jobReapCommand(config(), 'index-build', {
      log: line => lines.push(line),
      notify: { fetchImpl },
      api: async () => api(Object.fromEntries([record('r1', 'FAILED', { line: 'failed in step job at line 9' })])),
    })
    expect(result.ok).toBe(false)
    expect(posts).toEqual([{ url: 'https://discord.example/hook', body: { content: '[mapshq] job index-build run r1 FAILED: failed in step job at line 9\none\ntwo' } }])
    expect(lines).toContain('index-build r1: failed (failed in step job at line 9), notified discord')
  })

  it('reports a finished run as ok, and honours a notification event filter', async () => {
    const posts: unknown[] = []
    const fetchImpl = async (url: string) => { posts.push(url); return { ok: true, status: 204 } }
    const filtered = config({ notifications: { discord: { webhookUrl: 'https://discord.example/hook' }, events: ['job-failed'] } })
    const result = await jobReapCommand(filtered, 'index-build', { log: () => {}, notify: { fetchImpl }, api: async () => api(Object.fromEntries([record('r2', 'DONE')])) })
    expect(result.ok).toBe(true)
    expect(result.reports[0]!.reported.map(event => event.outcome)).toEqual(['succeeded'])
    expect(posts).toEqual([])
  })

  it('reaps each region with its own client and terminates a finished machine', async () => {
    const regions: string[] = []
    const calls: string[] = []
    const machine = { InstanceId: 'i-1', LaunchTime: new Date(NOW - 3_600_000).toISOString(), Tags: [{ Key: JOB_TAG, Value: 'index-build' }, { Key: JOB_RUN_TAG, Value: 'r3' }] }
    await jobReapCommand(config(), undefined, {
      log: () => {},
      notify: { fetchImpl: async () => ({ ok: true, status: 204 }) },
      api: async (job) => { regions.push(job.region); return api(job.region === 'us-west-2' ? Object.fromEntries([record('r3', 'DONE')]) : {}, calls, job.region === 'us-west-2' ? [machine] : []) },
    })
    expect(regions.sort()).toEqual(['eu-central-1', 'us-west-2'])
    expect(calls).toContain('terminate i-1')
  })
})
