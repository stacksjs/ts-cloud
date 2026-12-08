import { describe, expect, it } from 'bun:test'
import {
  ephemeralHostnames,
  ephemeralServerName,
  ephemeralSubdomainPrefix,
  matchingEphemeralServerNames,
  normalizeEphemeralEnv,
  renderBuddyEphemeralEnvCommand,
} from '../src/deploy/ephemeral-env'

describe('ephemeral environment lifecycle helpers', () => {
  it('normalizes stage/staging/dev/development aliases cleanly', () => {
    expect(normalizeEphemeralEnv('stage')).toBe('staging')
    expect(normalizeEphemeralEnv('STAGING')).toBe('staging')
    expect(normalizeEphemeralEnv('stg')).toBe('staging')
    expect(normalizeEphemeralEnv('dev')).toBe('development')
    expect(normalizeEphemeralEnv('development')).toBe('development')
    expect(normalizeEphemeralEnv('pr-42')).toBe('pr-42')
  })

  it('refuses protected production environment names', () => {
    for (const forbidden of ['prod', 'production', 'PRODUCTION', 'live', 'main', 'master']) {
      expect(() => normalizeEphemeralEnv(forbidden)).toThrow(/protected production/i)
    }
  })

  it('derives server names, legacy matchers, and DNS hostnames', () => {
    expect(ephemeralSubdomainPrefix('staging')).toBe('staging')
    expect(ephemeralSubdomainPrefix('development')).toBe('dev')
    expect(ephemeralServerName('hq-support', 'stage')).toBe('hq-support-staging-app')
    expect(ephemeralServerName('hq-support', 'dev')).toBe('hq-support-development-app')
    expect(matchingEphemeralServerNames('hq-support', 'staging')).toContain('hq-support-staging-staging-app')
    expect(ephemeralHostnames('hq.support', 'stage')).toEqual([
      'staging.hq.support',
      'api.staging.hq.support',
      'www.staging.hq.support',
      'cdn.staging.hq.support',
      'help.staging.hq.support',
    ])
    expect(ephemeralHostnames('hq.support', 'dev')).toEqual([
      'dev.hq.support',
      'api.dev.hq.support',
      'www.dev.hq.support',
      'cdn.dev.hq.support',
      'help.dev.hq.support',
    ])
  })

  it('renders a valid Stacks Buddy command supporting env:up, env:down, and env:list', () => {
    const code = renderBuddyEphemeralEnvCommand({
      appSlug: 'hq-support',
      baseDomain: 'hq.support',
      serverType: 'cx23',
      location: 'nbg1',
    })
    expect(code).toContain("defineCommand((cli) =>")
    expect(code).toContain("env:up <environment>")
    expect(code).toContain("env:down <environment>")
    expect(code).toContain("env:list")
    expect(code).toContain("const APP_SLUG = \"hq-support\"")
    expect(code).toContain("const BASE_DOMAIN = \"hq.support\"")
    expect(code).toContain("Refusing to touch protected production environment")
  })
})
