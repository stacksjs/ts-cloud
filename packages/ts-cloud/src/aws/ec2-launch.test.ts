import { describe, expect, test } from 'bun:test'
import { EC2Client } from './ec2'

function capture(response: Record<string, unknown> = {}) {
  const ec2 = new EC2Client('us-west-2')
  const sent: Array<Record<string, string>> = []
  ;(ec2 as any).client = {
    request: async (options: { body: string }) => {
      sent.push(Object.fromEntries(new URLSearchParams(options.body)))
      return response
    },
  }
  return { ec2, sent }
}

describe('EC2 launch options', () => {
  test('runInstances sends the key pair, shutdown behaviour, disks and IMDSv2', async () => {
    const { ec2, sent } = capture({ RunInstancesResponse: { instancesSet: { item: [] } } })
    await ec2.runInstances({
      ImageId: 'ami-1',
      InstanceType: 'm7gd.16xlarge',
      MinCount: 1,
      MaxCount: 1,
      KeyName: 'build',
      InstanceInitiatedShutdownBehavior: 'terminate',
      BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeSize: 64, VolumeType: 'gp3', DeleteOnTermination: true } }],
      MetadataOptions: { HttpTokens: 'required' },
    })
    expect(sent[0]).toMatchObject({
      'Action': 'RunInstances',
      'KeyName': 'build',
      'InstanceInitiatedShutdownBehavior': 'terminate',
      'BlockDeviceMapping.1.DeviceName': '/dev/sda1',
      'BlockDeviceMapping.1.Ebs.VolumeSize': '64',
      'BlockDeviceMapping.1.Ebs.VolumeType': 'gp3',
      'BlockDeviceMapping.1.Ebs.DeleteOnTermination': 'true',
      'MetadataOptions.HttpTokens': 'required',
    })
  })

  test('importKeyPair base64-encodes the public key and deleteKeyPair names it', async () => {
    const { ec2, sent } = capture({ ImportKeyPairResponse: { keyName: 'build', keyPairId: 'key-1', keyFingerprint: 'ab:cd' } })
    const imported = await ec2.importKeyPair({ KeyName: 'build', PublicKeyMaterial: 'ssh-ed25519 AAAA test\n' })
    expect(imported).toEqual({ KeyName: 'build', KeyPairId: 'key-1', KeyFingerprint: 'ab:cd' })
    expect(sent[0]!.Action).toBe('ImportKeyPair')
    expect(Buffer.from(sent[0]!.PublicKeyMaterial!, 'base64').toString()).toBe('ssh-ed25519 AAAA test')
    await ec2.deleteKeyPair('build')
    expect(sent[1]).toMatchObject({ Action: 'DeleteKeyPair', KeyName: 'build' })
  })

  test('describeImages reads the architecture, root device and root snapshot size', async () => {
    const { ec2, sent } = capture({ DescribeImagesResponse: { imagesSet: { item: { imageId: 'ami-1', architecture: 'arm64', rootDeviceName: '/dev/sda1', blockDeviceMapping: { item: [{ deviceName: '/dev/sda1', ebs: { snapshotId: 'snap-1', volumeSize: '8', volumeType: 'gp3' } }] } } } } })
    const { Images } = await ec2.describeImages({ ImageIds: ['ami-1'] })
    expect(sent[0]).toMatchObject({ 'Action': 'DescribeImages', 'ImageId.1': 'ami-1' })
    expect(Images).toEqual([{ ImageId: 'ami-1', Name: undefined, Architecture: 'arm64', RootDeviceName: '/dev/sda1', BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { SnapshotId: 'snap-1', VolumeSize: 8, VolumeType: 'gp3' } }] }])
  })

  test('revokes ingress and disassociates and releases Elastic IPs', async () => {
    const { ec2, sent } = capture({})
    await ec2.revokeSecurityGroupIngress({ GroupId: 'sg-1', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }] })
    await ec2.disassociateAddress({ AssociationId: 'eipassoc-1' })
    await ec2.releaseAddress({ AllocationId: 'eipalloc-1' })
    expect(sent[0]).toMatchObject({ 'Action': 'RevokeSecurityGroupIngress', 'GroupId': 'sg-1', 'IpPermissions.1.FromPort': '22', 'IpPermissions.1.IpRanges.1.CidrIp': '0.0.0.0/0' })
    expect(sent[1]).toMatchObject({ Action: 'DisassociateAddress', AssociationId: 'eipassoc-1' })
    expect(sent[2]).toMatchObject({ Action: 'ReleaseAddress', AllocationId: 'eipalloc-1' })
  })

  test('volume calls and the instance type change send what EC2 expects', async () => {
    const { ec2, sent } = capture({ DescribeVolumesResponse: { volumeSet: { item: { volumeId: 'vol-1', size: '150', volumeType: 'gp3', availabilityZone: 'us-east-1a', status: 'in-use', encrypted: 'true', attachmentSet: { item: { instanceId: 'i-1', device: '/dev/sdf', status: 'attached' } }, tagSet: { item: [{ key: 'Project', value: 'acme' }] } } } } })
    const { Volumes } = await ec2.describeVolumes({ Filters: [{ Name: 'tag:Project', Values: ['acme'] }] })
    expect(sent[0]).toMatchObject({ 'Action': 'DescribeVolumes', 'Filter.1.Name': 'tag:Project', 'Filter.1.Value.1': 'acme' })
    expect(Volumes![0]).toMatchObject({ VolumeId: 'vol-1', Size: 150, Encrypted: true, State: 'in-use', Attachments: [{ InstanceId: 'i-1', Device: '/dev/sdf', State: 'attached' }], Tags: [{ Key: 'Project', Value: 'acme' }] })
    await ec2.modifyVolume({ VolumeId: 'vol-1', Size: 200 })
    await ec2.modifyInstanceType({ InstanceId: 'i-1', InstanceType: 'm7g.xlarge' })
    await ec2.attachVolume({ VolumeId: 'vol-1', InstanceId: 'i-1', Device: '/dev/sdf' })
    expect(sent[1]).toMatchObject({ Action: 'ModifyVolume', VolumeId: 'vol-1', Size: '200' })
    expect(sent[2]).toMatchObject({ 'Action': 'ModifyInstanceAttribute', 'InstanceId': 'i-1', 'InstanceType.Value': 'm7g.xlarge' })
    expect(sent[3]).toMatchObject({ Action: 'AttachVolume', VolumeId: 'vol-1', InstanceId: 'i-1', Device: '/dev/sdf' })
  })
})
