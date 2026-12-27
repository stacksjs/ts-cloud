/**
 * The hardening every generated stack carries (stacksjs/stacks#3624):
 * instances answer their metadata service to IMDSv2 only, and every bucket
 * refuses a request made without TLS.
 *
 * The checks walk the whole template rather than naming resources, so a
 * bucket or an instance a later change adds is held to the same rule.
 */
import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { InfrastructureGenerator } from '../src/generators/infrastructure'

function generate(config: CloudConfig): { template: any, generator: InfrastructureGenerator } {
  const generator = new InfrastructureGenerator({ config, environment: 'production' })
  generator.generate()
  return { template: JSON.parse(generator.toJSON()), generator }
}

const app: CloudConfig = {
  project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
  environments: { production: { type: 'production' } },
  sites: { web: { domain: 'my-app.example.com', root: '.output', start: 'bun run server.ts', port: 3000 } },
  infrastructure: {
    compute: { size: 'small', runtime: 'bun' },
    jumpBox: true,
    database: 'sqlite',
    dns: { provider: 'route53', hostedZoneId: 'Z01234567890ABC', domain: 'my-app.example.com' },
    ssl: { certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/abc' },
    storage: {
      // Served through CloudFront, read by origin access control.
      public: { website: true },
      // Private, written by the app.
      uploads: { versioning: true },
    },
  },
} as CloudConfig

const resourcesOf = (template: any, type: string): Array<[string, any]> =>
  Object.entries(template.Resources).filter(([, resource]: [string, any]) => resource.Type === type) as Array<[string, any]>

/** The policy resources that are the policy of the bucket with this logical id. */
const policiesFor = (template: any, logicalId: string): any[] =>
  resourcesOf(template, 'AWS::S3::BucketPolicy')
    .map(([, policy]) => policy)
    .filter(policy => policy.Properties.Bucket?.Ref === logicalId || policy.Properties.Bucket === template.Resources[logicalId].Properties.BucketName)

const denies = (policy: any): any[] => policy.Properties.PolicyDocument.Statement.filter((statement: any) => statement.Sid === 'DenyInsecureTransport')

/** The logical id of the bucket with this name. */
const bucketId = (template: any, name: string): string =>
  resourcesOf(template, 'AWS::S3::Bucket').find(([, bucket]) => bucket.Properties.BucketName === name)![0]

/** The logical ids of the policy resources for the bucket with this logical id. */
const policyIdsFor = (template: any, logicalId: string): string[] =>
  resourcesOf(template, 'AWS::S3::BucketPolicy')
    .filter(([, policy]) => policy.Properties.Bucket?.Ref === logicalId)
    .map(([id]) => id)

const sids = (template: any, policyId: string): string[] =>
  template.Resources[policyId].Properties.PolicyDocument.Statement.map((statement: any) => statement.Sid)

const withStorage = (storage: Record<string, unknown>): CloudConfig =>
  ({ ...app, infrastructure: { ...app.infrastructure, storage } }) as CloudConfig

describe('every instance requires IMDSv2', () => {
  it('the app server and the jump box both do', () => {
    const { template } = generate(app)
    const instances = resourcesOf(template, 'AWS::EC2::Instance')
    // The app server and the jump box: a config that stopped emitting one
    // would make the loop below pass over nothing.
    expect(instances).toHaveLength(2)
    for (const [logicalId, instance] of instances)
      expect([logicalId, instance.Properties.MetadataOptions]).toEqual([logicalId, { HttpTokens: 'required', HttpEndpoint: 'enabled' }])
  })
})

describe('every bucket is TLS-only', () => {
  it('each bucket has exactly one policy, carrying the deny once', () => {
    const { template, generator } = generate(app)
    const buckets = resourcesOf(template, 'AWS::S3::Bucket')
    // The deploy bucket and the two storage buckets.
    expect(buckets.map(([, bucket]) => bucket.Properties.BucketName).sort()).toEqual(['my-app-production-deploy', 'my-app-production-public', 'my-app-production-uploads'])

    for (const [logicalId] of buckets) {
      const policies = policiesFor(template, logicalId)
      expect([logicalId, policies.length]).toEqual([logicalId, 1])
      expect(denies(policies[0])).toEqual([{
        Sid: 'DenyInsecureTransport',
        Effect: 'Deny',
        Principal: '*',
        Action: 's3:*',
        Resource: [{ 'Fn::GetAtt': [logicalId, 'Arn'] }, { 'Fn::Join': ['', [{ 'Fn::GetAtt': [logicalId, 'Arn'] }, '/*']] }],
        Condition: { Bool: { 'aws:SecureTransport': 'false' } },
      }])
    }
    expect(generator.getTlsOnlyBuckets()).toEqual({ secured: buckets.map(([logicalId]) => logicalId), websiteEndpoint: [] })
  })

  it('the CloudFront bucket keeps its read grant beside the deny', () => {
    const { template } = generate(app)
    const [logicalId] = resourcesOf(template, 'AWS::S3::Bucket').find(([, bucket]) => bucket.Properties.BucketName === 'my-app-production-public')!
    const [policy] = policiesFor(template, logicalId)
    expect(policy.Properties.PolicyDocument.Statement.map((statement: any) => statement.Sid)).toEqual(['AllowCloudFrontServicePrincipal', 'DenyInsecureTransport'])
  })

  it('every distribution that reads a bucket asks for HTTPS, so CloudFront reaches S3 over TLS', () => {
    // CloudFront talks to an S3 origin in the protocol the viewer used. The
    // deny would turn a plain-HTTP viewer into a 403 from the origin.
    const { template } = generate(app)
    const distributions = resourcesOf(template, 'AWS::CloudFront::Distribution')
    expect(distributions.length).toBeGreaterThan(0)
    for (const [logicalId, distribution] of distributions) {
      const config = distribution.Properties.DistributionConfig
      const behaviors = [config.DefaultCacheBehavior, ...(config.CacheBehaviors ?? [])]
      for (const behavior of behaviors)
        expect([logicalId, ['redirect-to-https', 'https-only'].includes(behavior.ViewerProtocolPolicy)]).toEqual([logicalId, true])
    }
  })

  it('leaves out a public website bucket, which the S3 website endpoint serves over HTTP', () => {
    const { template, generator } = generate({
      ...app,
      infrastructure: { storage: { site: { website: true, public: true }, uploads: {} } },
    } as CloudConfig)
    const [site] = resourcesOf(template, 'AWS::S3::Bucket').find(([, bucket]) => bucket.Properties.BucketName === 'my-app-production-site')!
    const [uploads] = resourcesOf(template, 'AWS::S3::Bucket').find(([, bucket]) => bucket.Properties.BucketName === 'my-app-production-uploads')!

    expect(generator.getTlsOnlyBuckets()).toEqual({ secured: [uploads], websiteEndpoint: [site] })
    expect(policiesFor(template, site)).toEqual([])
    expect(denies(policiesFor(template, uploads)[0])).toHaveLength(1)
  })
})

// S3 keeps one policy per bucket, CloudFormation refuses to create a policy
// resource for a bucket that already has a policy, and deleting a policy
// resource removes the bucket's policy. A policy that moved to another
// logical id when the config changed would fail the deploy that moved it.
describe('a bucket\'s policy is one resource for the life of the stack', () => {
  it('a storage bucket\'s policy keeps its logical id when CloudFront starts or stops serving it', () => {
    const served = generate(withStorage({ public: { website: true }, docs: { website: true } })).template
    const plain = generate(withStorage({ public: { website: true }, docs: {} })).template
    const docs = bucketId(served, 'my-app-production-docs')
    expect(bucketId(plain, 'my-app-production-docs')).toBe(docs)

    // Served: the CloudFront grant and the deny. Not served: the deny alone.
    expect(policyIdsFor(served, docs)).toEqual([`${docs}CloudFrontPolicy`])
    expect(policyIdsFor(plain, docs)).toEqual([`${docs}CloudFrontPolicy`])
    expect(sids(served, `${docs}CloudFrontPolicy`)).toEqual(['AllowCloudFrontServicePrincipal', 'DenyInsecureTransport'])
    expect(sids(plain, `${docs}CloudFrontPolicy`)).toEqual(['DenyInsecureTransport'])
  })

  it('the deploy bucket\'s policy is named for the bucket', () => {
    const { template } = generate(app)
    const deploy = bucketId(template, 'my-app-production-deploy')
    expect(policyIdsFor(template, deploy)).toEqual([`${deploy}Policy`])
  })
})

describe('storage.<name>.policy', () => {
  const vendor = {
    Sid: 'VendorRead',
    Effect: 'Allow',
    Principal: { AWS: 'arn:aws:iam::111122223333:root' },
    Action: 's3:GetObject',
    Resource: 'arn:aws:s3:::my-app-production-uploads/*',
  }

  it('adds the project\'s statements to the bucket\'s one policy, beside the deny', () => {
    const { template } = generate(withStorage({ public: { website: true }, uploads: { policy: [vendor] } }))
    const uploads = bucketId(template, 'my-app-production-uploads')
    const [policyId] = policyIdsFor(template, uploads)
    expect(policyIdsFor(template, uploads)).toHaveLength(1)
    expect(template.Resources[policyId].Properties.PolicyDocument.Statement.slice(0, 1)).toEqual([vendor])
    expect(sids(template, policyId)).toEqual(['VendorRead', 'DenyInsecureTransport'])
  })

  it('adds them beside the CloudFront grant on a bucket CloudFront serves', () => {
    const { template } = generate(withStorage({ public: { website: true, policy: [vendor] } }))
    const site = bucketId(template, 'my-app-production-public')
    expect(policyIdsFor(template, site)).toHaveLength(1)
    expect(sids(template, policyIdsFor(template, site)[0])).toEqual(['AllowCloudFrontServicePrincipal', 'VendorRead', 'DenyInsecureTransport'])
  })

  it('adds no policy statements when the project names none', () => {
    const { template } = generate(withStorage({ public: { website: true }, uploads: { policy: [] } }))
    const uploads = bucketId(template, 'my-app-production-uploads')
    expect(sids(template, policyIdsFor(template, uploads)[0])).toEqual(['DenyInsecureTransport'])
  })
})

// A bucket of logs is encrypted under a KMS key and outlives its stack.
describe('storage.<name>.encryption and retain', () => {
  const keyArn = 'arn:aws:kms:us-east-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab'
  const encryptionOf = (template: any, name: string): unknown =>
    template.Resources[bucketId(template, name)].Properties.BucketEncryption.ServerSideEncryptionConfiguration
  const retentionOf = (resource: any): unknown[] => [resource.DeletionPolicy, resource.UpdateReplacePolicy]

  it('encrypts a bucket under the AWS managed key and keeps it, with its policy, when the stack goes', () => {
    const { template } = generate(withStorage({ public: { website: true }, logs: { encryption: 'kms', retain: true } }))
    const logs = bucketId(template, 'my-app-production-logs')
    expect(encryptionOf(template, 'my-app-production-logs')).toEqual([
      { ServerSideEncryptionByDefault: { SSEAlgorithm: 'aws:kms' }, BucketKeyEnabled: true },
    ])
    expect(retentionOf(template.Resources[logs])).toEqual(['Retain', 'Retain'])

    const [policyId] = policyIdsFor(template, logs)
    expect(retentionOf(template.Resources[policyId])).toEqual(['Retain', 'Retain'])
    expect(sids(template, policyId)).toEqual(['DenyInsecureTransport'])
  })

  it('encrypts under the customer managed key the project names', () => {
    const { template } = generate(withStorage({ public: { website: true }, logs: { encryption: 'kms', kmsKeyArn: keyArn } }))
    expect(encryptionOf(template, 'my-app-production-logs')).toEqual([
      { ServerSideEncryptionByDefault: { SSEAlgorithm: 'aws:kms', KMSMasterKeyID: keyArn }, BucketKeyEnabled: true },
    ])
  })

  it('leaves a bucket that asks for neither on SSE-S3, to go with its stack', () => {
    const { template } = generate(app)
    const uploads = bucketId(template, 'my-app-production-uploads')
    expect(encryptionOf(template, 'my-app-production-uploads')).toEqual([{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }])
    expect(retentionOf(template.Resources[uploads])).toEqual([undefined, undefined])
    expect(retentionOf(template.Resources[policyIdsFor(template, uploads)[0]])).toEqual([undefined, undefined])
  })

  it('refuses the AWS managed key on a bucket CloudFront serves, which CloudFront could not read', () => {
    expect(() => generate(withStorage({ public: { website: true, encryption: 'kms' } }))).toThrow(
      'infrastructure.storage.public: a bucket served through CloudFront cannot be encrypted under the AWS managed key (encryption: \'kms\' with no kmsKeyArn), since CloudFront cannot be allowed to use that key. Name a customer managed key in kmsKeyArn whose policy lets cloudfront.amazonaws.com decrypt, or keep encryption: true.',
    )
  })

  it('takes a customer managed key on a bucket CloudFront serves', () => {
    const { template } = generate(withStorage({ public: { website: true, encryption: 'kms', kmsKeyArn: keyArn } }))
    expect(encryptionOf(template, 'my-app-production-public')).toEqual([
      { ServerSideEncryptionByDefault: { SSEAlgorithm: 'aws:kms', KMSMasterKeyID: keyArn }, BucketKeyEnabled: true },
    ])
  })
})
