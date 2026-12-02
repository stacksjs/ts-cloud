import type { CloudConfig, CloudDriver } from '@ts-cloud/core'
import type { ReplaceCapableDriver } from '../../src/deploy/replace-compute'
import type { ReplaceDeployState, ReplaceDeployTransport } from '../../src/drivers/shared/replace-deploy'
import { describe, expect, it } from 'bun:test'
import { planComputeReplaceDeploy, replaceDriverFor, rollbackComputeReplace, runComputeReplaceDeploy } from '../../src/deploy/replace-compute'
import { withComputeTargets } from '../../src/drivers/shared/pinned-driver'

const config = (deployStrategy: unknown = { type: 'replace', warmUp: { healthCheck: { path: '/health' } }, retainOldForMinutes: 10 }): CloudConfig => ({
  project: { name: 'Acme', slug: 'acme', region: 'us-east-1' },
  environments: { production: { type: 'production' } },
  infrastructure: { compute: { deployStrategy } },
} as CloudConfig)

function fakeDriver(previous?: ReplaceDeployState) {
  const effects: string[] = []
  let saved = previous
  let clock = 1_000_000
  const driver = {
    name: 'aws',
    usesCloudFormation: false,
    findComputeTargets: async () => [{ id: 'i-current' }],
    getComputeOutputs: async () => ({}),
    uploadRelease: async () => ({ artifactRef: '' }),
    runRemoteDeploy: async () => ({ success: true, instanceCount: 0, perInstance: [] }),
    readReplaceState: async () => saved,
    replaceDeployTransport: ({ deploy }: { deploy: (target: { id: string }) => Promise<void> }) => ({
      current: async () => ({ id: 'i-old' }),
      launch: async () => { effects.push('launch'); return { id: 'i-new' } },
      restoreVolume: async () => {},
      deploy: async (target) => { effects.push(`deploy ${target.id}`); await deploy({ id: target.id }) },
      warmUp: async () => { effects.push('warm') },
      moveVolume: async () => {},
      switchAddress: async (target) => { effects.push(`address ${target.id}`) },
      terminate: async (target) => { effects.push(`terminate ${target.id}`) },
      save: async (state) => { saved = state },
      now: () => clock,
    } satisfies ReplaceDeployTransport),
  } as unknown as ReplaceCapableDriver
  return { driver, effects, saved: () => saved, advance: (ms: number) => { clock += ms } }
}

describe('replace deploy orchestration', () => {
  it('needs a driver that can replace, and is off for in-place configs', () => {
    const plain = { name: 'hetzner' } as unknown as CloudDriver
    expect(replaceDriverFor(plain, config('in-place'))).toBeNull()
    expect(() => replaceDriverFor(plain, config())).toThrow("'replace' is not available on hetzner yet")
    expect(replaceDriverFor(fakeDriver().driver, config())).not.toBeNull()
  })

  it('ships the release through a driver pinned to the replacement, then switches', async () => {
    const f = fakeDriver()
    const seen: string[][] = []
    const state = await runComputeReplaceDeploy({
      driver: f.driver,
      config: config(),
      environment: 'production',
      deploy: async (pinned) => {
        seen.push((await pinned.findComputeTargets({ slug: 'acme', environment: 'production', role: 'app' })).map(t => t.id))
        seen.push((await pinned.findComputeTargets({ slug: 'acme', environment: 'production', role: 'lb' })).map(t => t.id))
        return true
      },
    })
    expect(state.phase).toBe('retaining')
    expect(seen).toEqual([['i-new'], ['i-current']])
    expect(f.effects).toEqual(['launch', 'deploy i-new', 'warm', 'address i-new'])
  })

  it('a failed release deploy aborts and removes the replacement', async () => {
    const f = fakeDriver()
    const state = await runComputeReplaceDeploy({ driver: f.driver, config: config(), environment: 'production', deploy: async () => false })
    expect(state).toMatchObject({ phase: 'aborted', error: 'The release deploy to the replacement i-new failed' })
    expect(f.effects.at(-1)).toBe('terminate i-new')
  })

  it('ends a previous retain window before replacing again', async () => {
    const previous: ReplaceDeployState = { phase: 'retaining', old: { id: 'i-older' }, replacement: { id: 'i-old' }, serving: 'replacement', retainUntil: 9_999_999_999, moved: [] }
    const f = fakeDriver(previous)
    const lines: string[] = []
    await runComputeReplaceDeploy({ driver: f.driver, config: config(), environment: 'production', deploy: async () => true, log: line => lines.push(line) })
    expect(f.effects[0]).toBe('terminate i-older')
    expect(lines).toEqual(['ending the previous replace deploy\'s retain window: terminating i-older'])
  })

  it('plans for a dry run, and rolls back by address only within the window', async () => {
    const f = fakeDriver()
    expect((await planComputeReplaceDeploy(f.driver, config(), 'production'))[0]).toBe('launch and provision a replacement for i-old, without the public address')
    expect(await rollbackComputeReplace(f.driver, config(), 'production')).toBeNull()

    await runComputeReplaceDeploy({ driver: f.driver, config: config(), environment: 'production', deploy: async () => true })
    const dry = await rollbackComputeReplace(f.driver, config(), 'production', { dryRun: true })
    expect(dry?.plan).toBe('switch the address back to i-old, then terminate i-new')
    expect(f.effects).not.toContain('address i-old')
    const done = await rollbackComputeReplace(f.driver, config(), 'production')
    expect(done?.state.phase).toBe('rolled-back')
    expect(f.effects.slice(-2)).toEqual(['address i-old', 'terminate i-new'])
  })

  it('pins only the app role and passes everything else through', async () => {
    let called = ''
    const driver = { name: 'aws', findComputeTargets: async (o: { role?: string }) => { called = o.role ?? ''; return [{ id: 'i-lb' }] }, extra: function (this: any) { return this.name } } as any
    const pinned = withComputeTargets(driver, [{ id: 'i-pinned' }])
    expect(await pinned.findComputeTargets({ slug: 'a', environment: 'production' })).toEqual([{ id: 'i-pinned' }])
    expect(await pinned.findComputeTargets({ slug: 'a', environment: 'production', role: 'lb' })).toEqual([{ id: 'i-lb' }])
    expect(called).toBe('lb')
    expect(pinned.extra()).toBe('aws')
  })
})
