/**
 * What the app's role may reach in a generated stack (stacksjs/stacks#3624):
 * the buckets, mail domain and parameters that are the app's own, named one
 * by one. The server's role used to allow S3, SES, Route 53 and Parameter
 * Store actions on every resource in the account, and the containers' role
 * S3 and log writes on every one.
 */
import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { InfrastructureGenerator } from '../src/generators/infrastructure'

function generate(config: CloudConfig): any {
  const generator = new InfrastructureGenerator({ config, environment: 'production' })
  generator.generate()
  return JSON.parse(generator.toJSON())
}

const keyArn = 'arn:aws:kms:us-east-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab'
const otherKeyArn = 'arn:aws:kms:eu-west-1:111122223333:key/0987dcba-09fe-87dc-65ba-ab0987654321'
const sub = (value: string) => ({ 'Fn::Sub': value })

type Infrastructure = NonNullable<CloudConfig['infrastructure']>

/** A server-mode app: an app server, with whatever else the test declares. */
function app(infrastructure: Partial<Infrastructure> = {}, compute: Partial<NonNullable<Infrastructure['compute']>> = {}): CloudConfig {
  return {
    project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
    environments: { production: { type: 'production' } },
    sites: { web: { domain: 'my-app.example.com', root: '.output', start: 'bun run server.ts', port: 3000 } },
    infrastructure: {
      compute: { size: 'small', runtime: 'bun', ...compute },
      database: 'sqlite',
      dns: { provider: 'route53', hostedZoneId: 'Z01234567890ABC', domain: 'my-app.example.com' },
      ...infrastructure,
    },
  } as CloudConfig
}

const roleNamed = (template: any, roleName: string): any => {
  const role = Object.values<any>(template.Resources).find(resource => resource.Type === 'AWS::IAM::Role' && resource.Properties.RoleName === roleName)
  if (!role) throw new Error(`no role named ${roleName}`)
  return role
}

/** The statements of one inline policy of a role, by Sid. */
function grants(role: any, policyName: string): Record<string, any> {
  const policy = (role.Properties.Policies ?? []).find((entry: any) => entry.PolicyName === policyName)
  return Object.fromEntries((policy?.PolicyDocument.Statement ?? []).map((statement: any, index: number) => [statement.Sid ?? `#${index}`, statement]))
}

const appServer = (config: CloudConfig): Record<string, any> => grants(roleNamed(generate(config), 'my-app-app-production-server-role'), 'StacksServerPermissions')

