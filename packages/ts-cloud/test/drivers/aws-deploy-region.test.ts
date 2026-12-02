/**
 * A driver built for one region deploying a config that lives in another must
 * act where the config's instances are. Every AWS client the deploy path builds
 * is recorded with the region it was built for, against a fake of the APIs.
 */

import type { CloudConfig } from '@ts-cloud/core'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AwsDriver } from '../../src/drivers/aws/driver'
import { deploySiteRelease } from '../../src/drivers/shared/compute-deploy'
import { getComputeDeployHistory, rollbackComputeSite } from '../../src/drivers/shared/compute-ops'

interface RegionalCall { service: string, method: string, region: string, args: any[] }

const DRIVER_REGION = 'us-east-1'
const CONFIG_REGION = 'eu-central-1'

const config: CloudConfig = {
  project: { name: 'App', slug: 'my-app', region: CONFIG_REGION },
  environments: { production: { type: 'production' } },
  sites: { web: { domain: 'my-app.example.com', port: 3000, root: '.output', start: 'bun run server.ts' } },
}

const directory = mkdtempSync(join(tmpdir(), 'ts-cloud-aws-region-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

function regionalAws(): { calls: RegionalCall[], driver: AwsDriver } {
  const calls: RegionalCall[] = []
  const handlers: Record<string, Record<string, (...args: any[]) => unknown>> = {
    cfn: { getStackOutputs: () => ({ deployBucketName: 'my-app-production-deploy', appInstanceId: 'i-app' }) },
    ec2: { describeInstances: () => ({ Reservations: [{ Instances: [{ InstanceId: 'i-app', PublicIpAddress: '203.0.113.1', State: { Name: 'running' } }] }] }) },
    ssm: {
      sendCommand: () => ({ CommandId: 'cmd-1' }),
      listCommandInvocations: () => [{ InstanceId: 'i-app', Status: 'Success', StandardOutputContent: '' }],
    },
  }
  const client = <T>(service: string) => (region: string): T => new Proxy({}, {
    get: (_target, method: string | symbol) => {
      if (typeof method !== 'string' || method === 'then') return undefined
      return async (...args: any[]) => {
        calls.push({ service, method, region, args })
        return handlers[service]?.[method]?.(...args) ?? {}
      }
    },
  }) as T
  const driver = new AwsDriver({
    region: DRIVER_REGION,
    ec2Client: client('ec2'),
    cfnClient: client('cfn'),
    ssmClient: client('ssm'),
    s3Client: client('s3'),
    cloudWatchClient: client('cloudwatch'),
    snsClient: client('sns'),
    cwd: directory,
    sleep: async () => {},
  })
  return { calls, driver }
}

describe('AWS deploy path region', () => {
  it('deploys a config in another region than the driver was built for entirely in the config region', async () => {
    const { calls, driver } = regionalAws()
    const tarball = join(directory, 'release.tar.gz')
    writeFileSync(tarball, 'fake tarball')

    const result = await deploySiteRelease(driver, {
      config,
      environment: 'production',
      siteName: 'web',
      site: config.sites!.web,
      slug: 'my-app',
      sha: 'abc123',
      runtime: 'bun',
      localTarballPath: tarball,
    })

    expect(result.success).toBe(true)
    const services = new Set(calls.map(call => `${call.service}.${call.method}`))
    // The whole path ran: outputs, targets, upload and the SSM command.
    for (const step of ['cfn.getStackOutputs', 'ec2.describeInstances', 's3.putObject', 'ssm.sendCommand', 'ssm.listCommandInvocations'])
      expect(services).toContain(step)
    expect(calls.filter(call => call.region !== CONFIG_REGION)).toEqual([])
  })

  it('runs SSM in the region a caller passes and falls back to the driver region', async () => {
    const { calls, driver } = regionalAws()
    await driver.runRemoteDeploy({ region: CONFIG_REGION, targets: [{ id: 'i-app' }], commands: ['true'] })
    await driver.runRemoteDeploy({ targets: [{ id: 'i-app' }], commands: ['true'] })
    expect(calls.filter(call => call.method === 'sendCommand').map(call => call.region)).toEqual([CONFIG_REGION, DRIVER_REGION])
  })

  it('keeps rollback and history in the config region too', async () => {
    const { calls, driver } = regionalAws()
    const ctx = { driver, slug: 'my-app', environment: 'production' as const, region: CONFIG_REGION }
    await getComputeDeployHistory(ctx, { siteName: 'web' })
    await rollbackComputeSite(ctx, { siteName: 'web' })
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.filter(call => call.region !== CONFIG_REGION)).toEqual([])
  })
})
