import type { CloudConfig } from '@ts-cloud/core'
import type { AccountApi } from '../../src/drivers/aws/account'
import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync, createSign } from 'node:crypto'
import { accountApplyCommand } from '../../bin/commands/account'
import { clearSnsCertificateCache, confirmSnsSubscription, snsStringToSign, verifySnsMessage } from '../../src/aws/sns-message'
import { alarmTopicPolicy, ensureAlarmTopic } from '../../src/drivers/aws/alarms'
import { AccountApplyError, accountReconcileStatements, applyAwsAccount, iamTagValue, hasAccountDeclarations, identityPolicy, jobLauncherStatements, s3ReadStatements, s3ReadWriteStatements } from '../../src/drivers/aws/account'
import { awsNamedBudgetName, buildAwsBudget, reconcileNamedAwsBudgets } from '../../src/drivers/aws/budget'

interface Call { service: string, method: string, args: any[] }

/** A fake of every client account:apply uses, recording calls; `overrides` answer specific methods. */
function fakeAccount(overrides: Record<string, (...args: any[]) => any> = {}): { api: AccountApi, calls: Call[], of: (method: string) => Call[] } {
  const calls: Call[] = []
  const client = (service: string): any => new Proxy({}, {
    get: (_target, method: string) => async (...args: any[]) => {
      calls.push({ service, method, args })
      const handler = overrides[`${service}.${method}`]
      if (handler) return handler(...args)
      switch (method) {
        case 'headBucket': return { exists: false }
        case 'getBucketPolicy': return null
        case 'describeInstances': return { Reservations: [] }
        case 'describeAlarms': return []
        case 'createTopic': return { TopicArn: 'arn:aws:sns:us-east-1:123456789012:acme-production-alarms' }
        case 'getTopicAttributes': return {}
        case 'listSubscriptionsByTopic': return { Subscriptions: [] }
        case 'describeBudget': return null
        case 'describeBudgets': return []
        case 'describeNotificationsForBudget': return []
        case 'isCostAllocationTagActive': return true
        case 'getUser': throw new Error('NoSuchEntity: no such user')
        case 'listUserPolicies': return { PolicyNames: [] }
        case 'getPolicy': throw new Error('NoSuchEntity: no such policy')
        case 'listAttachedUserPolicies': return { AttachedPolicies: [] }
        case 'listPolicyVersions': return { Versions: [] }
        case 'listAccessKeys': return { AccessKeyMetadata: [] }
        case 'createAccessKey': return { AccessKey: { AccessKeyId: 'AKIANEW', SecretAccessKey: 'secret-new' } }
        case 'listUsers': return { Users: [] }
        default: return undefined
      }
    },
  })
  const api: AccountApi = {
    accountId: async () => '123456789012',
    s3: () => client('s3'),
    ec2: () => client('ec2'),
    cloudwatch: () => client('cloudwatch'),
    sns: () => client('sns'),
    budgets: client('budgets'),
    iam: client('iam'),
  }
  return { api, calls, of: method => calls.filter(c => c.method === method) }
}

function config(infrastructure: NonNullable<CloudConfig['infrastructure']>): CloudConfig {
  return { project: { name: 'acme', slug: 'acme', region: 'us-east-1' }, infrastructure } as CloudConfig
}

