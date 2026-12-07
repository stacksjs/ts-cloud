/**
 * TLS-only buckets (stacksjs/stacks#3624).
 *
 * S3 answers plain HTTP as readily as HTTPS unless the bucket's policy says
 * otherwise, and a request sent in the clear carries its signature and its
 * object where anyone on the path can read them. The CIS AWS Foundations
 * benchmark and the S3 security best practices both ask for a bucket policy
 * that denies every request made without TLS; this is that statement, and
 * the pass that puts it on every bucket in a template.
 *
 * One kind of bucket cannot carry it: a bucket served from its S3 website
 * endpoint. That endpoint speaks HTTP only, so the deny would take the site
 * down. Those buckets are left out, and reported. The website endpoint only
 * answers anonymous requests, so a bucket with a website configuration that
 * the public cannot read (the ones behind CloudFront, read through origin
 * access control over HTTPS) is not served from it and does get the deny.
 */
import type { CloudFormationResource } from '@ts-cloud/aws-types'

/** The statement's Sid: how an existing copy is recognised, so it is added once. */
export const TLS_ONLY_SID = 'DenyInsecureTransport'

/** A bucket ARN: written out, or a CloudFormation expression for one. */
export type BucketArn = string | Record<string, unknown>

// A type alias, not an interface: a policy's statements are read as plain
// records, and only an alias is assignable to one.
// eslint-disable-next-line ts/consistent-type-definitions
export type TlsOnlyStatement = {
  Sid: typeof TLS_ONLY_SID
  Effect: 'Deny'
  Principal: '*'
  Action: 's3:*'
  Resource: [BucketArn, BucketArn]
  Condition: { Bool: { 'aws:SecureTransport': 'false' } }
}

/** Deny every request to the bucket and its objects that is not made over TLS. */
export function tlsOnlyStatement(bucketArn: BucketArn, objectsArn: BucketArn): TlsOnlyStatement {
  return {
    Sid: TLS_ONLY_SID,
    Effect: 'Deny',
    Principal: '*',
    Action: 's3:*',
    Resource: [bucketArn, objectsArn],
    Condition: { Bool: { 'aws:SecureTransport': 'false' } },
  }
}

/** The statement for a bucket known by name, as the deployers that call S3 directly know theirs. */
export function tlsOnlyStatementFor(bucketName: string): TlsOnlyStatement {
  return tlsOnlyStatement(`arn:aws:s3:::${bucketName}`, `arn:aws:s3:::${bucketName}/*`)
}

interface PolicyDocument {
  Version?: string
  Statement?: unknown
  [key: string]: unknown
}

const statementsOf = (policy: PolicyDocument | null | undefined): Array<Record<string, unknown>> => {
  const statement = policy?.Statement
  if (Array.isArray(statement)) return statement as Array<Record<string, unknown>>
  return statement && typeof statement === 'object' ? [statement as Record<string, unknown>] : []
}

/**
 * A bucket's policy with the TLS-only statement in it. An existing policy
 * keeps every statement it has; one that already carries the statement is
 * returned with it replaced, so a changed bucket name cannot leave a stale
 * copy behind. `null` (no policy yet) gives a policy of that one statement.
 */
export function withTlsOnly(policy: PolicyDocument | null | undefined, bucketName: string): PolicyDocument & { Version: string, Statement: Array<Record<string, unknown>> } {
  return {
    ...policy,
    Version: policy?.Version ?? '2012-10-17',
    Statement: [
      ...statementsOf(policy).filter(statement => statement.Sid !== TLS_ONLY_SID),
      tlsOnlyStatementFor(bucketName),
    ],
  }
}

export interface TlsOnlyBuckets {
  /** Logical ids of the buckets that now deny requests without TLS. */
  secured: string[]
  /** Logical ids left out because they are served from the S3 website endpoint. */
  websiteEndpoint: string[]
}

/** An Allow anyone can use: no condition, and a principal of `*`. */
function allowsAnonymous(statement: Record<string, unknown>): boolean {
  if (statement.Effect !== 'Allow' || statement.Condition) return false
  const principal = statement.Principal
  return principal === '*' || (!!principal && typeof principal === 'object' && (principal as { AWS?: unknown }).AWS === '*')
}

/**
 * Whether the bucket is served from its S3 website endpoint: it has a website
 * configuration, and the public can read it, through object ACLs (they are
 * not ignored) or through a policy statement open to anyone.
 */
function servedFromWebsiteEndpoint(
  properties: { WebsiteConfiguration?: unknown, PublicAccessBlockConfiguration?: unknown },
  policy: PolicyDocument | undefined,
): boolean {
  if (!properties.WebsiteConfiguration) return false
  const block = properties.PublicAccessBlockConfiguration as { IgnorePublicAcls?: unknown } | undefined
  return block?.IgnorePublicAcls !== true || statementsOf(policy).some(allowsAnonymous)
}

/** Whether a policy resource is the policy of the bucket with this logical id or name. */
function policyIsFor(policy: CloudFormationResource, logicalId: string, bucketName: unknown): boolean {
  const target = (policy.Properties as { Bucket?: unknown } | undefined)?.Bucket
  if (target && typeof target === 'object')
    return (target as { Ref?: unknown }).Ref === logicalId
  return typeof target === 'string' && target === bucketName
}

/**
 * Put the TLS-only statement on every `AWS::S3::Bucket` in a template's
 * resources. A bucket that already has a policy resource gets the statement
 * added to it, since S3 keeps one policy per bucket and a second resource
 * would overwrite the first; a bucket with none gets a policy of its own,
 * `<logicalId>TlsOnlyPolicy`. Running it twice changes nothing more.
 */
export function requireTlsOnBuckets(resources: Record<string, CloudFormationResource>): TlsOnlyBuckets {
  const secured: string[] = []
  const websiteEndpoint: string[] = []
  const policies = Object.values(resources).filter(resource => resource.Type === 'AWS::S3::BucketPolicy')

  for (const [logicalId, resource] of Object.entries(resources)) {
    if (resource.Type !== 'AWS::S3::Bucket') continue
    const properties = (resource.Properties ?? {}) as { BucketName?: unknown, WebsiteConfiguration?: unknown, PublicAccessBlockConfiguration?: unknown }
    const existing = policies.find(policy => policyIsFor(policy, logicalId, properties.BucketName))
    if (servedFromWebsiteEndpoint(properties, (existing?.Properties as { PolicyDocument?: PolicyDocument } | undefined)?.PolicyDocument)) {
      websiteEndpoint.push(logicalId)
      continue
    }

    const arn = { 'Fn::GetAtt': [logicalId, 'Arn'] }
    const statement = tlsOnlyStatement(arn, { 'Fn::Join': ['', [arn, '/*']] })
    if (existing) {
      const document = ((existing.Properties as { PolicyDocument?: PolicyDocument }).PolicyDocument ??= { Version: '2012-10-17' })
      document.Statement = [...statementsOf(document).filter(entry => entry.Sid !== TLS_ONLY_SID), statement]
    }
    else {
      resources[`${logicalId}TlsOnlyPolicy`] = {
        Type: 'AWS::S3::BucketPolicy',
        Properties: {
          Bucket: { Ref: logicalId },
          PolicyDocument: { Version: '2012-10-17', Statement: [statement] },
        },
      } as CloudFormationResource
    }
    secured.push(logicalId)
  }

  return { secured, websiteEndpoint }
}
