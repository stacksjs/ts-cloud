/**
 * Forge-style operational commands for a provisioned compute fleet, run over
 * the active driver (SSH/SSM): roll a site back to a previous release, read a
 * site's deployment history, and run a reusable server recipe across servers.
 *
 * Each finds the project's targets via the driver, builds a small shell script
 * with the shared generators, and runs it on every box — mirroring how
 * {@link import('./compute-deploy').deploySiteRelease} drives a deploy.
 */
import type { CloudDriver, DatabaseConfig, EnvironmentType, RemoteDeployInstanceResult, SiteConfig } from '@ts-cloud/core'
import { resolveSiteKind, siteInstallBase } from '../../deploy/site-target'
import { backgroundRollbackOptions } from './app-services'
import { buildBackupRestoreScript } from './backups'
import { PANTRY_PROJECT_DIR } from './package-manager'
import { buildDeployLock, buildRollbackPlanScript, buildRollbackScript, deployHistoryPath, REDEPLOY_SUFFIX, releasePaths } from './releases'
import { buildRpxUpgradeScript } from './rpx-gateway'
import { buildServerRecipeScript } from './server-recipes'

export interface ComputeOpsLogger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
  step(message: string): void
  success(message: string): void
}

const noopLogger: ComputeOpsLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  step: () => {},
  success: () => {},
}

export interface ComputeOpsContext {
  driver: CloudDriver
  slug: string
  environment: EnvironmentType
  attachTo?: string
  stackName?: string
  /** The config's region (`config.project.region`), for drivers that have one. */
  region?: string
  /** Target role label. @default 'app' */
  role?: string
  logger?: ComputeOpsLogger
}

export interface ComputeOpsResult {
  success: boolean
  error?: string
  perInstance?: RemoteDeployInstanceResult[]
}

/** Resolve targets for an op, returning a clear error when the fleet is empty. */
async function findTargets(ctx: ComputeOpsContext) {
  const targets = await ctx.driver.findComputeTargets({
    slug: ctx.slug,
    environment: ctx.environment,
    role: ctx.role || 'app',
    attachTo: ctx.attachTo,
    stackName: ctx.stackName,
    region: ctx.region,
  })
  return targets
}

/**
 * Roll a site back to a previous release (Forge-style). With `to`, points
 * `current` at `releases/<to>`; otherwise the most recent prior release. After
 * flipping the symlink, the release's service is restarted. Declared PHP sites
 * also restart php-fpm and, when artisan exists, their Laravel queue workers.
 * Pass the site's declared config to enable PHP runtime hooks; an unspecified
 * site never starts an unrelated runtime.
 */
export async function rollbackComputeSite(
  ctx: ComputeOpsContext,
  options: { siteName: string; to?: string; dryRun?: boolean; onlyIfLive?: string; site?: SiteConfig },
): Promise<ComputeOpsResult> {
  const logger = ctx.logger || noopLogger
  const targets = await findTargets(ctx)
  if (targets.length === 0)
    return { success: false, error: `No '${ctx.role || 'app'}' servers found for ${ctx.attachTo || ctx.slug}/${ctx.environment}.` }

  const appBase = siteInstallBase(ctx.slug, options.siteName)
  const paths = releasePaths(appBase, options.to || 'unused')
  // `onlyIfLive`: roll back only when the live release is this commit. A
  // failed deploy rolls back what IT switched; a site it never reached is
  // already on the release it should be on, and its "previous" is older.
  const guard = options.onlyIfLive ? buildOnlyIfLiveGuard(paths.current, options.siteName, options.onlyIfLive) : []

  // Reports the target and changes nothing. `--dry-run` used to be passed
  // through by buddy and not understood here, so a "dry run" was a rollback.
  if (options.dryRun) {
    const plan = await ctx.driver.runRemoteDeploy({
      region: ctx.region,
      targets,
      commands: ['set -uo pipefail', ...guard, ...buildRollbackPlanScript(paths, options.to ? { to: options.to } : {})],
      comment: `ts-cloud rollback plan ${ctx.slug}/${options.siteName}`,
      tags: { Project: ctx.slug, Environment: ctx.environment, Role: ctx.role || 'app' },
    })
    return { success: plan.success, error: plan.error, perInstance: plan.perInstance }
  }

  const commands = [
    'set -euo pipefail',
    ...buildDeployLock(paths),
    ...guard,
    // unitBase lets the rollback swap the running templated release instance
    // (zero-downtime layout); legacy single-unit sites just get a restart.
    ...buildRollbackScript(paths, {
      ...(options.to ? { to: options.to } : {}),
      unitBase: `${ctx.slug}-${options.siteName}`,
      ...(options.site && resolveSiteKind(options.site) === 'server-php' ? {} : {
        background: backgroundRollbackOptions({ slug: ctx.slug, siteName: options.siteName, site: options.site }),
      }),
    }),
  ]
  if (options.site && resolveSiteKind(options.site) === 'server-php') {
    commands.push(
      `(cd ${PANTRY_PROJECT_DIR} && pantry restart php-fpm)`,
      `if [ -f ${paths.current}/artisan ]; then (cd ${paths.current} && TS_CLOUD_RB_ENV=$(cd ${PANTRY_PROJECT_DIR} && pantry env) && eval "$TS_CLOUD_RB_ENV" && php artisan queue:restart); fi`,
    )
  }

  logger.step(
    `Rolling back ${options.siteName}${options.to ? ` to ${options.to}` : ' to the previous release'} on ${targets.length} server(s)...`,
  )
  const result = await ctx.driver.runRemoteDeploy({
    region: ctx.region,
    targets,
    commands,
    comment: `ts-cloud rollback ${ctx.slug}/${options.siteName}`,
    tags: { Project: ctx.slug, Environment: ctx.environment, Role: ctx.role || 'app' },
  })
  if (!result.success) logger.error(`Rollback failed: ${result.error || 'unknown error'}`)
  else logger.success(`Rolled back ${options.siteName}.`)
  return { success: result.success, error: result.error, perInstance: result.perInstance }
}

