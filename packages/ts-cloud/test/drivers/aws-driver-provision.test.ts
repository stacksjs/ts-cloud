/**
 * The lightweight AWS driver's provisioning, driven against a recording fake
 * of the AWS clients: which image it asks for, what it launches, and what it
 * refuses before anything is launched.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { BoxIamApi } from '../../src/drivers/aws/instance-profile'
import type { FakeAws } from './aws-fake'
import { describe, expect, it } from 'bun:test'
import { AwsDriver } from '../../src/drivers/aws/driver'
import { awsBoxRoleName, buildBoxInlinePolicy, ensureBoxInstanceProfile, removeBoxInstanceProfile, SSM_CORE_POLICY_ARN } from '../../src/drivers/aws/instance-profile'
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
    iamClient: () => aws.client<BoxIamApi>('iam')('us-east-1'),
    sleep: async () => {},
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

describe('box instance profile', () => {
  const iamOf = (aws: FakeAws): BoxIamApi => aws.client<BoxIamApi>('iam')('us-east-1')

  it('creates a tagged role and profile with SSM core and a project-scoped inline policy', async () => {
    const aws = fakeAws(freshAccountHandlers())
    const result = await ensureBoxInstanceProfile(iamOf(aws), config(), 'production')
    expect(result).toEqual({ name: 'acme-production-box', created: true })
    const role = aws.callsTo('iam', 'createRole')[0]!.args[0]
    expect(role.RoleName).toBe('acme-production-box')
    expect(JSON.parse(role.AssumeRolePolicyDocument).Statement[0].Principal.Service).toBe('ec2.amazonaws.com')
    expect(role.Tags).toContainEqual({ Key: 'ManagedBy', Value: 'ts-cloud' })
    expect(aws.callsTo('iam', 'attachRolePolicy')[0]!.args[0].PolicyArn).toBe(SSM_CORE_POLICY_ARN)
    expect(aws.callsTo('iam', 'createInstanceProfile')[0]!.args[0].InstanceProfileName).toBe('acme-production-box')
    expect(aws.callsTo('iam', 'addRoleToInstanceProfile')[0]!.args[0]).toEqual({ InstanceProfileName: 'acme-production-box', RoleName: 'acme-production-box' })
  })

  it('grants nothing outside the project bucket prefixes', () => {
    const policy = buildBoxInlinePolicy(config({ backups: { enabled: true, bucket: 'acme-backups', prefix: 'db' } }), 'production')
    const resources = policy.Statement.flatMap(statement => [statement.Resource].flat())
    expect(resources).toEqual([
      'arn:aws:s3:::acme-production-deploy/releases/*',
      'arn:aws:s3:::acme-backups',
      'arn:aws:s3:::acme-backups/db/*',
    ])
    expect(policy.Statement.find(statement => statement.Sid === 'BackupList')!.Condition).toEqual({ StringLike: { 's3:prefix': ['db', 'db/*'] } })
    // Backups to another provider, or with their own keys, never use the instance's role.
    expect(buildBoxInlinePolicy(config({ backups: { enabled: true, bucket: 'b', endpoint: 'https://fsn1.your-objectstorage.com' } }), 'production').Statement).toHaveLength(1)
    expect(buildBoxInlinePolicy(config(), 'production').Statement).toHaveLength(1)
  })

  it('reuses an existing role and profile without creating anything', async () => {
    const aws = fakeAws(freshAccountHandlers({
      iam: {
        getRole: () => ({ RoleName: 'acme-production-box' }),
        listRoleTags: () => ({ Tags: [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }] }),
        getInstanceProfile: () => ({ InstanceProfileName: 'acme-production-box' }),
        listInstanceProfilesForRole: () => ({ InstanceProfiles: [{ InstanceProfileName: 'acme-production-box' }] }),
      },
    }))
    expect(await ensureBoxInstanceProfile(iamOf(aws), config(), 'production')).toEqual({ name: 'acme-production-box', created: false })
    expect(aws.callsTo('iam', 'createRole')).toHaveLength(0)
    expect(aws.callsTo('iam', 'createInstanceProfile')).toHaveLength(0)
    // Policies are re-converged so a config change (a new backup bucket) applies.
    expect(aws.callsTo('iam', 'putRolePolicy')).toHaveLength(1)
  })

  it('refuses to adopt a same-named role another project owns', async () => {
    const aws = fakeAws(freshAccountHandlers({
      iam: {
        getRole: () => ({ RoleName: 'acme-production-box' }),
        listRoleTags: () => ({ Tags: [{ Key: 'Project', Value: 'other' }, { Key: 'Environment', Value: 'production' }] }),
      },
    }))
    await expect(ensureBoxInstanceProfile(iamOf(aws), config(), 'production')).rejects.toThrow(/belongs to another project/)
  })

  it('launches with the created profile and retries while it propagates', async () => {
    let attempts = 0
    const aws = fakeAws(freshAccountHandlers({
      ec2: {
        runInstances: () => {
          attempts++
          if (attempts < 3) throw new Error('InvalidParameterValue: Value (acme-production-box) for parameter iamInstanceProfile.name is invalid. Invalid IAM Instance Profile name')
          return { Instances: [{ InstanceId: 'i-new' }] }
        },
      },
    }))
    await driverFor(aws).provisionComputeInfrastructure({ config: config(), environment: 'production' })
    expect(attempts).toBe(3)
    expect(aws.callsTo('ec2', 'runInstances')[2]!.args[0].IamInstanceProfile).toEqual({ Name: 'acme-production-box' })
  })

  it('uses a configured profile unchanged and creates no IAM resources', async () => {
    const aws = fakeAws(freshAccountHandlers())
    await driverFor(aws).provisionComputeInfrastructure({ config: config({ server: { iamInstanceProfile: 'my-profile' } }), environment: 'production' })
    expect(aws.calls.filter(call => call.service === 'iam')).toHaveLength(0)
    expect(aws.callsTo('ec2', 'runInstances')[0]!.args[0].IamInstanceProfile).toEqual({ Name: 'my-profile' })
  })

  it('removes only a role ts-cloud created for this project', async () => {
    const ours = fakeAws({ iam: { listRoleTags: () => ({ Tags: [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'ManagedBy', Value: 'ts-cloud' }] }) } })
    expect(await removeBoxInstanceProfile(iamOf(ours), 'acme', 'production')).toEqual(['instance profile acme-production-box', 'IAM role acme-production-box'])
    expect(ours.callsTo('iam', 'deleteRole')[0]!.args[0]).toEqual({ RoleName: awsBoxRoleName('acme', 'production') })

    const handMade = fakeAws({ iam: { listRoleTags: () => ({ Tags: [] }) } })
    expect(await removeBoxInstanceProfile(iamOf(handMade), 'acme', 'production')).toEqual([])
    expect(handMade.callsTo('iam', 'deleteRole')).toHaveLength(0)
  })
})
