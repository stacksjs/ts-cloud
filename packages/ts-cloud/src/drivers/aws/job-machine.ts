/**
 * Ephemeral job machines (`jobMachines` in the cloud config): rent an EC2
 * machine, run a script on it, upload what it produced, and remove it.
 *
 * The lifecycle wildloop's planet build wrote by hand, as a primitive:
 *
 * - **Launch** checks the artifact destination is writable before renting
 *   anything, then tries the declared instance types in order (each with the
 *   Ubuntu image of its own architecture) on Spot or on-demand, with a
 *   temporary key pair and a security group that admits SSH from the launcher's
 *   address only. EC2 is told to treat a shutdown as termination.
 * - **Credentials** never go in user data and no instance profile is attached,
 *   so nothing secret is in instance metadata either: the writer's key pair and
 *   the job's environment are written over that SSH session into a root-only
 *   file. The key pair is deleted before launch returns.
 * - **On the machine** a runner stripes the instance-store drives, proves the
 *   upload path, runs the script, uploads `$JOB_ARTIFACT_DIR` (on failure too), and writes a
 *   status record (state, step, log tail) and the log to the bucket: every five minutes
 *   from a detached heartbeat, and once more with the final state before it
 *   shuts itself down. A twelve-hour (by default) shutdown is scheduled first
 *   as a backstop.
 * - **The reaper** terminates machines that are finished, failed, silent past
 *   `silenceMinutes` or older than `maxAgeHours`, removes the security groups
 *   and key pairs runs leaked, and reports each run's outcome from its status
 *   record. Reporting reads the record, not the machine, so a run that failed
 *   and terminated itself is still reported on the next reap.
 *
 * Every external effect goes through {@link JobMachineApi}, so each branch is
 * testable with fakes.
 */
import type { CloudConfig, JobMachineConfig, NotificationsConfig } from '@ts-cloud/core'
import type { EC2Client, Instance } from '../../aws/ec2'
import type { SendNotificationsOptions } from '../shared/notifications'
import { sendNotifications } from '../shared/notifications'
import { projectResourceTags, ubuntuImageParameter } from './provision'

export const JOB_TAG = 'ts-cloud:job'
export const JOB_RUN_TAG = 'ts-cloud:job-run'

export interface ResolvedJobMachine {
  name: string
  project: string
  script: string
  instanceTypes: string[]
  market: 'spot' | 'on-demand'
  region: string
  diskGb: number
  instanceStore: boolean
  artifact: Required<Pick<JobMachineConfig['artifact'], 'bucket' | 'prefix' | 'accessKeyIdEnv' | 'secretAccessKeyEnv'>> & { endpoint: string, region: string }
  maxAgeHours: number
  silenceMinutes: number
  env: Record<string, string>
  /** `project.tags`, on the instance, its volume, key pair and security group. */
  extraTags: Record<string, string>
}

const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/
/** `family.size`; families may contain dashes (`u-12tb1.112xlarge`, `mac2-m2.metal`). */
const EC2_INSTANCE_TYPE = /^[a-z][a-z0-9-]*\.[a-z0-9-]+$/

/** Validate a declared job and fill its defaults. */
export function resolveJobMachine(config: CloudConfig, name: string): ResolvedJobMachine {
  const job = config.jobMachines?.[name]
  if (!job) throw new Error(`No job machine named ${name} in jobMachines (declared: ${Object.keys(config.jobMachines ?? {}).join(', ') || 'none'})`)
  const where = `jobMachines.${name}`
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(name)) throw new Error(`${where}: job names are lowercase letters, digits and dashes`)
  if (!job.script || typeof job.script !== 'string') throw new Error(`${where}.script must name the script to run`)
  if (!Array.isArray(job.instanceTypes) || job.instanceTypes.length === 0 || !job.instanceTypes.every(type => EC2_INSTANCE_TYPE.test(type)))
    throw new Error(`${where}.instanceTypes must list EC2 instance types, most preferred first`)
  const region = job.region ?? config.project.region
  const artifact = job.artifact
  if (!artifact?.bucket || artifact.prefix === undefined) throw new Error(`${where}.artifact needs a bucket and a prefix`)
  for (const key of ['accessKeyIdEnv', 'secretAccessKeyEnv'] as const)
    if (!artifact[key] || !ENV_NAME.test(artifact[key])) throw new Error(`${where}.artifact.${key} must name an environment variable`)
  for (const [key, value] of Object.entries(job.env ?? {})) {
    if (!ENV_NAME.test(key) || key.startsWith('JOB_')) throw new Error(`${where}.env.${key}: names are upper-case identifiers, and JOB_ is reserved`)
    // A config read through a typed env can hand over `true` or `42`: the
    // machine gets text, so say which one is not, rather than fail at launch.
    if (typeof value !== 'string') throw new Error(`${where}.env.${key} must be a string, not ${value === null ? 'null' : typeof value} (${String(value)}); wrap it in String()`)
  }
  const maxAgeHours = job.maxAgeHours ?? 12
  if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0 || maxAgeHours > 72) throw new Error(`${where}.maxAgeHours must be above 0 and at most 72`)
  const silenceMinutes = job.silenceMinutes ?? 60
  if (!Number.isInteger(silenceMinutes) || silenceMinutes < 15) throw new Error(`${where}.silenceMinutes must be a whole number of at least 15 (the heartbeat runs every 5)`)
  const diskGb = job.diskGb ?? 40
  if (!Number.isInteger(diskGb) || diskGb < 8 || diskGb > 16_384) throw new Error(`${where}.diskGb must be a whole number from 8 to 16384`)
  return {
    name,
    project: config.project.slug,
    script: job.script,
    instanceTypes: job.instanceTypes,
    market: job.market ?? 'on-demand',
    region,
    diskGb,
    instanceStore: job.instanceStore ?? true,
    artifact: {
      bucket: artifact.bucket,
      prefix: artifact.prefix.replace(/^\/+|\/+$/g, ''),
      endpoint: (artifact.endpoint ?? `https://s3.${artifact.region ?? region}.amazonaws.com`).replace(/\/+$/, ''),
      region: artifact.region ?? (artifact.endpoint ? 'auto' : region),
      accessKeyIdEnv: artifact.accessKeyIdEnv,
      secretAccessKeyEnv: artifact.secretAccessKeyEnv,
    },
    maxAgeHours,
    silenceMinutes,
    env: { ...job.env },
    extraTags: projectResourceTags(config),
  }
}

