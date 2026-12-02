/**
 * AWS EC2 Client
 * Manages EC2 instances, VPCs, security groups, and related resources using direct API calls
 */
import { AWSClient } from './client'
import { isTrue } from './xml-result'

export interface Instance {
  InstanceId?: string
  ImageId?: string
  InstanceType?: string
  State?: {
    Code?: number
    Name?: 'pending' | 'running' | 'shutting-down' | 'terminated' | 'stopping' | 'stopped'
  }
  PrivateIpAddress?: string
  PublicIpAddress?: string
  /**
   * First public IPv6 address across the instance's network interfaces. EC2
   * carries IPv6 per-ENI rather than on the instance, so this is flattened out
   * of `networkInterfaceSet` for callers that just want "the box's v6".
   */
  Ipv6Address?: string
  SubnetId?: string
  VpcId?: string
  SecurityGroups?: { GroupId?: string; GroupName?: string }[]
  Tags?: { Key?: string; Value?: string }[]
  LaunchTime?: string
  Placement?: {
    AvailabilityZone?: string
    Tenancy?: string
  }
  Architecture?: string
  RootDeviceType?: string
  RootDeviceName?: string
  BlockDeviceMappings?: {
    DeviceName?: string
    Ebs?: {
      VolumeId?: string
      Status?: string
      AttachTime?: string
      DeleteOnTermination?: boolean
    }
  }[]
  IamInstanceProfile?: {
    Arn?: string
    Id?: string
  }
}

export interface Vpc {
  VpcId?: string
  CidrBlock?: string
  State?: 'pending' | 'available'
  DhcpOptionsId?: string
  InstanceTenancy?: string
  IsDefault?: boolean
  Tags?: { Key?: string; Value?: string }[]
}

export interface Subnet {
  SubnetId?: string
  VpcId?: string
  CidrBlock?: string
  AvailabilityZone?: string
  AvailableIpAddressCount?: number
  State?: 'pending' | 'available'
  MapPublicIpOnLaunch?: boolean
  Tags?: { Key?: string; Value?: string }[]
}

export interface SecurityGroup {
  GroupId?: string
  GroupName?: string
  Description?: string
  VpcId?: string
  IpPermissions?: IpPermission[]
  IpPermissionsEgress?: IpPermission[]
  Tags?: { Key?: string; Value?: string }[]
}

export interface IpPermission {
  IpProtocol?: string
  FromPort?: number
  ToPort?: number
  IpRanges?: { CidrIp?: string; Description?: string }[]
  Ipv6Ranges?: { CidrIpv6?: string; Description?: string }[]
  UserIdGroupPairs?: { GroupId?: string; UserId?: string; Description?: string }[]
}

export interface InternetGateway {
  InternetGatewayId?: string
  Attachments?: { VpcId?: string; State?: string }[]
  Tags?: { Key?: string; Value?: string }[]
}

export interface RouteTable {
  RouteTableId?: string
  VpcId?: string
  Routes?: {
    DestinationCidrBlock?: string
    GatewayId?: string
    NatGatewayId?: string
    State?: string
  }[]
  Associations?: {
    RouteTableAssociationId?: string
    SubnetId?: string
    Main?: boolean
  }[]
  Tags?: { Key?: string; Value?: string }[]
}

export interface Address {
  PublicIp?: string
  AllocationId?: string
  AssociationId?: string
  InstanceId?: string
  NetworkInterfaceId?: string
  PrivateIpAddress?: string
  Domain?: 'vpc' | 'standard'
  Tags?: { Key?: string; Value?: string }[]
}

export interface Image {
  ImageId?: string
  Name?: string
  /** `arm64`, `x86_64`, `i386`, `x86_64_mac` or `arm64_mac`. */
  Architecture?: string
  RootDeviceName?: string
  BlockDeviceMappings?: {
    DeviceName?: string
    Ebs?: { SnapshotId?: string; VolumeSize?: number; VolumeType?: string }
  }[]
}

export interface Volume {
  VolumeId?: string
  Size?: number
  VolumeType?: string
  Iops?: number
  Throughput?: number
  Encrypted?: boolean
  AvailabilityZone?: string
  /** `creating`, `available`, `in-use`, `deleting`, `deleted`, `error`. */
  State?: string
  Attachments?: { InstanceId?: string; Device?: string; State?: string; DeleteOnTermination?: boolean }[]
  Tags?: { Key?: string; Value?: string }[]
}

export interface ConsoleOutput {
  InstanceId?: string
  Output?: string
  Timestamp?: string
}

export interface InstanceStatus {
  InstanceId?: string
  InstanceState?: {
    Code?: number
    Name?: string
  }
  InstanceStatus?: {
    Status?: string
    Details?: { Name?: string; Status?: string }[]
  }
  SystemStatus?: {
    Status?: string
    Details?: { Name?: string; Status?: string }[]
  }
}

/**
 * EC2 client using direct API calls
 */
export class EC2Client {
  private client: AWSClient
  private region: string

  constructor(region: string = 'us-east-1') {
    this.region = region
    this.client = new AWSClient()
  }

  /**
   * Describe EC2 instances
   */
  async describeInstances(options?: {
    InstanceIds?: string[]
    Filters?: { Name: string; Values: string[] }[]
    MaxResults?: number
    NextToken?: string
  }): Promise<{
    Reservations?: {
      ReservationId?: string
      Instances?: Instance[]
    }[]
    NextToken?: string
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeInstances',
      Version: '2016-11-15',
    }

