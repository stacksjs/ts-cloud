#!/usr/bin/env bun
/**
 * Live checks for #262 (job machines), #261 (replace deploys) and #260
 * (volume snapshots) against a real AWS account, from the steps in those
 * issues' comments.
 *
 *   AWS_PROFILE=stacks bun --no-env-file scripts/livecheck/run.ts <phase> --run <run-id> --project <project> --ledger <ledger.jsonl> [--box-type t4g.small]
 *
 * Phases (run in this order; `all` runs every one):
 *   setup            job artifact bucket and a writer user scoped to it
 *   box              first deploy of the scratch app: the box, its volumes and the hourly snapshot policy (#260)
 *   jobs             #262: success with capacity fallback, failure reported once, silence ended, no credentials on the box
 *   replace          #261: failing warm-up, zero-failure switch, rollback in the window, cleanup after the window
 *   snapshots        #260: wait for keep-2 pruning, restore and checksum, removing the schedule keeps snapshots
 *
 * Every created resource carries `ts-cloud-livecheck=<run-id>` (ts-cloud gets
 * it from `project.tags`) and is appended to the ledger as soon as it exists:
 * directly for what this script creates, and by a scan for the run tag every
 * 30 seconds and after every step for what ts-cloud creates. Evidence goes to
 * `<ledger>.evidence.md`. Nothing is torn down here: run teardown.ts and then
 * sweep.ts afterwards, whatever happened.
 */
import type { CloudConfig } from '../../packages/core/src/types'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { awsJobMachineApi, launchJobMachine, readJobRun, reapJobMachines, resolveJobMachine } from '../../packages/ts-cloud/src/drivers/aws/job-machine'
import type { JobReapEvent, ResolvedJobMachine } from '../../packages/ts-cloud/src/drivers/aws/job-machine'
import { aws, guard, Ledger, REGION, scanIntoLedger, sleep, TAG_KEY, tagValue } from './lib'

const ROOT = resolve(import.meta.dir, '../..')
const CLI = join(ROOT, 'packages/ts-cloud/bin/cli.ts')

const args = process.argv.slice(2)
const option = (name: string, fallback?: string): string | undefined => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : fallback }
const phase = args[0]
const runId = option('--run')
const project = option('--project')
const ledgerPath = option('--ledger')
const boxType = option('--box-type', 't4g.small')!
const jobType = option('--job-type', 't4g.micro')!
if (!phase || !runId || !project || !ledgerPath || !/^[a-z0-9-]{4,40}$/.test(runId) || !/^tscloud-livecheck-[a-z0-9-]+$/.test(project)) {
  console.error('usage: AWS_PROFILE=stacks bun --no-env-file scripts/livecheck/run.ts <setup|box|jobs|replace|snapshots|all> --run <run-id> --project tscloud-livecheck-<date> --ledger <ledger.jsonl>')
  process.exit(2)
}
guard()

const ledger = new Ledger(ledgerPath)
const evidencePath = `${ledgerPath}.evidence.md`
const statePath = `${ledgerPath}.state.json`
// No proxy is declared, so the app answers on its own port (the security
// group opens it) and nothing listens on :80.
const SITE_PORT = 3000
const projectDir = join(dirname(resolve(ledgerPath)), `project-${runId}`)
const env = 'production'
const bucket = `${project}-${runId}-jobs`.slice(0, 63)
const writer = `${project}-${runId}-writer`.slice(0, 64)
const runTags = [{ Key: TAG_KEY, Value: runId }, { Key: 'Project', Value: project }]
const failures: string[] = []

interface RunState { eip?: string, domain?: string, archiveFileSha?: string, policyIds?: string[], writerKeyId?: string }
const state: RunState = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {}
const saveState = (): void => writeFileSync(statePath, JSON.stringify(state, null, 2))

