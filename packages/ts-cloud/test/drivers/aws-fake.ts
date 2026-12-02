/**
 * A recording stand-in for the AWS service clients the AWS driver builds.
 *
 * Every method call is recorded as `{ service, method, args }`. A test answers
 * the calls it cares about through `handlers`; anything else resolves to `{}`,
 * so a test only spells out the part of AWS its assertion depends on.
 */

export interface AwsCall {
  service: string
  method: string
  args: any[]
}

export type AwsHandlers = Record<string, Record<string, (...args: any[]) => unknown>>

export interface FakeAws {
  calls: AwsCall[]
  /** Calls to `service.method`, in order. */
  callsTo: (service: string, method: string) => AwsCall[]
  /** A client factory for one service, as the driver options take it. */
  client: <T>(service: string) => (region: string) => T
  /** Regions each service's client was built for. */
  regions: Record<string, string[]>
}

export function fakeAws(handlers: AwsHandlers = {}): FakeAws {
  const calls: AwsCall[] = []
  const regions: Record<string, string[]> = {}
  const client = <T>(service: string) => (region: string): T => {
    ;(regions[service] ??= []).push(region)
    return new Proxy({}, {
      get: (_target, method: string | symbol) => {
        if (typeof method !== 'string' || method === 'then') return undefined
        return async (...args: any[]) => {
          calls.push({ service, method, args })
          const handler = handlers[service]?.[method]
          return handler ? handler(...args) : {}
        }
      },
    }) as T
  }
  return {
    calls,
    regions,
    client,
    callsTo: (service, method) => calls.filter(call => call.service === service && call.method === method),
  }
}

/** Handlers for an empty account in which provisioning creates a fresh box. */
export function freshAccountHandlers(overrides: AwsHandlers = {}): AwsHandlers {
  const base: AwsHandlers = {
    ec2: {
      describeInstances: () => ({ Reservations: [] }),
      describeVpcs: () => ({ Vpcs: [{ VpcId: 'vpc-1', IsDefault: true }] }),
      describeSubnets: () => ({ Subnets: [{ SubnetId: 'subnet-1', VpcId: 'vpc-1', MapPublicIpOnLaunch: true, AvailabilityZone: 'us-east-1a' }] }),
      describeSecurityGroups: () => ({ SecurityGroups: [] }),
      createSecurityGroup: () => ({ GroupId: 'sg-1' }),
      describeImages: (options: { ImageIds: string[] }) => ({ Images: options.ImageIds.map(id => ({ ImageId: id, Architecture: 'x86_64', RootDeviceName: '/dev/sda1', BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeSize: 8 } }] })) }),
      runInstances: () => ({ Instances: [{ InstanceId: 'i-new' }] }),
      describeAddresses: () => ({ Addresses: [] }),
      allocateAddress: () => ({ AllocationId: 'eipalloc-new', PublicIp: '198.51.100.99' }),
      waitForInstanceState: () => ({ InstanceId: 'i-new', PublicIpAddress: '203.0.113.10', Placement: { AvailabilityZone: 'us-east-1a' } }),
    },
    ssm: {
      getParameter: () => ({ Parameter: { Value: 'ami-ubuntu' } }),
    },
    s3: {
      headBucket: () => ({ exists: false }),
    },
    cloudwatch: {
      describeAlarms: () => [],
    },
    dlm: {
      getLifecyclePolicies: () => [],
    },
    budgets: {
      describeBudget: () => null,
      isCostAllocationTagActive: () => true,
      describeNotificationsForBudget: () => [],
    },
    iam: {
      getRole: () => {
        throw new Error('NoSuchEntity: The role cannot be found.')
      },
      getInstanceProfile: () => {
        throw new Error('NoSuchEntity: Instance Profile cannot be found.')
      },
      listInstanceProfilesForRole: () => ({ InstanceProfiles: [] }),
      listRoleTags: () => ({ Tags: [] }),
    },
    cfn: {
      getStackOutputs: () => {
        throw new Error('Stack with id acme-production does not exist')
      },
    },
  }
  for (const [service, methods] of Object.entries(overrides))
    base[service] = { ...base[service], ...methods }
  return base
}
