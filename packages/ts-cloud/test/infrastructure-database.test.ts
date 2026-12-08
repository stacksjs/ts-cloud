/**
 * The Postgres and MySQL databases a generated stack creates
 * (stacksjs/stacks#3623).
 *
 * The master password is generated in Secrets Manager and the template only
 * refers to it, so it never appears in the template, the stack's history or
 * the console. The instance sits in private subnets and admits only the
 * stack's own compute, keeps at least a week of backups, encrypts its storage
 * and runs Multi-AZ when asked to. These are the checks a compliance platform
 * runs against the CIS AWS Foundations benchmark on the live account.
 */
import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { InfrastructureGenerator } from '../src/generators/infrastructure'

function generate(config: CloudConfig): any {
  const generator = new InfrastructureGenerator({ config, environment: 'production' })
  generator.generate()
  return JSON.parse(generator.toJSON())
}

const resourcesOf = (template: any, type: string): Array<[string, any]> =>
  Object.entries(template.Resources).filter(([, resource]: [string, any]) => resource.Type === type) as Array<[string, any]>

const only = (template: any, type: string): [string, any] => {
  const found = resourcesOf(template, type)
  expect(found.map(([id]) => id)).toHaveLength(1)
  return found[0]
}

/** A serverless app: one container service, and the databases given. */
const serverless = (databases: Record<string, unknown>): CloudConfig => ({
  project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
  mode: 'serverless',
  environments: { production: { type: 'production' } },
  infrastructure: {
    containers: { api: { port: 3000 } },
    databases,
  },
}) as CloudConfig

/** Every value in the template under a key with this name. */
function valuesUnder(node: unknown, key: string, found: unknown[] = []): unknown[] {
  if (Array.isArray(node)) {
    for (const item of node) valuesUnder(item, key, found)
  }
  else if (node && typeof node === 'object') {
    for (const [name, value] of Object.entries(node)) {
      if (name === key) found.push(value)
      valuesUnder(value, key, found)
    }
  }
  return found
}

const ENGINES = ['postgres', 'mysql'] as const

describe('the master password', () => {
  it('is generated in Secrets Manager, and the instance only refers to it', () => {
    for (const engine of ENGINES) {
      const template = generate(serverless({ main: { engine } }))
      const [, db] = only(template, 'AWS::RDS::DBInstance')
      const [secretId, secret] = only(template, 'AWS::SecretsManager::Secret')

      expect([engine, secret.Properties.GenerateSecretString?.GenerateStringKey]).toEqual([engine, 'password'])
      expect(secret.Properties.SecretString).toBeUndefined()
      expect(db.Properties.MasterUserPassword).toEqual({ 'Fn::Sub': `{{resolve:secretsmanager:\${${secretId}}:SecretString:password}}` })
    }
  })

  it('never appears in the template', () => {
    const template = generate(serverless({ main: { engine: 'postgres' }, reports: { engine: 'mysql' } }))
    expect(JSON.stringify(template)).not.toContain('changeme123')

    const passwords = valuesUnder(template, 'MasterUserPassword')
    expect(passwords).toHaveLength(2)
    for (const password of passwords)
      expect(password).toEqual({ 'Fn::Sub': expect.stringMatching(/^\{\{resolve:secretsmanager:\$\{\w+\}:SecretString:password\}\}$/) })
    expect(valuesUnder(template, 'SecretString')).toEqual([])
  })

  it('a password written in the config is refused rather than put in the template', () => {
    for (const engine of ENGINES)
      expect(() => generate(serverless({ main: { engine, password: 'a-literal-password' } }))).toThrow(/infrastructure\.databases\.main\.password/)
  })

  it('belongs to a user each engine accepts', () => {
    // RDS refuses `admin` as the Postgres master user: it is reserved there.
    const usernameOf = (engine: string, username?: string): unknown => {
      const [, secret] = only(generate(serverless({ main: { engine, username } })), 'AWS::SecretsManager::Secret')
      return JSON.parse(secret.Properties.GenerateSecretString.SecretStringTemplate).username
    }
    expect(usernameOf('postgres')).toBe('postgres')
    expect(usernameOf('mysql')).toBe('admin')
    expect(usernameOf('postgres', 'app')).toBe('app')
  })
})