function evidence(line: string): void {
  const stamped = `- ${new Date().toISOString()} ${line}`
  console.log(stamped)
  appendFileSync(evidencePath, `${stamped}\n`)
}
function check(name: string, ok: boolean, detail: string): void {
  evidence(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`)
  if (!ok) failures.push(name)
}
function heading(title: string): void {
  console.log(`\n== ${title}`)
  appendFileSync(evidencePath, `\n## ${title}\n\n`)
}
function scan(): void {
  try {
    const added = scanIntoLedger(ledger, runId!, project!)
    if (added) console.log(`  (ledger: +${added} from the tag scan)`)
  }
  catch (error) { console.warn(`  (ledger scan failed, will retry: ${error instanceof Error ? error.message : error})`) }
}
const scanner = setInterval(scan, 30_000)

/**
 * Probe until it returns a value or the deadline passes. A probe that throws is
 * retried like one that found nothing (run 7 lost its whole jobs phase to one
 * transient AWS error in a 35-minute wait); each error goes to the evidence,
 * and the last one is in the timeout message.
 */
async function until<T>(what: string, timeoutMs: number, everyMs: number, probe: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let lastError: string | undefined
  for (;;) {
    try {
      const value = await probe()
      if (value !== undefined && value !== false) return value as T
    }
    catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      evidence(`  (waiting for ${what}: ${lastError}; retrying)`)
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}${lastError ? ` (last error: ${lastError})` : ''}`)
    await sleep(everyMs)
  }
}

const instanceById = (id: string): any => aws(['ec2', 'describe-instances', '--instance-ids', id]).Reservations?.[0]?.Instances?.[0]
const liveRunInstances = (filters: string[] = []): any[] => (aws(['ec2', 'describe-instances', '--filters', `Name=tag:${TAG_KEY},Values=${runId}`, 'Name=instance-state-name,Values=pending,running,stopping,stopped,shutting-down', ...filters]).Reservations ?? []).flatMap((r: any) => r.Instances ?? [])

// ---------------------------------------------------------------- setup ---

function setup(): void {
  heading('setup')
  const account = aws(['sts', 'get-caller-identity']).Account
  evidence(`account ${account}, region ${REGION}, run ${runId}, project ${project}`)
  try { aws(['s3api', 'head-bucket', '--bucket', bucket]) }
  catch {
    aws(['s3api', 'create-bucket', '--bucket', bucket])
    ledger.add('s3-bucket', bucket, { note: 'job artifact bucket' })
    aws(['s3api', 'put-bucket-tagging', '--bucket', bucket, '--tagging', JSON.stringify({ TagSet: runTags })])
    aws(['s3api', 'put-public-access-block', '--bucket', bucket, '--public-access-block-configuration', 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true'])
  }
  try { aws(['iam', 'get-user', '--user-name', writer]) }
  catch {
    aws(['iam', 'create-user', '--user-name', writer, '--tags', ...runTags.map(tag => `Key=${tag.Key},Value=${tag.Value}`)])
    ledger.add('iam-user', writer, { note: 'job artifact writer' })
    aws(['iam', 'put-user-policy', '--user-name', writer, '--policy-name', 'artifact-bucket', '--policy-document', JSON.stringify({
      Version: '2012-10-17',
      Statement: [
        { Effect: 'Allow', Action: ['s3:PutObject', 's3:GetObject', 's3:DeleteObject'], Resource: `arn:aws:s3:::${bucket}/*` },
        { Effect: 'Allow', Action: ['s3:ListBucket'], Resource: `arn:aws:s3:::${bucket}` },
      ],
    })])
  }
  evidence(`artifact bucket ${bucket} and writer ${writer} ready`)
}

/** A fresh access key for the writer, held in memory only. */
async function writerKeys(): Promise<{ id: string, secret: string }> {
  for (const key of aws(['iam', 'list-access-keys', '--user-name', writer]).AccessKeyMetadata ?? []) {
    // A previous session's secret is not recoverable; replace it.
    aws(['iam', 'delete-access-key', '--user-name', writer, '--access-key-id', key.AccessKeyId])
  }
  const created = aws(['iam', 'create-access-key', '--user-name', writer]).AccessKey
  ledger.add('iam-access-key', created.AccessKeyId, { owner: writer })
  await sleep(15_000) // IAM keys take a moment to be accepted everywhere
  return { id: created.AccessKeyId, secret: created.SecretAccessKey }
}

// ----------------------------------------------------------------- jobs ---

const JOB_SCRIPTS: Record<string, string> = {
  ok: '#!/bin/bash\nset -e\necho "building"\nsleep 30\necho "livecheck artifact" > "$JOB_ARTIFACT_DIR/out.txt"\n',
  fail: '#!/bin/bash\necho "about to fail on purpose"\nexit 3\n',
  silent: '#!/bin/bash\n# Kill the heartbeat and hang: only the reaper can end this.\npkill -f "runner.sh heartbeat" || true\nsleep 7200\n',
}

async function jobs(): Promise<void> {
  heading('#262 job machines')
  const keys = await writerKeys()
  mkdirSync(join(projectDir, 'jobs'), { recursive: true })
  for (const [name, body] of Object.entries(JOB_SCRIPTS)) writeFileSync(join(projectDir, 'jobs', `${name}.sh`), body)
  const config = {
    project: { name: project, slug: project, region: REGION, tags: { [TAG_KEY]: runId } },
    environments: { production: { type: 'production' } },
    jobMachines: Object.fromEntries(Object.keys(JOB_SCRIPTS).map(name => [name, {
      script: `jobs/${name}.sh`,
      // `ok` starts with a type EC2 refuses on shared tenancy, to exercise the fallback.
      instanceTypes: name === 'ok' ? ['u-12tb1.112xlarge', jobType] : [jobType],
      diskGb: 10,
      instanceStore: false,
      maxAgeHours: 2,
      silenceMinutes: 15,
      artifact: { bucket, prefix: `jobs/${name}`, accessKeyIdEnv: 'LIVECHECK_WRITER_KEY_ID', secretAccessKeyEnv: 'LIVECHECK_WRITER_SECRET' },
    }])),
  } as unknown as CloudConfig
  const jobEnv = { ...process.env, LIVECHECK_WRITER_KEY_ID: keys.id, LIVECHECK_WRITER_SECRET: keys.secret }
  const resolved = Object.fromEntries(Object.keys(JOB_SCRIPTS).map(name => [name, resolveJobMachine(config, name)])) as Record<string, ResolvedJobMachine>
  const api = await awsJobMachineApi(resolved.ok!, { cwd: projectDir, env: jobEnv })
  const events: JobReapEvent[] = []
  const reap = async (only: ResolvedJobMachine[]) => {
    const before = events.length
    const report = await reapJobMachines(api, only, async (event) => { events.push(event) })
    scan()
    return { report, events: events.slice(before) }
  }

  // Launch all three at once: the silent one needs the longest.
  const launches: Record<string, Awaited<ReturnType<typeof launchJobMachine>>> = {}
  // The ok machine terminates itself when its job ends, so its user data and
  // instance profile are read while it still exists.
  let okUserData = ''
  let okProfile: unknown
  for (const name of Object.keys(JOB_SCRIPTS)) {
    const started = Date.now()
    launches[name] = await launchJobMachine(api, resolved[name]!)
    const launchedIn = Math.round((Date.now() - started) / 1000)
    ledger.add('instance', launches[name]!.instanceId, { note: `job ${name} run ${launches[name]!.runId}` })
    if (name === 'ok') {
      okUserData = aws(['ec2', 'describe-instance-attribute', '--instance-id', launches.ok!.instanceId, '--attribute', 'userData']).UserData?.Value ?? ''
      okProfile = instanceById(launches.ok!.instanceId)?.IamInstanceProfile
    }
    scan()
    evidence(`launched job ${name} run ${launches[name]!.runId} on ${launches[name]!.instanceId} (${launches[name]!.instanceType}) in ${launchedIn}s; skipped: ${launches[name]!.skipped.join(' | ') || 'none'}`)
  }

  const ok = launches.ok!
  check('#262 capacity fallback', ok.instanceType === jobType && ok.skipped.length === 1 && ok.skipped[0]!.startsWith('u-12tb1.112xlarge'), `launched ${ok.instanceType} after skipping ${ok.skipped[0] ?? 'nothing'}`)

  // No credentials in user data, and no instance profile to serve role credentials.
  const userData = okUserData
  const profile = okProfile
  const decoded = userData ? Buffer.from(userData, 'base64').toString('utf8') : ''
  check('#262 no credentials in user data or metadata', !decoded.includes(keys.id) && !decoded.includes(keys.secret) && !profile, `user data ${userData ? `${decoded.length} bytes, no key material` : 'empty'}; instance profile ${profile ? JSON.stringify(profile) : 'none'}`)

  // Success: DONE record, artifact uploaded, machine gone, reported once, nothing left.
  const done = await until('the ok job to report DONE', 25 * 60_000, 20_000, async () => {
    const status = await readJobRun(api.store, resolved.ok!, ok.runId)
    if (status?.state === 'FAILED') throw new Error(`ok job failed: ${status.line}`)
    return status?.state === 'DONE' ? status : undefined
  })
  const artifact = await api.store.read(`jobs/ok/${ok.runId}/out.txt`)
  check('#262 artifact uploaded', artifact?.trim() === 'livecheck artifact', `jobs/ok/${ok.runId}/out.txt = ${JSON.stringify(artifact?.trim())}; status step ${done.step}`)
  await until('the ok machine to terminate itself', 10 * 60_000, 15_000, () => instanceById(ok.instanceId)?.State?.Name === 'terminated' || undefined)
  evidence(`ok machine ${ok.instanceId} terminated itself`)
  const okReap = await reap([resolved.ok!])
  const okAgain = await reap([resolved.ok!])
  check('#262 success reported once', okReap.events.length === 1 && okReap.events[0]!.outcome === 'succeeded' && okAgain.events.length === 0, `first reap ${JSON.stringify(okReap.events.map(e => e.outcome))}, second reap ${okAgain.events.length} event(s)`)

  // Failure: FAILED record, machine gone, reported once with the tail.
  const fail = launches.fail!
  const failed = await until('the fail job to report FAILED', 20 * 60_000, 20_000, async () => {
    const status = await readJobRun(api.store, resolved.fail!, fail.runId)
    return status?.state === 'FAILED' ? status : undefined
  })
  await until('the fail machine to terminate itself', 10 * 60_000, 15_000, () => instanceById(fail.instanceId)?.State?.Name === 'terminated' || undefined)
  const failReap = await reap([resolved.fail!])
  const failAgain = await reap([resolved.fail!])
  check('#262 failed job reported once after its machine is gone', failReap.events.length === 1 && failReap.events[0]!.outcome === 'failed' && failReap.events[0]!.tail.some(line => line.includes('about to fail')) && failAgain.events.length === 0,
    `record: ${failed.line}; first reap ${JSON.stringify(failReap.events.map(e => `${e.outcome}: ${e.reason}`))}; second reap ${failAgain.events.length}`)

  // Silence: the reaper ends it after silenceMinutes and reports it failed.
  const silent = launches.silent!
  const silentEnd = await until('the reaper to end the silent job', 35 * 60_000, 60_000, async () => {
    const result = await reap([resolved.silent!])
    const ended = result.report.terminated.find(entry => entry.runId === silent.runId)
    return ended ? { ended, events: result.events } : undefined
  })
  check('#262 silent job ended and reported failed', silentEnd.ended.reason === 'silent' && silentEnd.events.some(e => e.runId === silent.runId && e.outcome === 'failed'), `terminated ${silentEnd.ended.instanceId}: ${silentEnd.ended.reason}; events ${JSON.stringify(silentEnd.events.map(e => e.reason))}`)

  // Nothing left: no instance, key pair or security group of a job run.
  const leftovers = await until('job key pairs and security groups to be reaped', 10 * 60_000, 30_000, async () => {
    await reap(Object.values(resolved))
    const instances = liveRunInstances(['Name=tag-key,Values=ts-cloud:job'])
    const pairs = aws(['ec2', 'describe-key-pairs', '--filters', `Name=tag:${TAG_KEY},Values=${runId}`, 'Name=tag-key,Values=ts-cloud:job']).KeyPairs ?? []
    const groups = aws(['ec2', 'describe-security-groups', '--filters', `Name=tag:${TAG_KEY},Values=${runId}`, 'Name=tag-key,Values=ts-cloud:job']).SecurityGroups ?? []
    return instances.length + pairs.length + groups.length === 0 ? { instances, pairs, groups } : undefined
  }).catch(() => null)
  check('#262 no instance, key pair or security group left', leftovers !== null, leftovers ? 'none tagged ts-cloud:job remain' : 'some remained after 10 minutes (see sweep)')
}

// ---------------------------------------------------------- box/replace ---

interface AppOptions { strategy?: Record<string, unknown> | 'in-place', release: string, archiveSnapshots?: boolean, domain?: string }

function writeProject(options: AppOptions): void {
  mkdirSync(join(projectDir, 'app'), { recursive: true })
  writeFileSync(join(projectDir, 'app/server.ts'), [
    'const release = await Bun.file(new URL(\'./release.txt\', import.meta.url)).text()',
    `Bun.serve({ port: ${SITE_PORT}, reusePort: true, fetch: req => new URL(req.url).pathname === '/health' ? new Response('ok') : new Response(release) })`,
    '',
  ].join('\n'))
  writeFileSync(join(projectDir, 'app/release.txt'), options.release)
  const domain = options.domain ?? state.domain ?? `${project}.invalid`
  const config = {
    project: { name: project, slug: project, region: REGION, tags: { [TAG_KEY]: runId } },
    environments: { production: { type: 'production' } },
    cloud: { provider: 'aws' },
    sites: { web: { domain, root: 'app', start: 'bun server.ts', port: SITE_PORT } },
    infrastructure: {
      compute: {
        mode: 'server',
        server: { instanceType: boxType },
        disk: { size: 20 },
        volumes: {
          // Restored from a snapshot by replace deploys; its schedule never fires during the run.
          index: { size: 10, mountPath: '/data/index', deleteProtection: false, snapshots: { schedule: 'weekly', retention: { count: 1 } } },
          // Moved between boxes; carries the hourly keep-2 schedule #260 checks.
          archive: { size: 10, mountPath: '/data/archive', deleteProtection: false, ...(options.archiveSnapshots === false ? {} : { snapshots: { schedule: 'hourly', at: '00:05', retention: { count: 2 } } }) },
        },
        ...(options.strategy ? { deployStrategy: options.strategy } : {}),
      },
    },
  }
  writeFileSync(join(projectDir, 'cloud.config.ts'), `export default ${JSON.stringify(config, null, 2)}\n`)
}

/** Run the ts-cloud CLI in the scratch project, scanning the tag while it works. */
async function cloud(cliArgs: string[], label: string): Promise<{ code: number, output: string }> {
  evidence(`$ cloud ${cliArgs.join(' ')}   (${label})`)
  const child = Bun.spawn(['bun', CLI, ...cliArgs], { cwd: projectDir, env: { ...process.env, CI: 'true' }, stdout: 'pipe', stderr: 'pipe' })
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  const output = `${out}${err}`
  writeFileSync(join(projectDir, `${label.replace(/\W+/g, '-')}.log`), output)
  scan()
  evidence(`  exit ${code}; log ${join(projectDir, `${label.replace(/\W+/g, '-')}.log`)}`)
  return { code, output }
}

// The security scan runs: an account whose policy fails closed treats a skipped
// scanner as degraded and refuses the deploy, and a live check must exercise the
// same gate a real deploy goes through.
const deployArgs = ['deploy', '--env', env, '--yes', '--skip-dns-verification']

function servingBox(): any {
  return liveRunInstances(['Name=tag:Role,Values=app'])[0]
}
function eipOf(): any {
  return (aws(['ec2', 'describe-addresses', '--filters', `Name=tag:${TAG_KEY},Values=${runId}`]).Addresses ?? [])[0]
}
function probe(): string {
  const result = Bun.spawnSync(['curl', '-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '5', '-H', `Host: ${state.domain}`, `http://${state.eip}:${SITE_PORT}/health`])
  return result.stdout.toString().trim() || '000'
}
function body(path = '/'): string {
  return Bun.spawnSync(['curl', '-s', '-L', '--max-time', '5', '-H', `Host: ${state.domain}`, `http://${state.eip}:${SITE_PORT}${path}`]).stdout.toString().trim()
}
function ssm(instanceId: string, commands: string[]): string {
  const sent = aws(['ssm', 'send-command', '--instance-ids', instanceId, '--document-name', 'AWS-RunShellScript', '--parameters', JSON.stringify({ commands })]).Command.CommandId
  for (let i = 0; i < 60; i++) {
    Bun.sleepSync(5000)
    try {
      const result = aws(['ssm', 'get-command-invocation', '--command-id', sent, '--instance-id', instanceId])
      if (['Success', 'Failed', 'Cancelled', 'TimedOut'].includes(result.Status)) {
        if (result.Status !== 'Success') throw new Error(`ssm ${result.Status}: ${result.StandardErrorContent}`)
        return String(result.StandardOutputContent ?? '').trim()
      }
    }
    catch (error) { if (!/InvocationDoesNotExist/.test(String(error))) throw error }
  }
  throw new Error('ssm command timed out')
}

async function box(): Promise<void> {
  heading('scratch box (first deploy)')
  writeProject({ release: 'v1' })
  const first = await cloud(deployArgs, 'deploy-1-in-place')
  const address = eipOf()
  if (!address) throw new Error('the first deploy left no Elastic IP; see its log')
  state.eip = address.PublicIp
  state.domain = `${address.PublicIp.replaceAll('.', '-')}.sslip.io`
  saveState()
  // Redeploy with a real hostname so the gateway routes it.
  writeProject({ release: 'v1' })
  const second = await cloud(deployArgs, 'deploy-2-hostname')
  const serving = await until('the app to answer through the gateway', 10 * 60_000, 10_000, () => (probe().match(/^[23]/) ? probe() : undefined)).catch(() => probe())
  check('box deployed and serving', first.output.includes('App deployed') && second.output.includes('App deployed') && /^[23]/.test(serving), `EIP ${state.eip}, host ${state.domain}, /health ${serving}, / = ${JSON.stringify(body())}`)

  // #260: the policy exists for the archive volume, tagged for the run.
  const policies = (aws(['dlm', 'get-lifecycle-policies']).Policies ?? []).filter((p: any) => p.Tags?.[TAG_KEY] === runId)
  state.policyIds = policies.map((p: any) => p.PolicyId)
  saveState()
  for (const id of state.policyIds!) ledger.add('dlm-policy', id)
  const archive = policies.find((p: any) => p.Tags?.['ts-cloud:snapshot-of'] === `${project}-${env}-archive`)
  const details = archive ? aws(['dlm', 'get-lifecycle-policy', '--policy-id', archive.PolicyId]).Policy : null
  check('#260 schedule created', !!details && details.State === 'ENABLED' && details.PolicyDetails?.Schedules?.[0]?.RetainRule?.Count === 2, details ? `${archive.PolicyId} ${details.State}, ${JSON.stringify(details.PolicyDetails.Schedules[0].CreateRule)}, retain ${JSON.stringify(details.PolicyDetails.Schedules[0].RetainRule)}` : 'no archive policy')
  const role = aws(['iam', 'get-role', '--role-name', 'AWSDataLifecycleManagerDefaultRole']).Role
  const roleTags = aws(['iam', 'list-role-tags', '--role-name', 'AWSDataLifecycleManagerDefaultRole']).Tags ?? []
  evidence(`DLM role ${role.Arn} ${tagValue(roleTags, TAG_KEY) === runId ? 'was created by this run (in the ledger)' : 'already existed in the account (left alone)'}`)

  // A known file on the archive volume, for the restore checksum.
  const instance = servingBox()
  state.archiveFileSha = ssm(instance.InstanceId, [
    'set -e',
    `head -c 1048576 /dev/urandom > /data/archive/livecheck-${runId}.bin`,
    'sync',
    `sha256sum /data/archive/livecheck-${runId}.bin | cut -d" " -f1`,
  ])
  saveState()
  evidence(`wrote /data/archive/livecheck-${runId}.bin on ${instance.InstanceId}, sha256 ${state.archiveFileSha}`)
}

async function replace(): Promise<void> {
  heading('#261 replace deploys')
  if (!state.eip) throw new Error('run the box phase first')
  const original = servingBox()
  // A completed snapshot of the index volume for `from-snapshot` to restore.
  const indexVolume = (aws(['ec2', 'describe-volumes', '--filters', `Name=tag:Name,Values=${project}-${env}-index`, `Name=tag:${TAG_KEY},Values=${runId}`]).Volumes ?? [])[0]
  const snapshot = aws(['ec2', 'create-snapshot', '--volume-id', indexVolume.VolumeId, '--description', `${project} livecheck index`, '--tag-specifications', JSON.stringify([{ ResourceType: 'snapshot', Tags: [...runTags, { Key: 'ts-cloud:snapshot-of', Value: `${project}-${env}-index` }] }])])
  ledger.add('snapshot', snapshot.SnapshotId, { note: 'index snapshot for from-snapshot' })
  await until('the index snapshot to complete', 30 * 60_000, 20_000, () => aws(['ec2', 'describe-snapshots', '--snapshot-ids', snapshot.SnapshotId]).Snapshots?.[0]?.State === 'completed' || undefined)
  evidence(`index snapshot ${snapshot.SnapshotId} completed`)

  const strategy = (warmUp: Record<string, unknown>, retainOldForMinutes: number) => ({ type: 'replace', warmUp, timeoutSeconds: 900, retainOldForMinutes, volumes: { index: 'from-snapshot', archive: 'move' } })
  const healthy = { command: 'true', healthCheck: { path: '/health' } }

  // Dry run lists the steps.
  writeProject({ release: 'v2', strategy: strategy(healthy, 15) })
  const dry = await cloud([...deployArgs, '--dry-run'], 'replace-dry-run')
  check('#261 dry run plans the replace', dry.output.includes('would launch and provision a replacement'), dry.output.split('\n').filter(l => l.includes('would ')).slice(0, 8).join(' / '))

  // Failing warm-up: old box keeps serving, replacement and its restored volume removed, archive back.
  writeProject({ release: 'v2-broken', strategy: strategy({ command: 'echo failing on purpose; exit 1' }, 15) })
  const failing = await cloud(deployArgs, 'replace-failing-warmup')
  const afterFail = servingBox()
  const strays = liveRunInstances(['Name=tag:Role,Values=app-replacement'])
  const archiveAfterFail = (aws(['ec2', 'describe-volumes', '--filters', `Name=tag:Name,Values=${project}-${env}-archive`, `Name=tag:${TAG_KEY},Values=${runId}`]).Volumes ?? [])[0]
  const restoredStrays = aws(['ec2', 'describe-volumes', '--filters', `Name=tag:${TAG_KEY},Values=${runId}`, 'Name=tag-key,Values=ts-cloud:replace-of']).Volumes ?? []
  check('#261 failing warm-up leaves the old box serving', failing.code !== 0 && failing.output.includes('keeps serving') && afterFail?.InstanceId === original.InstanceId && strays.length === 0 && eipOf()?.InstanceId === original.InstanceId && archiveAfterFail?.Attachments?.[0]?.InstanceId === original.InstanceId && restoredStrays.length === 0 && /^[23]/.test(probe()) && body() === 'v1',
    `exit ${failing.code}; serving ${afterFail?.InstanceId}; replacements left ${strays.length}; restored volumes left ${restoredStrays.length}; archive on ${archiveAfterFail?.Attachments?.[0]?.InstanceId}; / = ${JSON.stringify(body())}`)

  // Zero-failure switch while polling once a second.
  writeProject({ release: 'v2', strategy: strategy(healthy, 15) })
  const polls: string[] = []
  let polling = true
  const poller = (async () => { while (polling) { polls.push(probe()); await sleep(1000) } })()
  const good = await cloud(deployArgs, 'replace-good')
  await sleep(10_000)
  polling = false
  await poller
  const failuresSeen = polls.filter(code => !/^[23]/.test(code))
  const newBox = servingBox()
  const standby = liveRunInstances(['Name=tag:Role,Values=app-standby'])
  check('#261 replace deploy serves every request during the switch', good.code === 0 && failuresSeen.length === 0 && newBox?.InstanceId !== original.InstanceId && eipOf()?.InstanceId === newBox?.InstanceId && standby.some((i: any) => i.InstanceId === original.InstanceId) && body() === 'v2',
    `${polls.length} polls, ${failuresSeen.length} failures (${[...new Set(failuresSeen)].join(',') || 'none'}); serving ${newBox?.InstanceId}, standby ${standby.map((i: any) => i.InstanceId).join(',')}; / = ${JSON.stringify(body())}`)

  // Rollback within the window: address switch only.
  const rollback = await cloud(['deploy:rollback', '--env', env], 'replace-rollback')
  const afterRollback = servingBox()
  check('#261 rollback within the window is an address switch', rollback.code === 0 && rollback.output.includes('Rolled back the replace deploy') && afterRollback?.InstanceId === original.InstanceId && eipOf()?.InstanceId === original.InstanceId && body() === 'v1' && instanceById(newBox.InstanceId)?.State?.Name !== 'running',
    `serving ${afterRollback?.InstanceId}; replacement ${newBox.InstanceId} ${instanceById(newBox.InstanceId)?.State?.Name}; / = ${JSON.stringify(body())} (the old release, so nothing was redeployed)`)

  // Cleanup after the window: replace with a one-minute window, wait, finalize.
  writeProject({ release: 'v3', strategy: strategy(healthy, 1) })
  const third = await cloud(deployArgs, 'replace-short-window')
  const replacedBox = servingBox()
  await sleep(75_000)
  const { createCloudDriver } = await import('../../packages/ts-cloud/src/drivers')
  const { finalizeComputeReplace, supportsReplaceDeploy } = await import('../../packages/ts-cloud/src/deploy/replace-compute')
  const configModule = await import(`${join(projectDir, 'cloud.config.ts')}?t=${Date.now()}`)
  const previousCwd = process.cwd()
  process.chdir(projectDir)
  try {
    const driver = createCloudDriver({ config: configModule.default })
    if (!supportsReplaceDeploy(driver)) throw new Error('driver cannot replace')
    const finalState = await finalizeComputeReplace(driver, configModule.default, env)
    evidence(`finalize: ${finalState?.phase}`)
  }
  finally { process.chdir(previousCwd) }
  scan()
  await until('the retired box to terminate', 10 * 60_000, 15_000, () => instanceById(original.InstanceId)?.State?.Name === 'terminated' || undefined).catch(() => undefined)
  const retiredLeft = aws(['ec2', 'describe-volumes', '--filters', `Name=tag:${TAG_KEY},Values=${runId}`, `Name=tag:Name,Values=*-retired`]).Volumes ?? []
  check('#261 old box terminated after the window, nothing orphaned', third.code === 0 && instanceById(original.InstanceId)?.State?.Name === 'terminated' && retiredLeft.length === 0 && liveRunInstances(['Name=tag:Role,Values=app-standby,app-replacement']).length === 0 && body() === 'v3',
    `old ${original.InstanceId} ${instanceById(original.InstanceId)?.State?.Name}; serving ${replacedBox?.InstanceId}; retired volumes left ${retiredLeft.length}; standby/replacement boxes left ${liveRunInstances(['Name=tag:Role,Values=app-standby,app-replacement']).length}`)
}

// ------------------------------------------------------------ snapshots ---

async function snapshots(): Promise<void> {
  heading('#260 volume snapshots')
  const archiveName = `${project}-${env}-archive`
  const snapshotsOf = (): any[] => (aws(['ec2', 'describe-snapshots', '--owner-ids', 'self', '--filters', `Name=tag:ts-cloud:snapshot-of,Values=${archiveName}`, `Name=tag:${TAG_KEY},Values=${runId}`]).Snapshots ?? [])
  const seen = new Set<string>()
  // Hourly from :05 keeping 2: after a third run the first must be gone. Up to four hours.
  const pruned = await until('three hourly snapshots with only two kept', 4 * 60 * 60_000, 5 * 60_000, () => {
    const current = snapshotsOf()
    for (const snap of current) { seen.add(snap.SnapshotId); ledger.add('snapshot', snap.SnapshotId, { note: 'DLM archive snapshot' }) }
    const completed = current.filter(snap => snap.State === 'completed')
    console.log(`  ${new Date().toISOString()} archive snapshots: ${current.length} now (${completed.length} completed), ${seen.size} seen in total`)
    return seen.size >= 3 && completed.length === 2 && current.length === 2 ? completed : undefined
  })
  check('#260 retention prunes to keep-2', pruned.length === 2 && seen.size >= 3, `${seen.size} taken, ${pruned.length} kept: ${pruned.map((s: any) => `${s.SnapshotId}@${s.StartTime}`).join(', ')}`)

  // Restore the newest into a new volume beside the live one, and compare the checksum.
  const newest = [...pruned].sort((a: any, b: any) => Date.parse(b.StartTime) - Date.parse(a.StartTime))[0]
  const instance = servingBox()
  const restored = aws(['ec2', 'create-volume', '--snapshot-id', newest.SnapshotId, '--availability-zone', instance.Placement.AvailabilityZone, '--volume-type', 'gp3', '--tag-specifications', JSON.stringify([{ ResourceType: 'volume', Tags: [...runTags, { Key: 'Name', Value: `${project}-restore-check` }] }])])
  ledger.add('volume', restored.VolumeId, { note: 'restore check' })
  await until('the restored volume', 10 * 60_000, 10_000, () => aws(['ec2', 'describe-volumes', '--volume-ids', restored.VolumeId]).Volumes?.[0]?.State === 'available' || undefined)
  aws(['ec2', 'attach-volume', '--volume-id', restored.VolumeId, '--instance-id', instance.InstanceId, '--device', '/dev/sdp'])
  await until('the restored volume to attach', 5 * 60_000, 5000, () => aws(['ec2', 'describe-volumes', '--volume-ids', restored.VolumeId]).Volumes?.[0]?.Attachments?.[0]?.State === 'attached' || undefined)
  const device = `/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_${restored.VolumeId.replace('-', '')}`
  const sum = ssm(instance.InstanceId, [
    'set -e',
    `for i in $(seq 1 30); do [ -e ${device} ] && break; sleep 2; done`,
    'mkdir -p /mnt/livecheck-restore',
    // A clone shares its source's ext4 UUID; mount by device, read-only, without journal replay.
    `mount -o ro,noload ${device} /mnt/livecheck-restore`,
    `sha256sum /mnt/livecheck-restore/livecheck-${runId}.bin | cut -d" " -f1`,
    'umount /mnt/livecheck-restore',
  ])
  aws(['ec2', 'detach-volume', '--volume-id', restored.VolumeId])
  check('#260 restored volume mounts with the expected data', sum === state.archiveFileSha, `restored ${restored.VolumeId} from ${newest.SnapshotId}: sha256 ${sum} vs written ${state.archiveFileSha}`)

  // Removing the schedule removes the policy and keeps the snapshots.
  writeProject({ release: 'v3', archiveSnapshots: false, strategy: 'in-place' })
  const apply = await cloud(['apply', '--env', env, '--yes'], 'remove-archive-schedule')
  const policiesLeft = (aws(['dlm', 'get-lifecycle-policies']).Policies ?? []).filter((p: any) => p.Tags?.['ts-cloud:snapshot-of'] === archiveName)
  const kept = snapshotsOf()
  check('#260 removing the schedule deletes the policy and keeps the snapshots', apply.code === 0 && policiesLeft.length === 0 && kept.length === 2, `archive policies left ${policiesLeft.length}; snapshots kept ${kept.map((s: any) => s.SnapshotId).join(', ')}`)
}

// ----------------------------------------------------------------- main ---

const phases: Record<string, () => Promise<void> | void> = { setup, box, jobs, replace, snapshots }
try {
  // `all`, one phase, or a comma-separated list such as `setup,box,replace`
  const order = phase === 'all' ? ['setup', 'box', 'jobs', 'replace', 'snapshots'] : phase.split(',')
  for (const name of order) {
    const run = phases[name]
    if (!run) throw new Error(`unknown phase ${name}`)
    try { await run() }
    catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
      evidence(`ERROR in ${name}: ${error instanceof Error ? error.message : String(error)}`)
      if (order.length === 1 || name === 'setup' || name === 'box') break
    }
  }
}
finally {
  clearInterval(scanner)
  scan()
  console.log(`\nledger: ${ledgerPath}\nevidence: ${evidencePath}`)
  console.log(failures.length ? `FAILED: ${failures.join('; ')}` : 'all checks in this phase passed')
  console.log(`next: AWS_PROFILE=stacks bun --no-env-file scripts/livecheck/teardown.ts ${ledgerPath} --run ${runId} --project ${project}`)
  console.log(`then: AWS_PROFILE=stacks bun --no-env-file scripts/livecheck/sweep.ts ${runId} ${project}`)
}
process.exit(failures.length ? 1 : 0)