describe('account:apply buckets', () => {
  it('creates a missing bucket in its region, private, encrypted, versioned, with prefix lifecycle rules and TLS only', async () => {
    const fake = fakeAccount()
    const result = await applyAwsAccount(fake.api, config({
      storage: {
        backups: {
          bucket: 'acme-backups',
          region: 'us-east-1',
          versioning: true,
          lifecycleRules: [
            { id: 'daily', prefix: 'postgres/daily/', expirationDays: 15, noncurrentVersionExpirationDays: 7 },
            { id: 'weekly', prefix: 'postgres/weekly/', expirationDays: 60, transitions: [{ days: 30, storageClass: 'GLACIER_IR' }] },
          ],
        },
      },
    }), { environment: 'production' })
    expect(fake.of('createBucket')[0]!.args).toEqual(['acme-backups'])
    expect(fake.of('putPublicAccessBlock')[0]!.args[1]).toEqual({ BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true })
    expect(fake.of('putBucketEncryption')[0]!.args).toEqual(['acme-backups', 'AES256', undefined])
    expect(fake.of('putBucketVersioning')[0]!.args).toEqual(['acme-backups', 'Enabled'])
    const rules = fake.of('putBucketLifecycleConfiguration')[0]!.args[1]
    expect(rules).toEqual([
      { ID: 'daily', Status: 'Enabled', Filter: { Prefix: 'postgres/daily/' }, Expiration: { Days: 15 }, NoncurrentVersionExpiration: { NoncurrentDays: 7 } },
      { ID: 'weekly', Status: 'Enabled', Filter: { Prefix: 'postgres/weekly/' }, Expiration: { Days: 60 }, Transitions: [{ Days: 30, StorageClass: 'GLACIER_IR' }] },
    ])
    const policy = fake.of('putBucketPolicy')[0]!.args[1]
    expect(JSON.stringify(policy)).toContain('aws:SecureTransport')
    expect(fake.of('putBucketTagging')[0]!.args[1]).toContainEqual({ Key: 'Project', Value: 'acme' })
    expect(result.changes).toContain('created bucket acme-backups in us-east-1')
  })

  it('refuses a bucket that is in another region, and a transition that is not before expiry', async () => {
    const elsewhere = fakeAccount({ 's3.headBucket': () => ({ exists: true, region: 'eu-west-1' }) })
    await expect(applyAwsAccount(elsewhere.api, config({ storage: { a: { bucket: 'acme-a' } } }), { environment: 'production' })).rejects.toThrow(/is in eu-west-1/)
    const bad = fakeAccount()
    await expect(applyAwsAccount(bad.api, config({ storage: { a: { bucket: 'acme-a', lifecycleRules: [{ expirationDays: 10, transitions: [{ days: 30, storageClass: 'GLACIER' }] }] } } }), { environment: 'production' })).rejects.toThrow(/not before expiry/)
  })

  it('changes nothing on a dry run', async () => {
    const fake = fakeAccount()
    const result = await applyAwsAccount(fake.api, config({ storage: { a: { bucket: 'acme-a' } }, budget: { monthly: 10, notify: { emails: ['ops@acme.test'] } } }), { environment: 'production', dryRun: true })
    expect(fake.calls.filter(c => !c.method.startsWith('describe') && !c.method.startsWith('get') && !c.method.startsWith('list') && c.method !== 'isCostAllocationTagActive')).toEqual([])
    expect(result.changes.join('\n')).toContain('bucket acme-a')
  })
})

