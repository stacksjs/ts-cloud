/**
 * What the role of an app's server may do (stacksjs/stacks#3624).
 *
 * The role used to allow S3, SES, Route 53 and Parameter Store actions on
 * every resource in the account, so a server that was broken into could read
 * any bucket and any parameter the account held, and send mail as any of its
 * identities. It names the app's own now: its buckets, the identities it
 * sends from, and the parameters under its path. A list that is empty grants
 * nothing, and anything else the server needs is a statement the project
 * adds.
 *
 * Parameter Store is why the agent's policy changed with it. The policy AWS
 * documents for an instance, AmazonSSMManagedInstanceCore, allows
 * `ssm:GetParameter` and `ssm:GetParameters` on every parameter, and no
 * statement beside it could take that back. AWS publishes the same policy
 * without those two actions as AmazonSSMManagedEC2InstanceDefaultPolicy.
 */
import type { IAMPolicyStatement } from '@ts-cloud/aws-types'
import type { ComputeBackupConfig } from '../types'
import { Fn } from '../intrinsic-functions'
import { KMS_KEY_ARN } from './storage'

export type { IAMPolicyStatement } from '@ts-cloud/aws-types'

/**
 * The managed policy an instance's role carries for the Systems Manager
 * agent (Run Command, Session Manager, patching, inventory): what
 * AmazonSSMManagedInstanceCore allows, without reading Parameter Store.
 */
export const SSM_AGENT_POLICY_ARN = 'arn:aws:iam::aws:policy/AmazonSSMManagedEC2InstanceDefaultPolicy'

export interface ServerPermissions {
  /** Names of the buckets the server lists, reads and writes. */
  buckets?: string[]
  /**
   * ARNs of the customer managed KMS keys those buckets are encrypted under.
   * The server may use each one through S3 only.
   */
  bucketKeyArns?: string[]
  /**
   * SES identities the server sends mail from: a domain (`example.com`,
   * which covers every address at it) or one address.
   */
  emailIdentities?: string[]
  /** Names of the SES configuration sets it may send with. */
  emailConfigurationSets?: string[]
  /** Parameter Store paths it reads: every parameter under each one. */
  parameterPaths?: string[]
  /** Statements added as they are, for anything the lists above do not cover. */
  statements?: IAMPolicyStatement[]
}

const unique = (values: string[] | undefined): string[] => [...new Set(values ?? [])]

/** A name that went into an ARN: an ARN or an address in its place would grant nothing, silently. */
function named(kind: string, value: string, hint: string): string {
  if (typeof value !== 'string' || value === '' || /[\s:/]/.test(value))
    throw new Error(`Server permissions: ${JSON.stringify(value)} is not ${kind}. ${hint}`)
  return value
}

/** A Parameter Store path without the slashes around it. */
function parameterPath(value: string): string {
  const path = typeof value === 'string' ? value.replace(/^\/+|\/+$/g, '') : ''
  if (!path.split('/').every(segment => /^[\w.-]+$/.test(segment)))
    throw new Error(`Server permissions: ${JSON.stringify(value)} is not a Parameter Store path. Give a path such as /my-app/production: letters, digits, and . - _ between slashes.`)
  return path
}

/** The name KMS knows S3 by in a key's region, for `kms:ViaService`. */
function s3ServiceFor(keyArn: string): string {
  if (typeof keyArn !== 'string' || !KMS_KEY_ARN.test(keyArn))
    throw new Error(`Server permissions: ${JSON.stringify(keyArn)} is not a KMS key's ARN (arn:aws:kms:<region>:<account>:key/<id>).`)
  return `s3.${keyArn.split(':')[3]}.amazonaws.com`
}

/**
 * The statements of a server's inline policy. Empty when nothing is granted,
 * in which case the role needs no inline policy at all.
 *
 * @throws when a bucket, identity, path or key is not the kind of value its
 *   list takes, since the ARN built from it would match nothing.
 */
