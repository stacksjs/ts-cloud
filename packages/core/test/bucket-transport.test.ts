/**
 * TLS-only buckets (stacksjs/stacks#3624): the statement, the policy merge
 * the direct-to-S3 deployers use, and the pass over a template's resources.
 */
import { describe, expect, it } from 'bun:test'
import { addBucketPolicyStatements, bucketPolicyIn, bucketPolicyLogicalId, requireTlsOnBuckets, TLS_ONLY_SID, tlsOnlyStatement, tlsOnlyStatementFor, withTlsOnly } from '../src/modules/bucket-transport'

const privateBlock = { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }
const bucket = (properties: Record<string, unknown> = {}): any => ({ Type: 'AWS::S3::Bucket', Properties: { PublicAccessBlockConfiguration: privateBlock, ...properties } })
const denyFor = (logicalId: string): any => ({
  Sid: 'DenyInsecureTransport',
  Effect: 'Deny',
  Principal: '*',
  Action: 's3:*',
  Resource: [{ 'Fn::GetAtt': [logicalId, 'Arn'] }, { 'Fn::Join': ['', [{ 'Fn::GetAtt': [logicalId, 'Arn'] }, '/*']] }],
  Condition: { Bool: { 'aws:SecureTransport': 'false' } },
})

describe('tlsOnlyStatement', () => {
  it('denies every S3 action on the bucket and its objects without TLS', () => {
    expect(tlsOnlyStatement('arn:aws:s3:::b', 'arn:aws:s3:::b/*')).toEqual({
      Sid: TLS_ONLY_SID,
      Effect: 'Deny',
      Principal: '*',
      Action: 's3:*',
      Resource: ['arn:aws:s3:::b', 'arn:aws:s3:::b/*'],
      Condition: { Bool: { 'aws:SecureTransport': 'false' } },
    })
  })

  it('names a bucket and its objects by ARN', () => {
    expect(tlsOnlyStatementFor('my-app-production-deploy').Resource).toEqual([
      'arn:aws:s3:::my-app-production-deploy',
      'arn:aws:s3:::my-app-production-deploy/*',
    ])
  })
})

describe('withTlsOnly', () => {
  it('makes a policy of the one statement when the bucket has none', () => {
    expect(withTlsOnly(null, 'b')).toEqual({ Version: '2012-10-17', Statement: [tlsOnlyStatementFor('b')] })
  })

  it('keeps every statement the policy has, and its other fields', () => {
    const read = { Sid: 'AllowCloudFront', Effect: 'Allow', Principal: { Service: 'cloudfront.amazonaws.com' }, Action: 's3:GetObject', Resource: 'arn:aws:s3:::b/*' }
    expect(withTlsOnly({ Version: '2012-10-17', Id: 'kept', Statement: [read] }, 'b')).toEqual({
      Version: '2012-10-17',
      Id: 'kept',
      Statement: [read, tlsOnlyStatementFor('b')],
    })
  })

  it('reads a policy whose Statement is a single object', () => {
    const read = { Sid: 'Read', Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: 'arn:aws:s3:::b/*' }
    expect(withTlsOnly({ Statement: read }, 'b').Statement).toEqual([read, tlsOnlyStatementFor('b')])
  })

  it('replaces a copy the policy already carries, so it is there once', () => {
    const once = withTlsOnly(null, 'old-name')
    const twice = withTlsOnly(once, 'new-name')
    expect(twice.Statement).toEqual([tlsOnlyStatementFor('new-name')])
  })

  it('leaves the policy it was given untouched', () => {
    const given = { Version: '2012-10-17', Statement: [] as unknown[] }
    withTlsOnly(given, 'b')
    expect(given.Statement).toEqual([])
  })
})

