import { describe, expect, it } from 'bun:test'
import type { CloudConfig } from '../src/types'
import { environmentRegion, environmentsLinkingTo, linkAddresses, linkListenPorts, linkServicesEnv, resolveEnvironmentLink } from '../src/environment-link'

type Config = Pick<CloudConfig, 'environments' | 'project'>

const config = (environments: Config['environments']): Config => ({
  project: { name: 'Maps', slug: 'maps', region: 'us-east-1' },
  environments,
})

const replica: Config = config({
  production: { type: 'production' },
  'eu-replica': { type: 'production', region: 'eu-central-1', link: { to: 'production', services: ['postgres', 'redis'] } },
})

describe('resolveEnvironmentLink', () => {
  it('resolves the link an environment declares, with its port and addresses', () => {
    const link = resolveEnvironmentLink(replica, 'eu-replica')!
    expect(link).toMatchObject({ from: 'eu-replica', to: 'production', services: ['postgres', 'redis'], port: 51820, toAddress: '10.213.0.1' })
    expect(link.fromAddress).toMatch(/^10\.213\.(\d{1,3})\.2$/)
  })

  it('is null for an environment with no link', () => {
    expect(resolveEnvironmentLink(replica, 'production')).toBeNull()
    expect(resolveEnvironmentLink(replica, undefined)).toBeNull()
  })

  it('refuses a link to an environment the config does not have', () => {
    expect(() => resolveEnvironmentLink(config({ a: { type: 'production', link: { to: 'b', services: ['redis'] } } }), 'a')).toThrow(/not an environment of this config/)
  })

  it('refuses a link to itself', () => {
    expect(() => resolveEnvironmentLink(config({ a: { type: 'production', link: { to: 'a', services: ['redis'] } } }), 'a')).toThrow(/the environment itself/)
  })

  it('refuses a link that leads onward, from either end', () => {
    const chain = config({
      a: { type: 'production' },
      b: { type: 'production', link: { to: 'a', services: ['redis'] } },
      c: { type: 'production', link: { to: 'b', services: ['redis'] } },
    })
    expect(() => resolveEnvironmentLink(chain, 'c')).toThrow(/links onward/)
    expect(() => resolveEnvironmentLink(chain, 'b')).toThrow(/is reached by 'c'/)
  })

  it('refuses a link with nothing, or something unknown, to reach', () => {
    expect(() => resolveEnvironmentLink(config({ a: { type: 'production' }, b: { type: 'production', link: { to: 'a', services: [] } } }), 'b')).toThrow(/names nothing/)
    expect(() => resolveEnvironmentLink(config({ a: { type: 'production' }, b: { type: 'production', link: { to: 'a', services: ['mysql' as 'redis'] } } }), 'b')).toThrow(/'mysql' cannot be linked/)
  })

  it('refuses a port that is not one', () => {
    expect(() => resolveEnvironmentLink(config({ a: { type: 'production' }, b: { type: 'production', link: { to: 'a', services: ['redis'], port: 70000 } } }), 'b')).toThrow(/not a port/)
  })
})

describe('linkAddresses', () => {
  it('gives each linking environment its own address, the same on every call', () => {
    const names = ['eu-replica', 'ap-replica', 'staging-eu', 'us-west']
    const addresses = names.map(name => linkAddresses(name).fromAddress)
    expect(new Set(addresses).size).toBe(names.length)
    expect(linkAddresses('eu-replica')).toEqual(linkAddresses('eu-replica'))
    for (const name of names) expect(linkAddresses(name).toAddress).toBe('10.213.0.1')
  })
})

describe('the box reached', () => {
  it('knows every environment that links to it and the ports to open', () => {
    const two = config({
      production: { type: 'production' },
      'eu-replica': { type: 'production', link: { to: 'production', services: ['postgres'] } },
      'ap-replica': { type: 'production', link: { to: 'production', services: ['redis'], port: 51821 } },
    })
    expect(environmentsLinkingTo(two, 'production').map(l => l.from).sort()).toEqual(['ap-replica', 'eu-replica'])
    expect(linkListenPorts(two, 'production').sort()).toEqual([51820, 51821])
    expect(linkListenPorts(two, 'eu-replica')).toEqual([])
    expect(linkListenPorts(two, undefined)).toEqual([])
  })
})

describe('linkServicesEnv', () => {
  it('points only the linked services at the box reached', () => {
    const link = resolveEnvironmentLink(replica, 'eu-replica')!
    expect(linkServicesEnv(link)).toEqual({ DB_HOST: '10.213.0.1', REDIS_HOST: '10.213.0.1' })
    expect(linkServicesEnv({ ...link, services: ['redis'] })).toEqual({ REDIS_HOST: '10.213.0.1' })
  })
})

describe('environmentRegion', () => {
  it('is the environment\'s own region, else the project\'s', () => {
    expect(environmentRegion(replica, 'eu-replica')).toBe('eu-central-1')
    expect(environmentRegion(replica, 'production')).toBe('us-east-1')
  })
})
