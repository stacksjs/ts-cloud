/**
 * `job:setup`, `job:run`, `job:status`, `job:logs` and `job:reap`: the ephemeral job
 * machines declared in `jobMachines` (see src/drivers/aws/job-machine.ts).
 *
 * Distinct from `jobs:*`, which manages recurring schedules: a job machine is
 * rented for one run of one script and removes itself.
 */
import type { CLI } from '@stacksjs/clapp'
import type { CloudConfig } from '@ts-cloud/core'
import type { JobMachineApi, JobReapReport, JobStatus, ResolvedJobMachine } from '../../src/drivers/aws/job-machine'
import type { JobSetupApi, JobSetupResult } from '../../src/drivers/aws/job-machine-setup'
import type { SendNotificationsOptions } from '../../src/drivers/shared/notifications'
import { writeFileSync } from 'node:fs'
import process from 'node:process'
import * as output from '../../src/utils/cli'
import { awsJobSetupApi, planJobSetup, setupJobMachine } from '../../src/drivers/aws/job-machine-setup'
import { awsJobMachineApi,launchJobMachine, listJobRuns, notifyJobReapEvent, planJobLaunch, readJobLog, readJobRun, reapJobMachines, resolveJobMachine, resolveJobMachines } from '../../src/drivers/aws/job-machine'
import { loadValidatedConfig } from './shared'

export type JobApiFactory = (job: ResolvedJobMachine) => Promise<JobMachineApi>

const defaultFactory: JobApiFactory = job => awsJobMachineApi(job)

export interface JobCommandOptions {
  api?: JobApiFactory
  log?: (line: string) => void
  notify?: SendNotificationsOptions
}

function describeRun(status: JobStatus): string {
  return `${status.runId}  ${status.state.padEnd(7)}  ${status.updatedAt}  ${status.step ? `[${status.step}] ` : ''}${status.line ?? ''}`
}

/** Launch a run (or, with `dryRun`, print what it would do). Returns the run id. */
export async function jobRunCommand(config: CloudConfig, name: string, options: JobCommandOptions & { dryRun?: boolean } = {}): Promise<string | null> {
  const log = options.log ?? output.info
  const job = resolveJobMachine(config, name)
  if (options.dryRun) {
    for (const step of planJobLaunch(job)) log(`would ${step}`)
    return null
  }
  const result = await launchJobMachine(await (options.api ?? defaultFactory)(job), job)
  for (const skipped of result.skipped) log(`skipped ${skipped}`)
  log(`run ${result.runId} started on ${result.instanceId} (${result.instanceType}); follow it with job:status ${name} or job:logs ${name}`)
  return result.runId
}

/** Print a run's record (`run`, or the newest) and the job's recent runs. */
export async function jobStatusCommand(config: CloudConfig, name: string, options: JobCommandOptions & { run?: string, limit?: number } = {}): Promise<JobStatus | null> {
  const log = options.log ?? output.info
  const job = resolveJobMachine(config, name)
  const api = await (options.api ?? defaultFactory)(job)
  if (options.run) {
    const status = await readJobRun(api.store, job, options.run)
    log(status ? describeRun(status) : `no record of run ${options.run}`)
    return status
  }
  const runs = (await listJobRuns(api.store, job)).slice(0, options.limit ?? 10)
  if (!runs.length) log(`job ${name} has no runs yet`)
  for (const run of runs) log(describeRun(run))
  return runs[0] ?? null
}

