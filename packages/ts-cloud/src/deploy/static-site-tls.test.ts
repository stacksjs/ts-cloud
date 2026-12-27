/**
 * The static-site stacks' bucket refuses requests made without TLS
 * (stacksjs/stacks#3624), and CloudFront still reads it: over HTTPS, from the
 * REST endpoint, through origin access control.
 */
import { describe, expect, it } from 'bun:test'
import { CloudFrontClient } from '../aws/cloudfront'
import { generateStaticSiteTemplate } from './static-site'
import { generateExternalDnsStaticSiteTemplate } from './static-site-external-dns'

const templates: Array<[string, any]> = [
  ['Route 53', generateStaticSiteTemplate({ bucketName: 'my-site', domain: 'example.com', certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/abc', hostedZoneId: 'Z01234567890ABC' })],
  ['external DNS', generateExternalDnsStaticSiteTemplate({ bucketName: 'my-site', domain: 'example.com', certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/abc' })],
  ['external DNS with a compute origin', generateExternalDnsStaticSiteTemplate({ bucketName: 'my-site', domain: 'example.com', certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/abc', computeOriginDomain: 'origin.example.com', passthroughUrls: true })],
]

const ofType = (template: any, type: string): Array<[string, any]> =>
  Object.entries(template.Resources).filter(([, resource]: [string, any]) => resource.Type === type) as Array<[string, any]>

describe.each(templates)('the %s static site template', (_name, template) => {
  it('gives the bucket one policy: CloudFront\'s read grant and the deny on plain HTTP', () => {
    expect(ofType(template, 'AWS::S3::Bucket').map(([id]) => id)).toEqual(['S3Bucket'])
    const policies = ofType(template, 'AWS::S3::BucketPolicy')
    expect(policies.map(([id]) => id)).toEqual(['S3BucketPolicy'])

    const statements = policies[0][1].Properties.PolicyDocument.Statement
    expect(statements).toHaveLength(2)
    expect(statements[0].Principal).toEqual({ Service: 'cloudfront.amazonaws.com' })
    expect(statements[0].Effect).toBe('Allow')
    expect(statements[1]).toEqual({
      Sid: 'DenyInsecureTransport',
      Effect: 'Deny',
      Principal: '*',
      Action: 's3:*',
      Resource: [{ 'Fn::GetAtt': ['S3Bucket', 'Arn'] }, { 'Fn::Join': ['', [{ 'Fn::GetAtt': ['S3Bucket', 'Arn'] }, '/*']] }],
      Condition: { Bool: { 'aws:SecureTransport': 'false' } },
    })
  })

  it('has CloudFront read the bucket over HTTPS from its REST endpoint', () => {
    // CloudFront reaches an S3 origin in the viewer's protocol, so every
    // behavior has to bring the viewer to HTTPS; and the website endpoint,
    // which speaks HTTP only, must not be the origin.
    const [[, distribution]] = ofType(template, 'AWS::CloudFront::Distribution')
    const config = distribution.Properties.DistributionConfig
    for (const behavior of [config.DefaultCacheBehavior, ...(config.CacheBehaviors ?? [])])
      expect(behavior.ViewerProtocolPolicy).toBe('redirect-to-https')

    const s3Origin = config.Origins.find((origin: any) => origin.S3OriginConfig)
    expect(s3Origin.DomainName).toEqual({ 'Fn::GetAtt': ['S3Bucket', 'RegionalDomainName'] })
    expect(s3Origin.OriginAccessControlId).toBeDefined()
  })
})

// The path that builds the site through the API, when CloudFormation would
// not, writes this policy on the bucket; the CLI prints it for a bucket the
// operator fronts with `cdn:create`.
describe('the bucket policy for a bucket CloudFront reads', () => {
  it('carries the distribution\'s read grant and the deny on plain HTTP', () => {
    expect(CloudFrontClient.getS3BucketPolicyForCloudFront('my-site', 'arn:aws:cloudfront::123456789012:distribution/E1')).toEqual({
      Version: '2012-10-17',
      Statement: [
        {
          Sid: 'AllowCloudFrontServicePrincipal',
          Effect: 'Allow',
          Principal: { Service: 'cloudfront.amazonaws.com' },
          Action: 's3:GetObject',
          Resource: 'arn:aws:s3:::my-site/*',
          Condition: { StringEquals: { 'AWS:SourceArn': 'arn:aws:cloudfront::123456789012:distribution/E1' } },
        },
        {
          Sid: 'DenyInsecureTransport',
          Effect: 'Deny',
          Principal: '*',
          Action: 's3:*',
          Resource: ['arn:aws:s3:::my-site', 'arn:aws:s3:::my-site/*'],
          Condition: { Bool: { 'aws:SecureTransport': 'false' } },
        },
      ],
    })
  })
})