describe('the app server\'s role in a generated stack', () => {
  const declared = app({
    email: { domain: 'mail.example.com' },
    storage: { uploads: {}, archive: { bucket: 'acme-archive' }, vault: { encryption: 'kms', kmsKeyArn: keyArn }, managed: { encryption: 'kms' } },
  })

  it('reaches the buckets the stack declares, by the names it gives them', () => {
    const { AppBuckets, AppObjects } = appServer(declared)
    expect(AppBuckets).toEqual({
      Sid: 'AppBuckets',
      Effect: 'Allow',
      Action: ['s3:ListBucket'],
      Resource: ['arn:aws:s3:::my-app-production-uploads', 'arn:aws:s3:::acme-archive', 'arn:aws:s3:::my-app-production-vault', 'arn:aws:s3:::my-app-production-managed'],
    })
    expect(AppObjects).toEqual({
      Sid: 'AppObjects',
      Effect: 'Allow',
      Action: ['s3:GetObject', 's3:PutObject'],
      Resource: ['arn:aws:s3:::my-app-production-uploads/*', 'arn:aws:s3:::acme-archive/*', 'arn:aws:s3:::my-app-production-vault/*', 'arn:aws:s3:::my-app-production-managed/*'],
    })
  })

  it('may use the customer managed key of a bucket it reaches, through S3 only', () => {
    // The AWS managed key (`managed`) admits S3 for the whole account and needs no grant.
    expect(appServer(declared).AppBucketKeys).toEqual({
      Sid: 'AppBucketKeys',
      Effect: 'Allow',
      Action: ['kms:Decrypt', 'kms:GenerateDataKey'],
      Resource: [keyArn],
      Condition: { StringEquals: { 'kms:ViaService': ['s3.us-east-1.amazonaws.com'] } },
    })
  })

  it('sends as the stack\'s mail domain, with the stack\'s configuration set', () => {
    expect(appServer(declared).AppMail).toEqual({
      Sid: 'AppMail',
      Effect: 'Allow',
      Action: ['ses:SendEmail', 'ses:SendRawEmail'],
      Resource: [
        sub('arn:aws:ses:*:${AWS::AccountId}:identity/mail.example.com'),
        sub('arn:aws:ses:*:${AWS::AccountId}:identity/*@mail.example.com'),
        sub('arn:aws:ses:*:${AWS::AccountId}:configuration-set/my-app-production-ses-config'),
      ],
    })
  })

  it('names the configuration set the stack creates, and none when it creates none', () => {
    const template = generate(declared)
    const sets = Object.values<any>(template.Resources).filter(resource => resource.Type === 'AWS::SES::ConfigurationSet').map(resource => resource.Properties.Name)
    expect(sets).toEqual(['my-app-production-ses-config'])

    const without = appServer(app({ email: { domain: 'mail.example.com', configurationSet: false } }))
    expect(without.AppMail.Resource).toEqual([
      sub('arn:aws:ses:*:${AWS::AccountId}:identity/mail.example.com'),
      sub('arn:aws:ses:*:${AWS::AccountId}:identity/*@mail.example.com'),
    ])
  })

  it('sends as the site\'s domain when the mail config names none, and not at all without a mail config', () => {
    expect(appServer(app({ email: {} })).AppMail.Resource[0]).toEqual(sub('arn:aws:ses:*:${AWS::AccountId}:identity/my-app.example.com'))
    expect(appServer(app()).AppMail).toBeUndefined()
  })

  it('reads the parameters under its own path, by name and by path', () => {
    expect(appServer(declared).AppParameters).toEqual({
      Sid: 'AppParameters',
      Effect: 'Allow',
      Action: ['ssm:GetParameter', 'ssm:GetParameters', 'ssm:GetParametersByPath'],
      Resource: [
        sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production'),
        sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production/*'),
      ],
    })
  })

  it('reaches no bucket and sends no mail when the stack declares neither', () => {
    expect(Object.keys(appServer(app()))).toEqual(['AppParameters'])
  })

  it('runs the Systems Manager agent under the policy that reads no parameters', () => {
    const role = roleNamed(generate(declared), 'my-app-app-production-server-role')
    expect(role.Properties.ManagedPolicyArns).toEqual([
      'arn:aws:iam::aws:policy/AmazonSSMManagedEC2InstanceDefaultPolicy',
      'arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy',
    ])
  })

  it('still pulls its releases from the deploy bucket, and from no other', () => {
    const role = roleNamed(generate(declared), 'my-app-app-production-server-role')
    expect(role.Properties.Policies.map((policy: any) => policy.PolicyName)).toEqual(['StacksServerPermissions', 'DeployBucketRead'])
    expect(Object.values(grants(role, 'DeployBucketRead'))).toEqual([{
      Effect: 'Allow',
      Action: ['s3:GetObject', 's3:ListBucket'],
      Resource: ['arn:aws:s3:::my-app-production-deploy', 'arn:aws:s3:::my-app-production-deploy/*'],
    }])
  })
})

describe('compute.backups on the app server', () => {
  it('may keep backups under their prefix when they use the server\'s own credentials', () => {
    const { BackupList, BackupObjects } = appServer(app({}, { backups: { enabled: true, bucket: 'acme-backups', prefix: '/db/' } }))
    expect(BackupList).toEqual({
      Sid: 'BackupList',
      Effect: 'Allow',
      Action: 's3:ListBucket',
      Resource: 'arn:aws:s3:::acme-backups',
      Condition: { StringLike: { 's3:prefix': ['db', 'db/*'] } },
    })
    expect(BackupObjects).toEqual({
      Sid: 'BackupObjects',
      Effect: 'Allow',
      Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      Resource: 'arn:aws:s3:::acme-backups/db/*',
    })
  })

  it('uses db-backups when no prefix is named', () => {
    expect(appServer(app({}, { backups: { enabled: true, bucket: 'acme-backups' } })).BackupObjects.Resource).toBe('arn:aws:s3:::acme-backups/db-backups/*')
  })

  it.each([
    ['are off', { enabled: false, bucket: 'acme-backups' }],
    ['name no bucket', { enabled: true }],
    ['go to another provider\'s endpoint', { enabled: true, bucket: 'acme-backups', endpoint: 'https://fsn1.your-objectstorage.com' }],
    ['carry their own keys', { enabled: true, bucket: 'acme-backups', credentials: { accessKeyId: 'test-key-id', secretAccessKey: 'test-secret' } }],
  ])('is granted nothing for backups that %s', (_, backups) => {
    const granted = appServer(app({}, { backups }))
    expect(granted.BackupList).toBeUndefined()
    expect(granted.BackupObjects).toBeUndefined()
  })

  it('puts the project\'s own statements after the backup grant', () => {
    const jobs = { Sid: 'Jobs', Effect: 'Allow' as const, Action: ['sqs:SendMessage'], Resource: 'arn:aws:sqs:us-east-1:111122223333:jobs' }
    const granted = appServer(app({}, { backups: { enabled: true, bucket: 'acme-backups' }, permissions: { statements: [jobs] } }))
    expect(Object.keys(granted)).toEqual(['AppParameters', 'BackupList', 'BackupObjects', 'Jobs'])
    expect(granted.Jobs).toEqual(jobs)
  })
})

describe('compute.permissions', () => {
  const storage = { uploads: {}, vault: { encryption: 'kms' as const, kmsKeyArn: keyArn }, logs: {} }

  it('narrows the buckets, and their keys, to the storage entries it names', () => {
    const granted = appServer(app({ storage }, { permissions: { storage: ['uploads'] } }))
    expect(granted.AppBuckets.Resource).toEqual(['arn:aws:s3:::my-app-production-uploads'])
    expect(granted.AppObjects.Resource).toEqual(['arn:aws:s3:::my-app-production-uploads/*'])
    expect(granted.AppBucketKeys).toBeUndefined()

    expect(appServer(app({ storage }, { permissions: { storage: ['vault'] } })).AppBucketKeys.Resource).toEqual([keyArn])
  })

  it('reaches no declared bucket when the list is empty', () => {
    const granted = appServer(app({ storage }, { permissions: { storage: [] } }))
    expect(granted.AppBuckets).toBeUndefined()
    expect(granted.AppObjects).toBeUndefined()
    expect(granted.AppBucketKeys).toBeUndefined()
  })

  it('refuses a storage name the stack does not declare, naming the ones it does', () => {
    expect(() => generate(app({ storage }, { permissions: { storage: ['upload'] } }))).toThrow(
      'infrastructure.compute.permissions.storage names "upload", which is not an entry of infrastructure.storage (it has uploads, vault, logs). A bucket this stack does not declare goes in infrastructure.compute.permissions.buckets, by its bucket name.',
    )
    expect(() => generate(app({}, { permissions: { storage: ['uploads'] } }))).toThrow(
      'infrastructure.compute.permissions.storage names "uploads", which is not an entry of infrastructure.storage (it has none).',
    )
    // A name every object answers to is still not an entry.
    expect(() => generate(app({ storage }, { permissions: { storage: ['constructor'] } }))).toThrow(
      'infrastructure.compute.permissions.storage names "constructor", which is not an entry of infrastructure.storage',
    )
  })

  it('adds buckets the stack does not declare, and their keys, beside its own', () => {
    const granted = appServer(app({ storage }, { permissions: { buckets: ['shared-reports'], bucketKeyArns: [otherKeyArn] } }))
    expect(granted.AppBuckets.Resource).toEqual(['arn:aws:s3:::my-app-production-uploads', 'arn:aws:s3:::my-app-production-vault', 'arn:aws:s3:::my-app-production-logs', 'arn:aws:s3:::shared-reports'])
    expect(granted.AppBucketKeys.Resource).toEqual([keyArn, otherKeyArn])
    expect(granted.AppBucketKeys.Condition).toEqual({ StringEquals: { 'kms:ViaService': ['s3.us-east-1.amazonaws.com', 's3.eu-west-1.amazonaws.com'] } })
  })

  it('replaces the mail identities, configuration sets and parameter paths it names', () => {
    const granted = appServer(app({ email: { domain: 'mail.example.com' } }, {
      permissions: { emailIdentities: ['billing@other.example'], emailConfigurationSets: ['marketing'], parameterPaths: ['/shared', '/my-app/production'] },
    }))
    expect(granted.AppMail.Resource).toEqual([
      sub('arn:aws:ses:*:${AWS::AccountId}:identity/billing@other.example'),
      sub('arn:aws:ses:*:${AWS::AccountId}:configuration-set/marketing'),
    ])
    expect(granted.AppParameters.Resource).toEqual([
      sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/shared'),
      sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/shared/*'),
      sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production'),
      sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production/*'),
    ])
  })

  it('keeps the stack\'s configuration set when only the identities are replaced', () => {
    const granted = appServer(app({ email: { domain: 'mail.example.com' } }, { permissions: { emailIdentities: ['other.example'] } }))
    expect(granted.AppMail.Resource).toEqual([
      sub('arn:aws:ses:*:${AWS::AccountId}:identity/other.example'),
      sub('arn:aws:ses:*:${AWS::AccountId}:identity/*@other.example'),
      sub('arn:aws:ses:*:${AWS::AccountId}:configuration-set/my-app-production-ses-config'),
    ])
  })

  it('takes mail and parameters away with an empty list', () => {
    const granted = appServer(app({ email: { domain: 'mail.example.com' }, storage }, { permissions: { emailIdentities: [], parameterPaths: [] } }))
    expect(Object.keys(granted)).toEqual(['AppBuckets', 'AppObjects', 'AppBucketKeys'])
  })

  it('leaves the role with the agents alone when everything is taken away', () => {
    const role = roleNamed(generate(app({ email: { domain: 'mail.example.com' }, storage }, { permissions: { storage: [], emailIdentities: [], parameterPaths: [] } })), 'my-app-app-production-server-role')
    expect(role.Properties.Policies.map((policy: any) => policy.PolicyName)).toEqual(['DeployBucketRead'])
  })
})

describe('a server under infrastructure.servers', () => {
  const servers = (permissions?: object) => app({
    email: { domain: 'mail.example.com' },
    storage: { uploads: {} },
    servers: { api: { size: 'small', ...(permissions ? { permissions } : {}) } },
  } as Partial<Infrastructure>)
  const apiServer = (config: CloudConfig): Record<string, any> => grants(roleNamed(generate(config), 'my-app-api-production-server-role'), 'StacksServerPermissions')

  it('reaches the app\'s own buckets, mail domain and parameters, as the app server does', () => {
    const granted = apiServer(servers())
    expect(Object.keys(granted)).toEqual(['AppBuckets', 'AppObjects', 'AppMail', 'AppParameters'])
    expect(granted.AppBuckets.Resource).toEqual(['arn:aws:s3:::my-app-production-uploads'])
    expect(granted.AppParameters.Resource[0]).toEqual(sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production'))
  })

  it('takes its own permissions, apart from the app server\'s', () => {
    const config = servers({ storage: [], emailIdentities: [], parameterPaths: ['/my-app/production/api'] })
    expect(Object.keys(apiServer(config))).toEqual(['AppParameters'])
    expect(apiServer(config).AppParameters.Resource[0]).toEqual(sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production/api'))
    expect(Object.keys(appServer(config))).toEqual(['AppBuckets', 'AppObjects', 'AppMail', 'AppParameters'])
  })

  it('names its own config path when a storage name is wrong', () => {
    expect(() => generate(servers({ storage: ['nope'] }))).toThrow(
      'infrastructure.servers.api.permissions.storage names "nope", which is not an entry of infrastructure.storage (it has uploads). A bucket this stack does not declare goes in infrastructure.servers.api.permissions.buckets, by its bucket name.',
    )
  })

  it('is granted nothing for the app server\'s backups', () => {
    const config = servers()
    config.infrastructure!.compute!.backups = { enabled: true, bucket: 'acme-backups' }
    expect(apiServer(config).BackupObjects).toBeUndefined()
    expect(appServer(config).BackupObjects).toBeDefined()
  })
})

/** A serverless app of containers, with whatever else the test declares. */
function containers(entries: Record<string, object>, infrastructure: Partial<Infrastructure> = {}): CloudConfig {
  return {
    project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
    mode: 'serverless',
    environments: { production: { type: 'production' } },
    infrastructure: { containers: entries, ...infrastructure },
  } as CloudConfig
}

const taskRole = (template: any): Record<string, any> => grants(roleNamed(template, 'my-app-production-ecs-task-role'), 'TaskPolicy')

describe('the task role of a stack\'s container', () => {
  const declared = containers({ api: { port: 3000 } }, { storage: { uploads: {} }, email: { domain: 'mail.example.com' } })

  it('writes to its container\'s log group, and to no other', () => {
    const template = generate(declared)
    const { AppLogs } = taskRole(template)
    expect(AppLogs).toEqual({
      Sid: 'AppLogs',
      Effect: 'Allow',
      Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
      Resource: { 'Fn::GetAtt': ['myappproductionapiLogGroup', 'Arn'] },
    })
    const group = template.Resources.myappproductionapiLogGroup
    expect([group.Type, group.Properties.LogGroupName]).toEqual(['AWS::Logs::LogGroup', '/ecs/my-app-production-api'])
  })

  it('reaches the app\'s own buckets, mail domain and parameters', () => {
    const granted = taskRole(generate(declared))
    expect(Object.keys(granted)).toEqual(['AppLogs', 'AppBuckets', 'AppObjects', 'AppMail', 'AppParameters'])
    expect(granted.AppBuckets.Resource).toEqual(['arn:aws:s3:::my-app-production-uploads'])
    expect(granted.AppObjects).toEqual({ Sid: 'AppObjects', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: ['arn:aws:s3:::my-app-production-uploads/*'] })
    expect(granted.AppMail.Resource[0]).toEqual(sub('arn:aws:ses:*:${AWS::AccountId}:identity/mail.example.com'))
    expect(granted.AppParameters.Resource[0]).toEqual(sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production'))
  })

  it('takes the container\'s own permissions', () => {
    const jobs = { Sid: 'Jobs', Effect: 'Allow', Action: ['sqs:SendMessage'], Resource: 'arn:aws:sqs:us-east-1:111122223333:jobs' }
    const granted = taskRole(generate(containers({
      api: { port: 3000, permissions: { storage: ['uploads'], buckets: ['shared-reports'], emailIdentities: [], parameterPaths: ['/my-app/production/api'], statements: [jobs] } },
    }, { storage: { uploads: {}, logs: {} }, email: { domain: 'mail.example.com' } })))

    expect(Object.keys(granted)).toEqual(['AppLogs', 'AppBuckets', 'AppObjects', 'AppParameters', 'Jobs'])
    expect(granted.AppBuckets.Resource).toEqual(['arn:aws:s3:::my-app-production-uploads', 'arn:aws:s3:::shared-reports'])
    expect(granted.AppParameters.Resource).toEqual([
      sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production/api'),
      sub('arn:aws:ssm:${AWS::Region}:${AWS::AccountId}:parameter/my-app/production/api/*'),
    ])
    expect(granted.Jobs).toEqual(jobs)
  })

  it('refers only to log groups the template has, however many containers are declared', () => {
    // The stack runs the first container declared: a role that named the log
    // group of another would refer to a resource that is not there, and the
    // stack would not deploy.
    const template = generate(containers({ api: { port: 3000 }, worker: { port: 3001 } }))
    const referred = [taskRole(template).AppLogs.Resource].flat().map((resource: any) => resource['Fn::GetAtt'][0])
    expect(referred).toEqual(['myappproductionapiLogGroup'])
    for (const id of referred) expect(template.Resources[id]?.Type).toBe('AWS::Logs::LogGroup')
  })

  it('names the container whose storage name is wrong', () => {
    expect(() => generate(containers({ api: { port: 3000, permissions: { storage: ['nope'] } } }))).toThrow(
      'infrastructure.containers.api.permissions.storage names "nope", which is not an entry of infrastructure.storage (it has none).',
    )
  })
})

describe('the realtime server\'s task role', () => {
  it('writes to its own log group, and to no other', () => {
    const template = generate(containers({ api: { port: 3000 } }, { realtime: { enabled: true, mode: 'server' } } as Partial<Infrastructure>))
    const [logs] = Object.values(grants(roleNamed(template, 'my-app-production-realtime-task-role'), 'RealtimeTaskPolicy'))
    expect(logs).toEqual({
      Effect: 'Allow',
      Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
      Resource: { 'Fn::GetAtt': ['myappproductionRealtimeLogs', 'Arn'] },
    })
    const group = template.Resources.myappproductionRealtimeLogs
    expect([group.Type, group.Properties.LogGroupName]).toEqual(['AWS::Logs::LogGroup', '/ecs/my-app-production-realtime'])
  })
})

describe('what a generated stack still allows on every resource', () => {
  /** Every Allow on `*` in a role's inline policies or a standalone policy, as "resource id / policy: actions". */
  function onEveryResource(template: any): string[] {
    const found: string[] = []
    for (const [id, resource] of Object.entries<any>(template.Resources)) {
      const documents: Array<[string, any]> = resource.Type === 'AWS::IAM::Role'
        ? (resource.Properties.Policies ?? []).map((policy: any) => [policy.PolicyName, policy.PolicyDocument])
        : resource.Type === 'AWS::IAM::Policy' || resource.Type === 'AWS::IAM::ManagedPolicy'
          ? [[resource.Properties.PolicyName ?? id, resource.Properties.PolicyDocument]]
          : []
      for (const [name, document] of documents) {
        for (const statement of [document.Statement].flat()) {
          if (statement.Effect === 'Allow' && [statement.Resource].flat().includes('*'))
            found.push(`${id} / ${name}: ${[statement.Action].flat().join(', ')}`)
        }
      }
    }
    return found
  }

  const onServers = (): any => generate(app({
    email: { domain: 'mail.example.com' },
    storage: { uploads: {}, vault: { encryption: 'kms', kmsKeyArn: keyArn } },
    servers: { api: { size: 'small' } },
    jumpBox: { mountEfs: true },
    fileSystem: { shared: {} },
  } as Partial<Infrastructure>, { backups: { enabled: true, bucket: 'acme-backups' } }))

  /** The roles an EC2 instance runs as: the ones EC2 may assume. */
  const instanceRoles = (template: any): any[] => Object.values<any>(template.Resources).filter(resource =>
    resource.Type === 'AWS::IAM::Role'
    && [resource.Properties.AssumeRolePolicyDocument.Statement].flat().some((statement: any) => [statement.Principal?.Service].flat().includes('ec2.amazonaws.com')))

  it('is nothing, for an app on servers', () => {
    const template = onServers()
    expect(instanceRoles(template).map(role => role.Properties.RoleName).sort()).toEqual([
      'my-app-api-production-server-role',
      'my-app-app-production-server-role',
      'my-app-production-jumpbox-role',
    ])
    expect(onEveryResource(template)).toEqual([])
  })

  it('includes no managed policy that reads Parameter Store, on any instance\'s role', () => {
    // An inline policy that names the app's own path means nothing beside
    // AmazonSSMManagedInstanceCore, which allows ssm:GetParameter(s) on `*`.
    for (const role of instanceRoles(onServers())) {
      expect(role.Properties.ManagedPolicyArns).toContain('arn:aws:iam::aws:policy/AmazonSSMManagedEC2InstanceDefaultPolicy')
      expect(role.Properties.ManagedPolicyArns).not.toContain('arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore')
    }
  })

  it('is, for an app in containers, what AWS cannot scope and what reads no app data', () => {
    const template = generate(containers({ api: { port: 3000 } }, {
      storage: { uploads: {} },
      email: { domain: 'mail.example.com' },
      realtime: { enabled: true, mode: 'server', server: { redis: { enabled: true } } },
    } as Partial<Infrastructure>))
    expect(onEveryResource(template)).toEqual([
      // The execution role is ECS's, not the app's: it pulls the image and
      // ships the container's output, and ecr:GetAuthorizationToken takes no
      // resource. AWS's managed policy on the same role allows the same.
      'myappproductionTaskExecRole / ECRPullPolicy: ecr:GetAuthorizationToken, ecr:BatchCheckLayerAvailability, ecr:GetDownloadUrlForLayer, ecr:BatchGetImage, logs:CreateLogStream, logs:PutLogEvents',
      // Descriptions of cache clusters, for the realtime server to find Redis.
      'myappproductionRealtimeTaskRole / RealtimeTaskPolicy: elasticache:DescribeCacheClusters, elasticache:DescribeReplicationGroups',
    ])
  })
})