/**
 * Stop the script (successfully) unless the site's live release is `release`.
 * Release dirs are named by a short sha, so `release` may be the full one, and
 * a commit that was deployed twice may be live under its second name.
 */
export function buildOnlyIfLiveGuard(current: string, siteName: string, release: string): string[] {
  const want = release.replace(/[^0-9A-Za-z._-]/g, '')
  return [
    `TS_CLOUD_LIVE_ID=$(basename "$(readlink -f ${current} 2>/dev/null)" 2>/dev/null || true)`,
    `TS_CLOUD_LIVE_ID="\${TS_CLOUD_LIVE_ID%${REDEPLOY_SUFFIX}}"`,
    `if [ -z "$TS_CLOUD_LIVE_ID" ] || [ "$TS_CLOUD_LIVE_ID" = "." ]; then echo "${siteName}: no live release here; left alone"; exit 0; fi`,
    `case "${want}" in "$TS_CLOUD_LIVE_ID"*) ;; *) echo "${siteName} serves $TS_CLOUD_LIVE_ID, not ${want}; left alone"; exit 0 ;; esac`,
  ]
}

/**
 * Read a site's on-box deployment history (the log written by
 * {@link import('./releases').buildDeployHistoryHeader}). Returns the per-server
 * output so the caller can print the most recent deploys.
 */
export async function getComputeDeployHistory(
  ctx: ComputeOpsContext,
  options: { siteName: string; limit?: number },
): Promise<ComputeOpsResult> {
  const targets = await findTargets(ctx)
  if (targets.length === 0)
    return { success: false, error: `No '${ctx.role || 'app'}' servers found for ${ctx.slug}/${ctx.environment}.` }

  const history = deployHistoryPath(siteInstallBase(ctx.slug, options.siteName))
  const limit = Math.max(1, options.limit ?? 20)
  const commands = [
    `[ -f ${history} ] && tail -n ${limit} ${history} || echo "no deploy history for ${options.siteName}"`,
  ]
  const result = await ctx.driver.runRemoteDeploy({
    region: ctx.region,
    targets,
    commands,
    comment: `ts-cloud deploy:history ${ctx.slug}/${options.siteName}`,
    tags: { Project: ctx.slug, Environment: ctx.environment, Role: ctx.role || 'app' },
  })
  return { success: result.success, error: result.error, perInstance: result.perInstance }
}

/**
 * Run a reusable server recipe (a bash script) across the project's servers as
 * a chosen user (Forge's Recipes). The recipe runs through a login shell so
 * pantry's env is loaded; output is captured per server.
 */