/** Where a run's records live in the artifact bucket. */
export function jobRunKeys(job: Pick<ResolvedJobMachine, 'artifact'>, runId: string): { status: string, log: string, preflight: string, artifacts: string } {
  const base = job.artifact.prefix ? `${job.artifact.prefix}/` : ''
  return {
    status: `${base}_runs/${runId}/status.json`,
    /** The whole log: every five minutes while the job runs, and when it ends, failed or not. */
    log: `${base}_runs/${runId}/job.log`,
    preflight: `${base}_runs/${runId}/preflight`,
    artifacts: `${base}${runId}/`,
  }
}

export interface JobStatus {
  state: 'RUNNING' | 'DONE' | 'FAILED'
  job: string
  runId: string
  step?: string
  line?: string
  tail?: string[]
  updatedAt: string
  /** Set by the reaper once the outcome has been notified. */
  reportedAt?: string
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * The bash runner the machine executes, from `/root/ts-cloud-job`, where the
 * launcher put `job.env` (0600), `job.sh` and this file. It needs only what an
 * Ubuntu cloud image ships: curl (with SigV4 signing) and python3.
 */
export function buildJobRunnerScript(job: Pick<ResolvedJobMachine, 'maxAgeHours' | 'instanceStore'>): string {
  const backstopMinutes = Math.max(1, Math.round(job.maxAgeHours * 60))
  return `#!/usr/bin/env bash
# ts-cloud job runner. Runs on the rented machine; reports to the bucket.
# \`runner.sh\` runs the job; \`runner.sh heartbeat\` is the detached reporter.
set -uo pipefail
cd /root/ts-cloud-job
set -a; . ./job.env; set +a

step() { echo "==> $1"; echo "$1" > STEP; }

put() { # file key content-type
  curl -fsS --retry 3 --retry-delay 5 --aws-sigv4 "aws:amz:\${JOB_S3_REGION}:s3" \\
    --user "\${JOB_ACCESS_KEY_ID}:\${JOB_SECRET_ACCESS_KEY}" \\
    -H "Content-Type: $3" -T "$1" "\${JOB_S3_ENDPOINT}/\${JOB_BUCKET}/$2" >/dev/null
}

# The runner and the heartbeat both report. One at a time, each from a file of
# its own: sharing one mixed two records into text no reader could parse. A
# RUNNING that waited behind the final state is dropped, or it would replace it.
report() { ( # state [line]
  exec 9> status.lock
  if command -v flock >/dev/null; then flock 9; fi
  if [ "$1" = RUNNING ] && [ -f STATUS ]; then exit 0; fi
  python3 - "$1" "\${2:-}" > "status.json.$1.$$" <<'TS_CLOUD_JOB_STATUS'
import json, os, sys, datetime
def read(path):
    try:
        with open(path, errors='replace') as handle: return handle.read()
    except OSError: return ''
tail = read('job.log').splitlines()[-40:]
print(json.dumps({
    'state': sys.argv[1], 'job': os.environ['JOB_NAME'], 'runId': os.environ['JOB_RUN_ID'],
    'step': read('STEP').strip(), 'line': sys.argv[2] or (tail[-1] if tail else ''),
    'tail': tail, 'updatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
}))
TS_CLOUD_JOB_STATUS
  mv "status.json.$1.$$" status.json
  put status.json "\${JOB_STATUS_KEY}" application/json
) }

upload_artifacts() {
  ( cd "$JOB_ARTIFACT_DIR" && find . -type f -print0 | while IFS= read -r -d '' file; do
      put "$file" "\${JOB_ARTIFACT_PREFIX}\${file#./}" application/octet-stream
    done )
}

# The whole log, so far or for good: the status keeps only its tail, and what
# scrolled out of it between two heartbeats is wanted while the job still runs.
# A copy goes up, since the log grows; and never an older one over the last.
save_log() { ( # state
  [ -n "\${JOB_LOG_KEY:-}" ] && [ -f job.log ] || exit 0
  exec 8> log.lock
  if command -v flock >/dev/null; then flock 8; fi
  if [ "$1" = RUNNING ] && [ -f STATUS ]; then exit 0; fi
  cp job.log "job.log.$1" && put "job.log.$1" "\${JOB_LOG_KEY}" 'text/plain; charset=utf-8'
) }

finish() { # state [line]
  echo "$1" > STATUS
  # Before the final status: a failed machine terminates.
  save_log "$1" || true
  for attempt in 1 2 3; do report "$1" "\${2:-}" && break; sleep 10; done
  # Reported; nothing left for this machine to do. A shutdown terminates it.
  shutdown -h +1 >/dev/null 2>&1 || true
  exit 0
}

if [ "\${1:-}" = heartbeat ]; then
  # Never set -e, and it outlives the runner: a runner gone without a final
  # state is reported FAILED from here.
  while [ ! -f STATUS ]; do
    if ! kill -0 "$(cat runner.pid 2>/dev/null)" 2>/dev/null; then finish FAILED "the runner stopped without a final status"; fi
    save_log RUNNING || true
    report RUNNING || true
    sleep 300
  done
  exit 0
fi

echo $$ > runner.pid
# Gone within maxAgeHours whatever happens: a shutdown from inside terminates it.
shutdown -P +${backstopMinutes} >/dev/null 2>&1 || true
exec >> job.log 2>&1
set -E
# A job that fails still uploads what it left in $JOB_ARTIFACT_DIR (its
# reports, the reason it failed): the machine is about to go, and a failed run
# is the one whose details are wanted. The status, FAILED, says what they are.
fail() { # line
  trap - ERR
  set +e
  if [ "$(cat STEP 2>/dev/null)" = job ] && [ -d "\${JOB_ARTIFACT_DIR:-}" ]; then upload_artifacts || true; fi
  finish FAILED "$1"
}
trap 'fail "failed in step $(cat STEP 2>/dev/null) at line $LINENO"' ERR
setsid nohup bash /root/ts-cloud-job/runner.sh heartbeat >/dev/null 2>&1 < /dev/null &
report RUNNING "started" || true

WORKDIR=/root/ts-cloud-job/work
${job.instanceStore
    ? `step "instance storage"
mapfile -t drives < <(lsblk -dn -o NAME,MODEL | awk '/Instance Storage/ { print "/dev/" $1 }')
device=''
if [ "\${#drives[@]}" -ge 2 ]; then
  command -v mdadm >/dev/null || { DEBIAN_FRONTEND=noninteractive apt-get install -y -qq mdadm >/dev/null; }
  mdadm --create /dev/md0 --level=0 --raid-devices="\${#drives[@]}" "\${drives[@]}" --force --run >/dev/null 2>&1
  device=/dev/md0
elif [ "\${#drives[@]}" -eq 1 ]; then
  device="\${drives[0]}"
fi
if [ -n "$device" ]; then
  mkfs.ext4 -q -F -E nodiscard "$device"
  mkdir -p /mnt/work && mount -o noatime "$device" /mnt/work
  WORKDIR=/mnt/work
fi`
    : ''}
mkdir -p "$WORKDIR" /root/ts-cloud-job/out
export WORKDIR JOB_ARTIFACT_DIR=/root/ts-cloud-job/out

# Prove the upload path before the work, not after hours of it.
step "artifact preflight"
echo ok > preflight
put preflight "\${JOB_PREFLIGHT_KEY}" text/plain

step "job"
bash /root/ts-cloud-job/job.sh

step "upload"
upload_artifacts

finish DONE "finished"
`
}

export interface JobRunJudgement {
  terminate: boolean
  reason?: 'finished' | 'failed' | 'too old' | 'silent'
  outcome?: 'succeeded' | 'failed'
}

/** What the reaper does with a live machine, given its run's status record. */
export function judgeJobRun(input: { status: JobStatus | null, launchedAt: number, now: number, maxAgeHours: number, silenceMinutes: number }): JobRunJudgement {
  const { status, launchedAt, now } = input
  if (status?.state === 'DONE') return { terminate: true, reason: 'finished', outcome: 'succeeded' }
  if (status?.state === 'FAILED') return { terminate: true, reason: 'failed', outcome: 'failed' }
  const ageMinutes = (now - launchedAt) / 60_000
  if (ageMinutes > input.maxAgeHours * 60) return { terminate: true, reason: 'too old', outcome: 'failed' }
  const silentMinutes = status ? (now - Date.parse(status.updatedAt)) / 60_000 : Infinity
  // A fresh machine has not reported yet; it gets the same grace.
  if (ageMinutes > input.silenceMinutes && silentMinutes > input.silenceMinutes) return { terminate: true, reason: 'silent', outcome: 'failed' }
  return { terminate: false }
}

/** Object storage for run records and the launcher's preflight. */
export interface JobStore {
  write: (key: string, body: string, contentType: string) => Promise<void>
  read: (key: string) => Promise<string | null>
  delete: (key: string) => Promise<void>
  /** Keys under a prefix. */
  list: (prefix: string) => Promise<string[]>
}

export type JobEc2Api = Pick<EC2Client, 'describeInstances' | 'runInstances' | 'terminateInstances' | 'importKeyPair' | 'deleteKeyPair' | 'describeKeyPairs' | 'createSecurityGroup' | 'authorizeSecurityGroupIngress' | 'describeSecurityGroups' | 'deleteSecurityGroup'>

export interface JobMachineApi {
  ec2: JobEc2Api
  /** Resolve an SSM image parameter to an AMI id. */
  image: (parameter: string) => Promise<string>
  store: JobStore
  /** Run a command over SSH as the image's default user, optionally with stdin. */
  ssh: (ip: string, keyPath: string, command: string, input?: string) => Promise<{ code: number, out: string }>
  /** Make a temporary ed25519 key pair; `cleanup` removes its files. */
  keygen: (comment: string) => Promise<{ privateKeyPath: string, publicKey: string, cleanup: () => void }>
  /** The launcher's public IPv4 address. */
  launcherIp: () => Promise<string>
  /** Local file contents (the job's script). */
  readFile: (path: string) => string
  /** The launcher's environment (credential variables). */
  env: Record<string, string | undefined>
  now: () => number
  sleep: (ms: number) => Promise<void>
}

export interface JobLaunchResult {
  runId: string
  instanceId: string
  instanceType: string
  /** Instance types that were refused before one launched, with why. */
  skipped: string[]
}

function tags(job: ResolvedJobMachine, runId: string): Array<{ Key: string, Value: string }> {
  return [
    { Key: 'Name', Value: `${job.project}-job-${job.name}-${runId}` },
    { Key: 'Project', Value: job.project },
    { Key: JOB_TAG, Value: job.name },
    { Key: JOB_RUN_TAG, Value: runId },
    { Key: 'ManagedBy', Value: 'ts-cloud' },
    ...Object.entries(job.extraTags).map(([Key, Value]) => ({ Key, Value })),
  ]
}

function tagValue(list: Array<{ Key?: string, Value?: string }> | undefined, key: string): string | undefined {
  return list?.find(tag => tag.Key === key)?.Value
}

/** A run id: UTC timestamp, sortable, unique per job at one-second resolution. */
export function newJobRunId(now: number): string {
  return new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').toLowerCase()
}

/**
 * Launch a run. Resolves once the runner has started on the machine; the work
 * then proceeds without the launcher. Anything that fails before then removes
 * the machine, and the key pair is deleted either way.
 */
export async function launchJobMachine(api: JobMachineApi, job: ResolvedJobMachine, options: { runId?: string } = {}): Promise<JobLaunchResult> {
  const runId = options.runId ?? newJobRunId(api.now())
  const keys = jobRunKeys(job, runId)
  const accessKeyId = api.env[job.artifact.accessKeyIdEnv]
  const secretAccessKey = api.env[job.artifact.secretAccessKeyEnv]
  if (!accessKeyId || !secretAccessKey)
    throw new Error(`jobMachines.${job.name}: set ${job.artifact.accessKeyIdEnv} and ${job.artifact.secretAccessKeyEnv} for the artifact writer`)
  const script = api.readFile(job.script)

  // Before renting anything: a destination that cannot be written fails now,
  // not after hours of a machine.
  await api.store.write(keys.preflight, 'ok', 'text/plain')
  if ((await api.store.read(keys.preflight)) !== 'ok') throw new Error(`The artifact destination ${job.artifact.bucket}/${keys.preflight} did not read back what was written`)
  await api.store.delete(keys.preflight)

  const runTags = tags(job, runId)
  const key = await api.keygen(`${job.project}-job-${job.name}-${runId}`)
  const keyName = `${job.project}-job-${job.name}-${runId}`
  let instanceId: string | undefined
  let started = false
  let recorded = false
  const record = (state: JobStatus['state'], line: string): Promise<void> => api.store.write(keys.status, JSON.stringify({ state, job: job.name, runId, step: 'launch', line, tail: [line], updatedAt: new Date(api.now()).toISOString() } satisfies JobStatus), 'application/json')
  try {
    await api.ec2.importKeyPair({ KeyName: keyName, PublicKeyMaterial: key.publicKey, TagSpecifications: [{ ResourceType: 'key-pair', Tags: runTags }] })
    const launcher = await api.launcherIp()
    const group = await api.ec2.createSecurityGroup({
      GroupName: keyName,
      Description: `ts-cloud job ${job.name} run ${runId}: SSH from the launcher`,
      TagSpecifications: [{ ResourceType: 'security-group', Tags: runTags }],
    })
    if (!group.GroupId) throw new Error('CreateSecurityGroup returned no group id')
    await api.ec2.authorizeSecurityGroupIngress({ GroupId: group.GroupId, IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: `${launcher}/32`, Description: 'ts-cloud job launcher' }] }] })

    const images = new Map<string, string>()
    const skipped: string[] = []
    let instanceType = ''
    for (const type of job.instanceTypes) {
      try {
        const parameter = ubuntuImageParameter(type)
        if (!images.has(parameter)) images.set(parameter, await api.image(parameter))
        const run = await api.ec2.runInstances({
          ImageId: images.get(parameter)!,
          InstanceType: type,
          MinCount: 1,
          MaxCount: 1,
          KeyName: keyName,
          SecurityGroupIds: [group.GroupId],
          InstanceInitiatedShutdownBehavior: 'terminate',
          ...(job.market === 'spot' ? { InstanceMarketOptions: { MarketType: 'spot' as const, SpotOptions: { SpotInstanceType: 'one-time' as const, InstanceInterruptionBehavior: 'terminate' as const } } } : {}),
          BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeSize: job.diskGb, VolumeType: 'gp3', DeleteOnTermination: true, Encrypted: true } }],
          MetadataOptions: { HttpTokens: 'required' },
          TagSpecifications: [{ ResourceType: 'instance', Tags: runTags }, { ResourceType: 'volume', Tags: runTags }],
        })
        instanceId = run.Instances?.[0]?.InstanceId
        if (instanceId) { instanceType = type; break }
        skipped.push(`${type}: RunInstances returned no instance`)
      }
      catch (error) {
        skipped.push(`${type}: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`)
      }
    }
    if (!instanceId) throw new Error(`No instance type could be launched for job ${job.name}:\n  ${skipped.join('\n  ')}`)

    let ip: string | undefined
    for (let attempt = 0; attempt < 60 && !ip; attempt++) {
      await api.sleep(5_000)
      const instance = (await api.ec2.describeInstances({ InstanceIds: [instanceId] })).Reservations?.[0]?.Instances?.[0]
      if (instance?.State?.Name === 'running') ip = instance.PublicIpAddress
    }
    if (!ip) throw new Error(`Job machine ${instanceId} never got a public address`)
    for (let attempt = 0; ; attempt++) {
      if ((await api.ssh(ip, key.privateKeyPath, 'true')).code === 0) break
      if (attempt >= 40) throw new Error(`Job machine ${instanceId} never answered SSH`)
      await api.sleep(10_000)
    }

    const environment = {
      ...job.env,
      JOB_NAME: job.name,
      JOB_RUN_ID: runId,
      JOB_S3_ENDPOINT: job.artifact.endpoint,
      JOB_S3_REGION: job.artifact.region,
      JOB_BUCKET: job.artifact.bucket,
      JOB_ACCESS_KEY_ID: accessKeyId,
      JOB_SECRET_ACCESS_KEY: secretAccessKey,
      JOB_STATUS_KEY: keys.status,
      JOB_LOG_KEY: keys.log,
      JOB_PREFLIGHT_KEY: keys.preflight,
      JOB_ARTIFACT_PREFIX: keys.artifacts,
    }
    const envFile = `${Object.entries(environment).map(([name, value]) => `${name}=${shellQuote(value)}`).join('\n')}\n`
    const delivered = [
      await api.ssh(ip, key.privateKeyPath, 'sudo install -d -m 0700 /root/ts-cloud-job && sudo sh -c "umask 077 && cat > /root/ts-cloud-job/job.env"', envFile),
      await api.ssh(ip, key.privateKeyPath, 'sudo sh -c "umask 077 && cat > /root/ts-cloud-job/job.sh"', script),
      await api.ssh(ip, key.privateKeyPath, 'sudo sh -c "umask 077 && cat > /root/ts-cloud-job/runner.sh"', buildJobRunnerScript(job)),
    ]
    const refused = delivered.find(result => result.code !== 0)
    if (refused) throw new Error(`Could not hand the job to ${instanceId}: ${refused.out.slice(0, 300)}`)

    // Recorded before the work starts: a machine that dies before reporting
    // leaves a RUNNING record that falls silent and is reaped as failed.
    await record('RUNNING', `launched on ${instanceId} (${instanceType})`)
    recorded = true
    // Only the runner is backgrounded, so this SSH session ends at once.
    const start = await api.ssh(ip, key.privateKeyPath, 'sudo sh -c "cd /root/ts-cloud-job && setsid nohup bash runner.sh >/dev/null 2>&1 < /dev/null &"; echo launched')
    if (!start.out.includes('launched')) throw new Error(`Could not start the job on ${instanceId}: ${start.out.slice(0, 300)}`)
    started = true
    return { runId, instanceId, instanceType, skipped }
  }
  catch (error) {
    if (recorded) await record('FAILED', `launch failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 300)}`).catch(() => {})
    throw error
  }
  finally {
    // The key only ever let the launcher in to start the run.
    await api.ec2.deleteKeyPair(keyName).catch(() => {})
    key.cleanup()
    if (instanceId && !started) await api.ec2.terminateInstances([instanceId]).catch(() => {})
  }
}