describe('requireTlsOnBuckets', () => {
  it('gives a bucket with no policy one of its own', () => {
    const resources: Record<string, any> = { Uploads: bucket() }
    expect(requireTlsOnBuckets(resources)).toEqual({ secured: ['Uploads'], websiteEndpoint: [] })
    expect(resources.UploadsPolicy).toEqual({
      Type: 'AWS::S3::BucketPolicy',
      Properties: { Bucket: { Ref: 'Uploads' }, PolicyDocument: { Version: '2012-10-17', Statement: [denyFor('Uploads')] } },
    })
  })

  it('adds the statement to the policy a bucket already has, and makes no second one', () => {
    const read = { Sid: 'AllowCloudFrontServicePrincipal', Effect: 'Allow', Principal: { Service: 'cloudfront.amazonaws.com' }, Action: 's3:GetObject', Resource: 'x' }
    const resources: Record<string, any> = {
      Site: bucket(),
      SiteCloudFrontPolicy: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [read] } } },
    }
    requireTlsOnBuckets(resources)
    expect(Object.keys(resources)).toEqual(['Site', 'SiteCloudFrontPolicy'])
    expect(resources.SiteCloudFrontPolicy.Properties.PolicyDocument.Statement).toEqual([read, denyFor('Site')])
  })

  it('finds a policy that names its bucket rather than referencing it', () => {
    const resources: Record<string, any> = {
      Mail: bucket({ BucketName: 'my-app-mail' }),
      Delivery: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: 'my-app-mail', PolicyDocument: { Version: '2012-10-17', Statement: [] } } },
    }
    requireTlsOnBuckets(resources)
    expect(Object.keys(resources)).toEqual(['Mail', 'Delivery'])
    expect(resources.Delivery.Properties.PolicyDocument.Statement).toEqual([denyFor('Mail')])
  })

  it('does not mistake another bucket\'s policy for this one\'s', () => {
    const resources: Record<string, any> = {
      First: bucket(),
      Second: bucket(),
      Grants: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Second' }, PolicyDocument: { Version: '2012-10-17', Statement: [] } } },
    }
    requireTlsOnBuckets(resources)
    expect(Object.keys(resources)).toEqual(['First', 'Second', 'Grants', 'FirstPolicy'])
    expect(resources.FirstPolicy.Properties.Bucket).toEqual({ Ref: 'First' })
    expect(resources.Grants.Properties.PolicyDocument.Statement).toEqual([denyFor('Second')])
  })

  it('does not take a policy that names another bucket for this one\'s', () => {
    const resources: Record<string, any> = {
      First: bucket({ BucketName: 'first' }),
      Second: bucket({ BucketName: 'second' }),
      Grants: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: 'second', PolicyDocument: { Version: '2012-10-17', Statement: [] } } },
    }
    requireTlsOnBuckets(resources)
    expect(resources.FirstPolicy.Properties.PolicyDocument.Statement).toEqual([denyFor('First')])
    expect(resources.Grants.Properties.PolicyDocument.Statement).toEqual([denyFor('Second')])
  })

  it('leaves out a website bucket the public reads through object ACLs', () => {
    // No public access block: the S3 website endpoint serves it, over HTTP only.
    const resources: Record<string, any> = { Site: { Type: 'AWS::S3::Bucket', Properties: { WebsiteConfiguration: { IndexDocument: 'index.html' } } } }
    expect(requireTlsOnBuckets(resources)).toEqual({ secured: [], websiteEndpoint: ['Site'] })
    expect(Object.keys(resources)).toEqual(['Site'])
  })

  it('leaves out a website bucket whose policy lets anyone read, and does not touch that policy', () => {
    const anyone = { Sid: 'PublicRead', Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: 'x' }
    const resources: Record<string, any> = {
      Redirect: bucket({ WebsiteConfiguration: { RedirectAllRequestsTo: { HostName: 'example.com' } } }),
      RedirectPolicy: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Redirect' }, PolicyDocument: { Version: '2012-10-17', Statement: [anyone] } } },
    }
    expect(requireTlsOnBuckets(resources).websiteEndpoint).toEqual(['Redirect'])
    expect(resources.RedirectPolicy.Properties.PolicyDocument.Statement).toEqual([anyone])
  })

  it('secures a website bucket only CloudFront can read', () => {
    // Read through origin access control, over HTTPS: the website endpoint answers nobody.
    const cloudfront = { Effect: 'Allow', Principal: { Service: 'cloudfront.amazonaws.com' }, Action: 's3:GetObject', Resource: 'x', Condition: { StringEquals: { 'AWS:SourceArn': 'arn' } } }
    const resources: Record<string, any> = {
      Site: bucket({ WebsiteConfiguration: { IndexDocument: 'index.html' }, PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: false, RestrictPublicBuckets: false } }),
      SitePolicy: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [cloudfront] } } },
    }
    expect(requireTlsOnBuckets(resources)).toEqual({ secured: ['Site'], websiteEndpoint: [] })
    expect(resources.SitePolicy.Properties.PolicyDocument.Statement).toEqual([cloudfront, denyFor('Site')])
  })

  it('does not count a conditional grant to `*` as public', () => {
    const scoped = { Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: 'x', Condition: { StringEquals: { 'aws:SourceVpce': 'vpce-1' } } }
    const resources: Record<string, any> = {
      Site: bucket({ WebsiteConfiguration: { IndexDocument: 'index.html' } }),
      SitePolicy: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [scoped] } } },
    }
    expect(requireTlsOnBuckets(resources).secured).toEqual(['Site'])
  })

  it('changes nothing more when it runs again', () => {
    const resources: Record<string, any> = {
      Uploads: bucket(),
      Site: bucket(),
      SitePolicy: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [] } } },
    }
    requireTlsOnBuckets(resources)
    const once = JSON.stringify(resources)
    expect(requireTlsOnBuckets(resources)).toEqual({ secured: ['Uploads', 'Site'], websiteEndpoint: [] })
    expect(JSON.stringify(resources)).toBe(once)
  })

  it('ignores resources that are not buckets', () => {
    const resources: Record<string, any> = { Queue: { Type: 'AWS::SQS::Queue', Properties: {} } }
    expect(requireTlsOnBuckets(resources)).toEqual({ secured: [], websiteEndpoint: [] })
    expect(Object.keys(resources)).toEqual(['Queue'])
  })

  // CloudFormation will not create a policy resource for a bucket that has a
  // policy, so the id that owns a bucket's policy has to stay the same.
  it('names the policy it adds as the caller asks', () => {
    const resources: Record<string, any> = { Uploads: bucket(), Deploy: bucket() }
    requireTlsOnBuckets(resources, { policyLogicalId: id => (id === 'Uploads' ? 'UploadsCloudFrontPolicy' : `${id}Policy`) })
    expect(Object.keys(resources)).toEqual(['Uploads', 'Deploy', 'UploadsCloudFrontPolicy', 'DeployPolicy'])
    expect(resources.UploadsCloudFrontPolicy.Properties).toEqual({ Bucket: { Ref: 'Uploads' }, PolicyDocument: { Version: '2012-10-17', Statement: [denyFor('Uploads')] } })
  })

  it('uses the policy a bucket has even when the caller names another id', () => {
    const resources: Record<string, any> = {
      Site: bucket(),
      Grants: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [] } } },
    }
    requireTlsOnBuckets(resources, { policyLogicalId: id => `${id}CloudFrontPolicy` })
    expect(Object.keys(resources)).toEqual(['Site', 'Grants'])
  })

  it('gives a policy that has no document one', () => {
    const resources: Record<string, any> = { Site: bucket(), Grants: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' } } } }
    requireTlsOnBuckets(resources)
    expect(resources.Grants.Properties.PolicyDocument).toEqual({ Version: '2012-10-17', Statement: [denyFor('Site')] })
  })

  it('stops rather than write over a resource that has the policy\'s id', () => {
    const resources: Record<string, any> = { Uploads: bucket(), UploadsPolicy: { Type: 'AWS::IAM::Policy', Properties: {} } }
    expect(() => requireTlsOnBuckets(resources)).toThrow('Cannot add a bucket policy for Uploads as UploadsPolicy: the template already has a resource with that logical id (AWS::IAM::Policy).')
    expect(resources.UploadsPolicy.Type).toBe('AWS::IAM::Policy')
  })
})

