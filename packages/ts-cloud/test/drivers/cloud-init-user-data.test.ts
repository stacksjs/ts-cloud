import { describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { CLOUD_INIT_USER_DATA_LIMIT, wrapCloudInitUserData } from '../../src/drivers/hetzner/cloud-init'
import { EC2_USER_DATA_LIMIT, packCloudInitUserData, UserDataTooLargeError } from '../../src/drivers/shared/cloud-init-user-data'
import { awsBootstrapObjectKey, buildAwsBootstrapFetchStub, packAwsUserData } from '../../src/drivers/aws/provision'

/** A shell script of roughly `bytes` that compresses well, like a real bootstrap. */
function script(bytes: number): string {
  const lines = ['#!/bin/bash', 'set -euo pipefail']
  for (let i = 0; Buffer.byteLength(lines.join('\n')) < bytes; i++) lines.push(`install -d -m 0755 /etc/ts-cloud/service-${i % 40} && systemctl enable --now ts-cloud-${i % 40}.service`)
  return lines.join('\n')
}

/** Incompressible noise, for the over-the-limit case. */
function noise(bytes: number): string {
  return `#!/bin/bash\n: ${randomBytes(bytes).toString('base64')}`
}

describe('packCloudInitUserData', () => {
  it('sends a script that fits as plain cloud-config, for both providers', () => {
    expect(packAwsUserData('#!/bin/bash\necho hi')).toContain('#cloud-config')
    expect(wrapCloudInitUserData('#!/bin/bash\necho hi')).not.toContain('encoding:')
  })

  it('gzips the whole document on EC2 when only that fits, and cloud-init gets the same script back', () => {
    const bootstrap = script(40_000)
    const packed = packAwsUserData(bootstrap)
    expect(Buffer.isBuffer(packed)).toBe(true)
    expect((packed as Buffer).length).toBeLessThanOrEqual(EC2_USER_DATA_LIMIT)
    const document = gunzipSync(packed as Buffer).toString()
    expect(document.startsWith('#cloud-config')).toBe(true)
    expect(document).toContain('      install -d -m 0755 /etc/ts-cloud/service-0')
  })

  it('keeps Hetzner text-only, with gz+b64 content inside the YAML', () => {
    const wrapped = wrapCloudInitUserData(script(40_000))
    expect(wrapped).toContain('encoding: gz+b64')
    expect(Buffer.byteLength(wrapped)).toBeLessThanOrEqual(CLOUD_INIT_USER_DATA_LIMIT)
  })

  it('fails with the script size, the compressed size and the limit when even compression does not fit', () => {
    const big = noise(20_000)
    let caught: unknown
    try {
      packAwsUserData(big)
    }
    catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(UserDataTooLargeError)
    const error = caught as UserDataTooLargeError
    expect(error.limit).toBe(16_384)
    expect(error.compressedBytes).toBeGreaterThan(16_384)
    expect(error.message).toMatch(/The first-boot script is \d+ bytes, \d+ compressed, and EC2 accepts user data of at most 16384/)
    expect(() => packCloudInitUserData(noise(40_000), { limit: CLOUD_INIT_USER_DATA_LIMIT, encoding: 'text', accepts: 'a server can be created with' })).toThrow(/can be created with at most 32768/)
  })
})

describe('over-limit bootstrap on EC2', () => {
  it('fetches the bootstrap from the staging bucket and checks its digest before running it', () => {
    const key = awsBootstrapObjectKey('#!/bin/bash\necho hi')
    expect(key).toMatch(/^bootstrap\/[0-9a-f]{64}\.sh$/)
    const stub = buildAwsBootstrapFetchStub('acme-production-deploy', key, 'us-east-1')
    expect(stub).toContain(`aws s3 cp "s3://acme-production-deploy/${key}" /var/lib/cloud/ts-cloud-bootstrap.sh --region us-east-1`)
    expect(stub).toContain(`echo "${key.slice(10, 74)}  /var/lib/cloud/ts-cloud-bootstrap.sh" | sha256sum --check --status`)
    expect(Buffer.byteLength(stub)).toBeLessThan(1024)
  })
})
