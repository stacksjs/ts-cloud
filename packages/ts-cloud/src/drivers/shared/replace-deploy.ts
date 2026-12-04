/**
 * The replacement-instance deploy strategy (`compute.deployStrategy: { type:
 * 'replace' }`), as a provider-neutral state machine.
 *
 * Launch a second box from the same config, give it the release and warm it up
 * without public traffic, move the declared volumes, then switch the public
 * address to it. The old box is retained so a rollback is an address switch
 * alone, and terminated once the retain window has passed. Any failure before
 * the switch removes what the attempt created and leaves the old box serving,
 * untouched except for `'move'` volumes, which are moved back.
 *
 * Providers supply a {@link ReplaceDeployTransport}; every external effect goes
 * through it, so each branch is testable with a fake and the order of effects
 * is the contract. The state record is saved after every transition, so a
 * later `rollback` or `finalize` (or a run interrupted mid-way) knows which box
 * holds the address.
 */
import type { CloudConfig, ComputeReplaceStrategy } from '@ts-cloud/core'

export interface ReplaceInstance {
  id: string
  /** Address the warm-up health check reaches without public traffic. */
  privateIp?: string
}

/** Every external effect of a replace deploy. */
export interface ReplaceDeployTransport {
  /** The box holding the public address now. */
  current: () => Promise<ReplaceInstance>
  /** Launch and provision a box from the same config, without the public address. */
  launch: () => Promise<ReplaceInstance>
  /** Create a volume from `volume`'s latest snapshot and attach it to `target`. */
  restoreVolume: (volume: string, target: ReplaceInstance) => Promise<void>
  /** Deploy the release onto `target`. */
  deploy: (target: ReplaceInstance) => Promise<void>
  /** Run the warm-up command and health check on `target`; resolve once ready, throw when not. */
  warmUp: (target: ReplaceInstance, deadline: number) => Promise<void>
  /** Detach `volume` from `from` (stopping its writers) and attach and mount it on `to`. */
  moveVolume: (volume: string, from: ReplaceInstance, to: ReplaceInstance) => Promise<void>
  /** Point the public address at `target`, atomically. */
  switchAddress: (target: ReplaceInstance) => Promise<void>
  /** Terminate `target` and the volumes the attempt created for it. */
  terminate: (target: ReplaceInstance) => Promise<void>
  /** Persist the record (driver state). */
  save: (state: ReplaceDeployState) => Promise<void>
  now: () => number
}

export type ReplacePhase = 'launching' | 'warming' | 'moving-volumes' | 'retaining' | 'rolled-back' | 'aborted' | 'done'

export interface ReplaceDeployState {
  phase: ReplacePhase
  old: ReplaceInstance
  replacement?: ReplaceInstance
  /** Which box the public address points at. */
  serving: 'old' | 'replacement'
  /** Epoch ms after which the old box may be terminated. */
  retainUntil?: number
  /** `'move'` volumes currently attached to the replacement. */
  moved: string[]
  error?: string
}

export interface ResolvedReplaceStrategy {
  timeoutSeconds: number
  retainOldForMinutes: number
  warmUp: NonNullable<ComputeReplaceStrategy['warmUp']>
  /** Every declared volume with its behaviour, defaults filled in. */
  volumes: Array<{ key: string, mode: 'move' | 'from-snapshot' }>
}

/** The replace strategy a config asks for, or `null` for an in-place deploy. */
export function resolveReplaceStrategy(config: CloudConfig): ResolvedReplaceStrategy | null {
  const compute = config.infrastructure?.compute
  const strategy = compute?.deployStrategy
  if (strategy === undefined || strategy === 'in-place') return null
  if (typeof strategy !== 'object' || strategy.type !== 'replace')
    throw new Error(`compute.deployStrategy must be 'in-place' or { type: 'replace' }`)
  const timeoutSeconds = strategy.timeoutSeconds ?? 1800
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 30 || timeoutSeconds > 86_400)
    throw new Error('compute.deployStrategy.timeoutSeconds must be a whole number from 30 to 86400')
  const retainOldForMinutes = strategy.retainOldForMinutes ?? 60
  if (!Number.isInteger(retainOldForMinutes) || retainOldForMinutes < 0 || retainOldForMinutes > 10_080)
    throw new Error('compute.deployStrategy.retainOldForMinutes must be a whole number from 0 to 10080')
  const warmUp = strategy.warmUp ?? {}
  if (warmUp.healthCheck && !warmUp.healthCheck.path?.startsWith('/'))
    throw new Error('compute.deployStrategy.warmUp.healthCheck.path must start with /')
  if (!warmUp.command && !warmUp.healthCheck)
    throw new Error('compute.deployStrategy needs warmUp.command or warmUp.healthCheck: without one nothing proves the new box is ready before it takes the address')
  const declared = Object.keys(compute?.volumes ?? {})
  for (const key of Object.keys(strategy.volumes ?? {})) {
    if (!declared.includes(key)) throw new Error(`compute.deployStrategy.volumes.${key} names no declared compute volume`)
    const mode = strategy.volumes![key]
    if (mode !== 'move' && mode !== 'from-snapshot') throw new Error(`compute.deployStrategy.volumes.${key} must be 'move' or 'from-snapshot'`)
    if (mode === 'from-snapshot' && !compute?.volumes?.[key]?.snapshots)
      throw new Error(`compute.deployStrategy.volumes.${key} is 'from-snapshot' but the volume declares no snapshots to restore from`)
  }
  return {
    timeoutSeconds,
    retainOldForMinutes,
    warmUp,
    volumes: declared.map(key => ({ key, mode: strategy.volumes?.[key] ?? 'move' })),
  }
}

