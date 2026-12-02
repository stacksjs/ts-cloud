/**
 * EC2 and S3 read XML booleans that AWSClient has already converted.
 *
 * AWSClient turns `<mapPublicIpOnLaunch>true</…>` into `true`, so a reader
 * comparing with the text `'true'` always got false: every launch warned
 * "no public subnet found" on a default VPC, and the default VPC was never
 * preferred over the first one listed.
 */

import { describe, expect, it } from 'bun:test'
import { EC2Client } from '../src/aws/ec2'
import { S3Client } from '../src/aws/s3'

function stub(client: any, xml: string): void {
  const aws = client.client
  aws.request = async () => aws.parseXmlResponse(xml)
}

describe('EC2 booleans', () => {
  it('reads a subnet that maps public IPs on launch', async () => {
    const ec2 = new EC2Client('us-east-1')
    stub(ec2, '<DescribeSubnetsResponse><subnetSet><item><subnetId>subnet-1</subnetId><mapPublicIpOnLaunch>true</mapPublicIpOnLaunch></item><item><subnetId>subnet-2</subnetId><mapPublicIpOnLaunch>false</mapPublicIpOnLaunch></item></subnetSet></DescribeSubnetsResponse>')
    const { Subnets } = await ec2.describeSubnets()
    expect(Subnets?.map(s => [s.SubnetId, s.MapPublicIpOnLaunch])).toEqual([['subnet-1', true], ['subnet-2', false]])
  })

  it('reads the default VPC', async () => {
    const ec2 = new EC2Client('us-east-1')
    stub(ec2, '<DescribeVpcsResponse><vpcSet><item><vpcId>vpc-a</vpcId><isDefault>false</isDefault></item><item><vpcId>vpc-b</vpcId><isDefault>true</isDefault></item></vpcSet></DescribeVpcsResponse>')
    const { Vpcs } = await ec2.describeVpcs()
    expect(Vpcs?.find(v => v.IsDefault)?.VpcId).toBe('vpc-b')
  })
})

describe('S3 booleans', () => {
  it('reads which object version is the latest', async () => {
    const s3 = new S3Client('us-east-1')
    stub(s3, '<ListVersionsResult><Version><Key>a</Key><VersionId>2</VersionId><IsLatest>true</IsLatest></Version><Version><Key>a</Key><VersionId>1</VersionId><IsLatest>false</IsLatest></Version><DeleteMarker><Key>b</Key><VersionId>3</VersionId><IsLatest>true</IsLatest></DeleteMarker></ListVersionsResult>')
    const result = await s3.listObjectVersions({ bucket: 'bucket' })
    expect(result.versions.map(v => v.IsLatest)).toEqual([true, false])
    expect(result.deleteMarkers.map(m => m.IsLatest)).toEqual([true])
  })
})
