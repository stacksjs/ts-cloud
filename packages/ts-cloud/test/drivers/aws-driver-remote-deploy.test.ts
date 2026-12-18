/**
 * AwsDriver.runRemoteDeploy must SendCommand in the region the caller (and
 * therefore the cloud config) names — not the region the driver was built
 * with. Through the factory those agree, but a driver constructed directly
 * for one region and asked to deploy a config in another would otherwise
 * target the wrong SSM endpoint.
 */

import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { AwsDriver } from '../../src/drivers/aws/driver'
import { fakeAws } from './aws-fake'

function config(region: string): CloudConfig {
  return {
    project: { name: 'My App', slug: 'my-app', region },
    environments: { production: { type: 'production' } },
    cloud: { provider: 'aws' },
    infrastructure: { compute: { size: 'small' } },
  }
}

describe('AwsDriver.runRemoteDeploy', () => {
  it('acts in the region the config names, not the one the driver was built with', async () => {
    const aws = fakeAws({
      ssm: {
        sendCommand: () => ({ CommandId: 'cmd-eu' }),
        listCommandInvocations: () => [{ InstanceId: 'i-eu', Status: 'Success', StandardOutputContent: 'ok' }],
      },
    })
    // Built for us-east-1; the config (and therefore the deploy) is eu-central-1.
    const driver = new AwsDriver({
      region: 'us-east-1',
      ssmClient: aws.client('ssm'),
      sleep: async () => {},
    })
    const cfg = config('eu-central-1')

    const result = await driver.runRemoteDeploy({
      targets: [{ id: 'i-eu', status: 'running' }],
      commands: ['echo deploy'],
      comment: 'ts-cloud region mismatch regression',
      region: cfg.project.region,
    })

    expect(result.success).toBe(true)
    expect(aws.regions.ssm).toEqual(['eu-central-1'])
    expect(aws.callsTo('ssm', 'sendCommand')[0]!.args[0].InstanceIds).toEqual(['i-eu'])
    expect(aws.regions.ssm).not.toContain('us-east-1')
  })

  it('falls back to the driver region when the caller does not pass one', async () => {
    const aws = fakeAws({
      ssm: {
        sendCommand: () => ({ CommandId: 'cmd-us' }),
        listCommandInvocations: () => [{ InstanceId: 'i-us', Status: 'Success' }],
      },
    })
    const driver = new AwsDriver({
      region: 'us-west-2',
      ssmClient: aws.client('ssm'),
      sleep: async () => {},
    })

    await driver.runRemoteDeploy({
      targets: [{ id: 'i-us' }],
      commands: ['echo fallback'],
    })

    expect(aws.regions.ssm).toEqual(['us-west-2'])
  })
})