export function serverPermissionStatements(permissions: ServerPermissions = {}): IAMPolicyStatement[] {
  const statements: IAMPolicyStatement[] = []

  const buckets = unique(permissions.buckets).map(bucket =>
    named('a bucket name', bucket, 'Give the name alone, not an ARN or an s3:// address.'))
  if (buckets.length > 0) {
    statements.push(
      { Sid: 'AppBuckets', Effect: 'Allow', Action: ['s3:ListBucket'], Resource: buckets.map(bucket => `arn:aws:s3:::${bucket}`) },
      { Sid: 'AppObjects', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: buckets.map(bucket => `arn:aws:s3:::${bucket}/*`) },
    )
  }

  // S3 asks KMS for a data key on a write and to decrypt one on a read, as
  // the caller. The condition keeps the key to that: the role cannot take
  // it to KMS directly.
  const keys = unique(permissions.bucketKeyArns)
  if (keys.length > 0) {
    statements.push({
      Sid: 'AppBucketKeys',
      Effect: 'Allow',
      Action: ['kms:Decrypt', 'kms:GenerateDataKey'],
      Resource: keys,
      Condition: { StringEquals: { 'kms:ViaService': unique(keys.map(s3ServiceFor)) } },
    })
  }

  // SES checks the identity a message is sent from and, when one is used,
  // the configuration set. A domain identity is the domain and any address
  // at it, since an address verified on its own is its own identity. The
  // region is left open: an identity is verified where the app sends from,
  // which need not be the region of this stack.
  const identities = unique(permissions.emailIdentities).map(identity =>
    named('an SES identity', identity, 'Give a domain or an address, not an ARN.'))
  const configurationSets = unique(permissions.emailConfigurationSets).map(set =>
    named('an SES configuration set name', set, 'Give the name alone, not an ARN.'))
  if (identities.length > 0) {
    statements.push({
      Sid: 'AppMail',
      Effect: 'Allow',
      Action: ['ses:SendEmail', 'ses:SendRawEmail'],
      Resource: [
        ...identities.flatMap(identity => identity.includes('@') ? [identity] : [identity, `*@${identity}`])
          .map(identity => Fn.Sub(`arn:aws:ses:*:\${AWS::AccountId}:identity/${identity}`)),
        ...configurationSets.map(set => Fn.Sub(`arn:aws:ses:*:\${AWS::AccountId}:configuration-set/${set}`)),
      ],
    })
  }

  // A read by path is checked against the path asked for, and a read by name
  // against the parameter, so each path is granted as itself and as
  // everything under it.
  const paths = unique(permissions.parameterPaths?.map(parameterPath))
  if (paths.length > 0) {
    statements.push({
      Sid: 'AppParameters',
      Effect: 'Allow',
      Action: ['ssm:GetParameter', 'ssm:GetParameters', 'ssm:GetParametersByPath'],
      Resource: paths.flatMap(path => [path, `${path}/*`])
        .map(resource => Fn.Sub(`arn:aws:ssm:\${AWS::Region}:\${AWS::AccountId}:parameter/${resource}`)),
    })
  }

  return [...statements, ...(permissions.statements ?? [])]
}

/**
 * The statements that let a server keep its scheduled backups in a bucket
 * with its own credentials: list one prefix of the bucket, and read, write
 * and expire what is under it. Empty when backups are off, or when they go
 * to a destination with its own endpoint or its own keys, which does not
 * use the server's role.
 */
export function backupStatements(backups: Pick<ComputeBackupConfig, 'enabled' | 'bucket' | 'prefix' | 'endpoint' | 'credentials'> | undefined): IAMPolicyStatement[] {
  if (!backups?.enabled || !backups.bucket || backups.endpoint || backups.credentials) return []
  const prefix = (backups.prefix || 'db-backups').replace(/^\/+|\/+$/g, '')
  return [
    {
      Sid: 'BackupList',
      Effect: 'Allow',
      Action: 's3:ListBucket',
      Resource: `arn:aws:s3:::${backups.bucket}`,
      Condition: { StringLike: { 's3:prefix': [prefix, `${prefix}/*`] } },
    },
    {
      Sid: 'BackupObjects',
      Effect: 'Allow',
      Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      Resource: `arn:aws:s3:::${backups.bucket}/${prefix}/*`,
    },
  ]
}
