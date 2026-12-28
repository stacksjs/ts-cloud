/**
 * Ephemeral job machines against recording fakes: launch parameters and
 * fallback, credential delivery, the watchdogs and the reaper.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { JobMachineApi, JobStatus, ResolvedJobMachine } from '../../src/drivers/aws/job-machine'
import { describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildJobRunnerScript, JOB_RUN_TAG, JOB_TAG, jobRunKeys, judgeJobRun, launchJobMachine, reapJobMachines, resolveJobMachine } from '../../src/drivers/aws/job-machine'

const SECRET = 'fixture-secret-access-key-0123456789'
const NOW = Date.parse('2026-12-01T12:00:00Z')

const config = (overrides: Record<string, unknown> = {}): CloudConfig => ({
  project: { name: 'Maps', slug: 'mapshq', region: 'us-west-2' },
  environments: { production: { type: 'production' } },
  jobMachines: {
    'index-build': {
      script: 'scripts/build-index.sh',
      instanceTypes: ['m7gd.16xlarge', 'm6gd.16xlarge', 'c7i.16xlarge'],
      market: 'spot',
      diskGb: 60,
      artifact: { bucket: 'mapshq-builds', prefix: 'index/', accessKeyIdEnv: 'BUILD_KEY_ID', secretAccessKeyEnv: 'BUILD_SECRET' },
      env: { DATASET: 'openaddresses' },
      ...overrides,
    },
  },
} as CloudConfig)

const job = (overrides: Record<string, unknown> = {}): ResolvedJobMachine => resolveJobMachine(config(overrides), 'index-build')

function memoryStore(initial: Record<string, string> = {}) {
  const objects = new Map(Object.entries(initial))
  const writes: Array<{ key: string, body: string }> = []
  return {
    objects,
    writes,
    store: {
      write: async (key: string, body: string) => { writes.push({ key, body }); objects.set(key, body) },
      read: async (key: string) => objects.get(key) ?? null,
      delete: async (key: string) => { objects.delete(key) },
      list: async (prefix: string) => [...objects.keys()].filter(key => key.startsWith(prefix)),
    },
  }
}

interface FakeOptions {
  refuse?: string[]
  store?: ReturnType<typeof memoryStore>
  instances?: unknown[]
  groups?: unknown[]
  keyPairs?: unknown[]
  sshFails?: boolean
}

function fake(options: FakeOptions = {}) {
  const calls: Array<{ method: string, args: any[] }> = []
  const ssh: Array<{ command: string, input?: string }> = []
  const store = options.store ?? memoryStore()
  let cleaned = false
  const record = (method: string, args: any[]) => { calls.push({ method, args }) }
  const api: JobMachineApi = {
    ec2: {
      describeInstances: async (params: any) => {
        record('describeInstances', [params])
        if (params?.InstanceIds) return { Reservations: [{ Instances: [{ InstanceId: params.InstanceIds[0], State: { Name: 'running' }, PublicIpAddress: '203.0.113.7' }] }] }
        return { Reservations: [{ Instances: options.instances ?? [] }] }
      },
      runInstances: async (params: any) => {
        record('runInstances', [params])
        if (options.refuse?.includes(params.InstanceType)) throw new Error(`InsufficientInstanceCapacity: no ${params.InstanceType} capacity`)
        return { Instances: [{ InstanceId: 'i-job' }] }
      },
      terminateInstances: async (ids: string[]) => { record('terminateInstances', [ids]); return {} as any },
      importKeyPair: async (params: any) => { record('importKeyPair', [params]); return {} },
      deleteKeyPair: async (name: string) => { record('deleteKeyPair', [name]) },
      describeKeyPairs: async () => ({ KeyPairs: (options.keyPairs ?? []) as any }),
      createSecurityGroup: async (params: any) => { record('createSecurityGroup', [params]); return { GroupId: 'sg-job' } as any },
      authorizeSecurityGroupIngress: async (params: any) => { record('authorizeSecurityGroupIngress', [params]) },
      describeSecurityGroups: async () => ({ SecurityGroups: (options.groups ?? []) as any }),
      deleteSecurityGroup: async (id: string) => { record('deleteSecurityGroup', [id]) },
    } as any,
    image: async (parameter: string) => { record('image', [parameter]); return parameter.includes('/arm64/') ? 'ami-arm' : 'ami-x86' },
    store: store.store,
    ssh: async (_ip, _key, command, input) => {
      ssh.push({ command, input })
      if (options.sshFails && command !== 'true') return { code: 1, out: 'Permission denied' }
      return { code: 0, out: command.includes('echo launched') ? 'launched\n' : '' }
    },
    keygen: async () => ({ privateKeyPath: '/tmp/fixture-key', publicKey: 'ssh-ed25519 AAAA fixture', cleanup: () => { cleaned = true } }),
    launcherIp: async () => '198.51.100.9',
    readFile: () => '#!/bin/bash\necho building\n',
    env: { BUILD_KEY_ID: 'AKIAFIXTURE', BUILD_SECRET: SECRET },
    now: () => NOW,
    sleep: async () => {},
  }
  return { api, calls, ssh, store, of: (method: string) => calls.filter(call => call.method === method), cleaned: () => cleaned }
}

describe('resolving a job', () => {
  it('fills defaults and normalizes the destination', () => {
    expect(job()).toMatchObject({
      name: 'index-build',
      project: 'mapshq',
      region: 'us-west-2',
      market: 'spot',
      diskGb: 60,
      instanceStore: true,
      maxAgeHours: 12,
      silenceMinutes: 60,
      artifact: { bucket: 'mapshq-builds', prefix: 'index', endpoint: 'https://s3.us-west-2.amazonaws.com', region: 'us-west-2' },
    })
    expect(job({ artifact: { bucket: 'b', prefix: '', endpoint: 'https://acct.r2.cloudflarestorage.com/', accessKeyIdEnv: 'A', secretAccessKeyEnv: 'B' } }).artifact).toMatchObject({ endpoint: 'https://acct.r2.cloudflarestorage.com', region: 'auto' })
  })

  it('rejects what it cannot run', () => {
    expect(() => resolveJobMachine(config(), 'nope')).toThrow('No job machine named nope')
    expect(() => job({ instanceTypes: [] })).toThrow('instanceTypes')
    expect(() => job({ instanceTypes: ['m7g'] })).toThrow('instanceTypes')
    expect(() => job({ instanceTypes: ['M7G.LARGE'] })).toThrow('instanceTypes')
  })

  it('accepts instance families with a dash in their name', () => {
    expect(() => job({ instanceTypes: ['u-12tb1.112xlarge', 'mac2-m2.metal', 't4g.micro'] })).not.toThrow()
    expect(() => job({ silenceMinutes: 5 })).toThrow('at least 15')
    expect(() => job({ env: { JOB_BUCKET: 'x' } })).toThrow('JOB_ is reserved')
    expect(() => job({ env: { UPLOAD: true as unknown as string } })).toThrow('jobMachines.index-build.env.UPLOAD must be a string, not boolean (true)')
  })
})

describe('launching a run', () => {
  it('checks the destination before renting, then launches the first type with its architecture image and spot', async () => {
    const f = fake()
    const result = await launchJobMachine(f.api, job(), { runId: 'r1' })
    expect(result).toEqual({ runId: 'r1', instanceId: 'i-job', instanceType: 'm7gd.16xlarge', skipped: [] })
    // Preflight write/read/delete happened before any EC2 call.
    expect(f.store.writes[0]).toEqual({ key: 'index/_runs/r1/preflight', body: 'ok' })
    const run = f.of('runInstances')[0]!.args[0]
    expect(run).toMatchObject({
      ImageId: 'ami-arm',
      InstanceType: 'm7gd.16xlarge',
      KeyName: 'mapshq-job-index-build-r1',
      SecurityGroupIds: ['sg-job'],
      InstanceInitiatedShutdownBehavior: 'terminate',
      InstanceMarketOptions: { MarketType: 'spot', SpotOptions: { SpotInstanceType: 'one-time', InstanceInterruptionBehavior: 'terminate' } },
      MetadataOptions: { HttpTokens: 'required' },
    })
    expect(run.BlockDeviceMappings[0].Ebs).toMatchObject({ VolumeSize: 60, DeleteOnTermination: true })
    expect(run.TagSpecifications[0].Tags).toEqual(expect.arrayContaining([{ Key: JOB_TAG, Value: 'index-build' }, { Key: JOB_RUN_TAG, Value: 'r1' }, { Key: 'Project', Value: 'mapshq' }]))
    expect(f.of('authorizeSecurityGroupIngress')[0]!.args[0].IpPermissions).toEqual([{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '198.51.100.9/32', Description: 'ts-cloud job launcher' }] }])
    // The key pair is gone and nothing was terminated.
    expect(f.of('deleteKeyPair')[0]!.args).toEqual(['mapshq-job-index-build-r1'])
    expect(f.of('terminateInstances')).toHaveLength(0)
    expect(f.cleaned()).toBe(true)
    // A RUNNING record exists before the runner starts.
    expect(JSON.parse(f.store.objects.get('index/_runs/r1/status.json')!)).toMatchObject({ state: 'RUNNING', runId: 'r1' })
  })

  it('falls back to the next type when the first has no capacity, and uses that type\'s architecture', async () => {
    const f = fake({ refuse: ['m7gd.16xlarge', 'm6gd.16xlarge'] })
    const result = await launchJobMachine(f.api, job(), { runId: 'r2' })
    expect(result.instanceType).toBe('c7i.16xlarge')
    expect(result.skipped.map(line => line.split(':')[0])).toEqual(['m7gd.16xlarge', 'm6gd.16xlarge'])
    expect(f.of('runInstances').at(-1)!.args[0].ImageId).toBe('ami-x86')
    expect(f.of('image').map(call => call.args[0])).toEqual([expect.stringContaining('/arm64/'), expect.stringContaining('/amd64/')])
  })

  it('delivers credentials over SSH only: no user data, no instance profile', async () => {
    const f = fake()
    await launchJobMachine(f.api, job(), { runId: 'r3' })
    const run = f.of('runInstances')[0]!.args[0]
    expect(run.UserData).toBeUndefined()
    expect(run.IamInstanceProfile).toBeUndefined()
    expect(JSON.stringify(f.calls)).not.toContain(SECRET)
    const envFile = f.ssh.find(call => call.command.includes('job.env'))!
    expect(envFile.command).toContain('umask 077')
    expect(envFile.input).toContain(`JOB_SECRET_ACCESS_KEY='${SECRET}'`)
    expect(envFile.input).toContain("DATASET='openaddresses'")
    expect(f.ssh.at(-1)!.command).toContain('setsid nohup bash runner.sh')
  })

  it('refuses to rent anything when the destination is not writable or credentials are missing', async () => {
    const broken = fake()
    broken.api.store = { ...broken.api.store, write: async () => { throw new Error('AccessDenied') } }
    await expect(launchJobMachine(broken.api, job(), { runId: 'r4' })).rejects.toThrow('AccessDenied')
    expect(broken.calls).toHaveLength(0)
    const missing = fake()
    missing.api.env = {}
    await expect(launchJobMachine(missing.api, job(), { runId: 'r5' })).rejects.toThrow('set BUILD_KEY_ID and BUILD_SECRET')
    expect(missing.calls).toHaveLength(0)
  })

  it('removes the machine and records the failure when the hand-over fails', async () => {
    const f = fake({ sshFails: true })
    await expect(launchJobMachine(f.api, job(), { runId: 'r6' })).rejects.toThrow('Could not hand the job')
    expect(f.of('terminateInstances')[0]!.args).toEqual([['i-job']])
    expect(f.of('deleteKeyPair')).toHaveLength(1)
  })

  it('names every refusal when no type launches', async () => {
    const f = fake({ refuse: ['m7gd.16xlarge', 'm6gd.16xlarge', 'c7i.16xlarge'] })
    await expect(launchJobMachine(f.api, job(), { runId: 'r7' })).rejects.toThrow(/m7gd\.16xlarge: InsufficientInstanceCapacity[\s\S]*c7i\.16xlarge/)
    expect(f.of('deleteKeyPair')).toHaveLength(1)
  })
})

describe('the watchdogs', () => {
  const base = { launchedAt: NOW - 2 * 3_600_000, now: NOW, maxAgeHours: 12, silenceMinutes: 60 }
  const status = (state: JobStatus['state'], minutesAgo: number): JobStatus => ({ state, job: 'index-build', runId: 'r', updatedAt: new Date(NOW - minutesAgo * 60_000).toISOString() })

  it('ends finished and failed runs, and leaves a reporting run alone', () => {
    expect(judgeJobRun({ ...base, status: status('DONE', 1) })).toEqual({ terminate: true, reason: 'finished', outcome: 'succeeded' })
    expect(judgeJobRun({ ...base, status: status('FAILED', 1) })).toEqual({ terminate: true, reason: 'failed', outcome: 'failed' })
    expect(judgeJobRun({ ...base, status: status('RUNNING', 5) })).toEqual({ terminate: false })
  })

  it('ends a silent run, but gives a fresh machine the same grace', () => {
    expect(judgeJobRun({ ...base, status: status('RUNNING', 61) })).toMatchObject({ terminate: true, reason: 'silent' })
    expect(judgeJobRun({ ...base, status: null })).toMatchObject({ terminate: true, reason: 'silent' })
    expect(judgeJobRun({ ...base, launchedAt: NOW - 30 * 60_000, status: null })).toEqual({ terminate: false })
  })

  it('ends a run past its maximum age whatever it reports', () => {
    expect(judgeJobRun({ ...base, launchedAt: NOW - 13 * 3_600_000, status: status('RUNNING', 1) })).toMatchObject({ terminate: true, reason: 'too old' })
  })
})

describe('reaping', () => {
  const machine = (runId: string, hoursAgo: number) => ({ InstanceId: `i-${runId}`, LaunchTime: new Date(NOW - hoursAgo * 3_600_000).toISOString(), Tags: [{ Key: JOB_TAG, Value: 'index-build' }, { Key: JOB_RUN_TAG, Value: runId }, { Key: 'Project', Value: 'mapshq' }] })
  const record = (runId: string, state: JobStatus['state'], minutesAgo: number, extra: Partial<JobStatus> = {}) => [jobRunKeys(job(), runId).status, JSON.stringify({ state, job: 'index-build', runId, updatedAt: new Date(NOW - minutesAgo * 60_000).toISOString(), tail: ['last line'], ...extra })] as const

  it('terminates a silent run and reports it failed', async () => {
    const store = memoryStore(Object.fromEntries([record('silent', 'RUNNING', 90)]))
    const f = fake({ store, instances: [machine('silent', 3)] })
    const events: unknown[] = []
    const report = await reapJobMachines(f.api, [job()], async event => { events.push(event) })
    expect(report.terminated).toEqual([{ instanceId: 'i-silent', job: 'index-build', runId: 'silent', reason: 'silent' }])
    expect(events).toEqual([{ job: 'index-build', runId: 'silent', outcome: 'failed', reason: 'terminated by the reaper: silent', tail: ['last line'] }])
    expect(JSON.parse(store.objects.get(jobRunKeys(job(), 'silent').status)!)).toMatchObject({ state: 'FAILED', reportedAt: new Date(NOW).toISOString() })
  })

  it('reports a run that failed and terminated itself, once', async () => {
    const store = memoryStore(Object.fromEntries([record('gone', 'FAILED', 20, { line: 'failed in step job at line 40' })]))
    const f = fake({ store })
    const events: unknown[] = []
    await reapJobMachines(f.api, [job()], async event => { events.push(event) })
    expect(events).toEqual([{ job: 'index-build', runId: 'gone', outcome: 'failed', reason: 'failed in step job at line 40', tail: ['last line'] }])
    await reapJobMachines(f.api, [job()], async event => { events.push(event) })
    expect(events).toHaveLength(1)
  })

  it('reports a RUNNING record whose machine is gone as failed, and a finished one as succeeded', async () => {
    const store = memoryStore(Object.fromEntries([record('vanished', 'RUNNING', 10), record('done', 'DONE', 5), record('live', 'RUNNING', 2)]))
    const f = fake({ store, instances: [machine('live', 1)] })
    const events: Array<{ runId: string, outcome: string }> = []
    const report = await reapJobMachines(f.api, [job()], async event => { events.push(event) })
    expect(events.map(event => [event.runId, event.outcome]).sort()).toEqual([['done', 'succeeded'], ['vanished', 'failed']])
    expect(report.terminated).toEqual([])
  })

  it('reports a run whose record cannot be read once its machine is gone, and not before', async () => {
    const key = jobRunKeys(job(), 'garbled').status
    const store = memoryStore({ [key]: '{"state": "RUNNING"}\n0:00"}\n' })
    const events: Array<{ runId: string, reason: string }> = []
    const notify = async (event: { runId: string, reason: string }) => { events.push(event) }
    const live = await reapJobMachines(fake({ store, instances: [machine('garbled', 0.1)] }).api, [job()], notify)
    expect([live.terminated, events]).toEqual([[], []])
    for (let pass = 0; pass < 2; pass++)
      await reapJobMachines(fake({ store }).api, [job()], notify)
    expect(events).toMatchObject([{ runId: 'garbled', reason: 'the machine is gone without a final status' }])
    expect(JSON.parse(store.objects.get(key)!)).toMatchObject({ state: 'FAILED', runId: 'garbled' })
  })

  it('removes leaked security groups and key pairs, not those of a live run', async () => {
    const tagged = (runId: string) => [{ Key: JOB_TAG, Value: 'index-build' }, { Key: JOB_RUN_TAG, Value: runId }]
    const store = memoryStore(Object.fromEntries([record('live', 'RUNNING', 2)]))
    const f = fake({
      store,
      instances: [machine('live', 1)],
      groups: [{ GroupId: 'sg-live', Tags: tagged('live') }, { GroupId: 'sg-old', Tags: tagged('old') }],
      keyPairs: [{ KeyName: 'fresh', CreateTime: new Date(NOW - 60_000).toISOString() }, { KeyName: 'leaked', CreateTime: new Date(NOW - 2 * 3_600_000).toISOString() }],
    })
    const report = await reapJobMachines(f.api, [job()], async () => {})
    expect(report.deletedSecurityGroups).toEqual(['sg-old'])
    expect(report.deletedKeyPairs).toEqual(['leaked'])
  })

  it('with dryRun lists what it would do and changes nothing', async () => {
    const tagged = (runId: string) => [{ Key: JOB_TAG, Value: 'index-build' }, { Key: JOB_RUN_TAG, Value: runId }]
    const store = memoryStore(Object.fromEntries([record('done', 'DONE', 2)]))
    const f = fake({
      store,
      instances: [machine('done', 1)],
      groups: [{ GroupId: 'sg-old', Tags: tagged('old') }],
      keyPairs: [{ KeyName: 'leaked', CreateTime: new Date(NOW - 2 * 3_600_000).toISOString() }],
    })
    const notified: unknown[] = []
    const report = await reapJobMachines(f.api, [job()], async (event) => { notified.push(event) }, { dryRun: true })
    expect(report.terminated.map(entry => entry.runId)).toEqual(['done'])
    expect(report.reported.map(event => event.outcome)).toEqual(['succeeded'])
    expect(report.deletedSecurityGroups).toEqual(['sg-old'])
    expect(report.deletedKeyPairs).toEqual(['leaked'])
    expect(f.of('terminateInstances')).toHaveLength(0)
    expect(f.of('deleteSecurityGroup')).toHaveLength(0)
    expect(f.of('deleteKeyPair')).toHaveLength(0)
    expect(notified).toHaveLength(0)
    expect(store.writes).toHaveLength(0)
  })
})

describe('the runner', () => {
  it('is valid bash with the backstop, preflight, heartbeat and self-termination', () => {
    const script = buildJobRunnerScript(job({ maxAgeHours: 8 }))
    expect(Bun.spawnSync(['bash', '-n'], { stdin: new TextEncoder().encode(script) }).exitCode).toBe(0)
    expect(script).toContain('shutdown -P +480')
    expect(script).toContain('put preflight "${JOB_PREFLIGHT_KEY}"')
    expect(script).toContain('setsid nohup bash /root/ts-cloud-job/runner.sh heartbeat')
    expect(script).toContain('--aws-sigv4 "aws:amz:${JOB_S3_REGION}:s3"')
    expect(script).toContain('shutdown -h +1')
    expect(script).not.toContain(SECRET)
    expect(buildJobRunnerScript(job({ instanceStore: false }))).not.toContain('mdadm')
  })
})

/**
 * Run the generated runner for real in a temp directory. `curl` records each
 * upload (keeping the last status record), `shutdown` records its arguments,
 * and `setsid` swallows the heartbeat so the run is deterministic.
 */
