/**
 * `job:run`, `job:status`, `job:logs` and `job:reap`: the ephemeral job
 * machines declared in `jobMachines` (see src/drivers/aws/job-machine.ts).
 *
 * Distinct from `jobs:*`, which manages recurring schedules: a job machine is
 * rented for one run of one script and removes itself.
 */
import type { CLI } from '@stacksjs/clapp'
import type { CloudConfig } from '@ts-cloud/core'
import type { JobMachineApi, JobReapReport, JobStatus, ResolvedJobMachine } from '../../src/drivers/aws/job-machine'
import type { SendNotificationsOptions } from '../../src/drivers/shared/notifications'
import * as output from '../../src/utils/cli'
import { awsJobMachineApi, launchJobMachine, listJobRuns, notifyJobReapEvent, planJobLaunch, readJobRun, reapJobMachines, resolveJobMachine, resolveJobMachines } from '../../src/drivers/aws/job-machine'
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

/** Print a run's log tail (`run`, or the newest). */
export async function jobLogsCommand(config: CloudConfig, name: string, options: JobCommandOptions & { run?: string } = {}): Promise<string[]> {
  const log = options.log ?? output.info
  const job = resolveJobMachine(config, name)
  const status = await readJobRun((await (options.api ?? defaultFactory)(job)).store, job, options.run)
  if (!status) {
    log(options.run ? `no record of run ${options.run}` : `job ${name} has no runs yet`)
    return []
  }
  log(describeRun(status))
  for (const line of status.tail ?? []) log(line)
  return status.tail ?? []
}

/**
 * Reap every declared job (or `name`), notify each outcome to the project's
 * channels, and say whether anything failed. Jobs are grouped by region, one
 * reap per region, since a reap scans that region's machines.
 */
export async function jobReapCommand(config: CloudConfig, name: string | undefined, options: JobCommandOptions = {}): Promise<{ ok: boolean, reports: JobReapReport[] }> {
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
    })
    for (const entry of report.terminated) log(`terminated ${entry.instanceId} (${entry.job} ${entry.runId}): ${entry.reason}`)
    for (const group of report.deletedSecurityGroups) log(`deleted leaked security group ${group}`)
    for (const key of report.deletedKeyPairs) log(`deleted leaked key pair ${key}`)
    if (report.reported.some(event => event.outcome === 'failed')) ok = false
    reports.push(report)
  }
  if (reports.every(report => !report.terminated.length && !report.reported.length)) log('nothing to reap')
  return { ok, reports }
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
    .command('job:status <name>', 'Show a job machine\'s recent runs, or one run with --run')
    .option('--run <id>', 'One run id')
    .option('--limit <count>', 'Runs to list', { default: '10' })
    .action(async (name: string, options: { run?: string, limit?: string }) => run(async () => {
      await jobStatusCommand(await loadValidatedConfig(), name, { run: options.run, limit: Number(options.limit) || 10 })
    }))

  app
    .command('job:logs <name>', 'Print the log tail a job machine last reported (newest run, or --run)')
    .option('--run <id>', 'One run id')
    .action(async (name: string, options: { run?: string }) => run(async () => {
      await jobLogsCommand(await loadValidatedConfig(), name, { run: options.run })
    }))

  app
    .command('job:reap [name]', 'Terminate finished, failed, silent or too-old job machines, clean up leaks, and notify outcomes')
    .action(async (name: string | undefined) => run(async () => (await jobReapCommand(await loadValidatedConfig(), name)).ok))
}
