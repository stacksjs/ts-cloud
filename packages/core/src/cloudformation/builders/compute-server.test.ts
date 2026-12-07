/**
 * The role of a server the CloudFormation builder makes
 * (stacksjs/stacks#3624).
 */
import { describe, expect, it } from 'bun:test'
import { CloudFormationBuilder } from '../builder'

function build() {
  return new CloudFormationBuilder({
    project: { name: 'App', slug: 'app', region: 'us-east-1' },
    environments: { production: { type: 'production' } },
    infrastructure: {
      network: { vpc: { availabilityZones: 2, natGateways: 1 } },
      compute: { server: { instanceType: 't3.small' } },
    },
  }).build()
}

describe('the role of a server built by CloudFormationBuilder', () => {
  it('is the role the launch template\'s instances run as', () => {
    const { Resources } = build()

    expect(Resources.EC2InstanceRole!.Type).toBe('AWS::IAM::Role')
    expect(Resources.EC2InstanceProfile!.Properties!.Roles).toEqual([{ Ref: 'EC2InstanceRole' }])
    expect(JSON.stringify(Resources.LaunchTemplate!.Properties!.LaunchTemplateData.IamInstanceProfile)).toContain('EC2InstanceProfile')
  })

  it('carries the agent policy that reads no parameters, beside the CloudWatch agent\'s', () => {
    // AmazonSSMManagedInstanceCore, which it carried, is the same policy with
    // ssm:GetParameter(s) on every parameter in the account.
    expect(build().Resources.EC2InstanceRole!.Properties!.ManagedPolicyArns).toEqual([
      'arn:aws:iam::aws:policy/AmazonSSMManagedEC2InstanceDefaultPolicy',
      'arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy',
    ])
  })

  it('has no inline policy: what the app reaches is the project\'s to add', () => {
    expect(build().Resources.EC2InstanceRole!.Properties!.Policies).toBeUndefined()
  })
})