/** Print a run's log tail (`run`, or the newest), or with `full` its whole log, up to the last heartbeat while it runs. */
export async function jobLogsCommand(config: CloudConfig, name: string, options: JobCommandOptions & { run?: string, full?: boolean } = {}): Promise<string[]> {
  const log = options.log ?? output.info
  const job = resolveJobMachine(config, name)
  const { store } = await (options.api ?? defaultFactory)(job)
  const status = await readJobRun(store, job, options.run)
  if (!status) {
    log(options.run ? `no record of run ${options.run}` : `job ${name} has no runs yet`)
    return []
  }
  log(describeRun(status))
  if (options.full) {
    const whole = await readJobLog(store, job, status.runId)
    if (whole !== null) {
      const lines = whole.replace(/\n$/, '').split('\n')
      for (const line of lines) log(line)
      return lines
    }
    log(status.state === 'RUNNING' ? 'the log goes up with the first heartbeat; its tail so far:' : 'this run left no whole log (it ran before job.log uploads); its tail:')
  }
  for (const line of status.tail ?? []) log(line)
  return status.tail ?? []
}

/**
 * Reap every declared job (or `name`), notify each outcome to the project's
 * channels, and say whether anything failed. Jobs are grouped by region, one
 * reap per region, since a reap scans that region's machines.
 */
export async function jobReapCommand(config: CloudConfig, name: string | undefined, options: JobCommandOptions & { dryRun?: boolean } = {}): Promise<{ ok: boolean, reports: JobReapReport[] }> {
  const log = options.log ?? output.info
  const jobs = resolveJobMachines(config, name)
  if (!jobs.length) {
    log('no jobMachines are declared')
    return { ok: true, reports: [] }
  }
  const byRegion = new Map<string, ResolvedJobMachine[]>()
  for (const job of jobs) byRegion.set(job.region, [...(byRegion.get(job.region) ?? []), job])
  const reports: JobReapReport[] = []
  let ok = true
  for (const group of byRegion.values()) {
    const report = await reapJobMachines(await (options.api ?? defaultFactory)(group[0]!), group, async (event) => {
      const channels = await notifyJobReapEvent(config.notifications, config.project.slug, event, options.notify)
      log(`${event.job} ${event.runId}: ${event.outcome}${event.outcome === 'failed' ? ` (${event.reason})` : ''}${channels.length ? `, notified ${channels.join(', ')}` : ''}`)
    }, { dryRun: options.dryRun })
    if (options.dryRun) for (const event of report.reported) log(`would report ${event.job} ${event.runId}: ${event.outcome}${event.outcome === 'failed' ? ` (${event.reason})` : ''}`)
    for (const entry of report.terminated) log(`${options.dryRun ? 'would terminate' : 'terminated'} ${entry.instanceId} (${entry.job} ${entry.runId}): ${entry.reason}`)
    for (const group of report.deletedSecurityGroups) log(`${options.dryRun ? 'would delete' : 'deleted'} leaked security group ${group}`)
    for (const key of report.deletedKeyPairs) log(`${options.dryRun ? 'would delete' : 'deleted'} leaked key pair ${key}`)
    if (report.reported.some(event => event.outcome === 'failed')) ok = false
    reports.push(report)
  }
  if (reports.every(report => !report.terminated.length && !report.reported.length && !report.deletedSecurityGroups.length && !report.deletedKeyPairs.length)) log('nothing to reap')
  return { ok, reports }
}

export type JobSetupApiFactory = (job: ResolvedJobMachine) => Promise<JobSetupApi>

/**
 * Provision the job's artifact bucket and writer identity. A new key's
 * secret goes only to `credentialsOut`: a file created with mode 0600, or
 * `-` for stdout (to pipe into an encrypted env file). It is never logged.
 */
