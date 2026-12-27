/**
 * VPC flow logs, private subnets for the app tier and databases, and
 * closed/CIDR-scoped SSH (stacksjs/stacks#3621).
 */
import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { InfrastructureGenerator } from '../src/generators/infrastructure'

function generate(config: CloudConfig, environment: 'production' | 'staging' = 'production'): { template: any, generator: InfrastructureGenerator } {
  const generator = new InfrastructureGenerator({ config, environment })
  generator.generate()
  return { template: JSON.parse(generator.toJSON()), generator }
}

const resourcesOf = (template: any, type: string): Array<[string, any]> =>
  Object.entries(template.Resources).filter(([, r]: [string, any]) => r.Type === type) as Array<[string, any]>

/** Walk every Ref, Fn::GetAtt, Fn::Sub, and DependsOn edge to guarantee an acyclic CloudFormation DAG. */
function findCycle(template: any): string[] | null {
  const ids = new Set(Object.keys(template.Resources))
  const deps = new Map<string, Set<string>>()

  function collectRefs(node: unknown, out: Set<string>): void {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) collectRefs(item, out)
      return
    }
    const obj = node as Record<string, unknown>
    if (typeof obj.Ref === 'string' && ids.has(obj.Ref))
      out.add(obj.Ref)
    if (Array.isArray(obj['Fn::GetAtt']) && typeof obj['Fn::GetAtt'][0] === 'string' && ids.has(obj['Fn::GetAtt'][0]))
      out.add(obj['Fn::GetAtt'][0])
    if (typeof obj['Fn::Sub'] === 'string') {
      for (const m of obj['Fn::Sub'].matchAll(/\$\{([A-Za-z0-9]+)(?:\.[^}]+)?\}/g)) {
        if (ids.has(m[1]!)) out.add(m[1]!)
      }
    }
    for (const value of Object.values(obj)) collectRefs(value, out)
  }

  for (const [id, resource] of Object.entries<any>(template.Resources)) {
    const edges = new Set<string>()
    if (typeof resource.DependsOn === 'string' && ids.has(resource.DependsOn))
      edges.add(resource.DependsOn)
    else if (Array.isArray(resource.DependsOn))
      for (const d of resource.DependsOn) if (ids.has(d)) edges.add(d)
    collectRefs(resource.Properties, edges)
    edges.delete(id)
    deps.set(id, edges)
  }

  const state = new Map<string, 'visiting' | 'done'>()
  const stack: string[] = []
  function dfs(node: string): string[] | null {
    state.set(node, 'visiting')
    stack.push(node)
    for (const next of deps.get(node) ?? []) {
      if (state.get(next) === 'visiting')
        return [...stack.slice(stack.indexOf(next)), next]
      if (!state.has(next)) {
        const found = dfs(next)
        if (found) return found
      }
    }
    stack.pop()
    state.set(node, 'done')
    return null
  }

  for (const id of ids) {
    if (!state.has(id)) {
      const found = dfs(id)
      if (found) return found
    }
  }
  return null
}

const containerApp = (overrides: {
  network?: Record<string, unknown>
  security?: Record<string, unknown>
  databases?: Record<string, unknown>
  cache?: Record<string, unknown>
  environments?: Record<string, unknown>
} = {}): CloudConfig => ({
  project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
  mode: 'serverless',
  environments: {
    production: { type: 'production' },
    staging: { type: 'staging' },
    ...(overrides.environments ?? {}),
  },
  infrastructure: {
    containers: { api: { port: 3000 } },
    ...(overrides.databases ? { databases: overrides.databases } : {}),
    ...(overrides.cache ? { cache: overrides.cache } : {}),
    ...(overrides.network ? { network: overrides.network } : {}),
    ...(overrides.security ? { security: overrides.security } : {}),
  },
}) as CloudConfig

