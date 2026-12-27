import type { CloudConfig } from '@ts-cloud/core'
import type { JobMachineApi } from '../../src/drivers/aws/job-machine'
import { withTlsOnly } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { JOB_RUN_TAG, JOB_TAG } from '../../src/drivers/aws/job-machine'
import { jobLogsCommand, jobReapCommand, jobRunCommand, jobSetupCommand, jobStatusCommand } from './job-machines'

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

  it('prints an ended run\'s whole log with --full, and the tail when there is none yet', async () => {
    const run = '20261130t120000z'
    const withLog = { ...objects, [`index/_runs/${run}/job.log`]: 'a\nb\nc\n' }
    expect(await jobLogsCommand(config(), 'index-build', { run, full: true, log: () => {}, api: async () => api(withLog) })).toEqual(['a', 'b', 'c'])
    const lines: string[] = []
    expect(await jobLogsCommand(config(), 'index-build', { full: true, log: line => lines.push(line), api: async () => api(objects) })).toEqual(['one', 'two'])
    expect(lines[1]).toContain('uploaded when the run ends')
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

describe('job:setup', () => {
  function setupApi(state: { bucket?: 'missing' | 'mine' | 'foreign', bucketRegion?: string, user?: boolean, keys?: string[], policy?: object | null } = {}, calls: string[] = []) {
    const keys = [...(state.keys ?? [])]
    let policy = state.policy ?? null
    let user = state.user ?? false
    let n = 0
    return {
      calls,
      keys,
      factory: async () => ({
        s3: {
          headBucket: async () => {
            if (state.bucket === 'foreign') throw Object.assign(new Error('Forbidden'), { statusCode: 403 })
            return state.bucket === 'mine' ? { exists: true, region: state.bucketRegion ?? 'us-west-2' } : { exists: false }
          },
          createBucket: async (bucket: string) => { calls.push(`createBucket ${bucket}`) },
          putPublicAccessBlock: async (bucket: string) => { calls.push(`publicAccessBlock ${bucket}`) },
          putBucketEncryption: async (bucket: string, algorithm: string) => { calls.push(`encryption ${bucket} ${algorithm}`) },
          getBucketPolicy: async () => policy,
          putBucketPolicy: async (bucket: string, next: object | string) => { calls.push(`policy ${bucket}`); policy = typeof next === 'string' ? JSON.parse(next) : next },
        },
        iam: {
          getUser: async ({ UserName }: { UserName?: string }) => {
            if (!user) throw Object.assign(new Error('NoSuchEntity'), { code: 'NoSuchEntity' })
            return { UserName } as any
          },
          createUser: async ({ UserName, Tags }: { UserName: string, Tags?: Array<{ Key: string, Value: string }> }) => { user = true; calls.push(`createUser ${UserName} ${Tags?.map(t => `${t.Key}=${t.Value}`).join(',')}`); return { UserName } as any },
          putUserPolicy: async ({ UserName, PolicyDocument }: { UserName: string, PolicyDocument: string }) => { calls.push(`userPolicy ${UserName} ${JSON.parse(PolicyDocument).Statement.map((s: any) => s.Resource).join(' ')}`) },
          listAccessKeys: async () => ({ AccessKeyMetadata: keys.map(AccessKeyId => ({ AccessKeyId, UserName: 'u', Status: 'Active' as const })), IsTruncated: false }),
          createAccessKey: async () => { const id = `AKIANEW${++n}`; keys.push(id); calls.push(`createKey ${id}`); return { AccessKey: { UserName: 'u', AccessKeyId: id, Status: 'Active' as const, SecretAccessKey: `secret-${n}` } } },
          deleteAccessKey: async ({ AccessKeyId }: { AccessKeyId: string }) => { keys.splice(keys.indexOf(AccessKeyId), 1); calls.push(`deleteKey ${AccessKeyId}`) },
        },
      }) as any,
    }
  }

  it('creates a private, encrypted, TLS-only bucket and a writer limited to it, and hands over the key once', async () => {
    const lines: string[] = []
    const files: Record<string, string> = {}
    const api = setupApi()
    const result = await jobSetupCommand(config(), 'index-build', { setupApi: api.factory, credentialsOut: '/tmp/key.json', writeFile: (path, body) => { files[path] = body }, log: line => lines.push(line) })
    expect(result).toMatchObject({ bucket: 'builds', createdBucket: true, tlsPolicyWritten: true, user: 'mapshq-job-index-build', createdUser: true, deletedKeys: [] })
    expect(api.calls).toEqual([
      'createBucket builds',
      'publicAccessBlock builds',
      'encryption builds AES256',
      'policy builds',
      'createUser mapshq-job-index-build ts-cloud:project=mapshq,ts-cloud:job=index-build',
      'userPolicy mapshq-job-index-build arn:aws:s3:::builds arn:aws:s3:::builds/*',
      'createKey AKIANEW1',
    ])
    expect(JSON.parse(files['/tmp/key.json']!)).toEqual({ K: 'AKIANEW1', S: 'secret-1' })
    expect(lines.join('\n')).not.toContain('secret-1')
  })

  it('changes nothing on a second run and keeps the existing key', async () => {
    const lines: string[] = []
    const api = setupApi({ bucket: 'mine', user: true, keys: ['AKIAOLD'], policy: withTlsOnly(null, 'builds') })
    const first = await jobSetupCommand(config(), 'index-build', { setupApi: api.factory, log: line => lines.push(line) })
    expect(first).toMatchObject({ createdBucket: false, createdUser: false, key: null })
    expect(api.calls.some(call => call.startsWith('createBucket') || call.startsWith('createUser') || call.startsWith('createKey'))).toBe(false)
    expect(lines.at(-1)).toBe('mapshq-job-index-build already has an access key; pass --rotate to replace it')
  })

  it('replaces the old keys on --rotate, making room first when the user has two', async () => {
    const api = setupApi({ bucket: 'mine', user: true, keys: ['AKIAOLD1', 'AKIAOLD2'] })
    const result = await jobSetupCommand(config(), 'index-build', { setupApi: api.factory, rotate: true, credentialsOut: '/tmp/k', writeFile: () => {}, log: () => {} })
    expect(api.calls.filter(call => /Key/.test(call))).toEqual(['deleteKey AKIAOLD1', 'createKey AKIANEW1', 'deleteKey AKIAOLD2'])
    expect(result?.deletedKeys).toEqual(['AKIAOLD1', 'AKIAOLD2'])
    expect(api.keys).toEqual(['AKIANEW1'])
  })

  it('refuses to create a key nobody would receive', async () => {
    const api = setupApi({ bucket: 'mine', user: true })
    await expect(jobSetupCommand(config(), 'index-build', { setupApi: api.factory, log: () => {} })).rejects.toThrow('pass --credentials-out')
    expect(api.calls.some(call => call.startsWith('createKey'))).toBe(false)
  })

  it('stops at a bucket owned by another account, or in another region', async () => {
    await expect(jobSetupCommand(config(), 'index-build', { setupApi: setupApi({ bucket: 'foreign' }).factory, log: () => {} })).rejects.toThrow('belongs to another account')
    await expect(jobSetupCommand(config(), 'index-build', { setupApi: setupApi({ bucket: 'mine', bucketRegion: 'eu-west-1' }).factory, log: () => {} })).rejects.toThrow('is in eu-west-1')
  })

  it('leaves S3-compatible destinations to their provider', async () => {
    const r2 = config({ jobMachines: { 'index-build': { script: 'b.sh', instanceTypes: ['c7g.large'], artifact: { bucket: 'b', prefix: 'p', endpoint: 'https://acct.r2.cloudflarestorage.com', accessKeyIdEnv: 'K', secretAccessKeyEnv: 'S' } } } } as any)
    await expect(jobSetupCommand(r2, 'index-build', { setupApi: setupApi().factory, log: () => {} })).rejects.toThrow('AWS S3 only')
  })

  it('prints the plan on a dry run', async () => {
    const lines: string[] = []
    expect(await jobSetupCommand(config(), 'index-build', { dryRun: true, log: line => lines.push(line), setupApi: async () => { throw new Error('touched AWS') } })).toBeNull()
    expect(lines[0]).toBe('would create the bucket builds in us-west-2 if it does not exist')
  })
})