describe('the network', () => {
  it('puts the instance in private subnets, with no route to the internet', () => {
    const template = generate(serverless({ main: { engine: 'postgres' } }))
    const [, db] = only(template, 'AWS::RDS::DBInstance')
    expect(db.Properties.PubliclyAccessible).toBe(false)

    const [groupId, group] = only(template, 'AWS::RDS::DBSubnetGroup')
    expect(db.Properties.DBSubnetGroupName).toEqual({ Ref: groupId })

    const subnetIds = group.Properties.SubnetIds.map((ref: { Ref: string }) => ref.Ref)
    expect(subnetIds).toHaveLength(2)
    const zones = new Set<unknown>()
    for (const subnetId of subnetIds) {
      const subnet = template.Resources[subnetId]
      expect([subnetId, subnet.Type]).toEqual([subnetId, 'AWS::EC2::Subnet'])
      expect([subnetId, subnet.Properties.MapPublicIpOnLaunch ?? false]).toEqual([subnetId, false])
      zones.add(JSON.stringify(subnet.Properties.AvailabilityZone))

      // The subnet's route table sends nothing to an internet or NAT gateway.
      const associations = resourcesOf(template, 'AWS::EC2::SubnetRouteTableAssociation').filter(([, a]) => a.Properties.SubnetId?.Ref === subnetId)
      expect(associations).toHaveLength(1)
      const routeTableId = associations[0][1].Properties.RouteTableId.Ref
      const routes = resourcesOf(template, 'AWS::EC2::Route').filter(([, r]) => r.Properties.RouteTableId?.Ref === routeTableId)
      expect([subnetId, routes]).toEqual([subnetId, []])
    }
    // A subnet group needs two availability zones.
    expect(zones.size).toBe(2)
  })

  it('admits only the app\'s containers, on the engine\'s port', () => {
    for (const [engine, port] of [['postgres', 5432], ['mysql', 3306]] as const) {
      const template = generate(serverless({ main: { engine } }))
      const [, db] = only(template, 'AWS::RDS::DBInstance')
      const [, service] = only(template, 'AWS::ECS::Service')
      const appGroups = service.Properties.NetworkConfiguration.AwsvpcConfiguration.SecurityGroups

      expect(db.Properties.VPCSecurityGroups).toHaveLength(1)
      const dbGroup = template.Resources[db.Properties.VPCSecurityGroups[0].Ref]
      expect(dbGroup.Type).toBe('AWS::EC2::SecurityGroup')
      expect(dbGroup.Properties.VpcId).toEqual({ Ref: 'VPC' })
      expect([engine, dbGroup.Properties.SecurityGroupIngress]).toEqual([engine, appGroups.map((source: unknown) => ({
        IpProtocol: 'tcp',
        FromPort: port,
        ToPort: port,
        SourceSecurityGroupId: source,
        Description: expect.any(String),
      }))])
    }
  })

  it('admits the server of a compute app, and nothing when the stack runs no compute', () => {
    const compute = generate({
      project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
      environments: { production: { type: 'production' } },
      sites: { web: { domain: 'my-app.example.com', root: '.output', start: 'bun run server.ts', port: 3000 } },
      infrastructure: { compute: { size: 'small', runtime: 'bun' }, databases: { main: { engine: 'mysql' } } },
    } as CloudConfig)
    const [, instance] = only(compute, 'AWS::EC2::Instance')
    const [, db] = only(compute, 'AWS::RDS::DBInstance')
    const ingress = compute.Resources[db.Properties.VPCSecurityGroups[0].Ref].Properties.SecurityGroupIngress
    expect(ingress.map((rule: any) => rule.SourceSecurityGroupId)).toEqual(instance.Properties.SecurityGroupIds)

    const alone = generate({
      project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
      environments: { production: { type: 'production' } },
      infrastructure: { databases: { main: { engine: 'postgres' } } },
    } as CloudConfig)
    const [, lonely] = only(alone, 'AWS::RDS::DBInstance')
    expect(alone.Resources[lonely.Properties.VPCSecurityGroups[0].Ref].Properties.SecurityGroupIngress ?? []).toEqual([])
  })
})