export interface JobReapEvent {
  job: string
  runId: string
  outcome: 'succeeded' | 'failed'
  reason: string
  tail: string[]
}

export interface JobReapReport {
  terminated: Array<{ instanceId: string, job: string, runId: string, reason: string }>
  reported: JobReapEvent[]
  deletedSecurityGroups: string[]
  deletedKeyPairs: string[]
}

async function readStatus(store: JobStore, key: string): Promise<JobStatus | null> {
  const body = await store.read(key)
  if (!body) return null
  try { return JSON.parse(body) as JobStatus }
  catch { return null }
}

/**
 * Terminate runs that are over, clean up what runs leaked, and report every
 * run whose outcome has not been reported yet. With `dryRun` it only reads:
 * the report lists what a reap would terminate, report and delete, and
 * nothing is terminated, written, notified or deleted.
 */
export async function reapJobMachines(api: JobMachineApi, jobs: ResolvedJobMachine[], notify: (event: JobReapEvent) => Promise<void>, options: { dryRun?: boolean } = {}): Promise<JobReapReport> {
  const dryRun = options.dryRun === true
  const report: JobReapReport = { terminated: [], reported: [], deletedSecurityGroups: [], deletedKeyPairs: [] }
  const byName = new Map(jobs.map(job => [job.name, job]))
  const project = jobs[0]?.project
  if (!project) return report
  const now = api.now()

  const machines: Instance[] = ((await api.ec2.describeInstances({
    Filters: [
      { Name: 'tag:Project', Values: [project] },
      { Name: `tag-key`, Values: [JOB_TAG] },
      { Name: 'instance-state-name', Values: ['pending', 'running', 'stopping', 'stopped'] },
    ],
  })).Reservations ?? []).flatMap(reservation => reservation.Instances ?? [])
  const liveRuns = new Set<string>()

  for (const machine of machines) {
    const jobName = tagValue(machine.Tags, JOB_TAG)
    const runId = tagValue(machine.Tags, JOB_RUN_TAG)
    const job = jobName ? byName.get(jobName) : undefined
    if (!machine.InstanceId || !runId || !job) continue
    const key = jobRunKeys(job, runId).status
    const status = await readStatus(api.store, key)
    const judgement = judgeJobRun({ status, launchedAt: Date.parse(machine.LaunchTime ?? '') || now, now, maxAgeHours: job.maxAgeHours, silenceMinutes: job.silenceMinutes })
    if (!judgement.terminate) {
      liveRuns.add(runId)
      continue
    }
    if (!dryRun) await api.ec2.terminateInstances([machine.InstanceId])
    report.terminated.push({ instanceId: machine.InstanceId, job: job.name, runId, reason: judgement.reason! })
    // A run the reaper ended never wrote a final state; write it, so the
    // reporting pass below (and anyone reading the bucket) sees a failure.
    if (!dryRun && (judgement.reason === 'silent' || judgement.reason === 'too old')) {
      const failed: JobStatus = { ...(status ?? { job: job.name, runId, tail: [] }), state: 'FAILED', line: `terminated by the reaper: ${judgement.reason}`, updatedAt: new Date(now).toISOString() }
      delete failed.reportedAt
      await api.store.write(key, JSON.stringify(failed), 'application/json')
    }
  }

  // Report from the records, not the machines: a run that failed and removed
  // itself between reaps has no machine left, only its record.
  for (const job of jobs) {
    const prefix = `${job.artifact.prefix ? `${job.artifact.prefix}/` : ''}_runs/`
    for (const key of (await api.store.list(prefix)).filter(key => key.endsWith('/status.json'))) {
      const recorded = await readStatus(api.store, key)
      // A record that cannot be read still names its run, by its key: once the
      // machine is gone nobody will write a better one.
      const status: JobStatus = recorded ?? { state: 'RUNNING', job: job.name, runId: key.slice(prefix.length, -'/status.json'.length), tail: [], updatedAt: new Date(now).toISOString() }
      if (status.reportedAt) continue
      let event: JobReapEvent | null = null
      if (status.state === 'DONE') event = { job: job.name, runId: status.runId, outcome: 'succeeded', reason: 'finished', tail: [] }
      else if (status.state === 'FAILED') event = { job: job.name, runId: status.runId, outcome: 'failed', reason: status.line ?? 'failed', tail: status.tail ?? [] }
      else if (!liveRuns.has(status.runId) && !machines.some(machine => tagValue(machine.Tags, JOB_RUN_TAG) === status.runId)) {
        // RUNNING with no machine: it died (or was reclaimed) without a final word.
        event = { job: job.name, runId: status.runId, outcome: 'failed', reason: 'the machine is gone without a final status', tail: status.tail ?? [] }
        status.state = 'FAILED'
        status.line = event.reason
      }
      if (!event) continue
      report.reported.push(event)
      if (dryRun) continue
      await notify(event)
      await api.store.write(key, JSON.stringify({ ...status, reportedAt: new Date(now).toISOString() }), 'application/json')
    }
  }

  // Leaked network and keys: a group can only go once its instance is gone.
  const groups = (await api.ec2.describeSecurityGroups({ Filters: [{ Name: 'tag:Project', Values: [project] }, { Name: 'tag-key', Values: [JOB_TAG] }] })).SecurityGroups ?? []
  for (const group of groups) {
    const runId = tagValue(group.Tags, JOB_RUN_TAG)
    if (!group.GroupId || (runId && liveRuns.has(runId)) || report.terminated.some(entry => entry.runId === runId)) continue
    if (dryRun) {
      report.deletedSecurityGroups.push(group.GroupId)
      continue
    }
    try {
      await api.ec2.deleteSecurityGroup(group.GroupId)
      report.deletedSecurityGroups.push(group.GroupId)
    }
    catch {
      // Still attached to an instance that is shutting down; the next reap removes it.
    }
  }
  const keyPairs = (await api.ec2.describeKeyPairs({ Filters: [{ Name: 'tag:Project', Values: [project] }, { Name: 'tag-key', Values: [JOB_TAG] }] })).KeyPairs
  for (const pair of keyPairs) {
    // A launch deletes its key within minutes; one older than an hour leaked.
    const created = Date.parse(pair.CreateTime ?? '')
    if (!pair.KeyName || (Number.isFinite(created) && now - created < 3_600_000)) continue
    if (!dryRun) await api.ec2.deleteKeyPair(pair.KeyName)
    report.deletedKeyPairs.push(pair.KeyName)
  }
  return report
}