describe('account:apply alarms on an SSH host', () => {
  const alarms = { cpu: { threshold: 85, periodSeconds: 300, evaluationPeriods: 2 }, notify: { endpoints: ['https://acme.test/api/ops/alarms'] } }
  const shared = { 'ec2.describeInstances': () => ({ Reservations: [{ Instances: [{ InstanceId: 'i-shared', Tags: [{ Key: 'Project', Value: 'hq' }] }] }] }) }

  it('finds the instance by the host address and never recovers a box the project does not own', async () => {
    const fake = fakeAccount(shared)
    const result = await applyAwsAccount(fake.api, config({ compute: { monitoring: { alarms } } }), { environment: 'production', hostAddress: '203.0.113.9' })
    expect(fake.of('describeInstances')[0]!.args[0].Filters[0]).toEqual({ Name: 'ip-address', Values: ['203.0.113.9'] })
    const put = fake.of('putMetricAlarm').map(c => c.args[0])
    expect(put.map(a => a.AlarmName)).toEqual(['acme-production-box-instance-status-check', 'acme-production-box-system-status-check', 'acme-production-box-cpu'])
    for (const alarm of put) {
      expect(alarm.Dimensions).toEqual([{ Name: 'InstanceId', Value: 'i-shared' }])
      expect(alarm.AlarmActions).toEqual(['arn:aws:sns:us-east-1:123456789012:acme-production-alarms'])
    }
    expect(fake.of('subscribe')[0]!.args[0]).toEqual({ TopicArn: 'arn:aws:sns:us-east-1:123456789012:acme-production-alarms', Protocol: 'https', Endpoint: 'https://acme.test/api/ops/alarms' })
    expect(result.changes.some(c => c.includes('shared host: notify only'))).toBe(true)
  })

  it('keeps recover on a box the project owns', async () => {
    const fake = fakeAccount({ 'ec2.describeInstances': () => ({ Reservations: [{ Instances: [{ InstanceId: 'i-own', Tags: [{ Key: 'Project', Value: 'acme' }] }] }] }) })
    await applyAwsAccount(fake.api, config({ compute: { monitoring: { alarms } } }), { environment: 'production', hostAddress: '203.0.113.9' })
    const system = fake.of('putMetricAlarm').map(c => c.args[0]).find(a => a.AlarmName.endsWith('system-status-check'))
    expect(system.AlarmActions[0]).toBe('arn:aws:automate:us-east-1:ec2:recover')
  })

  it('warns and skips box alarms when the host is not an instance, but still converges the topic', async () => {
    const fake = fakeAccount()
    const result = await applyAwsAccount(fake.api, config({ compute: { monitoring: { alarms } } }), { environment: 'production', hostAddress: '198.51.100.1' })
    expect(fake.of('putMetricAlarm')).toEqual([])
    expect(fake.of('createTopic')).toHaveLength(1)
    expect(result.warnings[0]).toMatch(/not an EC2 instance/)
  })

  it('asks SNS again for an HTTPS endpoint that never confirmed, and leaves a confirmed one alone', async () => {
    const endpoint = 'https://acme.test/api/ops/alarms'
    const pending = fakeAccount({ 'sns.listSubscriptionsByTopic': () => ({ Subscriptions: [{ Protocol: 'https', Endpoint: endpoint, SubscriptionArn: 'PendingConfirmation' }] }) })
    await ensureAlarmTopic(pending.api.sns('us-east-1'), 'acme', 'production', { endpoints: [endpoint] })
    expect(pending.of('subscribe').map(c => c.args[0].Endpoint)).toEqual([endpoint])

    const confirmed = fakeAccount({ 'sns.listSubscriptionsByTopic': () => ({ Subscriptions: [{ Protocol: 'https', Endpoint: endpoint, SubscriptionArn: 'arn:aws:sns:us-east-1:1:acme-production-alarms:abc' }] }) })
    await ensureAlarmTopic(confirmed.api.sns('us-east-1'), 'acme', 'production', { endpoints: [endpoint] })
    expect(confirmed.of('subscribe')).toEqual([])
  })

  it('refuses a plain-http endpoint', async () => {
    const fake = fakeAccount()
    await expect(ensureAlarmTopic(fake.api.sns('us-east-1'), 'acme', 'production', { endpoints: ['http://acme.test/hook'] })).rejects.toThrow(/must be https/)
  })
})

describe('account:apply budgets', () => {
  it('names extra budgets with a dot, filters them by region, and reaches the alarm topic', async () => {
    const fake = fakeAccount({ 'ec2.describeInstances': () => ({ Reservations: [] }) })
    await applyAwsAccount(fake.api, config({
      compute: { monitoring: { alarms: { notify: { endpoints: ['https://acme.test/hook'] } } } },
      budget: { monthly: 100, notify: { alarmTopic: true } },
      budgets: { 'build-region': { monthly: 30, regions: ['us-west-2'], thresholds: [{ percent: 100, forecast: true }], notify: { alarmTopic: true } } },
    }), { environment: 'production', hostAddress: '203.0.113.9' })
    const created = fake.of('createBudget').map(c => c.args[1])
    expect(created.map(b => b.BudgetName)).toEqual(['ts-cloud-acme', 'ts-cloud-acme.build-region'])
    expect(created[1].CostFilters).toEqual({ TagKeyValue: ['user:Project$acme'], Region: ['us-west-2'] })
    const subscribers = fake.of('createBudget')[1]!.args[2][0].Subscribers
    expect(subscribers).toEqual([{ SubscriptionType: 'SNS', Address: 'arn:aws:sns:us-east-1:123456789012:acme-production-alarms' }])
    // The topic lets AWS Budgets publish.
    const policy = JSON.parse(fake.of('setTopicAttributes')[0]!.args[0].AttributeValue)
    expect(policy.Statement.find((s: any) => s.Sid === 'BudgetsPublish').Principal).toEqual({ Service: 'budgets.amazonaws.com' })
  })

  it('deletes a named budget config no longer declares, and only this project\'s', async () => {
    const fake = fakeAccount({ 'budgets.describeBudgets': () => [{ BudgetName: 'ts-cloud-acme.old' }, { BudgetName: 'ts-cloud-acme-api.other' }, { BudgetName: 'ts-cloud-acme' }] })
    const report = await reconcileNamedAwsBudgets(fake.api.budgets, '1', config({}), () => {})
    expect(report).toEqual(['deleted budget ts-cloud-acme.old'])
  })

  it('validates names, regions, and the alarm topic', () => {
    expect(awsNamedBudgetName('acme', 'build-region')).toBe('ts-cloud-acme.build-region')
    expect(() => awsNamedBudgetName('acme', 'a b')).toThrow()
    expect(() => buildAwsBudget('acme', { monthly: 5, regions: ['mars-1'], notify: { emails: ['a@b.co'] } }, true)).toThrow(/not an AWS region/)
    expect(() => buildAwsBudget('acme', { monthly: 5, notify: { alarmTopic: true } }, true)).toThrow(/alarm topic exists/)
  })
})

