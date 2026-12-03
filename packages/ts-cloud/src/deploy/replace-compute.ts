/**
 * The deploy command's side of a replace deploy
 * (`compute.deployStrategy: { type: 'replace' }`): which drivers can run one,
 * the dry-run plan, the run itself with the release shipped to the replacement
 * through the ordinary deploy path, and rollback by address.
 */
import type { CloudConfig, CloudDriver, ComputeTarget, EnvironmentType } from '@ts-cloud/core'
import type { ReplaceDeployState, ReplaceDeployTransport, ResolvedReplaceStrategy } from '../drivers/shared/replace-deploy'
import { withComputeTargets } from '../drivers/shared/pinned-driver'
import { finalizeReplaceDeploy, planReplaceDeploy, resolveReplaceStrategy, rollbackReplaceDeploy, runReplaceDeploy } from '../drivers/shared/replace-deploy'

export interface ReplaceCapableDriver extends CloudDriver {
  replaceDeployTransport: (options: { config: CloudConfig, environment: EnvironmentType, strategy: ResolvedReplaceStrategy, deploy: (target: ComputeTarget) => Promise<void> }) => ReplaceDeployTransport
  readReplaceState: (config: CloudConfig, environment: EnvironmentType) => Promise<ReplaceDeployState | undefined>
  /**
   * Why this deploy cannot be a replace deploy yet, or null. Hetzner serves a
   * replace project on Floating IPs that DNS must point at first, so the deploy
   * that creates them runs in place.
   */
  replaceUnavailableReason?: (config: CloudConfig, environment: EnvironmentType) => Promise<string | null>
}

export function supportsReplaceDeploy(driver: CloudDriver): driver is ReplaceCapableDriver {
  return typeof (driver as Partial<ReplaceCapableDriver>).replaceDeployTransport === 'function'
}

/** The driver for a replace deploy, or why the config cannot have one. */
export function replaceDriverFor(driver: CloudDriver, config: CloudConfig): ReplaceCapableDriver | null {
  if (!resolveReplaceStrategy(config)) return null
  if (!supportsReplaceDeploy(driver))
    throw new Error(`compute.deployStrategy 'replace' is not available on ${driver.name} yet; deploy in place, or use AWS or Hetzner`)
  return driver
}

const unused = (): never => { throw new Error('a plan or rollback deploys nothing') }

/** Why the driver says this deploy cannot replace yet, or null. */
export async function replaceUnavailableReason(driver: ReplaceCapableDriver, config: CloudConfig, environment: EnvironmentType): Promise<string | null> {
  return driver.replaceUnavailableReason ? driver.replaceUnavailableReason(config, environment) : null
}

/** The steps a replace deploy would take, for `deploy --dry-run`. */
export async function planComputeReplaceDeploy(driver: ReplaceCapableDriver, config: CloudConfig, environment: EnvironmentType): Promise<string[]> {
  const notYet = await replaceUnavailableReason(driver, config, environment)
  if (notYet) return [`deploy in place: ${notYet}`]
  const strategy = resolveReplaceStrategy(config)!
  const transport = driver.replaceDeployTransport({ config, environment, strategy, deploy: unused })
  const previous = await driver.readReplaceState(config, environment)
  const current = await transport.current()
  return [
    ...(previous?.phase === 'retaining' ? [`end the previous replace deploy's retain window: terminate ${previous.old.id}`] : []),
    ...planReplaceDeploy(strategy, current),
  ]
}

/**
 * Run a replace deploy. `deploy` ships the release through the ordinary path
 * to the driver it is given, which targets only the replacement. A previous
 * replace still in its retain window is finalized first: a new deploy
 * supersedes its rollback.
 */
export async function runComputeReplaceDeploy(options: {
  driver: ReplaceCapableDriver
  config: CloudConfig
  environment: EnvironmentType
  deploy: (driver: CloudDriver) => Promise<boolean>
  log?: (line: string) => void
}): Promise<ReplaceDeployState> {
  const { driver, config, environment } = options
  const strategy = resolveReplaceStrategy(config)!
  const transport = driver.replaceDeployTransport({
    config,
    environment,
    strategy,
    deploy: async (target) => {
      if (!await options.deploy(withComputeTargets(driver, [target])))
        throw new Error(`The release deploy to the replacement ${target.id} failed`)
    },
  })
  const previous = await driver.readReplaceState(config, environment)
  if (previous?.phase === 'retaining') {
    options.log?.(`ending the previous replace deploy's retain window: terminating ${previous.old.id}`)
    await finalizeReplaceDeploy(transport, previous, { immediately: true })
  }
  return runReplaceDeploy(transport, strategy)
}

/** Finalize a replace deploy whose retain window has passed; a no-op otherwise. */
export async function finalizeComputeReplace(driver: ReplaceCapableDriver, config: CloudConfig, environment: EnvironmentType): Promise<ReplaceDeployState | undefined> {
  const strategy = resolveReplaceStrategy(config)
  const previous = await driver.readReplaceState(config, environment)
  if (!strategy || previous?.phase !== 'retaining') return previous
  return finalizeReplaceDeploy(driver.replaceDeployTransport({ config, environment, strategy, deploy: unused }), previous)
}

/**
 * Roll a replace deploy back by moving the address (and moved volumes) back
 * to the retained box. `null` when no replace deploy is in its retain window.
 */
export async function rollbackComputeReplace(driver: ReplaceCapableDriver, config: CloudConfig, environment: EnvironmentType, options: { dryRun?: boolean } = {}): Promise<{ state: ReplaceDeployState, plan: string } | null> {
  const previous = await driver.readReplaceState(config, environment)
  if (previous?.phase !== 'retaining' || !previous.replacement) return null
  const volumesBack = previous.moved.length ? `, moving ${previous.moved.join(', ')} back first` : ''
  const plan = `switch the address back to ${previous.old.id}${volumesBack}, then terminate ${previous.replacement.id}`
  if (options.dryRun) return { state: previous, plan }
  const strategy = resolveReplaceStrategy(config) ?? { timeoutSeconds: 1800, retainOldForMinutes: 0, warmUp: {}, volumes: [] }
  const state = await rollbackReplaceDeploy(driver.replaceDeployTransport({ config, environment, strategy, deploy: unused }), previous)
  return { state, plan }
}
