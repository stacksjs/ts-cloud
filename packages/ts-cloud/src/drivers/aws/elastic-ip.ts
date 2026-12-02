/**
 * The Elastic IP of a lightweight AWS box.
 *
 * A subnet's auto-assigned public address changes whenever the instance is
 * stopped or replaced, which breaks DNS. The box gets an Elastic IP instead,
 * tagged for the project and environment so a re-provision (or a replacement
 * instance) reuses the same address and teardown releases only its own.
 */
import type { Address, EC2Client } from '../../aws/ec2'
import { awsResourceTags, matchesAwsProjectTags } from './provision'

export type ElasticIpApi = Pick<EC2Client, 'describeAddresses' | 'allocateAddress' | 'associateAddress' | 'disassociateAddress' | 'releaseAddress'>

async function findProjectAddress(ec2: ElasticIpApi, slug: string, environment: string): Promise<Address | undefined> {
  const { Addresses } = await ec2.describeAddresses({
    Filters: [
      { Name: 'tag:Project', Values: [slug] },
      { Name: 'tag:Environment', Values: [environment] },
      { Name: 'tag:Role', Values: ['app'] },
    ],
  })
  // The filter is the API's; check the tags again so a loose fake or a
  // partial answer cannot hand back somebody else's address.
  return (Addresses ?? []).find(address => matchesAwsProjectTags(address.Tags, slug, environment))
}

/**
 * Associate the project's Elastic IP with `instanceId`, allocating it the first
 * time. Idempotent: an address already on the instance is left as it is, and
 * one still on a previous (replaced) instance is moved.
 */
export async function ensureElasticIp(ec2: ElasticIpApi, slug: string, environment: string, instanceId: string, extraTags: Record<string, string> = {}): Promise<{ allocationId: string, publicIp: string }> {
  let address = await findProjectAddress(ec2, slug, environment)
  if (!address) {
    const allocated = await ec2.allocateAddress({
      Domain: 'vpc',
      TagSpecifications: [{ ResourceType: 'elastic-ip', Tags: [{ Key: 'Name', Value: `${slug}-${environment}-app` }, ...awsResourceTags(slug, environment, 'app', extraTags)] }],
    })
    if (!allocated.AllocationId || !allocated.PublicIp) throw new Error('AllocateAddress returned no allocation')
    address = { AllocationId: allocated.AllocationId, PublicIp: allocated.PublicIp }
  }
  if (address.InstanceId !== instanceId)
    await ec2.associateAddress({ AllocationId: address.AllocationId, InstanceId: instanceId, AllowReassociation: true })
  return { allocationId: address.AllocationId!, publicIp: address.PublicIp! }
}

/** Release the project's Elastic IP, if it has one. */
export async function releaseElasticIp(ec2: ElasticIpApi, slug: string, environment: string): Promise<string[]> {
  const address = await findProjectAddress(ec2, slug, environment)
  if (!address?.AllocationId) return []
  if (!address.Tags?.some(tag => tag.Key === 'ManagedBy' && tag.Value === 'ts-cloud')) return []
  if (address.AssociationId) await ec2.disassociateAddress({ AssociationId: address.AssociationId })
  await ec2.releaseAddress({ AllocationId: address.AllocationId })
  return [`elastic IP ${address.PublicIp}`]
}
