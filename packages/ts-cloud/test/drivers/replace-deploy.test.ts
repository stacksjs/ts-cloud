/**
 * The replace deploy state machine against a recording transport: the order
 * of effects is the contract, for success, warm-up failure and rollback.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { ReplaceDeployState, ReplaceDeployTransport, ReplaceInstance, ResolvedReplaceStrategy } from '../../src/drivers/shared/replace-deploy'
import { describe, expect, it } from 'bun:test'
import { finalizeReplaceDeploy, planReplaceDeploy, resolveReplaceStrategy, rollbackReplaceDeploy, runReplaceDeploy } from '../../src/drivers/shared/replace-deploy'

const OLD: ReplaceInstance = { id: 'i-old', privateIp: '10.0.0.4' }
const NEW: ReplaceInstance = { id: 'i-new', privateIp: '10.0.0.5' }

function transport(failures: Partial<Record<keyof ReplaceDeployTransport, (call: number) => boolean>> = {}) {
  const effects: string[] = []
  const saved: ReplaceDeployState[] = []
  let clock = 1_000_000
  const counts: Record<string, number> = {}
  const step = async (name: keyof ReplaceDeployTransport, effect: string): Promise<void> => {
    counts[name] = (counts[name] ?? 0) + 1
    effects.push(effect)
    if (failures[name]?.(counts[name]!)) throw new Error(`${name} failed`)
  }
  const fake: ReplaceDeployTransport & { advance: (ms: number) => void } = {
    current: async () => OLD,
    launch: async () => { await step('launch', 'launch'); return NEW },
    restoreVolume: async (volume, target) => step('restoreVolume', `restore ${volume} -> ${target.id}`),
    deploy: async target => step('deploy', `deploy ${target.id}`),
    warmUp: async target => step('warmUp', `warm ${target.id}`),
    moveVolume: async (volume, from, to) => step('moveVolume', `move ${volume} ${from.id} -> ${to.id}`),
    switchAddress: async target => step('switchAddress', `address -> ${target.id}`),
    terminate: async target => step('terminate', `terminate ${target.id}`),
    save: async (state) => { saved.push(state) },
    now: () => clock,
    advance: (ms: number) => { clock += ms },
  }
  return { fake, effects, saved }
}

const strategy = (overrides: Partial<ResolvedReplaceStrategy> = {}): ResolvedReplaceStrategy => ({
  timeoutSeconds: 600,
  retainOldForMinutes: 60,
  warmUp: { healthCheck: { path: '/health' } },
  volumes: [{ key: 'index', mode: 'from-snapshot' }, { key: 'uploads', mode: 'move' }],
  ...overrides,
})

describe('a successful replace deploy', () => {
  it('warms the replacement before it takes the address, then retains the old box', async () => {
    const { fake, effects, saved } = transport()
    const state = await runReplaceDeploy(fake, strategy())
    expect(effects).toEqual([
      'launch',
      'restore index -> i-new',
      'deploy i-new',
      'warm i-new',
      'move uploads i-old -> i-new',
      'warm i-new',
      'address -> i-new',
    ])
    expect(state).toMatchObject({ phase: 'retaining', serving: 'replacement', old: OLD, replacement: NEW, moved: ['uploads'], retainUntil: 1_000_000 + 60 * 60_000 })
    expect(saved.map(record => record.phase)).toEqual(['launching', 'launching', 'warming', 'moving-volumes', 'moving-volumes', 'retaining'])
  })

  it('terminates the old box only after the retain window', async () => {
    const { fake, effects } = transport()
    const retaining = await runReplaceDeploy(fake, strategy())
    expect(await finalizeReplaceDeploy(fake, retaining)).toBe(retaining)
    expect(effects).not.toContain('terminate i-old')
    fake.advance(60 * 60_000)
    expect((await finalizeReplaceDeploy(fake, retaining)).phase).toBe('done')
    expect(effects.at(-1)).toBe('terminate i-old')
  })

  it('terminates the old box at once with no retain window', async () => {
    const { fake, effects } = transport()
    expect((await runReplaceDeploy(fake, strategy({ retainOldForMinutes: 0 }))).phase).toBe('done')
    expect(effects.slice(-2)).toEqual(['address -> i-new', 'terminate i-old'])
  })
})

describe('a failing replace deploy', () => {
  it('removes the replacement and leaves the old box serving when warm-up fails', async () => {
    const { fake, effects } = transport({ warmUp: () => true })
    const state = await runReplaceDeploy(fake, strategy())
    expect(state).toMatchObject({ phase: 'aborted', serving: 'old', error: 'warmUp failed' })
    expect(effects).toEqual(['launch', 'restore index -> i-new', 'deploy i-new', 'warm i-new', 'terminate i-new'])
    expect(effects.some(effect => effect.startsWith('address'))).toBe(false)
  })

  it('moves volumes back before removing a replacement that fails its check on the moved data', async () => {
    const { fake, effects } = transport({ warmUp: call => call === 2 })
    const state = await runReplaceDeploy(fake, strategy())
    expect(state.phase).toBe('aborted')
    expect(effects.slice(-3)).toEqual(['warm i-new', 'move uploads i-new -> i-old', 'terminate i-new'])
    expect(state.moved).toEqual([])
  })

  it('points the address back when the switch itself fails', async () => {
    const { fake, effects } = transport({ switchAddress: call => call === 1 })
    const state = await runReplaceDeploy(fake, strategy())
    expect(state).toMatchObject({ phase: 'aborted', serving: 'old' })
    expect(effects.slice(-4)).toEqual(['address -> i-new', 'address -> i-old', 'move uploads i-new -> i-old', 'terminate i-new'])
  })

  it('reports a cleanup failure instead of hiding it', async () => {
    const { fake } = transport({ deploy: () => true, terminate: () => true })
    const state = await runReplaceDeploy(fake, strategy())
    expect(state.error).toBe('deploy failed; terminating replacement i-new failed: terminate failed')
  })

  it('a launch failure leaves nothing to remove', async () => {
    const { fake, effects } = transport({ launch: () => true })
    expect((await runReplaceDeploy(fake, strategy())).phase).toBe('aborted')
    expect(effects).toEqual(['launch'])
  })
})

describe('rollback', () => {
  it('within the retain window, restores the old box by address switch alone and removes the replacement', async () => {
    const { fake, effects } = transport()
    const retaining = await runReplaceDeploy(fake, strategy())
    const before = effects.length
    const state = await rollbackReplaceDeploy(fake, retaining)
    expect(effects.slice(before)).toEqual(['move uploads i-new -> i-old', 'address -> i-old', 'terminate i-new'])
    expect(effects.slice(before)).not.toContain('deploy i-old')
    expect(state).toMatchObject({ phase: 'rolled-back', serving: 'old', moved: [] })
  })

  it('is refused once the old box is gone', async () => {
    const { fake } = transport()
    const retaining = await runReplaceDeploy(fake, strategy())
    fake.advance(60 * 60_000)
    const done = await finalizeReplaceDeploy(fake, retaining)
    await expect(rollbackReplaceDeploy(fake, done)).rejects.toThrow('the old box is already terminated')
  })
})

describe('strategy resolution and plan', () => {
  const config = (deployStrategy: unknown, volumes: Record<string, unknown> = {}): CloudConfig => ({
    project: { name: 'Acme', slug: 'acme', region: 'us-east-1' },
    environments: { production: { type: 'production' } },
    infrastructure: { compute: { deployStrategy, volumes } },
  } as CloudConfig)

  it('is null for an in-place deploy and fills defaults for replace', () => {
    expect(resolveReplaceStrategy(config(undefined))).toBeNull()
    expect(resolveReplaceStrategy(config('in-place'))).toBeNull()
    expect(resolveReplaceStrategy(config({ type: 'replace', warmUp: { command: 'bun run warm' } }, { data: { size: 10, mountPath: '/data' } }))).toEqual({
      timeoutSeconds: 1800,
      retainOldForMinutes: 60,
      warmUp: { command: 'bun run warm' },
      volumes: [{ key: 'data', mode: 'move' }],
    })
  })

  it('refuses a replace with no readiness proof, unknown volumes and snapshot restores without snapshots', () => {
    expect(() => resolveReplaceStrategy(config({ type: 'replace' }))).toThrow('needs warmUp.command or warmUp.healthCheck')
    expect(() => resolveReplaceStrategy(config({ type: 'replace', warmUp: { command: 'true' }, volumes: { nope: 'move' } }))).toThrow('names no declared compute volume')
    expect(() => resolveReplaceStrategy(config({ type: 'replace', warmUp: { command: 'true' }, volumes: { data: 'from-snapshot' } }, { data: { size: 10, mountPath: '/data' } }))).toThrow('declares no snapshots')
    expect(() => resolveReplaceStrategy(config({ type: 'replace', warmUp: { healthCheck: { path: 'health' } } }))).toThrow('must start with /')
    expect(() => resolveReplaceStrategy(config({ type: 'replace', warmUp: { command: 'true' }, timeoutSeconds: 5 }))).toThrow('timeoutSeconds')
  })

  it('describes every step for a dry run', () => {
    expect(planReplaceDeploy(strategy(), OLD)).toEqual([
      'launch and provision a replacement for i-old, without the public address',
      'create volume index from its latest snapshot and attach it to the replacement',
      'deploy the release onto the replacement',
      'warm up the replacement (health check /health), up to 600s; on failure remove it and keep i-old serving',
      'move volume uploads from i-old to the replacement',
      'switch the public address to the replacement',
      'keep i-old for 60 min for rollback, then terminate it',
    ])
  })
})