export async function runComputeRecipe(
  ctx: ComputeOpsContext,
  options: { name: string; script: string[]; user?: string },
): Promise<ComputeOpsResult> {
  const logger = ctx.logger || noopLogger
  const targets = await findTargets(ctx)
  if (targets.length === 0)
    return { success: false, error: `No '${ctx.role || 'app'}' servers found for ${ctx.slug}/${ctx.environment}.` }

  logger.step(`Running recipe '${options.name}' as ${options.user || 'root'} on ${targets.length} server(s)...`)
  const result = await ctx.driver.runRemoteDeploy({
    region: ctx.region,
    targets,
    commands: buildServerRecipeScript({ name: options.name, script: options.script, user: options.user }),
    comment: `ts-cloud recipe ${options.name}`,
    tags: { Project: ctx.slug, Environment: ctx.environment, Role: ctx.role || 'app' },
  })
  if (!result.success) logger.error(`Recipe '${options.name}' failed: ${result.error || 'unknown error'}`)
  else logger.success(`Recipe '${options.name}' completed.`)
  return { success: result.success, error: result.error, perInstance: result.perInstance }
}

/**
 * Restore a database from a ts-backups dump on the box (Forge's backup restore).
 * Runs the restore on the project's servers; with no `from`, the newest matching
 * dump is used. Returns per-server output.
 */
export async function restoreDatabaseBackup(
  ctx: ComputeOpsContext,
  options: { database: DatabaseConfig | undefined; from?: string },
): Promise<ComputeOpsResult> {
  const logger = ctx.logger || noopLogger
  if (!options.database?.name) return { success: false, error: 'No appDatabase configured to restore.' }
  const targets = await findTargets(ctx)
  if (targets.length === 0)
    return { success: false, error: `No '${ctx.role || 'app'}' servers found for ${ctx.slug}/${ctx.environment}.` }

  logger.step(
    `Restoring database '${options.database.name}'${options.from ? ` from ${options.from}` : ' from the latest backup'} on ${targets.length} server(s)...`,
  )
  const result = await ctx.driver.runRemoteDeploy({
    region: ctx.region,
    targets,
    commands: buildBackupRestoreScript(options.database, { from: options.from }),
    comment: `ts-cloud db:restore ${ctx.slug}/${options.database.name}`,
    tags: { Project: ctx.slug, Environment: ctx.environment, Role: ctx.role || 'app' },
  })
  if (!result.success) logger.error(`Restore failed: ${result.error || 'unknown error'}`)
  else logger.success(`Restored ${options.database.name}.`)
  return { success: result.success, error: result.error, perInstance: result.perInstance }
}

/** The newest published rpx, as the exact version an upgrade has to name. */
export async function latestRpxVersion(request: typeof fetch = fetch): Promise<string> {
  const response = await request('https://registry.npmjs.org/@stacksjs/rpx/latest', { signal: AbortSignal.timeout(15_000) })
  const { version } = response.ok ? await response.json() as { version?: unknown } : {}
  if (typeof version !== 'string') throw new Error(`npm did not name the latest rpx (HTTP ${response.status}). Give a version instead.`)
  return version
}

/**
 * Upgrade the rpx gateway on this project's servers. Every site on a server is
 * cut off for a moment while the gateway restarts, and the old one comes back
 * if any of them answers worse afterwards. A project on somebody else's server
 * has to say `shared`, because those sites are not its own.
 */
export async function upgradeRpxGateway(ctx: ComputeOpsContext, options: { version: string, shared?: boolean }): Promise<ComputeOpsResult> {
  if (ctx.attachTo && !options.shared)
    return { success: false, error: `This server belongs to '${ctx.attachTo}', and every site on it goes through the same gateway. Pass --shared to upgrade it for all of them.` }
  const commands = buildRpxUpgradeScript({ version: options.version })
  const targets = await findTargets(ctx)
  if (targets.length === 0)
    return { success: false, error: `No '${ctx.role || 'app'}' servers found for ${ctx.attachTo || ctx.slug}/${ctx.environment}.` }
  ;(ctx.logger || noopLogger).step(`Upgrading the gateway to rpx ${options.version} on ${targets.length} server(s)...`)
  const result = await ctx.driver.runRemoteDeploy({
    region: ctx.region,
    targets,
    commands,
    comment: `ts-cloud gateway upgrade ${options.version}`,
    timeoutSeconds: 600,
    tags: { Project: ctx.slug, Environment: ctx.environment, Role: ctx.role || 'app' },
  })
  return { success: result.success, error: result.error, perInstance: result.perInstance }
}