/** The steps a replace deploy will take, for a dry run. */
export function planReplaceDeploy(strategy: ResolvedReplaceStrategy, current: ReplaceInstance): string[] {
  const restored = strategy.volumes.filter(volume => volume.mode === 'from-snapshot').map(volume => volume.key)
  const moved = strategy.volumes.filter(volume => volume.mode === 'move').map(volume => volume.key)
  return [
    `launch and provision a replacement for ${current.id}, without the public address`,
    ...restored.map(key => `create volume ${key} from its latest snapshot and attach it to the replacement`),
    'deploy the release onto the replacement',
    `warm up the replacement (${[strategy.warmUp.command && `run: ${strategy.warmUp.command}`, strategy.warmUp.healthCheck && `health check ${strategy.warmUp.healthCheck.path}`].filter(Boolean).join(', ')}), up to ${strategy.timeoutSeconds}s; on failure remove it and keep ${current.id} serving`,
    ...moved.map(key => `move volume ${key} from ${current.id} to the replacement`),
    'switch the public address to the replacement',
    strategy.retainOldForMinutes > 0
      ? `keep ${current.id} for ${strategy.retainOldForMinutes} min for rollback, then terminate it`
      : `terminate ${current.id}`,
  ]
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Run a replace deploy. Resolves with the final state: `retaining` (or `done`
 * with no retain window) on success, `aborted` when the replacement never took
 * the address. An `aborted` result is a failed deploy whose old box still
 * serves; the error says why. Cleanup failures are reported in `error` too,
 * never swallowed.
 */
export async function runReplaceDeploy(transport: ReplaceDeployTransport, strategy: ResolvedReplaceStrategy): Promise<ReplaceDeployState> {
  const old = await transport.current()
  const state: ReplaceDeployState = { phase: 'launching', old, serving: 'old', moved: [] }
  const save = async (): Promise<void> => transport.save({ ...state, moved: [...state.moved] })
  await save()

  const abort = async (error: unknown): Promise<ReplaceDeployState> => {
    const problems = [message(error)]
    // Volumes go back first: the old box is the one that keeps serving.
    for (const volume of [...state.moved].reverse()) {
      try {
        await transport.moveVolume(volume, state.replacement!, old)
        state.moved = state.moved.filter(key => key !== volume)
      }
      catch (moveError) { problems.push(`moving volume ${volume} back to ${old.id} failed: ${message(moveError)}`) }
    }
    if (state.replacement) {
      try { await transport.terminate(state.replacement) }
      catch (terminateError) { problems.push(`terminating replacement ${state.replacement.id} failed: ${message(terminateError)}`) }
    }
    state.phase = 'aborted'
    state.error = problems.join('; ')
    await save()
    return { ...state }
  }

  try {
    state.replacement = await transport.launch()
    await save()
    for (const volume of strategy.volumes.filter(volume => volume.mode === 'from-snapshot'))
      await transport.restoreVolume(volume.key, state.replacement)
    await transport.deploy(state.replacement)
    state.phase = 'warming'
    await save()
    await transport.warmUp(state.replacement, transport.now() + strategy.timeoutSeconds * 1000)
    state.phase = 'moving-volumes'
    await save()
    const moving = strategy.volumes.filter(volume => volume.mode === 'move')
    for (const volume of moving) {
      await transport.moveVolume(volume.key, old, state.replacement)
      state.moved.push(volume.key)
      await save()
    }
    // The data the box will serve is only in place now: check it again.
    if (moving.length) await transport.warmUp(state.replacement, transport.now() + strategy.timeoutSeconds * 1000)
  }
  catch (error) {
    return abort(error)
  }

  try {
    await transport.switchAddress(state.replacement)
  }
  catch (error) {
    // The address may or may not have moved. Pointing it back at the old box
    // is safe either way, and the old box still has everything but the moved
    // volumes, which abort returns.
    try { await transport.switchAddress(old) }
    catch (backError) {
      // Do NOT terminate the replacement or move volumes blindly when the
      // fallback address switch also fails: the replacement may actively be
      // serving public traffic. Persist the uncertain state for operator review.
      state.phase = 'aborted'
      state.error = `${message(error)}; switching the address back to ${old.id} failed: ${message(backError)}; leaving ${state.replacement!.id} intact for operator inspection`
      await save()
      return { ...state }
    }
    return abort(error)
  }
  state.serving = 'replacement'
  state.retainUntil = transport.now() + strategy.retainOldForMinutes * 60_000
  state.phase = 'retaining'
  await save()
  if (strategy.retainOldForMinutes === 0) return finalizeReplaceDeploy(transport, state)
  return { ...state }
}

/**
 * Roll back within the retain window: the address goes back to the old box,
 * and the moved volumes with it. The replacement is terminated afterwards.
 */
export async function rollbackReplaceDeploy(transport: ReplaceDeployTransport, state: ReplaceDeployState): Promise<ReplaceDeployState> {
  if (state.phase !== 'retaining' || !state.replacement)
    throw new Error(`Nothing to roll back: the replace deploy is ${state.phase}${state.phase === 'done' ? ' and the old box is already terminated' : ''}`)
  const next: ReplaceDeployState = { ...state, moved: [...state.moved] }
  const returned: string[] = []
  // Volumes first, so the old box has its data before traffic reaches it.
  for (const volume of [...next.moved].reverse()) {
    try {
      await transport.moveVolume(volume, next.replacement!, next.old)
    }
    catch (error) {
      // The replacement still has the address: give it back every volume this
      // rollback took (the failed one may be half moved) before reporting, so
      // a failed rollback leaves the deploy as it was, still retaining.
      const problems = [`Rollback failed moving volume ${volume} to ${next.old.id}: ${message(error)}`]
      for (const key of [volume, ...[...returned].reverse()]) {
        try { await transport.moveVolume(key, next.old, next.replacement!) }
        catch (backError) { problems.push(`moving volume ${key} back to ${next.replacement!.id}, which still serves, failed: ${message(backError)}`) }
      }
      await transport.save({ ...state, moved: [...state.moved] })
      if (problems.length === 1) problems.push(`${next.replacement!.id} keeps serving with its volumes`)
      throw new Error(problems.join('; '))
    }
    returned.push(volume)
    next.moved = next.moved.filter(key => key !== volume)
    await transport.save({ ...next, moved: [...next.moved] })
  }
  try {
    await transport.switchAddress(next.old)
  }
  catch (error) {
    // The replacement still has the address: give back every volume we moved
    // so the serving box keeps its data.
    const problems = [`Rollback failed switching address back to ${next.old.id}: ${message(error)}`]
    for (const key of [...returned].reverse()) {
      try { await transport.moveVolume(key, next.old, next.replacement!) }
      catch (backError) { problems.push(`moving volume ${key} back to ${next.replacement!.id}, which still serves, failed: ${message(backError)}`) }
    }
    await transport.save({ ...state, moved: [...state.moved] })
    if (problems.length === 1) problems.push(`${next.replacement!.id} keeps serving with its volumes`)
    throw new Error(problems.join('; '))
  }
  next.serving = 'old'
  next.phase = 'rolled-back'
  await transport.save({ ...next, moved: [...next.moved] })
  await transport.terminate(next.replacement!)
  return next
}

/**
 * Terminate the old box once the retain window has passed. Before then it
 * changes nothing and returns the state as it was, so it can run on a timer or
 * on every deploy.
 */
export async function finalizeReplaceDeploy(transport: ReplaceDeployTransport, state: ReplaceDeployState, options: { immediately?: boolean } = {}): Promise<ReplaceDeployState> {
  if (state.phase !== 'retaining') return state
  // `immediately`: a newer replace deploy supersedes this one's rollback.
  if (!options.immediately && state.retainUntil !== undefined && transport.now() < state.retainUntil) return state
  await transport.terminate(state.old)
  const done: ReplaceDeployState = { ...state, phase: 'done' }
  await transport.save({ ...done, moved: [...done.moved] })
  return done
}