describe('account:apply identities', () => {
  const box = { description: 'the app on its host', statements: s3ReadStatements('acme-artifacts') }

  it('are converged only when asked, with a key written once', async () => {
    const without = fakeAccount()
    await applyAwsAccount(without.api, config({ identities: { box } }), { environment: 'production' })
    expect(without.calls.filter(c => c.service === 'iam')).toEqual([])

    const fake = fakeAccount()
    const result = await applyAwsAccount(fake.api, config({ identities: { box } }), { environment: 'production', identities: true, canStoreKeys: true })
    expect(fake.of('createUser')[0]!.args[0]).toMatchObject({ UserName: 'acme-box', Path: '/ts-cloud/acme/' })
    const created = fake.of('createPolicy')[0]!.args[0]
    expect(created).toMatchObject({ PolicyName: 'ts-cloud-acme-box', Path: '/ts-cloud/acme/' })
    expect(JSON.parse(created.PolicyDocument).Statement).toEqual(box.statements)
    expect(fake.of('attachUserPolicy')[0]!.args[0]).toEqual({ UserName: 'acme-box', PolicyArn: 'arn:aws:iam::123456789012:policy/ts-cloud/acme/ts-cloud-acme-box' })
    expect(fake.of('putUserPolicy')).toEqual([])
    expect(result.keys).toEqual([{ identity: 'box', user: 'acme-box', accessKeyId: 'AKIANEW', secretAccessKey: 'secret-new' }])
    expect(result.changes.join('\n')).not.toContain('secret-new')
  })

  it('refuses to make a key it has nowhere to put, keeps an existing key, removes foreign inline policies, and reports stale users', async () => {
    const nowhere = fakeAccount()
    await expect(applyAwsAccount(nowhere.api, config({ identities: { box } }), { environment: 'production', identities: true, canStoreKeys: false })).rejects.toThrow(/credentials-out/)

    const fake = fakeAccount({
      'iam.getUser': () => ({ UserName: 'acme-box' }),
      'iam.listAccessKeys': () => ({ AccessKeyMetadata: [{ AccessKeyId: 'AKIAOLD' }] }),
      'iam.listUserPolicies': () => ({ PolicyNames: ['ts-cloud-identity', 'hand-made'] }),
      'iam.listUsers': () => ({ Users: [{ UserName: 'acme-box' }, { UserName: 'acme-gone' }] }),
    })
    const result = await applyAwsAccount(fake.api, config({ identities: { box } }), { environment: 'production', identities: true })
    expect(fake.of('createAccessKey')).toEqual([])
    expect(fake.of('deleteUserPolicy').map(c => c.args[0].PolicyName)).toEqual(['ts-cloud-identity', 'hand-made'])
    expect(result.warnings.join('\n')).toContain('acme-gone')
  })

  it('replaces a changed managed policy with a new default version, pruning the oldest, and leaves an unchanged one alone', async () => {
    const arn = 'arn:aws:iam::123456789012:policy/ts-cloud/acme/ts-cloud-acme-box'
    const versions = ['v1', 'v2', 'v3', 'v4', 'v5'].map((VersionId, i) => ({ VersionId, IsDefaultVersion: i === 4, CreateDate: `2026-0${i + 1}-01T00:00:00Z` }))
    const changed = fakeAccount({
      'iam.getUser': () => ({ UserName: 'acme-box' }),
      'iam.listAccessKeys': () => ({ AccessKeyMetadata: [{ AccessKeyId: 'AKIAOLD' }] }),
      'iam.getPolicy': () => ({ Arn: arn, DefaultVersionId: 'v5' }),
      'iam.getPolicyVersion': () => ({ VersionId: 'v5', IsDefaultVersion: true, Document: encodeURIComponent(JSON.stringify({ Version: '2012-10-17', Statement: [] })) }),
      'iam.listPolicyVersions': () => ({ Versions: versions }),
      'iam.listAttachedUserPolicies': () => ({ AttachedPolicies: [{ PolicyName: 'ts-cloud-acme-box', PolicyArn: arn }] }),
    })
    await applyAwsAccount(changed.api, config({ identities: { box } }), { environment: 'production', identities: true })
    expect(changed.of('deletePolicyVersion')[0]!.args[0]).toEqual({ PolicyArn: arn, VersionId: 'v1' })
    expect(changed.of('createPolicyVersion')[0]!.args[0]).toMatchObject({ PolicyArn: arn, SetAsDefault: true })
    expect(changed.of('attachUserPolicy')).toEqual([])

    const same = fakeAccount({
      'iam.getUser': () => ({ UserName: 'acme-box' }),
      'iam.listAccessKeys': () => ({ AccessKeyMetadata: [{ AccessKeyId: 'AKIAOLD' }] }),
      'iam.getPolicy': () => ({ Arn: arn, DefaultVersionId: 'v5' }),
      'iam.getPolicyVersion': () => ({ VersionId: 'v5', IsDefaultVersion: true, Document: encodeURIComponent(JSON.stringify(identityPolicy('box', box), null, 2)) }),
      'iam.listAttachedUserPolicies': () => ({ AttachedPolicies: [{ PolicyName: 'ts-cloud-acme-box', PolicyArn: arn }, { PolicyName: 'AdministratorAccess', PolicyArn: 'arn:aws:iam::aws:policy/AdministratorAccess' }] }),
    })
    await applyAwsAccount(same.api, config({ identities: { box } }), { environment: 'production', identities: true })
    expect(same.of('createPolicyVersion')).toEqual([])
    expect(same.of('detachUserPolicy')[0]!.args[0]).toEqual({ UserName: 'acme-box', PolicyArn: 'arn:aws:iam::aws:policy/AdministratorAccess' })
  })

  it('derives the deploy identity\'s rights from what the config declares', () => {
    const statements = accountReconcileStatements(config({
      storage: { backups: { bucket: 'acme-backups' }, artifacts: { bucket: 'acme-artifacts', region: 'us-west-2' } },
      compute: { monitoring: { alarms: { cpu: { threshold: 85 } } } },
      budget: { monthly: 50, notify: { emails: ['ops@acme.test'] } },
    } as any), 'production', '123456789012')
    const bySid = Object.fromEntries(statements.map(s => [s.Sid, s]))
    expect(bySid.AccountBuckets!.Resource).toEqual(['arn:aws:s3:::acme-backups', 'arn:aws:s3:::acme-artifacts'])
    expect(bySid.AccountAlarms!.Resource).toBe('arn:aws:cloudwatch:us-east-1:123456789012:alarm:acme-production-box-*')
    expect(bySid.AccountAlarmTopic!.Resource).toBe('arn:aws:sns:us-east-1:123456789012:acme-production-alarms')
    expect(bySid.AccountBudgets!.Resource).toBe('arn:aws:budgets::123456789012:budget/ts-cloud-acme*')
    expect(statements.flatMap(s => [s.Action].flat()).some(a => a.startsWith('iam:'))).toBe(false)
    expect(() => identityPolicy('deploy', { statements })).not.toThrow()
    expect(accountReconcileStatements(config({}))).toEqual([])
  })

  it('validates policies', () => {
    expect(() => identityPolicy('x', { statements: [] })).toThrow(/no statements/)
    expect(() => identityPolicy('x', { statements: [{ Effect: 'Allow', Action: 's3:*', Resource: '*' }] })).toThrow(/every action/)
    expect(() => identityPolicy('x', { statements: [{ Effect: 'Allow', Action: 'GetObject', Resource: '*' }] })).toThrow(/service:Action/)
  })

  it('builds prefix-scoped S3 and tag-scoped launcher statements', () => {
    const rw = s3ReadWriteStatements('acme-backups', 'postgres/')
    expect(rw[0]).toEqual({ Effect: 'Allow', Action: 's3:ListBucket', Resource: 'arn:aws:s3:::acme-backups', Condition: { StringLike: { 's3:prefix': ['postgres/*'] } } })
    expect(rw[1]!.Resource).toBe('arn:aws:s3:::acme-backups/postgres/*')
    const launcher = jobLauncherStatements({ project: 'acme', region: 'us-west-2' })
    const create = launcher.find(s => s.Sid === 'JobCreateTagged')!
    expect(create.Condition).toEqual({ StringEquals: { 'aws:RequestTag/Project': 'acme' } })
    expect([create.Resource].flat().every(r => r.startsWith('arn:aws:ec2:us-west-2:'))).toBe(true)
    expect(launcher.find(s => s.Sid === 'JobLaunchUses')!.Resource).toContain('arn:aws:ec2:us-west-2:*:spot-instances-request/*')
    const manage = launcher.find(s => s.Sid === 'JobManageTagged')!
    expect(manage.Action).toContain('ec2:TerminateInstances')
    expect(manage.Condition).toEqual({ StringEquals: { 'aws:ResourceTag/Project': 'acme' } })
  })
})