/** Every declared job, resolved; `only` narrows it to one. */
export function resolveJobMachines(config: CloudConfig, only?: string): ResolvedJobMachine[] {
  const names = only ? [only] : Object.keys(config.jobMachines ?? {})
  return names.map(name => resolveJobMachine(config, name))
}

/** A job's run records, newest first (run ids sort by time). */
export async function listJobRuns(store: JobStore, job: ResolvedJobMachine): Promise<JobStatus[]> {
  const prefix = `${job.artifact.prefix ? `${job.artifact.prefix}/` : ''}_runs/`
  const keys = (await store.list(prefix)).filter(key => key.endsWith('/status.json')).sort().reverse()
  const runs: JobStatus[] = []
  for (const key of keys) {
    const status = await readStatus(store, key)
    if (status) runs.push(status)
  }
  return runs
}

/** One run's record: `runId`, or the newest. */
export async function readJobRun(store: JobStore, job: ResolvedJobMachine, runId?: string): Promise<JobStatus | null> {
  if (runId) return readStatus(store, jobRunKeys(job, runId).status)
  return (await listJobRuns(store, job))[0] ?? null
}

/** A run's whole log, as of its last heartbeat while it runs (null before the first). */
export async function readJobLog(store: JobStore, job: ResolvedJobMachine, runId: string): Promise<string | null> {
  return store.read(jobRunKeys(job, runId).log)
}

