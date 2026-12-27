/**
 * What an app's server may do (stacksjs/stacks#3624): its own buckets, mail
 * identities and parameters, and nothing on `*`.
 */
import { describe, expect, it } from 'bun:test'
import { Compute } from '../src/modules/compute'
import { backupStatements, serverPermissionStatements, SSM_AGENT_POLICY_ARN } from '../src/modules/server-permissions'

const keyArn = 'arn:aws:kms:us-east-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab'
const sub = (value: string) => ({ 'Fn::Sub': value })

describe('serverPermissionStatements', () => {
  it('grants nothing when nothing is named', () => {
    expect(serverPermissionStatements()).toEqual([])
    expect(serverPermissionStatements({})).toEqual([])
    expect(serverPermissionStatements({ buckets: [], bucketKeyArns: [], emailIdentities: [], emailConfigurationSets: [], parameterPaths: [], statements: [] })).toEqual([])
  })

  it('lets the server list, read and write the buckets it is given, and no other', () => {
    expect(serverPermissionStatements({ buckets: ['my-app-production-uploads', 'my-app-production-backups'] })).toEqual([
      { Sid: 'AppBuckets', Effect: 'Allow', Action: ['s3:ListBucket'], Resource: ['arn:aws:s3:::my-app-production-uploads', 'arn:aws:s3:::my-app-production-backups'] },
      { Sid: 'AppObjects', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: ['arn:aws:s3:::my-app-production-uploads/*', 'arn:aws:s3:::my-app-production-backups/*'] },
    ])
  })

  it('names a bucket once however often it is listed', () => {
    const [buckets, objects] = serverPermissionStatements({ buckets: ['uploads', 'uploads'] })
    expect(buckets.Resource).toEqual(['arn:aws:s3:::uploads'])
    expect(objects.Resource).toEqual(['arn:aws:s3:::uploads/*'])
  })

  it('lets it use a bucket\'s KMS key through S3 in the key\'s region, and not otherwise', () => {
    const other = 'arn:aws:kms:eu-west-1:111122223333:key/mrk-1234abcd12ab34cd56ef1234567890ab'
    expect(serverPermissionStatements({ bucketKeyArns: [keyArn, other, keyArn] })).toEqual([{
      Sid: 'AppBucketKeys',
      Effect: 'Allow',
      Action: ['kms:Decrypt', 'kms:GenerateDataKey'],
      Resource: [keyArn, other],
      Condition: { StringEquals: { 'kms:ViaService': ['s3.us-east-1.amazonaws.com', 's3.eu-west-1.amazonaws.com'] } },
    }])
  })

  it('lets it send as a domain, any address at it, and one address named alone', () => {
    expect(serverPermissionStatements({ emailIdentities: ['example.com', 'billing@other.example'] })).toEqual([{
      Sid: 'AppMail',
      Effect: 'Allow',
      Action: ['ses:SendEmail', 'ses:SendRawEmail'],
      Resource: [
        sub('arn:aws:ses:*:${AWS::AccountId}:identity/example.com'),
        sub('arn:aws:ses:*:${AWS::AccountId}:identity/*@example.com'),
        sub('arn:aws:ses:*:${AWS::AccountId}:identity/billing@other.example'),
      ],
    }])
  })

  it('lets it send with the configuration sets it is given', () => {
    const [mail] = serverPermissionStatements({ emailIdentities: ['example.com'], emailConfigurationSets: ['my-app-production-ses-config'] })
    expect(mail.Resource).toEqual([
      sub('arn:aws:ses:*:${AWS::AccountId}:identity/example.com'),
      sub('arn:aws:ses:*:${AWS::AccountId}:identity/*@example.com'),
      sub('arn:aws:ses:*:${AWS::AccountId}:configuration-set/my-app-production-ses-config'),
    ])
  })

  it('grants no sending for a configuration set with no identity to send from', () => {
    expect(serverPermissionStatements({ emailConfigurationSets: ['my-app-production-ses-config'] })).toEqual([])
  })

  it('lets it read a parameter path, by name and by path', () => {
    // A read by path is checked against the path, a read by name against the parameter.
    expect(serverPermissionStatements({ parameterPaths: ['/my-app/production'] })).toEqual([{
      Sid: 'AppParameters',
      Effect: 'Allow',
      Action: ['ssm:GetParameter', 'ssm:GetParameters', 'ssm:GetParametersByPath'],
      Resource: [
        sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production'),
        sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production/*'),
      ],
    }])
  })

  it('reads a path the same with or without the slashes around it', () => {
    const resources = (path: string) => serverPermissionStatements({ parameterPaths: [path] })[0].Resource
    expect(resources('my-app/production')).toEqual(resources('/my-app/production'))
    expect(resources('/my-app/production/')).toEqual(resources('/my-app/production'))
    expect(serverPermissionStatements({ parameterPaths: ['/shared', 'shared/'] })[0].Resource).toHaveLength(2)
  })

  it('adds the project\'s own statements last, as they are written', () => {
    const queue = { Sid: 'Jobs', Effect: 'Allow' as const, Action: ['sqs:SendMessage'], Resource: 'arn:aws:sqs:us-east-1:111122223333:jobs' }
    const denied = { Effect: 'Deny' as const, NotAction: 's3:GetObject', NotResource: 'arn:aws:s3:::uploads/*', Condition: { Bool: { 'aws:SecureTransport': 'false' } } }
    expect(serverPermissionStatements({ statements: [queue, denied] })).toEqual([queue, denied])
    expect(serverPermissionStatements({ buckets: ['uploads'], statements: [queue] }).map(statement => statement.Sid)).toEqual(['AppBuckets', 'AppObjects', 'Jobs'])
  })

  it('writes every grant in one order', () => {
    const sids = serverPermissionStatements({
      statements: [{ Sid: 'Extra', Effect: 'Allow', Action: 'sqs:SendMessage', Resource: 'arn:aws:sqs:us-east-1:111122223333:jobs' }],
      parameterPaths: ['/my-app/production'],
      emailIdentities: ['example.com'],
      bucketKeyArns: [keyArn],
      buckets: ['uploads'],
    }).map(statement => statement.Sid)
    expect(sids).toEqual(['AppBuckets', 'AppObjects', 'AppBucketKeys', 'AppMail', 'AppParameters', 'Extra'])
  })

  // An ARN where a name belongs would build an ARN that matches nothing, and
  // the app would find out when a request was refused.
  it.each([
    ['arn:aws:s3:::uploads', 'a bucket name', 'Give the name alone, not an ARN or an s3:// address.'],
    ['s3://uploads', 'a bucket name', 'Give the name alone, not an ARN or an s3:// address.'],
    ['uploads/reports', 'a bucket name', 'Give the name alone, not an ARN or an s3:// address.'],
    ['', 'a bucket name', 'Give the name alone, not an ARN or an s3:// address.'],
  ])('refuses the bucket %p', (value, kind, hint) => {
    expect(() => serverPermissionStatements({ buckets: [value] })).toThrow(`Server permissions: ${JSON.stringify(value)} is not ${kind}. ${hint}`)
  })

  it('refuses an ARN where an identity or a configuration set is named', () => {
    expect(() => serverPermissionStatements({ emailIdentities: ['arn:aws:ses:us-east-1:111122223333:identity/example.com'] })).toThrow(
      'Server permissions: "arn:aws:ses:us-east-1:111122223333:identity/example.com" is not an SES identity. Give a domain or an address, not an ARN.',
    )
    expect(() => serverPermissionStatements({ emailIdentities: ['example.com'], emailConfigurationSets: ['arn:aws:ses:us-east-1:111122223333:configuration-set/main'] })).toThrow(
      'Server permissions: "arn:aws:ses:us-east-1:111122223333:configuration-set/main" is not an SES configuration set name. Give the name alone, not an ARN.',
    )
  })

  it.each(['arn:aws:ssm:us-east-1:111122223333:parameter/my-app', '/my-app/*', '/my app', '/', ''])('refuses the parameter path %p', (value) => {
    expect(() => serverPermissionStatements({ parameterPaths: [value] })).toThrow(
      `Server permissions: ${JSON.stringify(value)} is not a Parameter Store path. Give a path such as /my-app/production: letters, digits, and . - _ between slashes.`,
    )
  })

  it.each(['1234abcd-12ab-34cd-56ef-1234567890ab', 'alias/my-app', 'arn:aws:kms:us-east-1:111122223333:alias/my-app'])('refuses %p as a bucket key', (value) => {
    expect(() => serverPermissionStatements({ bucketKeyArns: [value] })).toThrow(
      `Server permissions: ${JSON.stringify(value)} is not a KMS key's ARN (arn:aws:kms:<region>:<account>:key/<id>).`,
    )
  })
})

describe('backupStatements', () => {
  it('lets a server list one prefix of the backup bucket, and read, write and expire what is under it', () => {
    expect(backupStatements({ enabled: true, bucket: 'acme-backups', prefix: 'db' })).toEqual([
      {
        Sid: 'BackupList',
        Effect: 'Allow',
        Action: 's3:ListBucket',
        Resource: 'arn:aws:s3:::acme-backups',
        Condition: { StringLike: { 's3:prefix': ['db', 'db/*'] } },
      },
      {
        Sid: 'BackupObjects',
        Effect: 'Allow',
        Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        Resource: 'arn:aws:s3:::acme-backups/db/*',
      },
    ])
  })

  it('uses the prefix backups are written under when none is named, without the slashes around one that is', () => {
    expect(backupStatements({ enabled: true, bucket: 'acme-backups' })[1].Resource).toBe('arn:aws:s3:::acme-backups/db-backups/*')
    expect(backupStatements({ enabled: true, bucket: 'acme-backups', prefix: '/nightly/pg/' })[1].Resource).toBe('arn:aws:s3:::acme-backups/nightly/pg/*')
  })

  it('grants nothing for backups that do not use the server\'s role', () => {
    expect(backupStatements(undefined)).toEqual([])
    expect(backupStatements({ bucket: 'acme-backups' })).toEqual([])
    expect(backupStatements({ enabled: false, bucket: 'acme-backups' })).toEqual([])
    expect(backupStatements({ enabled: true })).toEqual([])
    // Another provider's object storage, or keys of the destination's own.
    expect(backupStatements({ enabled: true, bucket: 'acme-backups', endpoint: 'https://fsn1.your-objectstorage.com' })).toEqual([])
    expect(backupStatements({ enabled: true, bucket: 'acme-backups', credentials: { accessKeyId: 'test-key-id', secretAccessKey: 'test-secret' } })).toEqual([])
  })
})

describe('the role of a server built by createServerModeStack', () => {
  const server = (permissions?: Parameters<typeof serverPermissionStatements>[0]) => {
    const stack = Compute.createServerModeStack({ slug: 'my-app', environment: 'production', vpcId: 'vpc-1', subnetId: 'subnet-1', permissions })
    return stack.instanceRole.Properties
  }

  it('carries the agent policies and nothing else when no permissions are given', () => {
    const role = server()
    expect(role.ManagedPolicyArns).toEqual([SSM_AGENT_POLICY_ARN, 'arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy'])
    expect(role.Policies).toBeUndefined()
  })

  it('runs the Systems Manager agent without the policy that reads every parameter', () => {
    // AmazonSSMManagedInstanceCore allows ssm:GetParameter(s) on `*`.
    expect(SSM_AGENT_POLICY_ARN).toBe('arn:aws:iam::aws:policy/AmazonSSMManagedEC2InstanceDefaultPolicy')
    expect(server({ buckets: ['uploads'] }).ManagedPolicyArns).not.toContain('arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore')
  })

  it('holds the permissions it is given in one inline policy', () => {
    const permissions = { buckets: ['my-app-production-uploads'], emailIdentities: ['example.com'], parameterPaths: ['/my-app/production'] }
    expect(server(permissions).Policies).toEqual([{
      PolicyName: 'StacksServerPermissions',
      PolicyDocument: { Version: '2012-10-17', Statement: serverPermissionStatements(permissions) },
    }])
  })

  it('is given its permissions through the web and worker presets too', () => {
    const permissions = { buckets: ['my-app-production-uploads'] }
    const at = { slug: 'my-app', environment: 'production' as const, vpcId: 'vpc-1', subnetId: 'subnet-1', keyName: 'my-app' }
    const expected = [{ PolicyName: 'StacksServerPermissions', PolicyDocument: { Version: '2012-10-17' as const, Statement: serverPermissionStatements(permissions) } }]
    expect(Compute.ServerMode.webServer({ ...at, domain: 'example.com', permissions }).instanceRole.Properties.Policies).toEqual(expected)
    expect(Compute.ServerMode.workerServer({ ...at, permissions }).instanceRole.Properties.Policies).toEqual(expected)
    expect(Compute.ServerMode.webServer({ ...at, domain: 'example.com' }).instanceRole.Properties.Policies).toBeUndefined()
    expect(Compute.ServerMode.cacheServer(at).instanceRole.Properties.Policies).toBeUndefined()
  })

  it('names a resource in every statement: none is on `*`', () => {
    const role = server({ buckets: ['uploads'], bucketKeyArns: [keyArn], emailIdentities: ['example.com'], emailConfigurationSets: ['main'], parameterPaths: ['/my-app/production'] })
    const statements = role.Policies!.flatMap(policy => policy.PolicyDocument.Statement)
    expect(statements).toHaveLength(5)
    for (const statement of statements) {
      const resources = [statement.Resource].flat()
      expect(resources.length).toBeGreaterThan(0)
      expect([statement.Sid, resources.includes('*')]).toEqual([statement.Sid, false])
    }
  })
})