// Deleting a policy resource takes the policy off its bucket. A bucket that
// stays when its stack goes would stay without the deny.
describe('a retained bucket keeps its policy', () => {
  const retained = (properties: Record<string, unknown> = {}): any => ({ ...bucket(properties), DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' })
  const retention = (resource: any): unknown[] => [resource.DeletionPolicy, resource.UpdateReplacePolicy]

  it('retains the policy the pass makes for it', () => {
    const resources: Record<string, any> = { Logs: retained() }
    requireTlsOnBuckets(resources)
    expect(retention(resources.LogsPolicy)).toEqual(['Retain', 'Retain'])
    expect(resources.LogsPolicy.Properties.PolicyDocument.Statement).toEqual([denyFor('Logs')])
  })

  it('retains the policy it already had', () => {
    const resources: Record<string, any> = {
      Logs: retained(),
      Grants: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Logs' }, PolicyDocument: { Version: '2012-10-17', Statement: [] } } },
    }
    requireTlsOnBuckets(resources)
    expect(retention(resources.Grants)).toEqual(['Retain', 'Retain'])
  })

  it('retains the policy of a website bucket it otherwise leaves alone', () => {
    const anyone = { Sid: 'PublicRead', Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: 'x' }
    const resources: Record<string, any> = {
      Site: retained({ WebsiteConfiguration: { IndexDocument: 'index.html' } }),
      SitePolicy: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [anyone] } } },
    }
    expect(requireTlsOnBuckets(resources).websiteEndpoint).toEqual(['Site'])
    expect(retention(resources.SitePolicy)).toEqual(['Retain', 'Retain'])
    expect(resources.SitePolicy.Properties.PolicyDocument.Statement).toEqual([anyone])
  })

  it('copies only the half of the retention the bucket has', () => {
    const resources: Record<string, any> = { Logs: { ...bucket(), DeletionPolicy: 'Retain' }, Cache: { ...bucket(), UpdateReplacePolicy: 'Retain' } }
    requireTlsOnBuckets(resources)
    expect(retention(resources.LogsPolicy)).toEqual(['Retain', undefined])
    expect(retention(resources.CachePolicy)).toEqual([undefined, 'Retain'])
  })

  it('leaves the policy of a bucket that is not retained to go with it', () => {
    const resources: Record<string, any> = { Uploads: bucket(), Snapshots: { ...bucket(), DeletionPolicy: 'Delete', UpdateReplacePolicy: 'Delete' } }
    requireTlsOnBuckets(resources)
    expect(retention(resources.UploadsPolicy)).toEqual([undefined, undefined])
    expect(retention(resources.SnapshotsPolicy)).toEqual([undefined, undefined])
  })
})