/** What a launch would do, without doing any of it. */
export function planJobLaunch(job: ResolvedJobMachine): string[] {
  const destination = `${job.artifact.bucket}/${job.artifact.prefix ? `${job.artifact.prefix}/` : ''}`
  return [
    `check ${destination} is writable with $${job.artifact.accessKeyIdEnv}`,
    'create a temporary key pair and a security group admitting SSH from this machine only',
    `launch the first available of ${job.instanceTypes.join(', ')} (${job.market}) in ${job.region} with a ${job.diskGb} GB root disk, terminating on shutdown`,
    `hand over ${job.script} and the credentials over SSH, start it, and delete the key pair`,
    `let the machine report every 5 min, upload $JOB_ARTIFACT_DIR to ${destination}<run>/ and terminate itself, with a shutdown after ${job.maxAgeHours} h regardless`,
  ]
}

/** The message a reap outcome sends. */
export function formatJobReapEvent(project: string, event: JobReapEvent): string {
  const head = event.outcome === 'succeeded'
    ? `[${project}] job ${event.job} run ${event.runId} finished`
    : `[${project}] job ${event.job} run ${event.runId} FAILED: ${event.reason}`
  const tail = event.tail.slice(-15)
  return tail.length && event.outcome === 'failed' ? `${head}\n${tail.join('\n')}` : head
}

