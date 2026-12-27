/**
 * The lightweight AWS driver's provisioning, driven against a recording fake
 * of the AWS clients: which image it asks for, what it launches, and what it
 * refuses before anything is launched.
 */

import type { CloudConfig } from '@ts-cloud/core'
import type { BoxIamApi } from '../../src/drivers/aws/instance-profile'
import type { FakeAws } from './aws-fake'
import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AwsDriver } from '../../src/drivers/aws/driver'
import { awsBoxRoleName, buildBoxInlinePolicy, ensureBoxInstanceProfile, removeBoxInstanceProfile } from '../../src/drivers/aws/instance-profile'
import { ensureStagingBucket, STAGING_RELEASE_EXPIRY_DAYS } from '../../src/drivers/aws/staging-bucket'
import { resolveAwsInstanceType } from '@ts-cloud/core'
import type { ElasticIpApi } from '../../src/drivers/aws/elastic-ip'
import { releaseElasticIp } from '../../src/drivers/aws/elastic-ip'
import { buildBoxAlarms } from '../../src/drivers/aws/alarms'
import type { BudgetsApi } from '../../src/drivers/aws/budget'
import { buildAwsBudget, reconcileAwsBudget } from '../../src/drivers/aws/budget'
import { awsComputeIngressRules, awsRootBlockDeviceMappings, planAwsIngressChanges } from '../../src/drivers/aws/provision'
import { assertImageArchitecture, awsInstanceArchitecture, ubuntuImageParameter } from '../../src/drivers/aws/provision'
import { fakeAws, freshAccountHandlers } from './aws-fake'

function config(compute: NonNullable<CloudConfig['infrastructure']>['compute'] = {}): CloudConfig {
  return {
    project: { name: 'Acme', slug: 'acme', region: 'us-east-1' },
    environments: { production: { type: 'production' } },
    infrastructure: { compute },
  }
}

const stateDir = mkdtempSync(join(tmpdir(), 'ts-cloud-aws-driver-'))
afterAll(() => rmSync(stateDir, { recursive: true, force: true }))
beforeEach(() => rmSync(join(stateDir, 'storage'), { recursive: true, force: true }))

