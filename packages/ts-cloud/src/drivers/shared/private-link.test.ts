import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import type { CloudConfig, CloudDriver, EnvironmentType, RunRemoteDeployOptions } from '@ts-cloud/core'
import { resolveEnvironmentLink } from '@ts-cloud/core'
import { awsComputeIngressRules } from '../aws/provision'
import { buildHetznerFirewallRules } from '../hetzner/firewall-rules'
import { ensurePrivateLink } from './compute-deploy'
import { buildLinkCheckScript, buildLinkInterfaceScript, buildLinkKeyScript, buildLinkServicesScript, parseLinkPublicKey } from './private-link'
import { buildUfwScript } from './ufw'

const KEY_A = 'kGv0YJ3cP1yPq1Oq9fH0xJ9mWb2m3o6Xf7Q0b8a1c2Q='
const KEY_B = 'mH2a8K0bW1yQq2Pq8fG1xK8nVc3n4p7Yg8R1c9b2d3E='

const config = {
  project: { name: 'Maps', slug: 'maps', region: 'us-east-1' },
  environments: {
    production: { type: 'production' },
    'eu-replica': { type: 'production', region: 'eu-central-1', link: { to: 'production', services: ['postgres', 'redis'] } },
  },
  infrastructure: { compute: { managedServices: { postgres: true, redis: true } } },
  sites: {},
} as unknown as CloudConfig

const link = resolveEnvironmentLink(config, 'eu-replica')!

function syntaxOk(lines: string[]): void {
  const check = spawnSync('bash', ['-n'], { input: lines.join('\n'), encoding: 'utf8' })
  expect(check.stderr).toBe('')
  expect(check.status).toBe(0)
}