    if (options?.InstanceIds) {
      options.InstanceIds.forEach((id, i) => {
        params[`InstanceId.${i + 1}`] = id
      })
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    if (options?.MaxResults) {
      params.MaxResults = String(options.MaxResults)
    }

    if (options?.NextToken) {
      params.NextToken = options.NextToken
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    // Handle EC2 XML response wrapper
    const response = result.DescribeInstancesResponse || result

    return {
      Reservations: this.parseReservations(response.reservationSet?.item),
      NextToken: response.nextToken,
    }
  }

  /**
   * Get a single instance by ID
   */
  async getInstance(instanceId: string): Promise<Instance | undefined> {
    const result = await this.describeInstances({ InstanceIds: [instanceId] })
    return result.Reservations?.[0]?.Instances?.[0]
  }

  /**
   * Get console output from an EC2 instance
   */
  async getConsoleOutput(instanceId: string, latest?: boolean): Promise<ConsoleOutput> {
    const params: Record<string, string> = {
      Action: 'GetConsoleOutput',
      Version: '2016-11-15',
      InstanceId: instanceId,
    }

    if (latest) {
      params.Latest = 'true'
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    // Handle EC2 XML response wrapper
    const response = result.GetConsoleOutputResponse || result

    return {
      InstanceId: response.instanceId,
      Output: response.output,
      Timestamp: response.timestamp,
    }
  }

  /**
   * Get console output decoded (convenience method)
   */
  async getConsoleOutputDecoded(
    instanceId: string,
    options?: {
      latest?: boolean
      tailLines?: number
    },
  ): Promise<string> {
    const result = await this.getConsoleOutput(instanceId, options?.latest)

    if (!result.Output) {
      return 'No console output available yet'
    }

    // Decode base64
    const decoded = Buffer.from(result.Output, 'base64').toString('utf-8')

    if (options?.tailLines) {
      const lines = decoded.split('\n')
      return lines.slice(-options.tailLines).join('\n')
    }

    return decoded
  }

  /**
   * Describe instance status
   */
  async describeInstanceStatus(options?: {
    InstanceIds?: string[]
    IncludeAllInstances?: boolean
    Filters?: { Name: string; Values: string[] }[]
  }): Promise<{
    InstanceStatuses?: InstanceStatus[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeInstanceStatus',
      Version: '2016-11-15',
    }

    if (options?.InstanceIds) {
      options.InstanceIds.forEach((id, i) => {
        params[`InstanceId.${i + 1}`] = id
      })
    }

    if (options?.IncludeAllInstances) {
      params.IncludeAllInstances = 'true'
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      InstanceStatuses: this.parseArray(result.instanceStatusSet?.item).map((item: any) => ({
        InstanceId: item.instanceId,
        InstanceState: item.instanceState
          ? {
              Code: Number.parseInt(item.instanceState.code),
              Name: item.instanceState.name,
            }
          : undefined,
        InstanceStatus: item.instanceStatus
          ? {
              Status: item.instanceStatus.status,
              Details: this.parseArray(item.instanceStatus.details?.item).map((d: any) => ({
                Name: d.name,
                Status: d.status,
              })),
            }
          : undefined,
        SystemStatus: item.systemStatus
          ? {
              Status: item.systemStatus.status,
              Details: this.parseArray(item.systemStatus.details?.item).map((d: any) => ({
                Name: d.name,
                Status: d.status,
              })),
            }
          : undefined,
      })),
    }
  }

  /**
   * Start instances
   */
  async startInstances(instanceIds: string[]): Promise<{
    StartingInstances?: { InstanceId?: string; CurrentState?: { Name?: string }; PreviousState?: { Name?: string } }[]
  }> {
    const params: Record<string, string> = {
      Action: 'StartInstances',
      Version: '2016-11-15',
    }

    instanceIds.forEach((id, i) => {
      params[`InstanceId.${i + 1}`] = id
    })

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      StartingInstances: this.parseArray(result.instancesSet?.item).map((item: any) => ({
        InstanceId: item.instanceId,
        CurrentState: item.currentState ? { Name: item.currentState.name } : undefined,
        PreviousState: item.previousState ? { Name: item.previousState.name } : undefined,
      })),
    }
  }

  /**
   * Stop instances
   */
  async stopInstances(
    instanceIds: string[],
    force?: boolean,
  ): Promise<{
    StoppingInstances?: { InstanceId?: string; CurrentState?: { Name?: string }; PreviousState?: { Name?: string } }[]
  }> {
    const params: Record<string, string> = {
      Action: 'StopInstances',
      Version: '2016-11-15',
    }

    instanceIds.forEach((id, i) => {
      params[`InstanceId.${i + 1}`] = id
    })

    if (force) {
      params.Force = 'true'
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      StoppingInstances: this.parseArray(result.instancesSet?.item).map((item: any) => ({
        InstanceId: item.instanceId,
        CurrentState: item.currentState ? { Name: item.currentState.name } : undefined,
        PreviousState: item.previousState ? { Name: item.previousState.name } : undefined,
      })),
    }
  }

  /**
   * Reboot instances
   */
  async rebootInstances(instanceIds: string[]): Promise<void> {
    const params: Record<string, string> = {
      Action: 'RebootInstances',
      Version: '2016-11-15',
    }

    instanceIds.forEach((id, i) => {
      params[`InstanceId.${i + 1}`] = id
    })

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /**
   * Terminate instances
   */
  async terminateInstances(instanceIds: string[]): Promise<{
    TerminatingInstances?: {
      InstanceId?: string
      CurrentState?: { Name?: string }
      PreviousState?: { Name?: string }
    }[]
  }> {
    const params: Record<string, string> = {
      Action: 'TerminateInstances',
      Version: '2016-11-15',
    }

    instanceIds.forEach((id, i) => {
      params[`InstanceId.${i + 1}`] = id
    })

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      TerminatingInstances: this.parseArray(result.instancesSet?.item).map((item: any) => ({
        InstanceId: item.instanceId,
        CurrentState: item.currentState ? { Name: item.currentState.name } : undefined,
        PreviousState: item.previousState ? { Name: item.previousState.name } : undefined,
      })),
    }
  }

  /**
   * Create an AMI from a running instance (golden-image bake without Packer).
   * `noReboot: true` snapshots the live root volume without rebooting.
   */
  async createImage(options: {
    InstanceId: string
    Name: string
    Description?: string
    NoReboot?: boolean
    TagSpecifications?: { ResourceType: string; Tags: { Key: string; Value: string }[] }[]
  }): Promise<{ ImageId?: string }> {
    const params: Record<string, string> = {
      Action: 'CreateImage',
      Version: '2016-11-15',
      InstanceId: options.InstanceId,
      Name: options.Name,
    }
    if (options.Description) params.Description = options.Description
    if (options.NoReboot !== undefined) params.NoReboot = String(options.NoReboot)
    if (options.TagSpecifications) {
      options.TagSpecifications.forEach((spec, i) => {
        params[`TagSpecification.${i + 1}.ResourceType`] = spec.ResourceType
        spec.Tags.forEach((tag, j) => {
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Key`] = tag.Key
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Value`] = tag.Value
        })
      })
    }
    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    })
    const response = result.CreateImageResponse || result
    return { ImageId: response.imageId }
  }

  /** Deregister an AMI (cleanup). */
  async deregisterImage(imageId: string): Promise<void> {
    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ Action: 'DeregisterImage', Version: '2016-11-15', ImageId: imageId }).toString(),
    })
  }

  /**
   * Describe VPCs
   */
  async describeVpcs(options?: { VpcIds?: string[]; Filters?: { Name: string; Values: string[] }[] }): Promise<{
    Vpcs?: Vpc[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeVpcs',
      Version: '2016-11-15',
    }

    if (options?.VpcIds) {
      options.VpcIds.forEach((id, i) => {
        params[`VpcId.${i + 1}`] = id
      })
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      Vpcs: this.parseArray(result.vpcSet?.item).map((item: any) => ({
        VpcId: item.vpcId,
        CidrBlock: item.cidrBlock,
        State: item.state,
        DhcpOptionsId: item.dhcpOptionsId,
        InstanceTenancy: item.instanceTenancy,
        IsDefault: isTrue(item.isDefault),
        Tags: this.parseTags(item.tagSet?.item),
      })),
    }
  }

  /**
   * Describe Subnets
   */
  async describeSubnets(options?: { SubnetIds?: string[]; Filters?: { Name: string; Values: string[] }[] }): Promise<{
    Subnets?: Subnet[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeSubnets',
      Version: '2016-11-15',
    }

    if (options?.SubnetIds) {
      options.SubnetIds.forEach((id, i) => {
        params[`SubnetId.${i + 1}`] = id
      })
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      Subnets: this.parseArray(result.subnetSet?.item).map((item: any) => ({
        SubnetId: item.subnetId,
        VpcId: item.vpcId,
        CidrBlock: item.cidrBlock,
        AvailabilityZone: item.availabilityZone,
        AvailableIpAddressCount: Number.parseInt(item.availableIpAddressCount),
        State: item.state,
        MapPublicIpOnLaunch: isTrue(item.mapPublicIpOnLaunch),
        Tags: this.parseTags(item.tagSet?.item),
      })),
    }
  }

  /**
   * Describe Security Groups
   */
  async describeSecurityGroups(options?: {
    GroupIds?: string[]
    GroupNames?: string[]
    Filters?: { Name: string; Values: string[] }[]
  }): Promise<{
    SecurityGroups?: SecurityGroup[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeSecurityGroups',
      Version: '2016-11-15',
    }

    if (options?.GroupIds) {
      options.GroupIds.forEach((id, i) => {
        params[`GroupId.${i + 1}`] = id
      })
    }

    if (options?.GroupNames) {
      options.GroupNames.forEach((name, i) => {
        params[`GroupName.${i + 1}`] = name
      })
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      SecurityGroups: this.parseArray(result.securityGroupInfo?.item).map((item: any) => ({
        GroupId: item.groupId,
        GroupName: item.groupName,
        Description: item.groupDescription,
        VpcId: item.vpcId,
        IpPermissions: this.parseIpPermissions(item.ipPermissions?.item),
        IpPermissionsEgress: this.parseIpPermissions(item.ipPermissionsEgress?.item),
        Tags: this.parseTags(item.tagSet?.item),
      })),
    }
  }

  /**
   * Describe Internet Gateways
   */
  async describeInternetGateways(options?: {
    InternetGatewayIds?: string[]
    Filters?: { Name: string; Values: string[] }[]
  }): Promise<{
    InternetGateways?: InternetGateway[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeInternetGateways',
      Version: '2016-11-15',
    }

    if (options?.InternetGatewayIds) {
      options.InternetGatewayIds.forEach((id, i) => {
        params[`InternetGatewayId.${i + 1}`] = id
      })
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      InternetGateways: this.parseArray(result.internetGatewaySet?.item).map((item: any) => ({
        InternetGatewayId: item.internetGatewayId,
        Attachments: this.parseArray(item.attachmentSet?.item).map((a: any) => ({
          VpcId: a.vpcId,
          State: a.state,
        })),
        Tags: this.parseTags(item.tagSet?.item),
      })),
    }
  }

  /**
   * Describe Elastic IPs (Addresses)
   */
  async describeAddresses(options?: {
    AllocationIds?: string[]
    PublicIps?: string[]
    Filters?: { Name: string; Values: string[] }[]
  }): Promise<{
    Addresses?: Address[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeAddresses',
      Version: '2016-11-15',
    }

    if (options?.AllocationIds) {
      options.AllocationIds.forEach((id, i) => {
        params[`AllocationId.${i + 1}`] = id
      })
    }

    if (options?.PublicIps) {
      options.PublicIps.forEach((ip, i) => {
        params[`PublicIp.${i + 1}`] = ip
      })
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      Addresses: this.parseArray(result.addressesSet?.item).map((item: any) => ({
        PublicIp: item.publicIp,
        AllocationId: item.allocationId,
        AssociationId: item.associationId,
        InstanceId: item.instanceId,
        NetworkInterfaceId: item.networkInterfaceId,
        PrivateIpAddress: item.privateIpAddress,
        Domain: item.domain,
        Tags: this.parseTags(item.tagSet?.item),
      })),
    }
  }

  /**
   * Allocate Elastic IP
   */
  async allocateAddress(options?: {
    Domain?: 'vpc' | 'standard'
    TagSpecifications?: { ResourceType: string; Tags: { Key: string; Value: string }[] }[]
  }): Promise<{
    AllocationId?: string
    PublicIp?: string
    Domain?: string
  }> {
    const params: Record<string, string> = {
      Action: 'AllocateAddress',
      Version: '2016-11-15',
    }

    if (options?.Domain) {
      params.Domain = options.Domain
    }

    if (options?.TagSpecifications) {
      options.TagSpecifications.forEach((spec, i) => {
        params[`TagSpecification.${i + 1}.ResourceType`] = spec.ResourceType
        spec.Tags.forEach((tag, j) => {
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Key`] = tag.Key
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Value`] = tag.Value
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      AllocationId: result.allocationId,
      PublicIp: result.publicIp,
      Domain: result.domain,
    }
  }

  /**
   * Associate Elastic IP with instance
   */
  async associateAddress(options: {
    AllocationId?: string
    PublicIp?: string
    InstanceId?: string
    NetworkInterfaceId?: string
    PrivateIpAddress?: string
    AllowReassociation?: boolean
  }): Promise<{
    AssociationId?: string
  }> {
    const params: Record<string, string> = {
      Action: 'AssociateAddress',
      Version: '2016-11-15',
    }

    if (options.AllocationId) {
      params.AllocationId = options.AllocationId
    }

    if (options.PublicIp) {
      params.PublicIp = options.PublicIp
    }

    if (options.InstanceId) {
      params.InstanceId = options.InstanceId
    }

    if (options.NetworkInterfaceId) {
      params.NetworkInterfaceId = options.NetworkInterfaceId
    }

    if (options.PrivateIpAddress) {
      params.PrivateIpAddress = options.PrivateIpAddress
    }

    if (options.AllowReassociation) {
      params.AllowReassociation = 'true'
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    return {
      AssociationId: result.associationId,
    }
  }

  /**
   * Create tags for resources
   */
  async createTags(options: { Resources: string[]; Tags: { Key: string; Value: string }[] }): Promise<void> {
    const params: Record<string, string> = {
      Action: 'CreateTags',
      Version: '2016-11-15',
    }

    options.Resources.forEach((id, i) => {
      params[`ResourceId.${i + 1}`] = id
    })

    options.Tags.forEach((tag, i) => {
      params[`Tag.${i + 1}.Key`] = tag.Key
      params[`Tag.${i + 1}.Value`] = tag.Value
    })

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /**
   * Wait for instance to reach a specific state
   */
  async waitForInstanceState(
    instanceId: string,
    targetState: 'running' | 'stopped' | 'terminated',
    options?: {
      maxWaitMs?: number
      pollIntervalMs?: number
    },
  ): Promise<Instance | undefined> {
    const maxWait = options?.maxWaitMs || 300000 // 5 minutes
    const pollInterval = options?.pollIntervalMs || 5000 // 5 seconds
    const startTime = Date.now()

    while (Date.now() - startTime < maxWait) {
      // A freshly-launched instance id is not immediately describable (EC2
      // eventual consistency) — DescribeInstances can return
      // InvalidInstanceID.NotFound for a few seconds. Treat any transient
      // lookup error as "not ready yet" and keep polling.
      let instance: Instance | undefined
      try {
        instance = await this.getInstance(instanceId)
      } catch {
        instance = undefined
      }

      if (instance?.State?.Name === targetState) {
        return instance
      }

      await new Promise((resolve) => setTimeout(resolve, pollInterval))
    }

    return undefined
  }

  /**
   * Create a VPC
   */
  async createVpc(options: {
    CidrBlock: string
    InstanceTenancy?: string
    TagSpecifications?: { ResourceType: string; Tags: { Key: string; Value: string }[] }[]
  }): Promise<{
    Vpc?: Vpc
  }> {
    const params: Record<string, string> = {
      Action: 'CreateVpc',
      Version: '2016-11-15',
      CidrBlock: options.CidrBlock,
    }

    if (options.InstanceTenancy) {
      params.InstanceTenancy = options.InstanceTenancy
    }

    if (options.TagSpecifications) {
      options.TagSpecifications.forEach((spec, i) => {
        params[`TagSpecification.${i + 1}.ResourceType`] = spec.ResourceType
        spec.Tags.forEach((tag, j) => {
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Key`] = tag.Key
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Value`] = tag.Value
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    const response = result.CreateVpcResponse || result
    const vpc = response.vpc

    return {
      Vpc: vpc
        ? {
            VpcId: vpc.vpcId,
            CidrBlock: vpc.cidrBlock,
            State: vpc.state,
            DhcpOptionsId: vpc.dhcpOptionsId,
            InstanceTenancy: vpc.instanceTenancy,
            IsDefault: isTrue(vpc.isDefault),
            Tags: this.parseTags(vpc.tagSet?.item),
          }
        : undefined,
    }
  }

  /**
   * Create a Subnet
   */
  async createSubnet(options: {
    VpcId: string
    CidrBlock: string
    AvailabilityZone?: string
    TagSpecifications?: { ResourceType: string; Tags: { Key: string; Value: string }[] }[]
  }): Promise<{
    Subnet?: Subnet
  }> {
    const params: Record<string, string> = {
      Action: 'CreateSubnet',
      Version: '2016-11-15',
      VpcId: options.VpcId,
      CidrBlock: options.CidrBlock,
    }

    if (options.AvailabilityZone) {
      params.AvailabilityZone = options.AvailabilityZone
    }

    if (options.TagSpecifications) {
      options.TagSpecifications.forEach((spec, i) => {
        params[`TagSpecification.${i + 1}.ResourceType`] = spec.ResourceType
        spec.Tags.forEach((tag, j) => {
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Key`] = tag.Key
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Value`] = tag.Value
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    const response = result.CreateSubnetResponse || result
    const subnet = response.subnet

    return {
      Subnet: subnet
        ? {
            SubnetId: subnet.subnetId,
            VpcId: subnet.vpcId,
            CidrBlock: subnet.cidrBlock,
            AvailabilityZone: subnet.availabilityZone,
            AvailableIpAddressCount: subnet.availableIpAddressCount
              ? Number.parseInt(subnet.availableIpAddressCount)
              : undefined,
            State: subnet.state,
            MapPublicIpOnLaunch: isTrue(subnet.mapPublicIpOnLaunch),
            Tags: this.parseTags(subnet.tagSet?.item),
          }
        : undefined,
    }
  }

  /**
   * Modify a Subnet attribute
   */
  async modifySubnetAttribute(options: { SubnetId: string; MapPublicIpOnLaunch?: { Value: boolean } }): Promise<void> {
    const params: Record<string, string> = {
      Action: 'ModifySubnetAttribute',
      Version: '2016-11-15',
      SubnetId: options.SubnetId,
    }

    if (options.MapPublicIpOnLaunch !== undefined) {
      params['MapPublicIpOnLaunch.Value'] = String(options.MapPublicIpOnLaunch.Value)
    }

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /**
   * Import an SSH public key as an EC2 key pair, for a machine made with
   * `KeyName`. The private key never leaves the caller.
   */
  async importKeyPair(options: {
    KeyName: string
    PublicKeyMaterial: string
    TagSpecifications?: { ResourceType: string; Tags: { Key: string; Value: string }[] }[]
  }): Promise<{ KeyName?: string; KeyPairId?: string; KeyFingerprint?: string }> {
    const params: Record<string, string> = {
      Action: 'ImportKeyPair',
      Version: '2016-11-15',
      KeyName: options.KeyName,
      // The API takes the public key base64-encoded, whatever its format.
      PublicKeyMaterial: Buffer.from(options.PublicKeyMaterial.trim()).toString('base64'),
    }
    options.TagSpecifications?.forEach((spec, i) => {
      params[`TagSpecification.${i + 1}.ResourceType`] = spec.ResourceType
      spec.Tags.forEach((tag, j) => {
        params[`TagSpecification.${i + 1}.Tag.${j + 1}.Key`] = tag.Key
        params[`TagSpecification.${i + 1}.Tag.${j + 1}.Value`] = tag.Value
      })
    })

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    })
    const response = result.ImportKeyPairResponse || result
    return { KeyName: response.keyName, KeyPairId: response.keyPairId, KeyFingerprint: response.keyFingerprint }
  }

  /**
   * Delete an EC2 key pair by name. Deleting one that does not exist succeeds.
   */
  /** Key pairs, optionally filtered (e.g. by tag). */
  async describeKeyPairs(options: { Filters?: { Name: string; Values: string[] }[] } = {}): Promise<{ KeyPairs: Array<{ KeyName?: string; KeyPairId?: string; CreateTime?: string; Tags?: { Key: string; Value: string }[] }> }> {
    const params: Record<string, string> = { Action: 'DescribeKeyPairs', Version: '2016-11-15' }
    options.Filters?.forEach((filter, i) => {
      params[`Filter.${i + 1}.Name`] = filter.Name
      filter.Values.forEach((value, j) => { params[`Filter.${i + 1}.Value.${j + 1}`] = value })
    })
    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    })
    return {
      KeyPairs: this.parseArray(result?.keySet?.item).map((item: any) => ({
        KeyName: item.keyName,
        KeyPairId: item.keyPairId,
        CreateTime: item.createTime,
        Tags: this.parseArray(item.tagSet?.item).map((tag: any) => ({ Key: String(tag.key ?? ''), Value: String(tag.value ?? '') })),
      })),
    }
  }

  async deleteKeyPair(keyName: string): Promise<void> {
    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ Action: 'DeleteKeyPair', Version: '2016-11-15', KeyName: keyName }).toString(),
    })
  }

  /**
   * Create a Security Group
   */
  async createSecurityGroup(options: {
    GroupName: string
    Description: string
    VpcId?: string
    TagSpecifications?: { ResourceType: string; Tags: { Key: string; Value: string }[] }[]
  }): Promise<{
    GroupId?: string
  }> {
    const params: Record<string, string> = {
      Action: 'CreateSecurityGroup',
      Version: '2016-11-15',
      GroupName: options.GroupName,
      GroupDescription: options.Description,
    }

    if (options.VpcId) {
      params.VpcId = options.VpcId
    }

    if (options.TagSpecifications) {
      options.TagSpecifications.forEach((spec, i) => {
        params[`TagSpecification.${i + 1}.ResourceType`] = spec.ResourceType
        spec.Tags.forEach((tag, j) => {
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Key`] = tag.Key
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Value`] = tag.Value
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    const response = result.CreateSecurityGroupResponse || result

    return {
      GroupId: response.groupId,
    }
  }

  /**
   * Authorize Security Group Ingress (add inbound rule)
   */
  async authorizeSecurityGroupIngress(options: { GroupId: string; IpPermissions: IpPermission[] }): Promise<void> {
    const params: Record<string, string> = {
      Action: 'AuthorizeSecurityGroupIngress',
      Version: '2016-11-15',
      GroupId: options.GroupId,
    }

    this.encodeIpPermissions(params, options.IpPermissions)

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /**
   * Authorize Security Group Egress (add outbound rule)
   */
  async authorizeSecurityGroupEgress(options: { GroupId: string; IpPermissions: IpPermission[] }): Promise<void> {
    const params: Record<string, string> = {
      Action: 'AuthorizeSecurityGroupEgress',
      Version: '2016-11-15',
      GroupId: options.GroupId,
    }

    this.encodeIpPermissions(params, options.IpPermissions)

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /**
   * Describe Route Tables
   */
  async describeRouteTables(options?: {
    RouteTableIds?: string[]
    Filters?: { Name: string; Values: string[] }[]
  }): Promise<{
    RouteTables?: RouteTable[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeRouteTables',
      Version: '2016-11-15',
    }

    if (options?.RouteTableIds) {
      options.RouteTableIds.forEach((id, i) => {
        params[`RouteTableId.${i + 1}`] = id
      })
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    const response = result.DescribeRouteTablesResponse || result

    return {
      RouteTables: this.parseArray(response.routeTableSet?.item).map((item: any) => ({
        RouteTableId: item.routeTableId,
        VpcId: item.vpcId,
        Routes: this.parseArray(item.routeSet?.item).map((r: any) => ({
          DestinationCidrBlock: r.destinationCidrBlock,
          GatewayId: r.gatewayId,
          NatGatewayId: r.natGatewayId,
          State: r.state,
        })),
        Associations: this.parseArray(item.associationSet?.item).map((a: any) => ({
          RouteTableAssociationId: a.routeTableAssociationId,
          SubnetId: a.subnetId,
          Main: a.main === 'true' || a.main === true,
        })),
        Tags: this.parseTags(item.tagSet?.item),
      })),
    }
  }

  /**
   * Delete a VPC
   */
  async deleteVpc(vpcId: string): Promise<void> {
    const params: Record<string, string> = {
      Action: 'DeleteVpc',
      Version: '2016-11-15',
      VpcId: vpcId,
    }

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /**
   * Delete a subnet
   */
  async deleteSubnet(subnetId: string): Promise<void> {
    const params: Record<string, string> = {
      Action: 'DeleteSubnet',
      Version: '2016-11-15',
      SubnetId: subnetId,
    }

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /** Delete a security group (fails while still attached to an instance/ENI). */
  async deleteSecurityGroup(groupId: string): Promise<void> {
    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ Action: 'DeleteSecurityGroup', Version: '2016-11-15', GroupId: groupId }).toString(),
    })
  }

  /**
   * Describe network interfaces
   */
  async describeNetworkInterfaces(options?: {
    NetworkInterfaceIds?: string[]
    Filters?: { Name: string; Values: string[] }[]
  }): Promise<{
    NetworkInterfaces?: {
      NetworkInterfaceId?: string
      SubnetId?: string
      VpcId?: string
      Status?: string
      Attachment?: {
        AttachmentId?: string
        InstanceId?: string
        Status?: string
      }
    }[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeNetworkInterfaces',
      Version: '2016-11-15',
    }

    if (options?.NetworkInterfaceIds) {
      options.NetworkInterfaceIds.forEach((id, i) => {
        params[`NetworkInterfaceId.${i + 1}`] = id
      })
    }

    if (options?.Filters) {
      options.Filters.forEach((filter, i) => {
        params[`Filter.${i + 1}.Name`] = filter.Name
        filter.Values.forEach((val, j) => {
          params[`Filter.${i + 1}.Value.${j + 1}`] = val
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    const response = result.DescribeNetworkInterfacesResponse || result

    return {
      NetworkInterfaces: this.parseArray(response.networkInterfaceSet?.item).map((ni: any) => ({
        NetworkInterfaceId: ni.networkInterfaceId,
        SubnetId: ni.subnetId,
        VpcId: ni.vpcId,
        Status: ni.status,
        Attachment: ni.attachment
          ? {
              AttachmentId: ni.attachment.attachmentId,
              InstanceId: ni.attachment.instanceId,
              Status: ni.attachment.status,
            }
          : undefined,
      })),
    }
  }

  /**
   * Detach a network interface
   */
  async detachNetworkInterface(attachmentId: string, force?: boolean): Promise<void> {
    const params: Record<string, string> = {
      Action: 'DetachNetworkInterface',
      Version: '2016-11-15',
      AttachmentId: attachmentId,
    }

    if (force) {
      params.Force = 'true'
    }

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /**
   * Delete a network interface
   */
  async deleteNetworkInterface(networkInterfaceId: string): Promise<void> {
    const params: Record<string, string> = {
      Action: 'DeleteNetworkInterface',
      Version: '2016-11-15',
      NetworkInterfaceId: networkInterfaceId,
    }

    await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
  }

  /**
   * Describe AWS regions
   */
  async describeRegions(): Promise<{
    Regions?: { RegionName?: string; Endpoint?: string }[]
  }> {
    const params: Record<string, string> = {
      Action: 'DescribeRegions',
      Version: '2016-11-15',
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    const response = result.DescribeRegionsResponse || result

    return {
      Regions: this.parseArray(response.regionInfo?.item).map((r: any) => ({
        RegionName: r.regionName,
        Endpoint: r.regionEndpoint,
      })),
    }
  }

  /**
   * Describe machine images: their architecture, root device and the size of
   * the root snapshot, which is the smallest root volume they boot with.
   */
  async describeImages(options: { ImageIds: string[] }): Promise<{ Images?: Image[] }> {
    const params: Record<string, string> = { Action: 'DescribeImages', Version: '2016-11-15' }
    options.ImageIds.forEach((id, i) => {
      params[`ImageId.${i + 1}`] = id
    })
    const result = await this.send(params)
    const response = result.DescribeImagesResponse || result
    return {
      Images: this.parseArray(response.imagesSet?.item).map((image: any) => ({
        ImageId: image.imageId,
        Name: image.name,
        Architecture: image.architecture,
        RootDeviceName: image.rootDeviceName,
        BlockDeviceMappings: this.parseArray(image.blockDeviceMapping?.item).map((mapping: any) => ({
          DeviceName: mapping.deviceName,
          Ebs: mapping.ebs
            ? {
                SnapshotId: mapping.ebs.snapshotId,
                VolumeSize: mapping.ebs.volumeSize !== undefined ? Number(mapping.ebs.volumeSize) : undefined,
                VolumeType: mapping.ebs.volumeType,
              }
            : undefined,
        })),
      })),
    }
  }

  /** Remove inbound rules from a security group. */
  async revokeSecurityGroupIngress(options: { GroupId: string; IpPermissions: IpPermission[] }): Promise<void> {
    const params: Record<string, string> = { Action: 'RevokeSecurityGroupIngress', Version: '2016-11-15', GroupId: options.GroupId }
    this.encodeIpPermissions(params, options.IpPermissions)
    await this.send(params)
  }

  /** Detach an Elastic IP from whatever it is associated with. */
  async disassociateAddress(options: { AssociationId: string }): Promise<void> {
    await this.send({ Action: 'DisassociateAddress', Version: '2016-11-15', AssociationId: options.AssociationId })
  }

  /** Release an Elastic IP back to AWS. */
  async releaseAddress(options: { AllocationId: string }): Promise<void> {
    await this.send({ Action: 'ReleaseAddress', Version: '2016-11-15', AllocationId: options.AllocationId })
  }

  /** Describe EBS volumes by id or filter. */
  async describeVolumes(options: { VolumeIds?: string[]; Filters?: { Name: string; Values: string[] }[] } = {}): Promise<{ Volumes?: Volume[] }> {
    const params: Record<string, string> = { Action: 'DescribeVolumes', Version: '2016-11-15' }
    options.VolumeIds?.forEach((id, i) => {
      params[`VolumeId.${i + 1}`] = id
    })
    this.encodeFilters(params, options.Filters)
    const result = await this.send(params)
    const response = result.DescribeVolumesResponse || result
    return { Volumes: this.parseArray(response.volumeSet?.item).map((item: any) => this.parseVolume(item)) }
  }

  /** Create an EBS volume. */
  async createVolume(options: {
    AvailabilityZone: string
    Size: number
    VolumeType?: string
    Iops?: number
    Throughput?: number
    Encrypted?: boolean
    /** Create the volume from this snapshot's data. */
    SnapshotId?: string
    TagSpecifications?: { ResourceType: string; Tags: { Key: string; Value: string }[] }[]
  }): Promise<Volume> {
    const params: Record<string, string> = {
      Action: 'CreateVolume',
      Version: '2016-11-15',
      AvailabilityZone: options.AvailabilityZone,
      Size: String(options.Size),
    }
    if (options.SnapshotId) params.SnapshotId = options.SnapshotId
    if (options.VolumeType) params.VolumeType = options.VolumeType
    if (options.Iops !== undefined) params.Iops = String(options.Iops)
    if (options.Throughput !== undefined) params.Throughput = String(options.Throughput)
    if (options.Encrypted !== undefined) params.Encrypted = String(options.Encrypted)
    options.TagSpecifications?.forEach((spec, i) => {
      params[`TagSpecification.${i + 1}.ResourceType`] = spec.ResourceType
      spec.Tags.forEach((tag, j) => {
        params[`TagSpecification.${i + 1}.Tag.${j + 1}.Key`] = tag.Key
        params[`TagSpecification.${i + 1}.Tag.${j + 1}.Value`] = tag.Value
      })
    })
    const result = await this.send(params)
    return this.parseVolume(result.CreateVolumeResponse || result)
  }

  /** Attach an EBS volume to an instance at a device name. */
  async attachVolume(options: { VolumeId: string; InstanceId: string; Device: string }): Promise<void> {
    await this.send({ Action: 'AttachVolume', Version: '2016-11-15', VolumeId: options.VolumeId, InstanceId: options.InstanceId, Device: options.Device })
  }

  /** Change an EBS volume's size, type, IOPS or throughput online. */
  async modifyVolume(options: { VolumeId: string; Size?: number; VolumeType?: string; Iops?: number; Throughput?: number }): Promise<void> {
    const params: Record<string, string> = { Action: 'ModifyVolume', Version: '2016-11-15', VolumeId: options.VolumeId }
    if (options.Size !== undefined) params.Size = String(options.Size)
    if (options.VolumeType) params.VolumeType = options.VolumeType
    if (options.Iops !== undefined) params.Iops = String(options.Iops)
    if (options.Throughput !== undefined) params.Throughput = String(options.Throughput)
    await this.send(params)
  }

  /** Detach an EBS volume from the instance it is attached to. */
  async detachVolume(options: { VolumeId: string; InstanceId?: string }): Promise<void> {
    const params: Record<string, string> = { Action: 'DetachVolume', Version: '2016-11-15', VolumeId: options.VolumeId }
    if (options.InstanceId) params.InstanceId = options.InstanceId
    await this.send(params)
  }

  /** Snapshots, e.g. this account's (`OwnerIds: ['self']`) filtered by tag. */
  async describeSnapshots(options: { OwnerIds?: string[]; Filters?: { Name: string; Values: string[] }[] } = {}): Promise<{ Snapshots: Array<{ SnapshotId?: string; VolumeId?: string; State?: string; StartTime?: string; VolumeSize?: number; Tags?: { Key: string; Value: string }[] }> }> {
    const params: Record<string, string> = { Action: 'DescribeSnapshots', Version: '2016-11-15' }
    options.OwnerIds?.forEach((owner, i) => { params[`Owner.${i + 1}`] = owner })
    this.encodeFilters(params, options.Filters)
    const result = await this.send(params)
    const response = result.DescribeSnapshotsResponse || result
    return {
      Snapshots: this.parseArray(response.snapshotSet?.item).map((item: any) => ({
        SnapshotId: item.snapshotId,
        VolumeId: item.volumeId,
        State: item.status,
        StartTime: item.startTime,
        VolumeSize: item.volumeSize !== undefined ? Number(item.volumeSize) : undefined,
        Tags: this.parseArray(item.tagSet?.item).map((tag: any) => ({ Key: String(tag.key ?? ''), Value: String(tag.value ?? '') })),
      })),
    }
  }

  /** Delete an EBS volume (it must be detached). */
  async deleteVolume(volumeId: string): Promise<void> {
    await this.send({ Action: 'DeleteVolume', Version: '2016-11-15', VolumeId: volumeId })
  }

  /** Change a stopped instance's type. */
  async modifyInstanceType(options: { InstanceId: string; InstanceType: string }): Promise<void> {
    await this.send({ 'Action': 'ModifyInstanceAttribute', 'Version': '2016-11-15', 'InstanceId': options.InstanceId, 'InstanceType.Value': options.InstanceType })
  }

  private parseVolume(item: any): Volume {
    return {
      VolumeId: item.volumeId,
      Size: item.size !== undefined ? Number(item.size) : undefined,
      VolumeType: item.volumeType,
      Iops: item.iops !== undefined ? Number(item.iops) : undefined,
      Throughput: item.throughput !== undefined ? Number(item.throughput) : undefined,
      Encrypted: item.encrypted === undefined ? undefined : String(item.encrypted) === 'true',
      AvailabilityZone: item.availabilityZone,
      State: item.status,
      Attachments: this.parseArray(item.attachmentSet?.item).map((attachment: any) => ({
        InstanceId: attachment.instanceId,
        Device: attachment.device,
        State: attachment.status,
        DeleteOnTermination: attachment.deleteOnTermination === undefined ? undefined : String(attachment.deleteOnTermination) === 'true',
      })),
      Tags: this.parseTags(item.tagSet?.item),
    }
  }

  /** Send one EC2 Query API call. */
  private async send(params: Record<string, string>): Promise<any> {
    return this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    })
  }

  /** Encode `Filter.N.Name` / `Filter.N.Value.M`. */
  private encodeFilters(params: Record<string, string>, filters?: { Name: string; Values: string[] }[]): void {
    filters?.forEach((filter, i) => {
      params[`Filter.${i + 1}.Name`] = filter.Name
      filter.Values.forEach((value, j) => {
        params[`Filter.${i + 1}.Value.${j + 1}`] = value
      })
    })
  }

  /**
   * Run new EC2 instances
   */
  async runInstances(options: {
    ImageId: string
    InstanceType: string
    MinCount: number
    MaxCount: number
    SecurityGroupIds?: string[]
    SubnetId?: string
    UserData?: string
    IamInstanceProfile?: { Name?: string; Arn?: string }
    /** An EC2 key pair, for SSH as the image's default user. */
    KeyName?: string
    /**
     * What an `shutdown` from inside the instance does. `terminate` lets a
     * one-off job delete its own machine when it is done.
     */
    InstanceInitiatedShutdownBehavior?: 'stop' | 'terminate'
    /** Launch on the Spot market: a one-time request whose interruption terminates the instance. */
    InstanceMarketOptions?: { MarketType: 'spot', SpotOptions?: { SpotInstanceType?: 'one-time', InstanceInterruptionBehavior?: 'terminate', MaxPrice?: string } }
    /** Root and extra EBS volumes, e.g. a larger root disk. */
    BlockDeviceMappings?: {
      DeviceName: string
      Ebs?: { VolumeSize?: number; VolumeType?: string; Iops?: number; Throughput?: number; DeleteOnTermination?: boolean; Encrypted?: boolean }
    }[]
    /** Require IMDSv2 tokens, which is what AWS recommends for every instance. */
    MetadataOptions?: { HttpTokens?: 'required' | 'optional'; HttpEndpoint?: 'enabled' | 'disabled' }
    TagSpecifications?: {
      ResourceType: string
      Tags: { Key: string; Value: string }[]
    }[]
  }): Promise<{
    Instances?: Instance[]
  }> {
    const params: Record<string, string> = {
      Action: 'RunInstances',
      Version: '2016-11-15',
      ImageId: options.ImageId,
      InstanceType: options.InstanceType,
      MinCount: String(options.MinCount),
      MaxCount: String(options.MaxCount),
    }

    if (options.SecurityGroupIds) {
      options.SecurityGroupIds.forEach((id, i) => {
        params[`SecurityGroupId.${i + 1}`] = id
      })
    }

    if (options.SubnetId) {
      params.SubnetId = options.SubnetId
    }

    if (options.UserData) {
      params.UserData = options.UserData
    }

    if (options.IamInstanceProfile) {
      if (options.IamInstanceProfile.Name) {
        params['IamInstanceProfile.Name'] = options.IamInstanceProfile.Name
      }
      if (options.IamInstanceProfile.Arn) {
        params['IamInstanceProfile.Arn'] = options.IamInstanceProfile.Arn
      }
    }

    if (options.KeyName) {
      params.KeyName = options.KeyName
    }

    if (options.InstanceInitiatedShutdownBehavior) {
      params.InstanceInitiatedShutdownBehavior = options.InstanceInitiatedShutdownBehavior
    }

    if (options.InstanceMarketOptions) {
      params['InstanceMarketOptions.MarketType'] = options.InstanceMarketOptions.MarketType
      const spot = options.InstanceMarketOptions.SpotOptions
      if (spot?.SpotInstanceType) params['InstanceMarketOptions.SpotOptions.SpotInstanceType'] = spot.SpotInstanceType
      if (spot?.InstanceInterruptionBehavior) params['InstanceMarketOptions.SpotOptions.InstanceInterruptionBehavior'] = spot.InstanceInterruptionBehavior
      if (spot?.MaxPrice) params['InstanceMarketOptions.SpotOptions.MaxPrice'] = spot.MaxPrice
    }

    options.BlockDeviceMappings?.forEach((mapping, i) => {
      const prefix = `BlockDeviceMapping.${i + 1}`
      params[`${prefix}.DeviceName`] = mapping.DeviceName
      const ebs = mapping.Ebs
      if (!ebs)
        return
      if (ebs.VolumeSize !== undefined)
        params[`${prefix}.Ebs.VolumeSize`] = String(ebs.VolumeSize)
      if (ebs.VolumeType)
        params[`${prefix}.Ebs.VolumeType`] = ebs.VolumeType
      if (ebs.Iops !== undefined)
        params[`${prefix}.Ebs.Iops`] = String(ebs.Iops)
      if (ebs.Throughput !== undefined)
        params[`${prefix}.Ebs.Throughput`] = String(ebs.Throughput)
      if (ebs.DeleteOnTermination !== undefined)
        params[`${prefix}.Ebs.DeleteOnTermination`] = String(ebs.DeleteOnTermination)
      if (ebs.Encrypted !== undefined)
        params[`${prefix}.Ebs.Encrypted`] = String(ebs.Encrypted)
    })

    if (options.MetadataOptions?.HttpTokens)
      params['MetadataOptions.HttpTokens'] = options.MetadataOptions.HttpTokens
    if (options.MetadataOptions?.HttpEndpoint)
      params['MetadataOptions.HttpEndpoint'] = options.MetadataOptions.HttpEndpoint

    if (options.TagSpecifications) {
      options.TagSpecifications.forEach((spec, i) => {
        params[`TagSpecification.${i + 1}.ResourceType`] = spec.ResourceType
        spec.Tags.forEach((tag, j) => {
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Key`] = tag.Key
          params[`TagSpecification.${i + 1}.Tag.${j + 1}.Value`] = tag.Value
        })
      })
    }

    const result = await this.client.request({
      service: 'ec2',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })

    const response = result.RunInstancesResponse || result

    return {
      Instances: this.parseInstances(response.instancesSet?.item || response.instancesSet),
    }
  }

  /**
   * Encode IpPermissions into query parameters for security group rules
   */
  private encodeIpPermissions(params: Record<string, string>, permissions: IpPermission[]): void {
    permissions.forEach((perm, i) => {
      const prefix = `IpPermissions.${i + 1}`

      if (perm.IpProtocol !== undefined) {
        params[`${prefix}.IpProtocol`] = perm.IpProtocol
      }
      if (perm.FromPort !== undefined) {
        params[`${prefix}.FromPort`] = String(perm.FromPort)
      }
      if (perm.ToPort !== undefined) {
        params[`${prefix}.ToPort`] = String(perm.ToPort)
      }

      if (perm.IpRanges) {
        perm.IpRanges.forEach((range, j) => {
          if (range.CidrIp) {
            params[`${prefix}.IpRanges.${j + 1}.CidrIp`] = range.CidrIp
          }
          if (range.Description) {
            params[`${prefix}.IpRanges.${j + 1}.Description`] = range.Description
          }
        })
      }

      if (perm.Ipv6Ranges) {
        perm.Ipv6Ranges.forEach((range, j) => {
          if (range.CidrIpv6) {
            params[`${prefix}.Ipv6Ranges.${j + 1}.CidrIpv6`] = range.CidrIpv6
          }
          if (range.Description) {
            params[`${prefix}.Ipv6Ranges.${j + 1}.Description`] = range.Description
          }
        })
      }

      if (perm.UserIdGroupPairs) {
        perm.UserIdGroupPairs.forEach((pair, j) => {
          if (pair.GroupId) {
            params[`${prefix}.Groups.${j + 1}.GroupId`] = pair.GroupId
          }
          if (pair.UserId) {
            params[`${prefix}.Groups.${j + 1}.UserId`] = pair.UserId
          }
          if (pair.Description) {
            params[`${prefix}.Groups.${j + 1}.Description`] = pair.Description
          }
        })
      }
    })
  }

  // Helper methods for parsing EC2 XML responses

  private parseArray(item: any): any[] {
    if (!item) return []
    return Array.isArray(item) ? item : [item]
  }

  /**
   * Flatten the first public IPv6 address out of an instance's network
   * interfaces. EC2 attaches IPv6 per-ENI, and an instance with several
   * interfaces reports several lists; callers reconciling DNS want one address,
   * and the primary interface's first address is the one traffic arrives on.
   */
  private parseFirstIpv6Address(item: any): string | undefined {
    for (const eni of this.parseArray(item)) {
      for (const entry of this.parseArray(eni?.ipv6AddressesSet?.item)) {
        if (entry?.ipv6Address) return entry.ipv6Address
      }
    }
    return undefined
  }

  private parseTags(item: any): { Key?: string; Value?: string }[] {
    return this.parseArray(item).map((t: any) => ({
      Key: t.key,
      Value: t.value,
    }))
  }

  private parseReservations(item: any): { ReservationId?: string; Instances?: Instance[] }[] {
    return this.parseArray(item).map((r: any) => ({
      ReservationId: r.reservationId,
      Instances: this.parseInstances(r.instancesSet?.item || r.instancesSet),
    }))
  }

  private parseInstances(item: any): Instance[] {
    return this.parseArray(item).map((i: any) => ({
      InstanceId: i.instanceId,
      ImageId: i.imageId,
      InstanceType: i.instanceType,
      State: i.instanceState
        ? {
            Code: Number.parseInt(i.instanceState.code),
            Name: i.instanceState.name,
          }
        : undefined,
      PrivateIpAddress: i.privateIpAddress,
      PublicIpAddress: i.ipAddress,
      Ipv6Address: this.parseFirstIpv6Address(i.networkInterfaceSet?.item),
      SubnetId: i.subnetId,
      VpcId: i.vpcId,
      SecurityGroups: this.parseArray(i.groupSet?.item).map((g: any) => ({
        GroupId: g.groupId,
        GroupName: g.groupName,
      })),
      Tags: this.parseTags(i.tagSet?.item),
      LaunchTime: i.launchTime,
      Placement: i.placement
        ? {
            AvailabilityZone: i.placement.availabilityZone,
            Tenancy: i.placement.tenancy,
          }
        : undefined,
      Architecture: i.architecture,
      RootDeviceType: i.rootDeviceType,
      RootDeviceName: i.rootDeviceName,
      BlockDeviceMappings: this.parseArray(i.blockDeviceMapping?.item).map((b: any) => ({
        DeviceName: b.deviceName,
        Ebs: b.ebs
          ? {
              VolumeId: b.ebs.volumeId,
              Status: b.ebs.status,
              AttachTime: b.ebs.attachTime,
              DeleteOnTermination: isTrue(b.ebs.deleteOnTermination),
            }
          : undefined,
      })),
      IamInstanceProfile: i.iamInstanceProfile
        ? {
            Arn: i.iamInstanceProfile.arn,
            Id: i.iamInstanceProfile.id,
          }
        : undefined,
    }))
  }

  private parseIpPermissions(item: any): IpPermission[] {
    return this.parseArray(item).map((p: any) => ({
      IpProtocol: p.ipProtocol,
      FromPort: p.fromPort ? Number.parseInt(p.fromPort) : undefined,
      ToPort: p.toPort ? Number.parseInt(p.toPort) : undefined,
      IpRanges: this.parseArray(p.ipRanges?.item).map((r: any) => ({
        CidrIp: r.cidrIp,
        Description: r.description,
      })),
      Ipv6Ranges: this.parseArray(p.ipv6Ranges?.item).map((r: any) => ({
        CidrIpv6: r.cidrIpv6,
        Description: r.description,
      })),
      UserIdGroupPairs: this.parseArray(p.groups?.item).map((g: any) => ({
        GroupId: g.groupId,
        UserId: g.userId,
        Description: g.description,
      })),
    }))
  }
}