function driverFor(aws: FakeAws): AwsDriver {
  return new AwsDriver({
    region: 'us-east-1',
    ec2Client: aws.client('ec2'),
    cfnClient: aws.client('cfn'),
    ssmClient: aws.client('ssm'),
    iamClient: () => aws.client<BoxIamApi>('iam')('us-east-1'),
    s3Client: aws.client('s3'),
    cloudWatchClient: aws.client('cloudwatch'),
    snsClient: aws.client('sns'),
    budgetsClient: () => aws.client<BudgetsApi>('budgets')('us-east-1'),
    dlmClient: aws.client('dlm'),
    accountId: async () => '123456789012',
    cwd: stateDir,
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

  // The agent's policy, and the one the role carried before, which is the
  // same with a read of every parameter in the account (stacksjs/stacks#3624).
  const agentPolicy = 'arn:aws:iam::aws:policy/AmazonSSMManagedEC2InstanceDefaultPolicy'
  const formerAgentPolicy = 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore'
  const existingRole = {
    getRole: () => ({ RoleName: 'acme-production-box' }),
    listRoleTags: () => ({ Tags: [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'ManagedBy', Value: 'ts-cloud' }] }),
    getInstanceProfile: () => ({ InstanceProfileName: 'acme-production-box' }),
    listInstanceProfilesForRole: () => ({ InstanceProfiles: [{ InstanceProfileName: 'acme-production-box' }] }),
  }
  /** The managed policies put on and taken off, in the order it happened. */
  const managedPolicyCalls = (aws: FakeAws): string[] => aws.calls
    .filter(call => call.service === 'iam' && ['attachRolePolicy', 'detachRolePolicy', 'putRolePolicy', 'deleteRole'].includes(call.method))
    .map(call => [call.method, call.args[0].PolicyArn?.split('/').pop()].filter(Boolean).join(' '))

  it('creates a tagged role and profile with the agent\'s policy and a project-scoped inline policy', async () => {
    const aws = fakeAws(freshAccountHandlers())
    const result = await ensureBoxInstanceProfile(iamOf(aws), config(), 'production')
    expect(result).toEqual({ name: 'acme-production-box', created: true })
    const role = aws.callsTo('iam', 'createRole')[0]!.args[0]
    expect(role.RoleName).toBe('acme-production-box')
    expect(JSON.parse(role.AssumeRolePolicyDocument).Statement[0].Principal.Service).toBe('ec2.amazonaws.com')
    expect(role.Tags).toContainEqual({ Key: 'ManagedBy', Value: 'ts-cloud' })
    expect(aws.callsTo('iam', 'attachRolePolicy').map(call => call.args[0])).toEqual([{ RoleName: 'acme-production-box', PolicyArn: agentPolicy }])
    // A role made now never had the former policy: there is nothing to take off.
    expect(aws.callsTo('iam', 'detachRolePolicy')).toHaveLength(0)
    expect(aws.callsTo('iam', 'createInstanceProfile')[0]!.args[0].InstanceProfileName).toBe('acme-production-box')
    expect(aws.callsTo('iam', 'addRoleToInstanceProfile')[0]!.args[0]).toEqual({ InstanceProfileName: 'acme-production-box', RoleName: 'acme-production-box' })
  })

  it('grants nothing outside the project bucket prefixes', () => {
    const policy = buildBoxInlinePolicy(config({ backups: { enabled: true, bucket: 'acme-backups', prefix: 'db' } }), 'production')
    const resources = policy.Statement.flatMap(statement => [statement.Resource].flat())
    expect(resources).toEqual([
      'arn:aws:s3:::acme-production-deploy/releases/*',
      'arn:aws:s3:::acme-production-deploy/bootstrap/*',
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

  it('moves an existing role to the agent policy that reads no parameters, putting it on before the old one comes off', async () => {
    // The other way round, the agent is without permissions in between and a
    // deploy in flight loses its channel to the box.
    const aws = fakeAws(freshAccountHandlers({ iam: existingRole }))
    await ensureBoxInstanceProfile(iamOf(aws), config(), 'production')

    expect(managedPolicyCalls(aws)).toEqual([
      'attachRolePolicy AmazonSSMManagedEC2InstanceDefaultPolicy',
      'detachRolePolicy AmazonSSMManagedInstanceCore',
      'putRolePolicy',
    ])
    expect(aws.callsTo('iam', 'detachRolePolicy')[0]!.args[0]).toEqual({ RoleName: 'acme-production-box', PolicyArn: formerAgentPolicy })
  })

  it('finds nothing to take off a role that was moved already', async () => {
    const aws = fakeAws(freshAccountHandlers({
      iam: {
        ...existingRole,
        detachRolePolicy: () => {
          throw new Error(`NoSuchEntity: Policy ${formerAgentPolicy} was not found.`)
        },
      },
    }))
    expect(await ensureBoxInstanceProfile(iamOf(aws), config(), 'production')).toEqual({ name: 'acme-production-box', created: false })
    expect(aws.callsTo('iam', 'putRolePolicy')).toHaveLength(1)
  })

  it('stops, naming the permission it needs, when the former policy cannot be taken off', async () => {
    // Going on would leave the box reading every parameter, and say nothing.
    const aws = fakeAws(freshAccountHandlers({
      iam: {
        ...existingRole,
        detachRolePolicy: () => {
          throw new Error('AccessDenied: User: arn:aws:iam::123456789012:user/deploy is not authorized to perform: iam:DetachRolePolicy')
        },
      },
    }))
    await expect(ensureBoxInstanceProfile(iamOf(aws), config(), 'production')).rejects.toThrow(
      'Could not take AmazonSSMManagedInstanceCore off the role acme-production-box: AccessDenied: User: arn:aws:iam::123456789012:user/deploy is not authorized to perform: iam:DetachRolePolicy. The deploying credentials need iam:DetachRolePolicy on it.',
    )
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

  it('takes both agent policies off before deleting a role, whichever of them it carries', async () => {
    // IAM refuses to delete a role with a managed policy attached, and a role
    // not converged since the change still has the former one.
    for (const carried of [agentPolicy, formerAgentPolicy]) {
      const aws = fakeAws({
        iam: {
          listRoleTags: existingRole.listRoleTags,
          detachRolePolicy: ({ PolicyArn }: { PolicyArn: string }) => {
            if (PolicyArn !== carried) throw new Error(`NoSuchEntity: Policy ${PolicyArn} was not found.`)
            return {}
          },
        },
      })
      expect(await removeBoxInstanceProfile(iamOf(aws), 'acme', 'production')).toEqual(['instance profile acme-production-box', 'IAM role acme-production-box'])
      expect(managedPolicyCalls(aws)).toEqual([
        'detachRolePolicy AmazonSSMManagedEC2InstanceDefaultPolicy',
        'detachRolePolicy AmazonSSMManagedInstanceCore',
        'deleteRole',
      ])
    }
  })
})

describe('release staging without a CloudFormation stack', () => {
  const s3Of = (aws: FakeAws) => aws.client<Parameters<typeof ensureStagingBucket>[0]>('s3')('us-east-1')

  it('creates a private, encrypted, tagged staging bucket with release expiry', async () => {
    const aws = fakeAws(freshAccountHandlers())
    expect(await ensureStagingBucket(s3Of(aws), 'acme', 'production')).toBe('acme-production-deploy')
    expect(aws.callsTo('s3', 'createBucket')[0]!.args[0]).toBe('acme-production-deploy')
    expect(aws.callsTo('s3', 'putPublicAccessBlock')[0]!.args[1]).toEqual({ BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true })
    expect(aws.callsTo('s3', 'putBucketEncryption')[0]!.args[1]).toBe('AES256')
    expect(aws.callsTo('s3', 'putBucketPolicy')[0]!.args).toEqual(['acme-production-deploy', {
      Version: '2012-10-17',
      Statement: [{
        Sid: 'DenyInsecureTransport',
        Effect: 'Deny',
        Principal: '*',
        Action: 's3:*',
        Resource: ['arn:aws:s3:::acme-production-deploy', 'arn:aws:s3:::acme-production-deploy/*'],
        Condition: { Bool: { 'aws:SecureTransport': 'false' } },
      }],
    }])
    expect(aws.callsTo('s3', 'putBucketTagging')[0]!.args[1]).toContainEqual({ Key: 'Project', Value: 'acme' })
    expect(aws.callsTo('s3', 'putBucketLifecycleConfiguration')[0]!.args[1]).toEqual([
      { ID: 'expire-old-releases', Status: 'Enabled', Filter: { Prefix: 'releases/' }, Expiration: { Days: STAGING_RELEASE_EXPIRY_DAYS } },
      { ID: 'expire-old-bootstraps', Status: 'Enabled', Filter: { Prefix: 'bootstrap/' }, Expiration: { Days: STAGING_RELEASE_EXPIRY_DAYS } },
    ])
  })

  it('reuses an existing bucket and explains a name taken elsewhere', async () => {
    const existing = fakeAws(freshAccountHandlers({ s3: { headBucket: () => ({ exists: true }) } }))
    await ensureStagingBucket(s3Of(existing), 'acme', 'production')
    expect(existing.callsTo('s3', 'createBucket')).toHaveLength(0)

    const taken = fakeAws(freshAccountHandlers({ s3: { createBucket: () => { throw new Error('BucketAlreadyExists') } } }))
    await expect(ensureStagingBucket(s3Of(taken), 'acme', 'production')).rejects.toThrow(/name is taken by another AWS account/)

    const foreign = fakeAws(freshAccountHandlers({ s3: { headBucket: () => { throw Object.assign(new Error('Forbidden'), { statusCode: 403 }) } } }))
    await expect(ensureStagingBucket(s3Of(foreign), 'acme', 'production')).rejects.toThrow(/cannot read it/)
  })

  it('provisions the bucket before the box, reports it and records it in driver state', async () => {
    const aws = fakeAws(freshAccountHandlers())
    const outputs = await driverFor(aws).provisionComputeInfrastructure({ config: config(), environment: 'production' })
    expect(outputs.deployBucketName).toBe('acme-production-deploy')
    const createdAt = aws.calls.findIndex(call => call.method === 'createBucket')
    expect(createdAt).toBeLessThan(aws.calls.findIndex(call => call.method === 'runInstances'))
    const state = JSON.parse(readFileSync(join(stateDir, 'storage/cloud/state/acme-production.json'), 'utf8'))
    expect(state).toMatchObject({ provider: 'aws', instanceId: 'i-new', deployBucketName: 'acme-production-deploy', instanceProfile: 'acme-production-box' })
  })

  it('reports the staging bucket from the no-stack outputs and uploads a release to it', async () => {
    const aws = fakeAws(freshAccountHandlers({ s3: { headBucket: () => ({ exists: true }) } }))
    const driver = driverFor(aws)
    expect((await driver.getComputeOutputs({ config: config(), environment: 'production' })).deployBucketName).toBe('acme-production-deploy')

    const tarball = join(stateDir, 'release.tar.gz')
    writeFileSync(tarball, 'tarball')
    const result = await driver.uploadRelease({ config: config(), environment: 'production', localPath: tarball, remoteKey: 'releases/web/abc.tar.gz' })
    expect(result.artifactRef).toBe('s3://acme-production-deploy/releases/web/abc.tar.gz')
    const put = aws.callsTo('s3', 'putObject')[0]!.args[0]
    expect(put).toMatchObject({ bucket: 'acme-production-deploy', key: 'releases/web/abc.tar.gz' })
  })

  it('still names the missing output on a CloudFormation stack without a staging bucket', async () => {
    const aws = fakeAws(freshAccountHandlers({ cfn: { getStackOutputs: () => ({ appInstanceId: 'i-1' }) } }))
    await expect(driverFor(aws).uploadRelease({ config: config(), environment: 'production', localPath: '/nonexistent', remoteKey: 'k' }))
      .rejects.toThrow(/No deployBucketName in stack outputs/)
    expect(aws.callsTo('s3', 'createBucket')).toHaveLength(0)
  })
})

describe('instance size and root disk', () => {
  it('resolves server.instanceType, then size, then the default', () => {
    expect(resolveAwsInstanceType({ instanceType: 'c7g.large', size: 'm7g.xlarge', fallback: 'small' })).toBe('c7g.large')
    expect(resolveAwsInstanceType({ size: 'm7g.xlarge', fallback: 'small' })).toBe('m7g.xlarge')
    expect(resolveAwsInstanceType({ size: 'large', fallback: 'small' })).toBe('t3.large')
    expect(resolveAwsInstanceType({ size: 'large', architecture: 'arm64', fallback: 'small' })).toBe('t4g.large')
    expect(resolveAwsInstanceType({ fallback: 'small' })).toBe('t3.small')
    expect(resolveAwsInstanceType({ architecture: 'arm64', fallback: 'small' })).toBe('t4g.small')
  })

  it('launches compute.size when server.instanceType is unset, and prefers server.instanceType', async () => {
    const raw = fakeAws(freshAccountHandlers())
    await driverFor(raw).provisionComputeInfrastructure({ config: config({ size: 'm7g.xlarge' }), environment: 'production' })
    expect(raw.callsTo('ec2', 'runInstances')[0]!.args[0].InstanceType).toBe('m7g.xlarge')
    expect(raw.callsTo('ssm', 'getParameter')[0]!.args[0].Name).toContain('/arm64/')

    const shorthand = fakeAws(freshAccountHandlers())
    await driverFor(shorthand).provisionComputeInfrastructure({ config: config({ size: 'large' }), environment: 'production' })
    expect(shorthand.callsTo('ec2', 'runInstances')[0]!.args[0].InstanceType).toBe('t3.large')

    const both = fakeAws(freshAccountHandlers())
    await driverFor(both).provisionComputeInfrastructure({ config: config({ size: 'large', server: { instanceType: 'r7g.large' } }), environment: 'production' })
    expect(both.callsTo('ec2', 'runInstances')[0]!.args[0].InstanceType).toBe('r7g.large')

    const none = fakeAws(freshAccountHandlers())
    await driverFor(none).provisionComputeInfrastructure({ config: config(), environment: 'production' })
    expect(none.callsTo('ec2', 'runInstances')[0]!.args[0].InstanceType).toBe('t3.small')
  })

  it('maps compute.disk to an encrypted root volume on the image\'s root device', async () => {
    const aws = fakeAws(freshAccountHandlers())
    await driverFor(aws).provisionComputeInfrastructure({ config: config({ disk: { size: 30, type: 'gp3' } }), environment: 'production' })
    expect(aws.callsTo('ec2', 'runInstances')[0]!.args[0].BlockDeviceMappings).toEqual([
      { DeviceName: '/dev/sda1', Ebs: { VolumeSize: 30, VolumeType: 'gp3', Encrypted: true, DeleteOnTermination: true } },
    ])
  })

  it('defaults to 20 GB gp3, maps generic names, and refuses a disk below the snapshot', () => {
    const image = { ImageId: 'ami-1', RootDeviceName: '/dev/xvda', BlockDeviceMappings: [{ DeviceName: '/dev/xvda', Ebs: { VolumeSize: 8 } }] }
    expect(awsRootBlockDeviceMappings(undefined, image)).toEqual([{ DeviceName: '/dev/xvda', Ebs: { VolumeSize: 20, VolumeType: 'gp3', Encrypted: true, DeleteOnTermination: true } }])
    expect(awsRootBlockDeviceMappings({ size: 40, type: 'premium' }, image)[0]!.Ebs).toMatchObject({ VolumeType: 'io2', Iops: 3000 })
    expect(awsRootBlockDeviceMappings({ size: 40, type: 'gp3', iops: 6000, throughput: 250, encrypted: false }, image)[0]!.Ebs).toEqual({ VolumeSize: 40, VolumeType: 'gp3', Iops: 6000, Throughput: 250, Encrypted: false, DeleteOnTermination: true })
    expect(() => awsRootBlockDeviceMappings({ size: 4 }, image)).toThrow(/4 GB, but image ami-1 needs a root volume of at least 8 GB/)
    expect(() => awsRootBlockDeviceMappings({ type: 'gp2', throughput: 200 }, image)).toThrow(/Only gp3/)
  })
})

describe('network access: ingress and Elastic IP', () => {
  const tsConfig = (compute: NonNullable<CloudConfig['infrastructure']>['compute'], sites?: CloudConfig['sites']): CloudConfig => ({ ...config(compute), sites })

  it('opens only 80 and 443 by default, SSH to world when allowSsh is true, or strictly to sshCidrs (stacksjs/stacks#3621)', () => {
    const ports = (rules: { port: number }[]) => rules.map(rule => rule.port).sort((a, b) => a - b)
    expect(ports(awsComputeIngressRules(tsConfig({})))).toEqual([80, 443])
    expect(awsComputeIngressRules(tsConfig({ allowSsh: true }))).toContainEqual({ port: 22, protocol: 'tcp', cidr: '0.0.0.0/0' })

    const scoped = awsComputeIngressRules(tsConfig({ sshCidrs: ['198.51.100.7/32', '203.0.113.0/24'] }))
    expect(scoped.filter(r => r.port === 22).map(r => r.cidr)).toEqual(['198.51.100.7/32', '203.0.113.0/24'])
    expect(scoped.some(r => r.port === 22 && r.cidr === '0.0.0.0/0')).toBe(false)
    expect(() => awsComputeIngressRules(tsConfig({ sshCidrs: ['not-a-cidr'] }))).toThrow(/not a CIDR/)
  })

  it('uses declared source ranges per port', () => {
    const rules = awsComputeIngressRules(tsConfig({ ingress: [{ port: 22, cidrs: ['198.51.100.7/32'] }, { port: 443, cidrs: ['203.0.113.0/24', '2001:db8::/32'] }] }))
    expect(rules).toContainEqual({ port: 22, protocol: 'tcp', cidr: '198.51.100.7/32' })
    expect(rules.filter(rule => rule.port === 443).map(rule => rule.cidr)).toEqual(['203.0.113.0/24', '2001:db8::/32'])
    expect(() => awsComputeIngressRules(tsConfig({ ingress: [{ port: 22, cidrs: ['office'] }] }))).toThrow(/not a CIDR/)
  })

  it('does not publish site ports behind the rpx gateway', () => {
    const sites: CloudConfig['sites'] = { api: { root: '.', deploy: 'server', start: 'bun run api.ts', port: 3001, domain: 'api.acme.test' } }
    expect(awsComputeIngressRules(tsConfig({ proxy: { engine: 'rpx' } }, sites)).map(rule => rule.port)).not.toContain(3001)
    expect(awsComputeIngressRules(tsConfig({}, sites)).map(rule => rule.port)).toContain(3001)
  })

  it('plans revokes for rules no longer declared and authorizes only what is missing', () => {
    const existing = [
      { IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
      { IpProtocol: 'tcp', FromPort: 80, ToPort: 80, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
      { IpProtocol: 'tcp', FromPort: 5432, ToPort: 5432, UserIdGroupPairs: [{ GroupId: 'sg-other' }] },
    ]
    const changes = planAwsIngressChanges(existing, awsComputeIngressRules(tsConfig({})))
    expect(changes.revoke).toEqual([{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }])
    expect(changes.authorize).toEqual([{ IpProtocol: 'tcp', FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }])
  })

  it('allocates a tagged Elastic IP, associates it and reports it as the box address', async () => {
    const aws = fakeAws(freshAccountHandlers({
      ec2: {
        describeAddresses: () => ({ Addresses: [] }),
        allocateAddress: () => ({ AllocationId: 'eipalloc-1', PublicIp: '198.51.100.20' }),
      },
    }))
    const outputs = await driverFor(aws).provisionComputeInfrastructure({ config: config(), environment: 'production' })
    expect(outputs.appPublicIp).toBe('198.51.100.20')
    expect(aws.callsTo('ec2', 'allocateAddress')[0]!.args[0].TagSpecifications[0].Tags).toContainEqual({ Key: 'Project', Value: 'acme' })
    expect(aws.callsTo('ec2', 'associateAddress')[0]!.args[0]).toEqual({ AllocationId: 'eipalloc-1', InstanceId: 'i-new', AllowReassociation: true })
  })

  it('reuses the tagged address and revokes removed rules when the box already exists', async () => {
    const tags = [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'Role', Value: 'app' }, { Key: 'ManagedBy', Value: 'ts-cloud' }]
    const aws = fakeAws(freshAccountHandlers({
      ec2: {
        describeInstances: () => ({ Reservations: [{ Instances: [{ InstanceId: 'i-live', VpcId: 'vpc-1', PublicIpAddress: '198.51.100.20', Tags: tags }] }] }),
        describeSecurityGroups: () => ({ SecurityGroups: [{ GroupId: 'sg-1', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }] }] }),
        describeAddresses: () => ({ Addresses: [{ AllocationId: 'eipalloc-1', PublicIp: '198.51.100.20', InstanceId: 'i-live', Tags: tags }] }),
      },
    }))
    const outputs = await driverFor(aws).provisionComputeInfrastructure({ config: config(), environment: 'production' })
    expect(outputs.appPublicIp).toBe('198.51.100.20')
    expect(aws.callsTo('ec2', 'allocateAddress')).toHaveLength(0)
    expect(aws.callsTo('ec2', 'associateAddress')).toHaveLength(0)
    expect(aws.callsTo('ec2', 'runInstances')).toHaveLength(0)
    expect(aws.callsTo('ec2', 'revokeSecurityGroupIngress')[0]!.args[0].IpPermissions).toEqual([{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }])
  })

  it('releases only a ts-cloud address on teardown', async () => {
    const tags = [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'ManagedBy', Value: 'ts-cloud' }]
    const aws = fakeAws({ ec2: { describeAddresses: () => ({ Addresses: [{ AllocationId: 'eipalloc-1', AssociationId: 'eipassoc-1', PublicIp: '198.51.100.20', Tags: tags }] }) } })
    expect(await releaseElasticIp(aws.client<ElasticIpApi>('ec2')('us-east-1'), 'acme', 'production')).toEqual(['elastic IP 198.51.100.20'])
    expect(aws.callsTo('ec2', 'disassociateAddress')[0]!.args[0]).toEqual({ AssociationId: 'eipassoc-1' })
    expect(aws.callsTo('ec2', 'releaseAddress')[0]!.args[0]).toEqual({ AllocationId: 'eipalloc-1' })
  })
})

describe('first-boot user data on the driver path', () => {
  it('stages a bootstrap too large for user data and launches with the fetch stub', async () => {
    const aws = fakeAws(freshAccountHandlers())
    // A box whose first boot carries many keys: incompressible, so too big even gzipped.
    const sshKeys = Array.from({ length: 300 }, (_, i) => ({ name: `key-${i}`, publicKey: `ssh-ed25519 ${randomBytes(48).toString('base64')} key-${i}` }))
    await driverFor(aws).provisionComputeInfrastructure({ config: config({ sshKeys }), environment: 'production' })
    const staged = aws.callsTo('s3', 'putObject')[0]!.args[0]
    expect(staged.bucket).toBe('acme-production-deploy')
    expect(staged.key).toMatch(/^bootstrap\/[0-9a-f]{64}\.sh$/)
    const userData = Buffer.from(aws.callsTo('ec2', 'runInstances')[0]!.args[0].UserData, 'base64').toString()
    expect(userData).toContain(`s3://acme-production-deploy/${staged.key}`)
  })

  it('sends a bootstrap that fits without touching the bucket', async () => {
    const aws = fakeAws(freshAccountHandlers())
    await driverFor(aws).provisionComputeInfrastructure({ config: config(), environment: 'production' })
    expect(aws.callsTo('s3', 'putObject')).toHaveLength(0)
  })
})

describe('converging an existing box', () => {
  const tags = [{ Key: 'Project', Value: 'acme' }, { Key: 'Environment', Value: 'production' }, { Key: 'Role', Value: 'app' }, { Key: 'ManagedBy', Value: 'ts-cloud' }]
  const typesense = { apiKey: 'k'.repeat(40) }
  const live = (overrides: Partial<Record<string, unknown>> = {}) => ({
    InstanceId: 'i-live',
    InstanceType: 't3.small',
    VpcId: 'vpc-1',
    RootDeviceName: '/dev/sda1',
    BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeId: 'vol-root' } }],
    Tags: tags,
    ...overrides,
  })
  const liveBox = (instance = live(), extra: Record<string, (...args: any[]) => unknown> = {}) => freshAccountHandlers({
    ec2: {
      describeInstances: () => ({ Reservations: [{ Instances: [instance] }] }),
      describeSecurityGroups: () => ({ SecurityGroups: [{ GroupId: 'sg-1', GroupName: 'acme-production-app-sg', IpPermissions: [
        { IpProtocol: 'tcp', FromPort: 80, ToPort: 80, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
        { IpProtocol: 'tcp', FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
      ] }] }),
      describeAddresses: () => ({ Addresses: [{ AllocationId: 'eipalloc-1', PublicIp: '198.51.100.20', InstanceId: 'i-live', Tags: tags }] }),
      describeVolumes: () => ({ Volumes: [{ VolumeId: 'vol-root', Size: 20 }] }),
      waitForInstanceState: (id: string) => ({ InstanceId: id }),
      ...extra,
    },
    ssm: {
      sendCommand: () => ({ CommandId: 'cmd-1' }),
      listCommandInvocations: () => [{ InstanceId: 'i-live', Status: 'Success' }],
    },
  })
  const commandsOf = (aws: FakeAws, index = 0): string => aws.callsTo('ssm', 'sendCommand')[index]!.args[0].Parameters.commands.join('\n')

  it('re-applies managed services over SSM when the box already exists, the same way every time', async () => {
    const aws = fakeAws(liveBox())
    const driver = driverFor(aws)
    const cfg = config({ managedServices: { typesense } })
    await driver.provisionComputeInfrastructure({ config: cfg, environment: 'production' })
    await driver.provisionComputeInfrastructure({ config: cfg, environment: 'production' })
    expect(aws.callsTo('ssm', 'sendCommand')[0]!.args[0].InstanceIds).toEqual(['i-live'])
    expect(commandsOf(aws)).toContain('ts-cloud-typesense.service')
    expect(commandsOf(aws, 1)).toBe(commandsOf(aws, 0))
    expect(aws.callsTo('ec2', 'runInstances')).toHaveLength(0)
  })

  it('surfaces a failed reconcile with the remote error output', async () => {
    const handlers = liveBox()
    handlers.ssm!.listCommandInvocations = () => [{ InstanceId: 'i-live', Status: 'Failed', StandardErrorContent: 'Authenticated Typesense readiness failed' }]
    const failing = fakeAws(handlers)
    await expect(driverFor(failing).provisionComputeInfrastructure({ config: config({ managedServices: { typesense } }), environment: 'production' }))
      .rejects.toThrow(/reconcile owned services failed on i-live:.*Authenticated Typesense readiness failed/s)
  })

  it('plans without changing anything on a dry run', async () => {
    const aws = fakeAws(liveBox())
    const plan = await driverFor(aws).applyComputeChanges({ config: config({ disk: { size: 40 }, size: 't3.large', allowSsh: true }), environment: 'production', dryRun: true })
    expect(plan.serverId).toBe('i-live')
    expect(plan.changes).toEqual([
      { resource: 'acme-production-app-sg', action: 'authorize', detail: 'tcp 22 from 0.0.0.0/0' },
      { resource: 'vol-root', action: 'grow', detail: '20 GB to 40 GB, filesystem grown online' },
      { resource: 'i-live', action: 'hold', detail: 't3.small differs from the declared t3.large; set compute.resize to change it (stops the instance)' },
    ])
    for (const write of ['authorizeSecurityGroupIngress', 'revokeSecurityGroupIngress', 'modifyVolume', 'stopInstances', 'modifyInstanceType'])
      expect(aws.callsTo('ec2', write)).toHaveLength(0)
    expect(aws.callsTo('ssm', 'sendCommand')).toHaveLength(0)
  })

  it('grows the root volume and filesystem, and resizes only when compute.resize asks', async () => {
    const aws = fakeAws(liveBox())
    await driverFor(aws).applyComputeChanges({ config: config({ disk: { size: 40 }, size: 't3.large', resize: {} }), environment: 'production' })
    expect(aws.callsTo('ec2', 'modifyVolume')[0]!.args[0]).toEqual({ VolumeId: 'vol-root', Size: 40 })
    expect(commandsOf(aws)).toContain('resize2fs "$root_src"')
    expect(aws.callsTo('ec2', 'stopInstances')[0]!.args[0]).toEqual(['i-live'])
    expect(aws.callsTo('ec2', 'modifyInstanceType')[0]!.args[0]).toEqual({ InstanceId: 'i-live', InstanceType: 't3.large' })
    expect(aws.callsTo('ec2', 'startInstances')).toHaveLength(1)
  })

  it('refuses to shrink the root volume or to cross CPU architectures in place', async () => {
    await expect(driverFor(fakeAws(liveBox())).applyComputeChanges({ config: config({ disk: { size: 10 } }), environment: 'production', dryRun: true }))
      .rejects.toThrow(/Refusing to shrink the root volume of i-live: 20 GB to 10 GB/)
    const plan = await driverFor(fakeAws(liveBox())).applyComputeChanges({ config: config({ size: 'm7g.xlarge', resize: {} }), environment: 'production', dryRun: true })
    expect(plan.changes.at(-1)).toMatchObject({ action: 'hold', detail: expect.stringContaining('changes CPU architecture') })
  })

  it('plans and applies declared EBS volumes through the shared storage agent', async () => {
    const handlers = liveBox(live({ Placement: { AvailabilityZone: 'us-east-1a' } }), {
      describeVolumes: (options: { VolumeIds?: string[], Filters?: unknown }) => {
        if (options.VolumeIds?.[0] === 'vol-root') return { Volumes: [{ VolumeId: 'vol-root', Size: 20 }] }
        if (options.VolumeIds) return { Volumes: [{ VolumeId: options.VolumeIds[0], State: 'available', Attachments: [{ InstanceId: 'i-live', State: 'attached' }], Tags: tags }] }
        return { Volumes: [] }
      },
      createVolume: () => ({ VolumeId: 'vol-data' }),
    })
    const cfg = config({ volumes: { data: { size: 150, mountPath: '/data' } } })
    const dry = fakeAws(handlers)
    const plan = await driverFor(dry).applyComputeChanges({ config: cfg, environment: 'production', dryRun: true })
    expect(plan.changes.filter(change => change.resource === 'acme-production-data').map(change => change.action)).toEqual(['create', 'attach', 'mount'])
    expect(dry.callsTo('ec2', 'createVolume')).toHaveLength(0)

    const aws = fakeAws(handlers)
    await driverFor(aws).applyComputeChanges({ config: cfg, environment: 'production' })
    expect(aws.callsTo('ec2', 'createVolume')).toHaveLength(1)
    const script = commandsOf(aws)
    expect(script).toContain('compute-storage.mjs')
    expect(script).toContain('/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_voldata')
  })

  it('reports nothing to do when config already matches', async () => {
    const plan = await driverFor(fakeAws(liveBox())).applyComputeChanges({ config: config({ disk: { size: 20 } }), environment: 'production', dryRun: true })
    expect(plan.changes).toEqual([])
  })
})

describe('box CloudWatch alarms', () => {
  it('builds status-check alarms with EC2 recover by default, and an opt-in CPU alarm', () => {
    const alarms = buildBoxAlarms({ slug: 'acme', environment: 'production', region: 'us-east-1', instanceId: 'i-1', alarms: { cpu: { threshold: 85 } }, topicArn: 'arn:aws:sns:us-east-1:1:acme-production-alarms' })
    expect(alarms.map(alarm => alarm.AlarmName)).toEqual(['acme-production-box-instance-status-check', 'acme-production-box-system-status-check', 'acme-production-box-cpu'])
    const system = alarms[1]!
    expect(system).toMatchObject({ Namespace: 'AWS/EC2', MetricName: 'StatusCheckFailed_System', Statistic: 'Maximum', Threshold: 1, Period: 60, EvaluationPeriods: 2, Dimensions: [{ Name: 'InstanceId', Value: 'i-1' }] })
    expect(system.AlarmActions).toEqual(['arn:aws:automate:us-east-1:ec2:recover', 'arn:aws:sns:us-east-1:1:acme-production-alarms'])
    expect(alarms[2]).toMatchObject({ MetricName: 'CPUUtilization', Threshold: 85, Period: 300, EvaluationPeriods: 3 })
    expect(system.Tags).toContainEqual({ Key: 'Project', Value: 'acme' })
  })

  it('sums the bytes a box sends per hour for the network-out alarm', () => {
    const alarms = buildBoxAlarms({ slug: 'acme', environment: 'production', region: 'us-east-1', instanceId: 'i-1', alarms: { instanceStatusCheck: false, systemStatusCheck: false, networkOut: { gigabytes: 20 } } })
    expect(alarms).toHaveLength(1)
    expect(alarms[0]).toMatchObject({ AlarmName: 'acme-production-box-network-out', MetricName: 'NetworkOut', Statistic: 'Sum', Threshold: 20e9, Period: 3600, EvaluationPeriods: 1, TreatMissingData: 'notBreaching' })
    expect(() => buildBoxAlarms({ slug: 'acme', environment: 'production', region: 'us-east-1', instanceId: 'i-1', alarms: { networkOut: { gigabytes: 0 } } })).toThrow(/gigabytes/)
  })

  it('can turn alarms and recovery off and rejects malformed periods', () => {
    const alarms = buildBoxAlarms({ slug: 'acme', environment: 'production', region: 'us-east-1', instanceId: 'i-1', alarms: { instanceStatusCheck: false, systemStatusCheck: { recover: false } } })
    expect(alarms.map(alarm => alarm.AlarmName)).toEqual(['acme-production-box-system-status-check'])
    expect(alarms[0]!.AlarmActions).toEqual([])
    expect(() => buildBoxAlarms({ slug: 'acme', environment: 'production', region: 'us-east-1', instanceId: 'i-1', alarms: { cpu: { periodSeconds: 45 } } })).toThrow(/periodSeconds/)
  })

  it('creates the alarms on provision with an email topic and deletes ones removed from config', async () => {
    const aws = fakeAws(freshAccountHandlers({
      sns: {
        createTopic: () => ({ TopicArn: 'arn:aws:sns:us-east-1:1:acme-production-alarms' }),
        listSubscriptionsByTopic: () => ({ Subscriptions: [{ Protocol: 'email', Endpoint: 'ops@acme.test' }] }),
      },
      cloudwatch: {
        describeAlarms: () => [{ AlarmName: 'acme-production-box-instance-status-check' }, { AlarmName: 'acme-production-box-cpu' }],
      },
    }))
    const cfg = config({ monitoring: { alarms: { notify: { emails: ['ops@acme.test', 'oncall@acme.test'] } } } })
    await driverFor(aws).provisionComputeInfrastructure({ config: cfg, environment: 'production' })
    const put = aws.callsTo('cloudwatch', 'putMetricAlarm').map(call => call.args[0])
    expect(put.map(alarm => alarm.AlarmName)).toEqual(['acme-production-box-instance-status-check', 'acme-production-box-system-status-check'])
    expect(put[0].Dimensions).toEqual([{ Name: 'InstanceId', Value: 'i-new' }])
    expect(put[0].AlarmActions).toEqual(['arn:aws:sns:us-east-1:1:acme-production-alarms'])
    // Only the address not yet subscribed is subscribed.
    expect(aws.callsTo('sns', 'subscribe').map(call => call.args[0].Endpoint)).toEqual(['oncall@acme.test'])
    expect(aws.callsTo('cloudwatch', 'deleteAlarms')[0]!.args[0]).toEqual(['acme-production-box-cpu'])
  })

  it('removes every box alarm when the section is dropped', async () => {
    const aws = fakeAws(freshAccountHandlers({ cloudwatch: { describeAlarms: () => [{ AlarmName: 'acme-production-box-system-status-check' }] } }))
    await driverFor(aws).provisionComputeInfrastructure({ config: config(), environment: 'production' })
    expect(aws.callsTo('cloudwatch', 'putMetricAlarm')).toHaveLength(0)
    expect(aws.callsTo('cloudwatch', 'deleteAlarms')[0]!.args[0]).toEqual(['acme-production-box-system-status-check'])
  })
})

describe('AWS Budget', () => {
  const declared = (budget: NonNullable<NonNullable<CloudConfig['infrastructure']>['budget']>): CloudConfig => ({ ...config(), infrastructure: { compute: {}, budget } })
  const budgetsOf = (aws: FakeAws): BudgetsApi => aws.client<BudgetsApi>('budgets')('us-east-1')

  it('builds a monthly cost budget scoped to the project tag with actual and forecast thresholds', () => {
    const { budget, notifications } = buildAwsBudget('acme', { monthly: 400, notify: { emails: ['ops@acme.test'], topicArn: 'arn:aws:sns:us-east-1:1:acme-production-alarms' } }, true)
    expect(budget).toEqual({ BudgetName: 'ts-cloud-acme', BudgetLimit: { Amount: '400', Unit: 'USD' }, TimeUnit: 'MONTHLY', BudgetType: 'COST', CostFilters: { TagKeyValue: ['user:Project$acme'] }, CostTypes: { IncludeCredit: false, IncludeRefund: false } })
    expect(buildAwsBudget('acme', { monthly: 400, includeCredits: true, notify: { emails: ['ops@acme.test'] } }, true).budget.CostTypes).toEqual({ IncludeCredit: true, IncludeRefund: true })
    expect(notifications.map(n => `${n.Notification.NotificationType} ${n.Notification.Threshold}`)).toEqual(['ACTUAL 80', 'ACTUAL 100', 'FORECASTED 100'])
    expect(notifications[0]!.Subscribers).toEqual([{ SubscriptionType: 'EMAIL', Address: 'ops@acme.test' }, { SubscriptionType: 'SNS', Address: 'arn:aws:sns:us-east-1:1:acme-production-alarms' }])
    expect(buildAwsBudget('acme', { monthly: 400, notify: { emails: ['ops@acme.test'] } }, false).budget.CostFilters).toBeUndefined()
    expect(() => buildAwsBudget('acme', { monthly: 0, notify: { emails: ['ops@acme.test'] } }, true)).toThrow(/positive/)
    expect(() => buildAwsBudget('acme', { monthly: 10, notify: {} }, true)).toThrow(/at least one/)
  })

  it('creates the budget on provision', async () => {
    const aws = fakeAws(freshAccountHandlers())
    await driverFor(aws).provisionComputeInfrastructure({ config: declared({ monthly: 400, thresholds: [50, { percent: 90, forecast: true }], notify: { emails: ['ops@acme.test'] } }), environment: 'production' })
    const [accountId, budget, notifications] = aws.callsTo('budgets', 'createBudget')[0]!.args
    expect(accountId).toBe('123456789012')
    expect(budget.BudgetLimit).toEqual({ Amount: '400', Unit: 'USD' })
    expect(notifications.map((n: any) => n.Notification.NotificationType)).toEqual(['ACTUAL', 'FORECASTED'])
  })

  it('updates the amount in place and converges notifications', async () => {
    const aws = fakeAws(freshAccountHandlers({
      budgets: {
        describeBudget: () => ({ BudgetName: 'ts-cloud-acme' }),
        describeNotificationsForBudget: () => [
          { NotificationType: 'ACTUAL', ComparisonOperator: 'GREATER_THAN', Threshold: 80, ThresholdType: 'PERCENTAGE' },
          { NotificationType: 'ACTUAL', ComparisonOperator: 'GREATER_THAN', Threshold: 50, ThresholdType: 'PERCENTAGE' },
        ],
        describeSubscribersForNotification: () => [{ SubscriptionType: 'EMAIL', Address: 'ops@acme.test' }],
      },
    }))
    const report = await reconcileAwsBudget(budgetsOf(aws), '123456789012', declared({ monthly: 600, thresholds: [80, 100], notify: { emails: ['ops@acme.test'] } }), () => {})
    expect(aws.callsTo('budgets', 'createBudget')).toHaveLength(0)
    expect(aws.callsTo('budgets', 'updateBudget')[0]!.args[1].BudgetLimit.Amount).toBe('600')
    expect(report).toEqual(['updated budget ts-cloud-acme', 'removed notification ACTUAL|GREATER_THAN|50|PERCENTAGE', 'added notification ACTUAL|GREATER_THAN|100|PERCENTAGE'])
  })

  it('removes the budget with its declaration, and falls back to account-wide with a warning when the tag is inactive', async () => {
    const existing = fakeAws(freshAccountHandlers({ budgets: { describeBudget: () => ({ BudgetName: 'ts-cloud-acme' }) } }))
    expect(await reconcileAwsBudget(budgetsOf(existing), '1', config())).toEqual(['deleted budget ts-cloud-acme'])
    expect(existing.callsTo('budgets', 'deleteBudget')[0]!.args).toEqual(['1', 'ts-cloud-acme'])

    const denied = fakeAws({ budgets: { describeBudget: () => { throw new Error('AccessDeniedException: not authorized') } } })
    expect(await reconcileAwsBudget(budgetsOf(denied), '1', config())).toEqual([])

    const warnings: string[] = []
    const inactive = fakeAws(freshAccountHandlers({ budgets: { isCostAllocationTagActive: () => false } }))
    await reconcileAwsBudget(budgetsOf(inactive), '1', declared({ monthly: 50, notify: { emails: ['ops@acme.test'] } }), message => warnings.push(message))
    expect(inactive.callsTo('budgets', 'createBudget')[0]!.args[1].CostFilters).toBeUndefined()
    expect(warnings[0]).toMatch(/not active.*whole account/)
  })
})