describe('the app', () => {
  it('reads the endpoint from the stack and the credentials from the secret', () => {
    const template = generate(serverless({ main: { engine: 'postgres' } }))
    const [dbId] = only(template, 'AWS::RDS::DBInstance')
    const [secretId] = only(template, 'AWS::SecretsManager::Secret')
    const [, taskDefinition] = only(template, 'AWS::ECS::TaskDefinition')
    const [container] = taskDefinition.Properties.ContainerDefinitions

    const environment = Object.fromEntries(container.Environment.map((entry: any) => [entry.Name, entry.Value]))
    expect(environment).toMatchObject({
      DB_CONNECTION: 'postgres',
      DB_HOST: { 'Fn::GetAtt': [dbId, 'Endpoint.Address'] },
      DB_PORT: { 'Fn::GetAtt': [dbId, 'Endpoint.Port'] },
      DB_DATABASE: 'main',
      DB_SSL: 'true',
    })
    expect(container.Secrets).toEqual([
      { Name: 'DB_USERNAME', ValueFrom: { 'Fn::Sub': `\${${secretId}}:username::` } },
      { Name: 'DB_PASSWORD', ValueFrom: { 'Fn::Sub': `\${${secretId}}:password::` } },
    ])

    // ECS reads the secret with the execution role, and only this secret.
    const executionRole = template.Resources[taskDefinition.Properties.ExecutionRoleArn['Fn::GetAtt'][0]]
    const statements = executionRole.Properties.Policies.flatMap((policy: any) => policy.PolicyDocument.Statement)
    const reads = statements.filter((statement: any) => [statement.Action].flat().includes('secretsmanager:GetSecretValue'))
    expect(reads).toEqual([{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: { Ref: secretId } }])
  })

  it('with several databases, the app is left to choose: nothing is injected', () => {
    const template = generate(serverless({ main: { engine: 'postgres' }, reports: { engine: 'mysql' } }))
    const [, taskDefinition] = only(template, 'AWS::ECS::TaskDefinition')
    const [container] = taskDefinition.Properties.ContainerDefinitions
    expect((container.Environment ?? []).filter((entry: any) => entry.Name.startsWith('DB_'))).toEqual([])
    expect(container.Secrets ?? []).toEqual([])
  })

  it('every database reports its endpoint, port and secret', () => {
    const template = generate(serverless({ main: { engine: 'postgres' }, reports: { engine: 'mysql' } }))
    for (const name of ['main', 'reports']) {
      expect(template.Outputs[`${name}DatabaseEndpoint`]?.Value['Fn::GetAtt'][1]).toBe('Endpoint.Address')
      expect(template.Outputs[`${name}DatabasePort`]?.Value['Fn::GetAtt'][1]).toBe('Endpoint.Port')
      expect(template.Resources[template.Outputs[`${name}DatabaseSecretArn`]?.Value.Ref]?.Type).toBe('AWS::SecretsManager::Secret')
    }
  })
})

describe('backups and encryption', () => {
  it('keeps seven days of backups and encrypts storage by default', () => {
    for (const engine of ENGINES) {
      const [, db] = only(generate(serverless({ main: { engine } })), 'AWS::RDS::DBInstance')
      expect([engine, db.Properties.BackupRetentionPeriod]).toEqual([engine, 7])
      expect([engine, db.Properties.StorageEncrypted]).toEqual([engine, true])
      // Unset, RDS encrypts with the account's AWS managed key for RDS.
      expect([engine, db.Properties.KmsKeyId]).toEqual([engine, undefined])
    }
  })

  it('encrypts with the KMS key the config names', () => {
    const kmsKeyId = 'arn:aws:kms:us-east-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab'
    const [, db] = only(generate(serverless({ main: { engine: 'postgres', kmsKeyId } })), 'AWS::RDS::DBInstance')
    expect(db.Properties.KmsKeyId).toBe(kmsKeyId)
    expect(db.Properties.StorageEncrypted).toBe(true)
  })

  it('keeps a longer retention, and refuses one under seven days or over RDS\'s 35', () => {
    const [, db] = only(generate(serverless({ main: { engine: 'postgres', backupRetentionDays: 30 } })), 'AWS::RDS::DBInstance')
    expect(db.Properties.BackupRetentionPeriod).toBe(30)

    for (const days of [0, 1, 6, 36, 7.5])
      expect(() => generate(serverless({ main: { engine: 'postgres', backupRetentionDays: days } }))).toThrow(/infrastructure\.databases\.main\.backupRetentionDays/)
  })

  it('snapshots the instance and keeps the secret when the stack goes', () => {
    const template = generate(serverless({ main: { engine: 'postgres' } }))
    const [, db] = only(template, 'AWS::RDS::DBInstance')
    const [, secret] = only(template, 'AWS::SecretsManager::Secret')
    expect([db.DeletionPolicy, db.UpdateReplacePolicy]).toEqual(['Snapshot', 'Snapshot'])
    // A snapshot restores with the password it was taken under.
    expect([secret.DeletionPolicy, secret.UpdateReplacePolicy]).toEqual(['Retain', 'Retain'])
    expect(db.Properties.DeletionProtection).toBe(true)
  })
})

describe('Multi-AZ', () => {
  it('is off unless the config asks for it', () => {
    const multiAzOf = (multiAZ?: boolean): unknown => only(generate(serverless({ main: { engine: 'postgres', multiAZ } })), 'AWS::RDS::DBInstance')[1].Properties.MultiAZ
    expect(multiAzOf()).toBe(false)
    expect(multiAzOf(false)).toBe(false)
    expect(multiAzOf(true)).toBe(true)
  })
})
