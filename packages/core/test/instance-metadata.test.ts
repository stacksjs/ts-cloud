/**
 * Every EC2 instance the Compute module builds answers its metadata service
 * to token-carrying requests only (IMDSv2), so a request forged through the
 * app cannot read the instance role's credentials (stacksjs/stacks#3624).
 */
import { describe, expect, it } from 'bun:test'
import { Compute, IMDSV2_REQUIRED } from '../src/modules/compute'

const required = { HttpTokens: 'required', HttpEndpoint: 'enabled' } as const
const base = { slug: 'my-app', environment: 'production' as const }

describe('instance metadata options', () => {
  it('requires a session token and keeps the endpoint on', () => {
    expect(IMDSV2_REQUIRED).toEqual(required)
    expect(Object.isFrozen(IMDSV2_REQUIRED)).toBe(true)
  })

  it('a server requires IMDSv2', () => {
    expect(Compute.createServer(base).instance.Properties.MetadataOptions).toEqual(required)
  })

  it('a launch configuration requires IMDSv2', () => {
    const { launchConfiguration } = Compute.createLaunchConfiguration({ ...base, imageId: 'ami-12345678', instanceType: 't3.small' })
    expect(launchConfiguration.Properties.MetadataOptions).toEqual(required)
  })

  it('a jump box requires IMDSv2', () => {
    const { instance } = Compute.createJumpBox({ ...base, vpcId: 'vpc-1', subnetId: 'subnet-1' })
    expect(instance.Properties.MetadataOptions).toEqual(required)
  })

  it('the app server requires IMDSv2', () => {
    const { instance } = Compute.createServerModeStack({ ...base, vpcId: 'vpc-1', subnetId: 'subnet-1' })
    expect(instance.Properties.MetadataOptions).toEqual(required)
  })

  it('leaves the hop limit as the instance has it', () => {
    // A hop limit of 1 would cut off a container on the box that uses the role.
    const { instance } = Compute.createServerModeStack({ ...base, vpcId: 'vpc-1', subnetId: 'subnet-1' })
    expect(instance.Properties.MetadataOptions).not.toHaveProperty('HttpPutResponseHopLimit')
  })

  it('gives each instance its own copy of the options', () => {
    const first = Compute.createServer(base).instance.Properties.MetadataOptions!
    first.HttpTokens = 'optional'
    expect(Compute.createServer(base).instance.Properties.MetadataOptions).toEqual(required)
  })
})