describe('account:apply when a later step fails', () => {
  it('still writes the keys it made, since IAM shows a secret once', async () => {
    const fake = fakeAccount({ 'iam.createUser': (params: any) => { if (params.UserName === 'acme-deploy') throw new Error('ValidationError: tag'); return {} } })
    const files: Record<string, string> = {}
    await expect(accountApplyCommand(config({ identities: { box: { statements: s3ReadStatements('acme-a') }, deploy: { statements: s3ReadStatements('acme-b') } } }), {
      identities: true,
      credentialsOut: '/tmp/keys.json',
      api: async () => fake.api,
      log: () => {},
      warn: () => {},
      writeFile: (path, body) => { files[path] = body },
    })).rejects.toBeInstanceOf(AccountApplyError)
    expect(JSON.parse(files['/tmp/keys.json']!)).toEqual({ box: { user: 'acme-box', accessKeyId: 'AKIANEW', secretAccessKey: 'secret-new' } })
  })

  it('checks every identity before touching IAM, and makes a description a valid tag', async () => {
    const fake = fakeAccount()
    await expect(applyAwsAccount(fake.api, config({ identities: { box: { statements: s3ReadStatements('acme-a') }, bad: { statements: [] } } }), { environment: 'production', identities: true, canStoreKeys: true })).rejects.toThrow(/no statements/)
    expect(fake.calls.filter(c => c.service === 'iam' && c.method !== 'listUsers')).toEqual([])
    expect(iamTagValue('buddy deploy: the buckets, alarms (and budgets)!')).toBe('buddy deploy: the buckets alarms and budgets')
  })
})