describe('link scripts', () => {
  it('make a key once and print only its public half', () => {
    const script = buildLinkKeyScript()
    syntaxOk(script)
    expect(script.join('\n')).toContain('[ -s /etc/wireguard/tscloud-link.key ] || (umask 077 && wg genkey')
    expect(script.join('\n')).toContain('wg pubkey <')
    expect(parseLinkPublicKey(`noise\nTS_CLOUD_LINK_PUBKEY=${KEY_A}\n`)).toBe(KEY_A)
    expect(parseLinkPublicKey('TS_CLOUD_LINK_PUBKEY=not-a-key')).toBeNull()
    expect(parseLinkPublicKey(undefined)).toBeNull()
  })

  it('write the interface with the key file, never a key, and one file per peer', () => {
    const script = buildLinkInterfaceScript({ address: link.toAddress, listenPort: 51820, peer: { name: 'eu-replica', publicKey: KEY_A, address: link.fromAddress } })
    syntaxOk(script)
    const text = script.join('\n')
    expect(text).toContain('Address = 10.213.0.1/16')
    expect(text).toContain('ListenPort = 51820')
    expect(text).toContain('PostUp = wg set %i private-key /etc/wireguard/tscloud-link.key')
    expect(text).not.toContain('PrivateKey')
    expect(text).toContain('/etc/wireguard/tscloud-link.peers.d/eu-replica.conf')
    expect(text).toContain(`AllowedIPs = ${link.fromAddress}/32`)
    expect(text).not.toContain('Endpoint')
    // Restarted only when the configuration changed.
    expect(text).toContain('if ! cmp -s')
  })

  it('give the reaching side the endpoint and a keepalive', () => {
    const text = buildLinkInterfaceScript({ address: link.fromAddress, peer: { name: 'production', publicKey: KEY_B, address: link.toAddress, endpoint: '203.0.113.7:51820' } }).join('\n')
    expect(text).toContain('Endpoint = 203.0.113.7:51820')
    expect(text).toContain('PersistentKeepalive = 25')
    expect(text).not.toContain('ListenPort')
  })

  it('refuse a peer that would put anything else in the file', () => {
    expect(() => buildLinkInterfaceScript({ address: '10.213.0.1', peer: { name: 'eu', publicKey: 'x\nPrivateKey = y', address: '10.213.4.2' } })).toThrow(/public key/)
    expect(() => buildLinkInterfaceScript({ address: '10.213.0.1', peer: { name: '../etc', publicKey: KEY_A, address: '10.213.4.2' } })).toThrow(/environment name/)
    expect(() => buildLinkInterfaceScript({ address: '10.213.0.1', peer: { name: 'eu', publicKey: KEY_A, address: '10.213.4.2', endpoint: 'evil.example:1' } })).toThrow(/ip:port/)
  })

  it('open PostgreSQL and Redis on the tunnel to the reaching box only', () => {
    const script = buildLinkServicesScript({ link, database: { connection: 'postgres', name: 'maps' } as never })
    syntaxOk(script)
    const text = script.join('\n')
    expect(text).toContain(`host all all ${link.fromAddress}/32 scram-sha-256 # ts-cloud link: eu-replica`)
    expect(text).toContain('10.213.0.1')
    expect(text).toContain('CONFIG SET bind')
    expect(text).toContain('net.ipv4.ip_nonlocal_bind')
    expect(text).toContain('after its next restart')
    expect(text).not.toContain('pg_ctl restart')
    expect(text).not.toContain('systemctl restart postgres')
  })

  it('check each linked service through the tunnel and stop the deploy when one does not answer', () => {
    const script = buildLinkCheckScript({ link })
    syntaxOk(script)
    expect(script).toHaveLength(2)
    expect(script[0]).toContain('/dev/tcp/10.213.0.1/5432')
    expect(script[1]).toContain('/dev/tcp/10.213.0.1/6379')
    expect(script[1]).toContain('PING')
    expect(script.join('\n')).toContain('exit 1')
  })

  it('keep a deploy script running under set -e when the service answers', () => {
    for (const line of buildLinkCheckScript({ link: { ...link, toAddress: '127.0.0.1' }, databasePort: 1, redisPort: 1 }))
      expect(line).not.toContain('|')
  })

  it('accept Redis only when it answers PING', async () => {
    // A local stand-in for the far end: one that answers PONG, one in protected mode.
    const serve = (reply: string) => Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: s => { s.write(reply); s.end() } } })
    for (const [reply, ok] of [['+PONG\r\n', true], ['-DENIED Redis is running in protected mode\r\n', false]] as const) {
      const server = serve(reply)
      const script = buildLinkCheckScript({ link: { ...link, services: ['redis'], toAddress: '127.0.0.1' }, redisPort: server.port })[0]!.replace(/for i in 1 2 3 4 5 6/, 'for i in 6')
      const run = Bun.spawn(['bash', '-ec', script], { stdout: 'pipe', stderr: 'pipe' })
      const code = await run.exited
      server.stop(true)
      expect(code === 0).toBe(ok)
      if (!ok) expect(await new Response(run.stderr).text()).toContain('protected mode')
    }
  })
})

describe('the box reached opens the tunnel port', () => {
  it('in its AWS security group', () => {
    expect(awsComputeIngressRules(config, 'production')).toContainEqual({ port: 51820, protocol: 'udp', cidr: '0.0.0.0/0' })
    expect(awsComputeIngressRules(config, 'eu-replica').some(rule => rule.protocol === 'udp')).toBe(false)
  })

  it('in its Hetzner firewall', () => {
    const rules = buildHetznerFirewallRules({ sitePorts: [], udpPorts: [51820] })
    expect(rules).toContainEqual(expect.objectContaining({ protocol: 'udp', port: '51820' }))
  })

  it('in UFW', () => {
    expect(buildUfwScript({}, [51820])).toContain('ufw allow 51820/udp')
    expect(buildUfwScript({}).some(line => line.includes('/udp'))).toBe(false)
  })
})

