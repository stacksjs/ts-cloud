import { describe, expect, it } from 'bun:test'
import type { CloudConfig } from '../src/types'
import { sitesForEnvironment } from '../src/environment-sites'

const config: Pick<CloudConfig, 'sites' | 'environments'> = {
  sites: {
    api: {
      port: 3000,
      start: 'bun run server.ts',
      framework: 'stacks',
      preStart: ['bun install --frozen-lockfile', 'bun x buddy migrate --force'],
      scheduler: true,
      queues: [{ queue: 'default,releases' }],
      env: { APP_ENV: 'production', MAPS_REGION: 'us-east-1' },
    },
    docs: { root: 'dist' },
  },
  environments: {
    'production': { type: 'production' },
    'eu-replica': {
      type: 'production',
      region: 'eu-central-1',
      sites: { api: { preStart: ['bun install --frozen-lockfile'], scheduler: false, queues: [{ queue: 'eu-releases' }], env: { MAPS_REGION: 'eu-central-1' } } },
    },
  },
}

describe('sitesForEnvironment', () => {
  it('answers the configured sites for an environment that changes none, and for no environment', () => {
    expect(sitesForEnvironment(config, 'production')).toBe(config.sites!)
    expect(sitesForEnvironment(config)).toBe(config.sites!)
  })

  it('replaces the processes an environment names and merges its env over the site\'s', () => {
    const { api, docs } = sitesForEnvironment(config, 'eu-replica')
    expect(api).toMatchObject({
      port: 3000,
      start: 'bun run server.ts',
      preStart: ['bun install --frozen-lockfile'],
      scheduler: false,
      queues: [{ queue: 'eu-releases' }],
      env: { APP_ENV: 'production', MAPS_REGION: 'eu-central-1' },
    })
    expect(docs).toBe(config.sites!.docs)
    // The configured site is left as it was, for the next environment deployed.
    expect(config.sites!.api!.scheduler).toBe(true)
    expect(config.sites!.api!.env!.MAPS_REGION).toBe('us-east-1')
  })

  it('refuses an override for a site that is not configured', () => {
    const typo = { ...config, environments: { replica: { type: 'production' as const, sites: { apii: { scheduler: false } } } } }
    expect(() => sitesForEnvironment(typo, 'replica')).toThrow('environments.replica.sites names \'apii\', which is not a configured site (sites: api, docs)')
  })
})