describe('account:apply command', () => {
  it('writes new keys only to the credentials file, as JSON by identity', async () => {
    const fake = fakeAccount()
    const files: Record<string, string> = {}
    const lines: string[] = []
    await accountApplyCommand(config({ identities: { box: { statements: s3ReadStatements('acme-a') } } }), {
      identities: true,
      credentialsOut: '/tmp/keys.json',
      api: async () => fake.api,
      log: line => lines.push(line),
      warn: line => lines.push(line),
      writeFile: (path, body) => { files[path] = body },
    })
    expect(JSON.parse(files['/tmp/keys.json']!)).toEqual({ box: { user: 'acme-box', accessKeyId: 'AKIANEW', secretAccessKey: 'secret-new' } })
    expect(lines.join('\n')).not.toContain('secret-new')
  })

  it('says there is nothing to do without declarations', async () => {
    const lines: string[] = []
    expect(await accountApplyCommand(config({}), { log: line => lines.push(line) })).toBeNull()
    expect(hasAccountDeclarations(config({ identities: { box: { statements: [] } } }))).toBe(false)
    expect(lines[0]).toMatch(/Nothing to apply/)
  })
})

describe('SNS message verification', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const topic = 'arn:aws:sns:us-east-1:123456789012:acme-production-alarms'
  const certUrl = 'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc.pem'
  const fetchCert = async (url: string): Promise<{ ok: boolean, status: number, text: () => Promise<string> }> => {
    if (url !== certUrl) throw new Error(`unexpected fetch ${url}`)
    return { ok: true, status: 200, text: async () => pem }
  }
  const sign = (message: Record<string, string>, version: '1' | '2' = '2'): Record<string, string> => {
    const m = { ...message, SignatureVersion: version, SigningCertURL: certUrl }
    const signer = createSign(version === '2' ? 'RSA-SHA256' : 'RSA-SHA1')
    signer.update(snsStringToSign(m as any))
    return { ...m, Signature: signer.sign(privateKey, 'base64') }
  }
  const now = Date.parse('2026-12-11T12:00:00Z')
  const notification = { Type: 'Notification', MessageId: 'm-1', TopicArn: topic, Subject: 'ALARM: "cpu"', Message: '{"AlarmName":"acme-production-box-cpu","NewStateValue":"ALARM"}', Timestamp: '2026-12-11T11:59:00Z' }

  it('accepts a genuine notification (both signature versions) and refuses tampering', async () => {
    clearSnsCertificateCache()
    const options = { topicArns: [topic], fetch: fetchCert, now: () => now }
    expect((await verifySnsMessage(JSON.stringify(sign(notification)), options)).MessageId).toBe('m-1')
    expect((await verifySnsMessage(sign(notification, '1'), options)).Subject).toBe('ALARM: "cpu"')
    const tampered = { ...sign(notification), Message: '{"NewStateValue":"OK"}' }
    await expect(verifySnsMessage(tampered, options)).rejects.toThrow(/does not match/)
  })

  it('refuses another topic, an old message, and a certificate not served by SNS', async () => {
    const options = { topicArns: [topic], fetch: fetchCert, now: () => now }
    await expect(verifySnsMessage(sign({ ...notification, TopicArn: 'arn:aws:sns:us-east-1:1:other' }), options)).rejects.toThrow(/not accepted/)
    await expect(verifySnsMessage(sign({ ...notification, Timestamp: '2026-12-11T09:00:00Z' }), options)).rejects.toThrow(/too old/)
    const forged = { ...sign(notification), SigningCertURL: 'https://sns.us-east-1.amazonaws.com.evil.test/x.pem' }
    await expect(verifySnsMessage(forged, options)).rejects.toThrow(/not served by SNS/)
    await expect(verifySnsMessage({ ...notification }, options)).rejects.toThrow(/no SignatureVersion/)
  })

  it('confirms a subscription by fetching an SNS SubscribeURL only', async () => {
    const confirmation = sign({ Type: 'SubscriptionConfirmation', MessageId: 'c-1', TopicArn: topic, Message: 'confirm', Timestamp: '2026-12-11T11:59:00Z', Token: 't', SubscribeURL: 'https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&Token=t' })
    const message = await verifySnsMessage(confirmation, { topicArns: [topic], fetch: fetchCert, now: () => now })
    const fetched: string[] = []
    await confirmSnsSubscription(message, { fetch: async (url) => { fetched.push(url); return { ok: true, status: 200 } } })
    expect(fetched).toEqual(['https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&Token=t'])
    await expect(confirmSnsSubscription({ ...message, SubscribeURL: 'https://evil.test/' })).rejects.toThrow(/not an SNS URL/)
  })

  it('lets budgets publish to the alarm topic, from this account only', () => {
    const policy = alarmTopicPolicy(topic) as any
    expect(policy.Statement[1].Condition).toEqual({ StringEquals: { 'aws:SourceAccount': '123456789012' } })
  })
})
