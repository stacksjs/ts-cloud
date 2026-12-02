import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import {
  awsComputeIngressRules,
  buildAwsUserData,
  encodeUserData,
  resolveAwsImageId,
  ubuntuImageParameter,
} from '../../src/drivers/aws/provision'

const phpConfig: CloudConfig = {
  project: { name: 'Acme', slug: 'acme', region: 'us-east-1' },
  environments: { production: { type: 'production' } },
  infrastructure: {
    compute: {
      runtime: 'php',
      webServer: 'nginx',
      php: { versions: ['8.3'], default: '8.3' },
      managedServices: { mysql: true },
    },
  },
  sites: {
    main: { root: '.', type: 'laravel', domain: 'acme.com', repository: { url: 'git@github.com:acme/app.git' } },
    ws: { root: '.', deploy: 'server', start: 'bun run ws.ts', port: 6001 },
  },
}

describe('awsComputeIngressRules', () => {
  it('opens HTTP/HTTPS plus app ports, and keeps SSH closed by default', () => {
    const rules = awsComputeIngressRules(phpConfig)
    const ports = rules.map((r) => r.port).sort((a, b) => a - b)
    expect(ports).not.toContain(22)
    expect(ports).toContain(80)
    expect(ports).toContain(443)
    expect(ports).toContain(6001)
  })
})

describe('buildAwsUserData', () => {
  it('uses the same Ubuntu apt bootstrap as Hetzner (nginx + php-fpm)', () => {
    const ud = buildAwsUserData(phpConfig)
    expect(ud).toContain('#!/bin/bash')
    expect(ud).toContain('pantry install')
    expect(ud).toContain('php.net@8.3')
    expect(ud).toContain('mysql.com')
  })

  it('checks every managed service has a build for the box architecture before installing anything', () => {
    const ud = buildAwsUserData({ ...phpConfig, infrastructure: { compute: { ...phpConfig.infrastructure!.compute, managedServices: { postgres: true, redis: true, typesense: { apiKey: 'k'.repeat(40) } } } } })
    const preflight = ud.indexOf('Pantry publishes no')
    expect(preflight).toBeGreaterThan(-1)
    expect(preflight).toBeLessThan(ud.indexOf('pantry install'))
    expect(ud).toContain("'postgresql.org@18.7' 'redis.io@8.12.0' 'typesense.org@30.2'")
  })

  it('skips installs for a baked golden image', () => {
    const baked: CloudConfig = {
      ...phpConfig,
      infrastructure: { compute: { ...phpConfig.infrastructure!.compute, image: 'ami-123', bakedImage: true } },
    }
    const ud = buildAwsUserData(baked)
    expect(ud).not.toContain('php.net@8.3')
    expect(ud).toContain('mkdir -p /var/www')
  })

  it('honors the provider-neutral swap setting', () => {
    const configured: CloudConfig = {
      ...phpConfig,
      infrastructure: { compute: { ...phpConfig.infrastructure!.compute, swapGb: 4 } },
    }
    expect(buildAwsUserData(configured)).toContain('swap_target=4294967296')

    const disabled: CloudConfig = {
      ...phpConfig,
      infrastructure: { compute: { ...phpConfig.infrastructure!.compute, swapGb: 0 } },
    }
    expect(buildAwsUserData(disabled)).not.toContain('swap_target=')
  })

  it('carries declared app updaters into the boot script', () => {
    // The driver path (RunInstances / Hetzner cloud-init) must render the same
    // updater units as the CloudFormation path, or a box gets auto-updates
    // depending on how it happened to be created.
    const configured: CloudConfig = {
      ...phpConfig,
      infrastructure: {
        compute: {
          ...phpConfig.infrastructure!.compute,
          appUpdates: [{ service: 'mail', binary: '/opt/mail/mail-server' }],
        },
      },
    }
    const ud = buildAwsUserData(configured)
    expect(ud).toContain('/etc/systemd/system/mail-upgrade.timer')
    expect(ud).toContain('systemctl enable --now mail-upgrade.timer')
    expect(ud).toContain('/opt/mail/mail-server upgrade --path /opt/mail/mail-server --service mail')

    expect(buildAwsUserData(phpConfig)).not.toContain('-upgrade.timer')
  })

  it('applies the shared rpx resource limits on AWS too', () => {
    const configured: CloudConfig = {
      ...phpConfig,
      infrastructure: {
        compute: {
          ...phpConfig.infrastructure!.compute,
          proxy: { engine: 'rpx', memoryHigh: '640M', memoryMax: '896M' },
        },
      },
    }
    const ud = buildAwsUserData(configured)
    expect(ud).toContain('rpx-gateway.service')
    expect(ud).toContain('MemoryHigh=640M')
    expect(ud).toContain('MemoryMax=896M')
  })
})

describe('resolveAwsImageId', () => {
  it('returns the explicit golden AMI, else null (resolve Ubuntu via SSM)', () => {
    expect(resolveAwsImageId({ ...phpConfig, infrastructure: { compute: { image: 'ami-xyz' } } })).toBe('ami-xyz')
    expect(resolveAwsImageId(phpConfig)).toBeNull()
    expect(ubuntuImageParameter('t3.small')).toContain('ubuntu/server/24.04')
  })
})

describe('encodeUserData', () => {
  it('base64-encodes for the RunInstances API', () => {
    expect(encodeUserData('hello')).toBe(Buffer.from('hello').toString('base64'))
  })
})

describe('readPinnedInstanceId', () => {
  it('reads a pinned instanceId from storage/cloud/state/<stack>.json and rejects junk', async () => {
    const { readPinnedInstanceId } = await import('../../src/drivers/aws/driver')
    const { mkdir, rm, writeFile } = await import('node:fs/promises')
    const dir = `${process.cwd()}/.tmp-aws-pin-${Date.now()}`
    const cwd = process.cwd()
    await mkdir(`${dir}/storage/cloud/state`, { recursive: true })
    try {
      process.chdir(dir)
      expect(readPinnedInstanceId('acme-production')).toBeNull()
      await writeFile(
        'storage/cloud/state/acme-production.json',
        JSON.stringify({ provider: 'aws', instanceId: 'i-0abc123' }),
      )
      expect(readPinnedInstanceId('acme-production')).toBe('i-0abc123')
      await writeFile('storage/cloud/state/acme-production.json', JSON.stringify({ instanceId: 42 }))
      expect(readPinnedInstanceId('acme-production')).toBeNull()
      await writeFile('storage/cloud/state/acme-production.json', 'not json')
      expect(readPinnedInstanceId('acme-production')).toBeNull()
    } finally {
      process.chdir(cwd)
      await rm(dir, { recursive: true, force: true })
    }
  })
})
