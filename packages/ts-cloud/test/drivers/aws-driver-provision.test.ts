/**
 * The lightweight AWS driver's provisioning, driven against a recording fake
 * of the AWS clients: which image it asks for, what it launches, and what it
 * refuses before anything is launched.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { FakeAws } from './aws-fake'
import { describe, expect, it } from 'bun:test'
import { AwsDriver } from '../../src/drivers/aws/driver'
import { assertImageArchitecture, awsInstanceArchitecture, ubuntuImageParameter } from '../../src/drivers/aws/provision'
import { fakeAws, freshAccountHandlers } from './aws-fake'

function config(compute: NonNullable<CloudConfig['infrastructure']>['compute'] = {}): CloudConfig {
  return {
    project: { name: 'Acme', slug: 'acme', region: 'us-east-1' },
    environments: { production: { type: 'production' } },
    infrastructure: { compute },
  }
}

function driverFor(aws: FakeAws): AwsDriver {
  return new AwsDriver({
    region: 'us-east-1',
    ec2Client: aws.client('ec2'),
    cfnClient: aws.client('cfn'),
    ssmClient: aws.client('ssm'),
  })
}

describe('ubuntuImageParameter', () => {
  it.each(['m7g.xlarge', 'r7g.large', 'c7g.2xlarge', 't4g.small', 'c7gn.medium', 'a1.large'])('asks for the arm64 image for %s', (type) => {
    expect(ubuntuImageParameter(type)).toBe('/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id')
    expect(awsInstanceArchitecture(type)).toBe('arm64')
  })

  it.each(['t3.small', 'm6i.large', 'c5.xlarge', 'r6a.large'])('asks for the amd64 image for %s', (type) => {
    expect(ubuntuImageParameter(type)).toBe('/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id')
    expect(awsInstanceArchitecture(type)).toBe('x86_64')
  })
})

describe('assertImageArchitecture', () => {
  it('accepts a matching image and names both sides of a mismatch', () => {
    expect(() => assertImageArchitecture('ami-1', 'arm64', 'm7g.xlarge')).not.toThrow()
    expect(() => assertImageArchitecture('ami-1', 'x86_64', 'm7g.xlarge')).toThrow(/ami-1 is built for x86_64, but instance type m7g\.xlarge needs a arm64 image/)
  })
})

describe('AwsDriver.provisionComputeInfrastructure image selection', () => {
  it('requests the arm64 Ubuntu parameter for a Graviton instance type', async () => {
    const aws = fakeAws(freshAccountHandlers())
    await driverFor(aws).provisionComputeInfrastructure({ config: config({ server: { instanceType: 'm7g.xlarge' } }), environment: 'production' })
    expect(aws.callsTo('ssm', 'getParameter')[0]!.args[0].Name).toContain('/arm64/')
    const run = aws.callsTo('ec2', 'runInstances')[0]!.args[0]
    expect(run.InstanceType).toBe('m7g.xlarge')
    expect(run.ImageId).toBe('ami-ubuntu')
  })

  it('requests the amd64 parameter for an x86 type', async () => {
    const aws = fakeAws(freshAccountHandlers())
    await driverFor(aws).provisionComputeInfrastructure({ config: config({ server: { instanceType: 't3.medium' } }), environment: 'production' })
    expect(aws.callsTo('ssm', 'getParameter')[0]!.args[0].Name).toContain('/amd64/')
  })

  it('uses a configured image without asking SSM, after checking its architecture', async () => {
    const aws = fakeAws(freshAccountHandlers({
      ec2: { describeImages: () => ({ Images: [{ ImageId: 'ami-golden', Architecture: 'arm64' }] }) },
    }))
    await driverFor(aws).provisionComputeInfrastructure({ config: config({ image: 'ami-golden', server: { instanceType: 't4g.small' } }), environment: 'production' })
    expect(aws.callsTo('ssm', 'getParameter')).toHaveLength(0)
    expect(aws.callsTo('ec2', 'runInstances')[0]!.args[0].ImageId).toBe('ami-golden')
  })

  it('refuses a configured image of the wrong architecture before launching', async () => {
    const aws = fakeAws(freshAccountHandlers({
      ec2: { describeImages: () => ({ Images: [{ ImageId: 'ami-golden', Architecture: 'x86_64' }] }) },
    }))
    await expect(driverFor(aws).provisionComputeInfrastructure({ config: config({ image: 'ami-golden', server: { instanceType: 'm7g.xlarge' } }), environment: 'production' }))
      .rejects.toThrow(/ami-golden.*x86_64.*m7g\.xlarge/)
    expect(aws.callsTo('ec2', 'runInstances')).toHaveLength(0)
  })
})