export async function jobSetupCommand(config: CloudConfig, name: string, options: JobCommandOptions & { dryRun?: boolean, rotate?: boolean, credentialsOut?: string, setupApi?: JobSetupApiFactory, writeFile?: (path: string, body: string) => void } = {}): Promise<JobSetupResult | null> {
  const log = options.log ?? output.info
  const job = resolveJobMachine(config, name)
  if (options.dryRun) {
    for (const step of planJobSetup(job)) log(`would ${step}`)
    return null
  }
  const result = await setupJobMachine(await (options.setupApi ?? awsJobSetupApi)(job), job, { rotate: options.rotate, canStoreKey: Boolean(options.credentialsOut) })
  log(`bucket ${result.bucket}: ${result.createdBucket ? 'created' : 'exists'}, private, encrypted, TLS only${result.tlsPolicyWritten ? ' (policy updated)' : ''}`)
  log(`writer ${result.user}: ${result.createdUser ? 'created' : 'exists'}, limited to ${result.bucket}`)
  for (const id of result.deletedKeys) log(`deleted the old access key ${id}`)
  if (result.key && options.credentialsOut) {
    const body = `${JSON.stringify({ [job.artifact.accessKeyIdEnv]: result.key.accessKeyId, [job.artifact.secretAccessKeyEnv]: result.key.secretAccessKey }, null, 2)}\n`
    if (options.credentialsOut === '-') {
      process.stdout.write(body)
    }
    else {
      const write = options.writeFile ?? ((path: string, text: string) => writeFileSync(path, text, { mode: 0o600, flag: 'wx' }))
      write(options.credentialsOut, body)
      log(`new access key ${result.key.accessKeyId} written to ${options.credentialsOut} as $${job.artifact.accessKeyIdEnv} and $${job.artifact.secretAccessKeyEnv}; store it encrypted and delete the file`)
    }
  }
  else if (!result.key) {
    log(`${result.user} already has an access key; pass --rotate to replace it`)
  }
  return result
}

async function run(action: () => Promise<boolean | void>): Promise<void> {
  try {
    if ((await action()) === false) process.exitCode = 1
  }
  catch (error) {
    output.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

export function registerJobMachineCommands(app: CLI): void {
  app
    .command('job:run <name>', 'Rent a machine for a declared job machine, run its script, and let it remove itself')
    .option('--dry-run', 'Print what the launch would do without renting anything')
    .action(async (name: string, options: { dryRun?: boolean }) => run(async () => {
      await jobRunCommand(await loadValidatedConfig(), name, { dryRun: options.dryRun })
    }))

  app
    .command('job:setup <name>', 'Create a job machine\'s artifact bucket and an IAM writer limited to it')
    .option('--dry-run', 'Print what setup would do without changing anything')
    .option('--rotate', 'Replace the writer\'s access key')
    .option('--credentials-out <file>', 'Where a new access key goes: a file created with mode 0600, or - for stdout')
    .action(async (name: string, options: { dryRun?: boolean, rotate?: boolean, credentialsOut?: string }) => run(async () => {
      // With `-`, stdout carries only the key, so progress goes to stderr.
      const log = options.credentialsOut === '-' ? (line: string) => { process.stderr.write(`${line}\n`) } : undefined
      await jobSetupCommand(await loadValidatedConfig(), name, { dryRun: options.dryRun, rotate: options.rotate, credentialsOut: options.credentialsOut, ...(log ? { log } : {}) })
    }))

  app
    .command('job:status <name>', 'Show a job machine\'s recent runs, or one run with --run')
    .option('--run <id>', 'One run id')
    .option('--limit <count>', 'Runs to list', { default: '10' })
    .action(async (name: string, options: { run?: string, limit?: string }) => run(async () => {
      await jobStatusCommand(await loadValidatedConfig(), name, { run: options.run, limit: Number(options.limit) || 10 })
    }))

  app
    .command('job:logs <name>', 'Print the log tail a job machine last reported (newest run, or --run); --full for the whole log')
    .option('--run <id>', 'One run id')
    .option('--full', 'The whole log, up to the last heartbeat while the run lasts')
    .action(async (name: string, options: { run?: string, full?: boolean }) => run(async () => {
      await jobLogsCommand(await loadValidatedConfig(), name, { run: options.run, full: options.full })
    }))

  app
    .command('job:reap [name]', 'Terminate finished, failed, silent or too-old job machines, clean up leaks, and notify outcomes')
    .option('--dry-run', 'List what the reap would terminate, report and delete, changing nothing')
    .action(async (name: string | undefined, options: { dryRun?: boolean }) => run(async () => (await jobReapCommand(await loadValidatedConfig(), name, { dryRun: options.dryRun })).ok))
}
