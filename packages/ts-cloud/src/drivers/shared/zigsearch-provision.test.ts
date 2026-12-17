import { describe, expect, test } from 'bun:test'
import {
  buildZigSearchEnv,
  buildZigSearchProvisionScript,
  planZigSearchCluster,
  resolveZigSearchBackupTarget,
  ZIG_SEARCH_DEFAULT_DATA_DIR,
} from './zigsearch-provision'

const key = 'zigsearch_test_administrator_key_0123456789abcdef'

describe('managedServices.zigSearch provisioning', () => {
  test('returns empty script when disabled or omitted', () => {
    expect(buildZigSearchProvisionScript(undefined)).toEqual([])
    expect(buildZigSearchProvisionScript(false)).toEqual([])
    expect(resolveZigSearchBackupTarget(undefined)).toBeNull()
  })

  test('validates key strength, version, bindAddress, port, dataDir, limits, and tlsDomain', () => {
    expect(() => buildZigSearchProvisionScript({ apiKey: 'short' })).toThrow(/32-256/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, version: 'latest' })).toThrow(/semver/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, bindAddress: 'not-an-ip' })).toThrow(/IP address/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, port: 80 })).toThrow(/1024/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, dataDir: '/etc/bad' })).toThrow(/absolute data path/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, memoryMax: 'huge' })).toThrow(/systemd size/)
    expect(() => buildZigSearchProvisionScript({ apiKey: key, tlsDomain: 'bad host!' })).toThrow(/hostname/)
  })

  test('generates hardened systemd unit, Pantry install, volume guard, and authenticated health check', () => {
    const script = buildZigSearchProvisionScript({
      version: '1.0.0',
      apiKey: key,
      bindAddress: '10.0.0.10',
      port: 8108,
      dataDir: '/mnt/data/zig-search',
      threads: 4,
      cacheMb: 256,
      memoryMax: '4G',
      tlsDomain: 'c-prod1.clusters.searchhq.org',
    }, { bindPrivate: true, volumeMounts: ['/mnt/data'] }).join('\n')

    expect(script).toContain('zig-search@1.0.0')
    expect(script).toContain('ZIG_SEARCH_ADMIN_KEY=')
    expect(script).toContain('EnvironmentFile=/etc/ts-cloud/zig-search.env')
    expect(script).toContain('mountpoint -q \'/mnt/data\'')
    expect(script).toContain('--host 10.0.0.10 --port 8108 --cache-mb 256 --timeout-ms 1000 --threads 4')
    expect(script).toContain('MemoryMax=4G')
    expect(script).toContain('/v1/collections')
    expect(script).toContain('c-prod1.clusters.searchhq.org')
  })

  test('builds env vars and backup target cleanly', () => {
    expect(buildZigSearchEnv({ apiKey: key, port: 8108 })).toEqual({
      ZIG_SEARCH_MODE: 'server',
      ZIG_SEARCH_HOST: '127.0.0.1',
      ZIG_SEARCH_PORT: '8108',
      ZIG_SEARCH_PROTOCOL: 'http',
      ZIG_SEARCH_API_KEY: key,
    })
    expect(resolveZigSearchBackupTarget({ apiKey: key })).toEqual({
      origin: 'http://127.0.0.1:8108',
      dataDir: ZIG_SEARCH_DEFAULT_DATA_DIR,
    })
  })
})

describe('dedicated zig-search cluster lifecycle plans', () => {
  test('plans create, resize, replace, and destroy with DNS, TLS, and replica steps', () => {
    const create = planZigSearchCluster('create', {
      clusterId: 'eu-prod-01',
      region: 'fsn1',
      size: 'm-4vcpu-8gb',
      replicas: 2,
      apiKey: key,
    })
    expect(create.hostname).toBe('eu-prod-01.clusters.searchhq.org')
    expect(create.serverType).toBe('cpx31')
    expect(create.threads).toBe(4)
    expect(create.replicas).toBe(2)
    expect(create.provisionScript.join('\n')).toContain('eu-prod-01.clusters.searchhq.org')

    const resize = planZigSearchCluster('resize', {
      clusterId: 'eu-prod-01',
      region: 'fsn1',
      size: 'l-8vcpu-16gb',
      apiKey: key,
    })
    expect(resize.serverType).toBe('cpx41')
    expect(resize.steps.some(s => s.includes('snapshot'))).toBe(true)

    const replace = planZigSearchCluster('replace', {
      clusterId: 'eu-prod-01',
      region: 'fsn1',
      size: 'm-4vcpu-8gb',
      apiKey: key,
    })
    expect(replace.steps.some(s => s.includes('Ship immutable segments'))).toBe(true)

    const destroy = planZigSearchCluster('destroy', {
      clusterId: 'eu-prod-01',
      region: 'fsn1',
      size: 'm-4vcpu-8gb',
      apiKey: key,
    })
    expect(destroy.provisionScript).toEqual([])
    expect(destroy.steps.some(s => s.includes('Remove DNS record'))).toBe(true)
  })
})
