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