describe('bucketPolicyIn', () => {
  it('returns the policy the bucket has, whatever its logical id', () => {
    const grants = { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [] } } }
    const resources: Record<string, any> = { Site: bucket(), Grants: grants }
    expect(bucketPolicyIn(resources, 'Site', 'SitePolicy')).toBe(grants)
    expect(Object.keys(resources)).toEqual(['Site', 'Grants'])
  })

  it('makes an empty policy under the given id, and under <bucket>Policy by default', () => {
    const resources: Record<string, any> = { Site: bucket(), Logs: bucket() }
    const made = bucketPolicyIn(resources, 'Site', 'SiteCloudFrontPolicy')
    expect(resources.SiteCloudFrontPolicy).toBe(made)
    expect(made).toEqual({ Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [] } } })
    bucketPolicyIn(resources, 'Logs')
    expect(bucketPolicyLogicalId('Logs')).toBe('LogsPolicy')
    expect(resources.LogsPolicy.Properties.Bucket).toEqual({ Ref: 'Logs' })
  })

  it('throws when the id belongs to another bucket\'s policy', () => {
    const resources: Record<string, any> = {
      First: bucket(),
      Second: bucket(),
      Shared: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Second' }, PolicyDocument: { Version: '2012-10-17', Statement: [] } } },
    }
    expect(() => bucketPolicyIn(resources, 'First', 'Shared')).toThrow('Cannot add a bucket policy for First as Shared')
  })
})

describe('addBucketPolicyStatements', () => {
  const vendor = { Sid: 'VendorRead', Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::111122223333:root' }, Action: 's3:GetObject', Resource: 'arn:aws:s3:::b/*' }

  it('adds statements beside the ones the policy has', () => {
    const read = { Sid: 'AllowCloudFrontServicePrincipal', Effect: 'Allow', Principal: { Service: 'cloudfront.amazonaws.com' }, Action: 's3:GetObject', Resource: 'x' }
    const resources: Record<string, any> = {
      Site: bucket(),
      SiteCloudFrontPolicy: { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: { Ref: 'Site' }, PolicyDocument: { Version: '2012-10-17', Statement: [read] } } },
    }
    addBucketPolicyStatements(resources, 'Site', [vendor], 'SiteCloudFrontPolicy')
    expect(resources.SiteCloudFrontPolicy.Properties.PolicyDocument.Statement).toEqual([read, vendor])
  })

  it('makes the policy when the bucket has none, and the deny then joins it', () => {
    const resources: Record<string, any> = { Uploads: bucket() }
    addBucketPolicyStatements(resources, 'Uploads', [vendor], 'UploadsCloudFrontPolicy')
    requireTlsOnBuckets(resources, { policyLogicalId: id => `${id}CloudFrontPolicy` })
    expect(Object.keys(resources)).toEqual(['Uploads', 'UploadsCloudFrontPolicy'])
    expect(resources.UploadsCloudFrontPolicy.Properties.PolicyDocument.Statement).toEqual([vendor, denyFor('Uploads')])
  })

  it('makes nothing for an empty list', () => {
    const resources: Record<string, any> = { Uploads: bucket() }
    addBucketPolicyStatements(resources, 'Uploads', [])
    expect(Object.keys(resources)).toEqual(['Uploads'])
  })
})