describe('ensurePrivateLink', () => {
  const quiet = { step: () => {}, info: () => {}, warn: () => {}, error: () => {}, success: () => {} }

  function fakeDriver(opts: { boxes?: Record<string, number>, keys?: Record<string, string | null>, checkFails?: boolean } = {}) {
    const runs: Array<{ env: string, region?: string, commands: string[] }> = []
    const driver = {
      findComputeTargets: async ({ environment }: { environment: string }) =>
        Array.from({ length: opts.boxes?.[environment] ?? 1 }, (_, i) => ({ id: `${environment}-${i}`, publicIp: environment === 'production' ? '203.0.113.7' : '198.51.100.9' })),
      runRemoteDeploy: async (options: RunRemoteDeployOptions) => {
        const env = options.tags!.Environment!
        runs.push({ env, region: options.region, commands: options.commands })
        const text = options.commands.join('\n')
        if (text.includes('wg genkey')) {
          const key = opts.keys && env in opts.keys ? opts.keys[env] : env === 'production' ? KEY_B : KEY_A
          return { success: true, instanceCount: 1, perInstance: [{ instanceId: env, status: 'Success', output: key ? `TS_CLOUD_LINK_PUBKEY=${key}\n` : '' }] }
        }
        if (opts.checkFails && text.includes('/dev/tcp/'))
          return { success: false, instanceCount: 1, perInstance: [{ instanceId: env, status: 'Failed', output: '[ts-cloud] PostgreSQL on \'production\' does not answer through the link\n' }], error: 'exit 1' }
        return { success: true, instanceCount: 1, perInstance: [{ instanceId: env, status: 'Success', output: '' }] }
      },
    } as unknown as CloudDriver
    return { driver, runs }
  }

  it('does nothing for an environment without a link', async () => {
    const { driver, runs } = fakeDriver()
    expect(await ensurePrivateLink(driver, { config, environment: 'production' }, quiet)).toBe(true)
    expect(runs).toHaveLength(0)
  })

  it('swaps public keys, sets up the box reached, then checks from the reaching box, each in its own region', async () => {
    const { driver, runs } = fakeDriver()
    expect(await ensurePrivateLink(driver, { config, environment: 'eu-replica' as EnvironmentType }, quiet)).toBe(true)
    expect(runs.map(run => run.env)).toEqual(['eu-replica', 'production', 'production', 'eu-replica'])
    expect(runs.map(run => run.region)).toEqual(['eu-central-1', 'us-east-1', 'us-east-1', 'eu-central-1'])
    const reached = runs[2]!.commands.join('\n')
    expect(reached).toContain(`PublicKey = ${KEY_A}`)
    expect(reached).toContain('ListenPort = 51820')
    expect(reached).toContain('scram-sha-256')
    const reaching = runs[3]!.commands.join('\n')
    expect(reaching).toContain(`PublicKey = ${KEY_B}`)
    expect(reaching).toContain('Endpoint = 203.0.113.7:51820')
    expect(reaching).toContain('/dev/tcp/10.213.0.1/5432')
  })

  it('refuses when either side is not exactly one box', async () => {
    const { driver, runs } = fakeDriver({ boxes: { production: 2 } })
    expect(await ensurePrivateLink(driver, { config, environment: 'eu-replica' as EnvironmentType }, quiet)).toBe(false)
    expect(runs).toHaveLength(0)
  })

  it('stops when a box gives no public key', async () => {
    const { driver, runs } = fakeDriver({ keys: { production: null } })
    expect(await ensurePrivateLink(driver, { config, environment: 'eu-replica' as EnvironmentType }, quiet)).toBe(false)
    expect(runs).toHaveLength(2)
  })

  it('fails the deploy, with the box\'s own words, when a service does not answer through the tunnel', async () => {
    const { driver } = fakeDriver({ checkFails: true })
    const errors: string[] = []
    expect(await ensurePrivateLink(driver, { config, environment: 'eu-replica' as EnvironmentType }, { ...quiet, error: (m: string) => errors.push(m) })).toBe(false)
    expect(errors[0]).toContain('does not answer through the link')
  })
})