function runRunner(jobScript: string, options: { heartbeat?: boolean } = {}): { status: JobStatus, uploads: string[], shutdowns: string[], unreadable: string[], logs: string[] } {
  const root = mkdtempSync(join(tmpdir(), 'ts-cloud-job-runner-'))
  try {
    const home = join(root, 'home'), bin = join(root, 'bin')
    mkdirSync(home)
    mkdirSync(bin)
    const command = (name: string, body: string): void => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755) }
    command('curl', `for a in "$@"; do case "$a" in https://*) echo "$a" >> '${root}/uploads';; esac; done; [ -f status.json ] && cp status.json '${root}/status.json'; exit 0`)
    command('shutdown', `echo "$*" >> '${root}/shutdowns'`)
    command('setsid', 'exit 0')
    if (options.heartbeat) {
      // A heartbeat that hardly rests, an upload that takes a while, and every record checked as it goes up.
      command('setsid', 'exec "$@"')
      command('sleep', 'exec /bin/sleep 0.01')
      command('flock', `exec perl -e 'use Fcntl ":flock"; open(my $f, ">&=", $ARGV[0]) or die; flock($f, LOCK_EX) or die' "$1"`)
      command('curl', `case "$*" in *status.json*) python3 -m json.tool status.json >/dev/null 2>&1 || cat status.json >> '${root}/unreadable'; /bin/sleep 0.03; cp status.json '${root}/status.json';; *job.log.RUNNING*) echo running >> '${root}/logs';; *job.log.*) echo final >> '${root}/logs';; esac; exit 0`)
    }
    writeFileSync(join(home, 'runner.sh'), buildJobRunnerScript({ maxAgeHours: 1, instanceStore: false }).replaceAll('/root/ts-cloud-job', home))
    writeFileSync(join(home, 'job.sh'), jobScript)
    writeFileSync(join(home, 'job.env'), [`JOB_NAME='index-build'`, `JOB_RUN_ID='r1'`, `JOB_S3_ENDPOINT='https://s3.example'`, `JOB_S3_REGION='us-west-2'`, `JOB_BUCKET='b'`, `JOB_ACCESS_KEY_ID='AK'`, `JOB_SECRET_ACCESS_KEY='SK'`, `JOB_STATUS_KEY='p/_runs/r1/status.json'`, `JOB_LOG_KEY='p/_runs/r1/job.log'`, `JOB_PREFLIGHT_KEY='p/_runs/r1/preflight'`, `JOB_ARTIFACT_PREFIX='p/r1/'`].join('\n'))
    const result = Bun.spawnSync(['bash', join(home, 'runner.sh')], { env: { PATH: `${bin}:/usr/bin:/bin` } })
    expect(result.exitCode).toBe(0)
    // A report that was waiting its turn behind the final one.
    if (options.heartbeat) Bun.sleepSync(400)
    const lines = (file: string) => existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8').trim().split('\n') : []
    return { status: JSON.parse(readFileSync(join(root, 'status.json'), 'utf8')), uploads: lines('uploads'), shutdowns: lines('shutdowns'), unreadable: lines('unreadable'), logs: lines('logs') }
  }
  finally { rmSync(root, { recursive: true, force: true }) }
}