describe('VPC flow logs, private subnets, and closed SSH (stacksjs/stacks#3621)', () => {
  it('leaves VPC flow logs and private app subnets off by default', () => {
    const { template } = generate(containerApp())
    expect(resourcesOf(template, 'AWS::EC2::FlowLog')).toEqual([])
    expect(resourcesOf(template, 'AWS::EC2::NatGateway')).toEqual([])
    expect(template.Resources.PrivateSubnet1).toBeUndefined()

    const services = resourcesOf(template, 'AWS::ECS::Service')
    expect(services).toHaveLength(1)
    const netCfg = services[0]![1].Properties.NetworkConfiguration.AwsvpcConfiguration
    expect(netCfg.AssignPublicIp).toBe('ENABLED')
    expect(netCfg.Subnets).toEqual([{ Ref: 'PublicSubnet1' }, { Ref: 'PublicSubnet2' }])
  })

  it('creates standalone KMS-encrypted, retained VPC flow logs to CloudWatch Logs with least-privilege delivery role', () => {
    const { template } = generate(containerApp({
      network: {
        flowLogs: {
          enabled: true,
          trafficType: 'ALL',
          logRetentionDays: 2192,
        },
      },
    }))

    expect(findCycle(template)).toBeNull()

    const flowLogs = resourcesOf(template, 'AWS::EC2::FlowLog')
    expect(flowLogs).toHaveLength(1)
    const [, flowLog] = flowLogs[0]!
    expect(flowLog.Properties.ResourceType).toBe('VPC')
    expect(flowLog.Properties.ResourceId).toEqual({ Ref: 'VPC' })
    expect(flowLog.Properties.TrafficType).toBe('ALL')
    expect(flowLog.Properties.LogDestinationType).toBe('cloud-watch-logs')

    const logGroupId = flowLog.Properties.LogGroupName.Ref as string
    const roleId = flowLog.Properties.DeliverLogsPermissionArn['Fn::GetAtt'][0] as string
    expect(flowLog.DependsOn).toEqual([logGroupId, roleId])

    const logGroup = template.Resources[logGroupId]
    expect(logGroup.Type).toBe('AWS::Logs::LogGroup')
    expect(logGroup.DeletionPolicy).toBe('Retain')
    expect(logGroup.UpdateReplacePolicy).toBe('Retain')
    expect(logGroup.Properties.LogGroupName).toBe('/aws/vpc/flow-logs/my-app-production')
    expect(logGroup.Properties.RetentionInDays).toBe(2192)
    expect(logGroup.Properties.KmsKeyId).toEqual({ 'Fn::GetAtt': [expect.any(String), 'Arn'] })

    const kmsId = logGroup.Properties.KmsKeyId['Fn::GetAtt'][0] as string
    const kmsKey = template.Resources[kmsId]
    expect(kmsKey.Type).toBe('AWS::KMS::Key')
    expect(kmsKey.DeletionPolicy).toBe('Retain')
    expect(kmsKey.UpdateReplacePolicy).toBe('Retain')
    expect(kmsKey.Properties.EnableKeyRotation).toBe(true)

    const role = template.Resources[roleId]
    expect(role.Type).toBe('AWS::IAM::Role')
    expect(role.Properties.AssumeRolePolicyDocument.Statement[0].Principal).toEqual({ Service: 'vpc-flow-logs.amazonaws.com' })
    expect(role.Properties.Policies[0].PolicyDocument.Statement[0].Resource).toEqual({ 'Fn::GetAtt': [logGroupId, 'Arn'] })

    expect(template.Outputs.VpcFlowLogId).toBeDefined()
    expect(template.Outputs.VpcFlowLogGroup).toBeDefined()
  })

  it('shares a single rotating KMS key across CloudTrail, GuardDuty, AWS Config, and VPC Flow Logs with zero cycles', () => {
    const { template } = generate(containerApp({
      network: { flowLogs: true, privateSubnets: true },
      security: { cloudtrail: true, guardDuty: true, awsConfig: true },
      databases: { main: { engine: 'postgres' } },
    }))

    expect(findCycle(template)).toBeNull()
    expect(resourcesOf(template, 'AWS::KMS::Key')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::EC2::FlowLog')).toHaveLength(1)

    const [kmsId, kmsKey] = resourcesOf(template, 'AWS::KMS::Key')[0]!
    const logsStmt = kmsKey.Properties.KeyPolicy.Statement.find((s: any) => s.Sid === 'AllowCloudWatchLogsUseKey')
    expect(logsStmt).toBeDefined()
    const allowedLogArns = logsStmt.Condition.ArnEquals['kms:EncryptionContext:aws:logs:arn']
    expect(Array.isArray(allowedLogArns)).toBe(true)
    expect(allowedLogArns).toHaveLength(2)

    const flowLog = resourcesOf(template, 'AWS::EC2::FlowLog')[0]![1]
    const flowLogGroup = template.Resources[flowLog.Properties.LogGroupName.Ref]
    expect(flowLogGroup.Properties.KmsKeyId).toEqual({ 'Fn::GetAtt': [kmsId, 'Arn'] })
  })

  it('creates private subnets with NAT gateway and places ECS app tier, cache, and RDS databases in private subnets', () => {
    const { template } = generate(containerApp({
      network: { privateSubnets: true },
      databases: { main: { engine: 'postgres' } },
      cache: { type: 'redis' },
    }))

    expect(findCycle(template)).toBeNull()

    // Private subnets exist once (shared cleanly with RDS) and never auto-assign public IPs
    expect(template.Resources.PrivateSubnet1.Type).toBe('AWS::EC2::Subnet')
    expect(template.Resources.PrivateSubnet2.Type).toBe('AWS::EC2::Subnet')
    expect(template.Resources.PrivateSubnet1.Properties.MapPublicIpOnLaunch).toBe(false)
    expect(template.Resources.PrivateSubnet2.Properties.MapPublicIpOnLaunch).toBe(false)

    // Default single NAT Gateway in PublicSubnet1 with 0.0.0.0/0 route from PrivateRT
    const natGateways = resourcesOf(template, 'AWS::EC2::NatGateway')
    expect(natGateways).toHaveLength(1)
    expect(natGateways[0]![1].Properties.SubnetId).toEqual({ Ref: 'PublicSubnet1' })
    const natRoutes = resourcesOf(template, 'AWS::EC2::Route').filter(([, r]) => r.Properties.NatGatewayId)
    expect(natRoutes).toHaveLength(1)

    // ALB stays in PublicSubnets; ECS Fargate service runs in PrivateSubnets with AssignPublicIp: DISABLED
    const albs = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')
    expect(albs).toHaveLength(1)
    expect(albs[0]![1].Properties.Subnets).toEqual([{ Ref: 'PublicSubnet1' }, { Ref: 'PublicSubnet2' }])

    const services = resourcesOf(template, 'AWS::ECS::Service')
    expect(services).toHaveLength(1)
    const netCfg = services[0]![1].Properties.NetworkConfiguration.AwsvpcConfiguration
    expect(netCfg.AssignPublicIp).toBe('DISABLED')
    expect(netCfg.Subnets).toEqual([{ Ref: 'PrivateSubnet1' }, { Ref: 'PrivateSubnet2' }])

    // RDS DBSubnetGroup and ElastiCache SubnetGroup both use PrivateSubnet1 & PrivateSubnet2
    const dbSubnetGroup = resourcesOf(template, 'AWS::RDS::DBSubnetGroup')[0]![1]
    expect(dbSubnetGroup.Properties.SubnetIds).toEqual([{ Ref: 'PrivateSubnet1' }, { Ref: 'PrivateSubnet2' }])
    const cacheSubnetGroup = resourcesOf(template, 'AWS::ElastiCache::SubnetGroup')[0]![1]
    expect(cacheSubnetGroup.Properties.SubnetIds).toEqual([{ Ref: 'PrivateSubnet1' }, { Ref: 'PrivateSubnet2' }])
  })

  it('supports natGateway perAz and natGateway false for private subnets', () => {
    const perAz = generate(containerApp({ network: { privateSubnets: true, natGateway: 'perAz' } })).template
    expect(findCycle(perAz)).toBeNull()
    expect(resourcesOf(perAz, 'AWS::EC2::NatGateway')).toHaveLength(2)
    expect(resourcesOf(perAz, 'AWS::EC2::Route').filter(([, r]) => r.Properties.NatGatewayId)).toHaveLength(2)

    const isolated = generate(containerApp({ network: { privateSubnets: true, natGateway: false } })).template
    expect(findCycle(isolated)).toBeNull()
    expect(resourcesOf(isolated, 'AWS::EC2::NatGateway')).toHaveLength(0)
    expect(isolated.Resources.PrivateSubnet1).toBeDefined()
    expect(isolated.Resources.PrivateSubnet2).toBeDefined()
  })

  it('keeps SSH closed by default on both compute and servers, and opens port 22 only to configured sshCidrs', () => {
    const serverDefault = generate({
      project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
      mode: 'serverless',
      environments: { production: { type: 'production' } },
      infrastructure: {
        servers: { api: { size: 'small' } },
      },
    } as CloudConfig).template

    const serverSg = resourcesOf(serverDefault, 'AWS::EC2::SecurityGroup')[0]![1]
    expect(serverSg.Properties.SecurityGroupIngress.filter((r: any) => r.FromPort === 22)).toEqual([])
    const serverInstance = resourcesOf(serverDefault, 'AWS::EC2::Instance')[0]![1]
    expect(serverInstance.Properties.KeyName).toBeUndefined()

    // With explicit sshCidrs on compute, port 22 opens strictly to those CIDRs (never 0.0.0.0/0)
    const computeWithCidrs = generate({
      project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
      environments: { production: { type: 'production' } },
      sites: { web: { domain: 'my-app.example.com', root: '.output', start: 'bun run server.ts', port: 3000 } },
      infrastructure: {
        compute: {
          size: 'small',
          runtime: 'bun',
          sshCidrs: ['198.51.100.7/32', '203.0.113.0/24', '2001:db8::/32'],
        },
        database: 'sqlite',
      },
    } as CloudConfig).template

    const computeSg = resourcesOf(computeWithCidrs, 'AWS::EC2::SecurityGroup')[0]![1]
    const sshRules = computeSg.Properties.SecurityGroupIngress.filter((r: any) => r.FromPort === 22)
    expect(sshRules).toHaveLength(3)
    expect(sshRules.map((r: any) => r.CidrIp ?? r.CidrIpv6)).toEqual([
      '198.51.100.7/32',
      '203.0.113.0/24',
      '2001:db8::/32',
    ])
    expect(sshRules.some((r: any) => r.CidrIp === '0.0.0.0/0')).toBe(false)
    const computeInstance = resourcesOf(computeWithCidrs, 'AWS::EC2::Instance')[0]![1]
    expect(computeInstance.Properties.KeyName).toBe('my-app-production')
  })

  it('rejects invalid flow log options and malformed sshCidrs', () => {
    expect(() => generate(containerApp({ network: { flowLogs: { enabled: true, logRetentionDays: 366 } } }))).toThrow('logRetentionDays')
    expect(() => generate(containerApp({ network: { flowLogs: { enabled: true, trafficType: 'INVALID' } } }))).toThrow('trafficType')
    expect(() => generate(containerApp({ network: { flowLogs: { enabled: true, kmsKeyArn: 'alias/bad' } } }))).toThrow('kmsKeyArn')
    expect(() => generate({
      project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
      environments: { production: { type: 'production' } },
      sites: { web: { domain: 'my-app.example.com', root: '.output', start: 'bun run server.ts', port: 3000 } },
      infrastructure: { compute: { size: 'small', runtime: 'bun', sshCidrs: ['not-a-cidr'] }, database: 'sqlite' },
    } as CloudConfig)).toThrow('CIDR')
  })

  it('deep-merges environment network overrides without dropping base flowLogs or privateSubnets', () => {
    const cfg = containerApp({
      network: { flowLogs: true, privateSubnets: true },
      environments: {
        production: { type: 'production', infrastructure: { network: { natGateway: 'perAz' } } },
        staging: { type: 'staging', infrastructure: { network: { flowLogs: false, privateSubnets: false } } },
      },
    })

    const prod = generate(cfg, 'production').template
    expect(resourcesOf(prod, 'AWS::EC2::FlowLog')).toHaveLength(1)
    expect(resourcesOf(prod, 'AWS::EC2::NatGateway')).toHaveLength(2)

    const staging = generate(cfg, 'staging').template
    expect(resourcesOf(staging, 'AWS::EC2::FlowLog')).toHaveLength(0)
    expect(resourcesOf(staging, 'AWS::EC2::NatGateway')).toHaveLength(0)
  })
})