/**
 * Send a reap outcome to the project's notification channels: `job` for a
 * success, `job-failed` for a failure (filterable with `notifications.events`).
 * Returns the channels attempted.
 */
export function notifyJobReapEvent(notifications: NotificationsConfig | undefined, project: string, event: JobReapEvent, options: SendNotificationsOptions = {}): Promise<string[]> {
  return sendNotifications(notifications, event.outcome === 'succeeded' ? 'job' : 'job-failed', formatJobReapEvent(project, event), options)
}

/**
 * The real {@link JobMachineApi}: EC2 and SSM in the job's region, the
 * artifact bucket through Bun's S3 client, the system `ssh` and `ssh-keygen`,
 * and the launcher's address from checkip.amazonaws.com.
 */
export async function awsJobMachineApi(job: ResolvedJobMachine, options: { cwd?: string, env?: Record<string, string | undefined> } = {}): Promise<JobMachineApi> {
  const [{ EC2Client }, { SSMClient }, { mkdtempSync, readFileSync, rmSync }, { tmpdir }, { join, resolve }] = await Promise.all([
    import('../../aws/ec2'),
    import('../../aws/ssm'),
    import('node:fs'),
    import('node:os'),
    import('node:path'),
  ])
  const env = options.env ?? process.env
  const ec2 = new EC2Client(job.region)
  const ssm = new SSMClient(job.region)
  const bucket = (): InstanceType<typeof Bun.S3Client> => new Bun.S3Client({
    endpoint: job.artifact.endpoint,
    region: job.artifact.region,
    accessKeyId: env[job.artifact.accessKeyIdEnv],
    secretAccessKey: env[job.artifact.secretAccessKeyEnv],
    bucket: job.artifact.bucket,
  })
  return {
    ec2,
    image: async (parameter) => {
      const value = (await ssm.getParameter({ Name: parameter }))?.Parameter?.Value
      if (!value) throw new Error(`Could not resolve the image parameter ${parameter}`)
      return value
    },
    store: {
      write: async (key, body, contentType) => { await bucket().file(key).write(body, { type: contentType }) },
      read: async (key) => {
        const file = bucket().file(key)
        return (await file.exists()) ? file.text() : null
      },
      delete: async (key) => { await bucket().file(key).delete() },
      list: async (prefix) => {
        const keys: string[] = []
        let startAfter: string | undefined
        for (;;) {
          const page = await bucket().list({ prefix, startAfter, maxKeys: 1000 })
          const contents = page.contents ?? []
          keys.push(...contents.map(item => item.key))
          if (!page.isTruncated || contents.length === 0) return keys
          startAfter = contents.at(-1)!.key
        }
      },
    },
    ssh: async (ip, keyPath, command, input) => {
      const child = Bun.spawn(['ssh', '-i', keyPath, '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=15', `ubuntu@${ip}`, command], {
        stdin: input === undefined ? 'ignore' : new TextEncoder().encode(input),
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
      return { code, out: `${out}${err}` }
    },
    keygen: async (comment) => {
      const directory = mkdtempSync(join(tmpdir(), 'ts-cloud-job-key-'))
      const privateKeyPath = join(directory, 'id_ed25519')
      const result = Bun.spawnSync(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C', comment, '-f', privateKeyPath])
      if (result.exitCode !== 0) throw new Error(`ssh-keygen failed: ${result.stderr.toString().trim()}`)
      return { privateKeyPath, publicKey: readFileSync(`${privateKeyPath}.pub`, 'utf8'), cleanup: () => rmSync(directory, { recursive: true, force: true }) }
    },
    launcherIp: async () => {
      const ip = (await (await fetch('https://checkip.amazonaws.com')).text()).trim()
      if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) throw new Error(`Could not determine the launcher's public IPv4 address (got ${JSON.stringify(ip.slice(0, 40))})`)
      return ip
    },
    readFile: path => readFileSync(resolve(options.cwd ?? process.cwd(), path), 'utf8'),
    env,
    now: () => Date.now(),
    sleep: ms => new Promise(done => setTimeout(done, ms)),
  }
}