describe('the runner, executed', () => {
  it('proves the upload path, runs the job, uploads its artifacts, reports DONE and shuts down', () => {
    const run = runRunner('echo building\necho data > "$JOB_ARTIFACT_DIR/index.bin"\n')
    expect(run.status).toMatchObject({ state: 'DONE', job: 'index-build', runId: 'r1', line: 'finished' })
    expect(run.status.tail).toContain('building')
    expect(run.uploads).toEqual([
      'https://s3.example/b/p/_runs/r1/status.json',
      'https://s3.example/b/p/_runs/r1/preflight',
      'https://s3.example/b/p/r1/index.bin',
      'https://s3.example/b/p/_runs/r1/job.log',
      'https://s3.example/b/p/_runs/r1/status.json',
    ])
    expect(run.shutdowns).toEqual(['-P +60', '-h +1'])
  })

  it('keeps every record whole, and the final one last, while the heartbeat reports beside it', () => {
    for (let i = 0; i < 5; i++) {
      const run = runRunner('/bin/sleep 0.2\n', { heartbeat: true })
      expect(run.unreadable).toEqual([])
      expect(run.status).toMatchObject({ state: 'DONE', line: 'finished' })
      // The log so far goes up with it, and never after the whole one.
      expect(run.logs[0]).toBe('running')
      expect(run.logs.indexOf('final')).toBe(run.logs.length - 1)
    }
  }, 30_000)

  it('reports FAILED with the step and the log tail when the job fails, and still shuts down', () => {
    const run = runRunner('echo about to fail\nexit 3\n')
    expect(run.status).toMatchObject({ state: 'FAILED', step: 'job' })
    expect(run.status.line).toContain('failed in step job')
    expect(run.status.tail).toContain('about to fail')
    expect(run.uploads.some(url => url.includes('/p/r1/'))).toBe(false)
    // The whole log goes up before the final status: the machine is about to go.
    expect(run.uploads.slice(-2)).toEqual(['https://s3.example/b/p/_runs/r1/job.log', 'https://s3.example/b/p/_runs/r1/status.json'])
    expect(run.shutdowns.at(-1)).toBe('-h +1')
  })

  it('uploads what a failed job left in its artifact directory, before the log and the final status', () => {
    const run = runRunner('echo "gate failed" > "$JOB_ARTIFACT_DIR/gate.md"\necho failing\nexit 3\n')
    expect(run.status).toMatchObject({ state: 'FAILED', step: 'job' })
    expect(run.uploads.slice(-3)).toEqual([
      'https://s3.example/b/p/r1/gate.md',
      'https://s3.example/b/p/_runs/r1/job.log',
      'https://s3.example/b/p/_runs/r1/status.json',
    ])
    expect(run.shutdowns.at(-1)).toBe('-h +1')
  })
})

describe('the drivers entry point', () => {
  it('exports what an app needs to start, read and reap runs itself', async () => {
    const drivers = await import('../../src/drivers')
    for (const name of ['awsJobMachineApi', 'launchJobMachine', 'reapJobMachines', 'resolveJobMachine', 'resolveJobMachines', 'jobRunKeys', 'readJobRun', 'readJobLog', 'listJobRuns'])
      expect(typeof (drivers as Record<string, unknown>)[name]).toBe('function')
  })
})
