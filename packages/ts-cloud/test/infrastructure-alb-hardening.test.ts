/**
 * ALB hardening: regional WAFv2 Web ACL with AWSManagedRulesCommonRuleSet,
 * access logs to an SSE-S3 logs bucket, and deletion protection
 * (stacksjs/stacks#3622).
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

function albAttribute(alb: any, key: string): unknown {
  const attrs = alb?.Properties?.LoadBalancerAttributes
  if (!Array.isArray(attrs)) return undefined
  return attrs.find((a: any) => a.Key === key)?.Value
}

const containerApp = (overrides: {
  region?: string
  loadBalancer?: Record<string, unknown>
  storage?: Record<string, unknown>
  security?: Record<string, unknown>
  network?: Record<string, unknown>
  environments?: Record<string, unknown>
} = {}): CloudConfig => ({
  project: { name: 'My App', slug: 'my-app', region: overrides.region ?? 'us-east-1' },
  mode: 'serverless',
  environments: {
    production: { type: 'production' },
    staging: { type: 'staging' },
    ...(overrides.environments ?? {}),
  },
  infrastructure: {
    containers: { api: { port: 3000 } },
    ...(overrides.loadBalancer ? { loadBalancer: overrides.loadBalancer } : {}),
    ...(overrides.storage ? { storage: overrides.storage } : {}),
    ...(overrides.security ? { security: overrides.security } : {}),
    ...(overrides.network ? { network: overrides.network } : {}),
  },
} as CloudConfig)

describe('InfrastructureGenerator container image', () => {
  const imageOf = (config: CloudConfig) =>
    resourcesOf(generate(config).template, 'AWS::ECS::TaskDefinition').map(([, task]) => task.Properties.ContainerDefinitions[0].Image)

  it('runs the image the config names, and the latest tag of the project repository otherwise', () => {
    const uri = '123456789012.dkr.ecr.us-east-1.amazonaws.com/my-app-production-api:1766780000-ab12cd34'
    const named = containerApp()
    named.infrastructure!.containers!.api!.image = uri
    expect(imageOf(named)).toEqual([uri])
    expect(imageOf(containerApp())).toEqual([{ 'Fn::Sub': '${AWS::AccountId}.dkr.ecr.${AWS::Region}.amazonaws.com/my-app:latest' }])
  })
})

describe('InfrastructureGenerator ALB hardening (stacksjs/stacks#3622)', () => {
  it('leaves WAF, access logs, and deletion protection off by default', () => {
    const { template } = generate(containerApp())

    const albs = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')
    expect(albs).toHaveLength(1)
    const [, alb] = albs[0]!
    expect(alb.Properties.LoadBalancerAttributes).toBeUndefined()
    expect(resourcesOf(template, 'AWS::WAFv2::WebACL')).toHaveLength(0)
    expect(resourcesOf(template, 'AWS::WAFv2::WebACLAssociation')).toHaveLength(0)
    expect(resourcesOf(template, 'AWS::S3::Bucket')).toHaveLength(0)
    expect(findCycle(template)).toBeNull()
  })

  it('enables ALB deletion protection via LoadBalancerAttributes', () => {
    const { template } = generate(containerApp({
      loadBalancer: { enabled: true, deletionProtection: true },
    }))

    const [, alb] = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')[0]!
    expect(albAttribute(alb, 'deletion_protection.enabled')).toBe('true')
    expect(findCycle(template)).toBeNull()
  })

  it('attaches a regional WAFv2 Web ACL with AWSManagedRulesCommonRuleSet directly to the ALB', () => {
    const { template } = generate(containerApp({
      loadBalancer: { enabled: true, waf: true },
    }))

    const [albId] = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')[0]!
    const webAcls = resourcesOf(template, 'AWS::WAFv2::WebACL')
    expect(webAcls).toHaveLength(1)
    const [webAclId, webAcl] = webAcls[0]!

    expect(webAcl.Properties.Scope).toBe('REGIONAL')
    expect(webAcl.Properties.DefaultAction).toEqual({ Allow: {} })
    expect(webAcl.Properties.VisibilityConfig.CloudWatchMetricsEnabled).toBe(true)
    expect(webAcl.Properties.VisibilityConfig.SampledRequestsEnabled).toBe(true)

    const coreRule = webAcl.Properties.Rules.find(
      (r: any) => r.Statement?.ManagedRuleGroupStatement?.Name === 'AWSManagedRulesCommonRuleSet',
    )
    expect(coreRule).toBeDefined()
    expect(coreRule.Statement.ManagedRuleGroupStatement.VendorName).toBe('AWS')
    expect(coreRule.OverrideAction).toEqual({ None: {} })

    const assocs = resourcesOf(template, 'AWS::WAFv2::WebACLAssociation')
    expect(assocs).toHaveLength(1)
    const [, assoc] = assocs[0]!
    expect(assoc.Properties.ResourceArn).toEqual({ Ref: albId })
    expect(assoc.Properties.WebACLArn).toEqual({ 'Fn::GetAtt': [webAclId, 'Arn'] })
    expect(assoc.DependsOn).toContain(webAclId)
    expect(assoc.DependsOn).toContain(albId)

    expect(template.Outputs?.AlbWebACLArn?.Value).toEqual({ 'Fn::GetAtt': [webAclId, 'Arn'] })
    expect(findCycle(template)).toBeNull()
  })

  it('supports count mode, excluded rules, extra managed rules, rate limit, geo block, and IP block on ALB WAF', () => {
    const { template } = generate(containerApp({
      loadBalancer: {
        enabled: true,
        waf: {
          enabled: true,
          mode: 'count',
          excludedRules: ['SizeRestrictions_BODY'],
          rules: ['knownBadInputs', 'sqlInjection'],
          rateLimit: 2000,
          blockCountries: ['KP'],
          blockIps: ['203.0.113.10/32'],
        },
      },
    }))

    const [, webAcl] = resourcesOf(template, 'AWS::WAFv2::WebACL')[0]!
    const rules = webAcl.Properties.Rules
    const core = rules.find((r: any) => r.Statement?.ManagedRuleGroupStatement?.Name === 'AWSManagedRulesCommonRuleSet')
    expect(core.OverrideAction).toEqual({ Count: {} })
    expect(core.Statement.ManagedRuleGroupStatement.ExcludedRules).toEqual([{ Name: 'SizeRestrictions_BODY' }])

    const sqli = rules.find((r: any) => r.Statement?.ManagedRuleGroupStatement?.Name === 'AWSManagedRulesSQLiRuleSet')
    expect(sqli?.OverrideAction).toEqual({ Count: {} })

    const badInputs = rules.find((r: any) => r.Statement?.ManagedRuleGroupStatement?.Name === 'AWSManagedRulesKnownBadInputsRuleSet')
    expect(badInputs?.OverrideAction).toEqual({ Count: {} })

    expect(rules.some((r: any) => r.Statement?.RateBasedStatement?.Limit === 2000)).toBe(true)
    expect(rules.some((r: any) => r.Statement?.GeoMatchStatement?.CountryCodes?.includes('KP'))).toBe(true)

    const ipSets = resourcesOf(template, 'AWS::WAFv2::IPSet')
    expect(ipSets).toHaveLength(1)
    expect(ipSets[0]![1].Properties.Scope).toBe('REGIONAL')
    expect(findCycle(template)).toBeNull()
  })

  it('honors infrastructure.security.waf on the ALB and allows loadBalancer.waf: false to opt out', () => {
    const enabled = generate(containerApp({
      security: { waf: { enabled: true } },
    })).template
    expect(resourcesOf(enabled, 'AWS::WAFv2::WebACL')).toHaveLength(1)
    expect(resourcesOf(enabled, 'AWS::WAFv2::WebACLAssociation')).toHaveLength(1)

    const optedOut = generate(containerApp({
      security: { waf: { enabled: true } },
      loadBalancer: { enabled: true, waf: false },
    })).template
    expect(resourcesOf(optedOut, 'AWS::WAFv2::WebACL')).toHaveLength(0)
    expect(resourcesOf(optedOut, 'AWS::WAFv2::WebACLAssociation')).toHaveLength(0)
  })

  it('reuses infrastructure.storage.logs (SSE-S3, retained) with ELB delivery + TLS-only policy and ALB DependsOn', () => {
    const { template } = generate(containerApp({
      region: 'us-east-1',
      storage: {
        logs: { encryption: true, versioning: false, retain: true },
      },
      loadBalancer: { enabled: true, accessLogs: { enabled: true } },
    }))

    const buckets = resourcesOf(template, 'AWS::S3::Bucket')
    expect(buckets).toHaveLength(1)
    const [logsBucketId, logsBucket] = buckets[0]!
    expect(logsBucket.DeletionPolicy).toBe('Retain')
    expect(logsBucket.UpdateReplacePolicy).toBe('Retain')
    expect(logsBucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm).toBe('AES256')

    const policies = resourcesOf(template, 'AWS::S3::BucketPolicy')
    expect(policies).toHaveLength(1)
    const [policyId, policy] = policies[0]!
    expect(policy.DeletionPolicy).toBe('Retain')
    expect(policy.UpdateReplacePolicy).toBe('Retain')

    const statements: any[] = policy.Properties.PolicyDocument.Statement
    const elbStmt = statements.find(s => s.Sid === 'AllowELBAccessLogs')
    expect(elbStmt).toBeDefined()
    expect(elbStmt.Effect).toBe('Allow')
    expect(elbStmt.Principal).toEqual({ AWS: 'arn:aws:iam::127311923021:root' })
    expect(elbStmt.Action).toBe('s3:PutObject')
    expect(elbStmt.Resource).toEqual({
      'Fn::Join': ['', [{ 'Fn::GetAtt': [logsBucketId, 'Arn'] }, '/alb', '/AWSLogs/', { Ref: 'AWS::AccountId' }, '/*']],
    })

    const tlsStmt = statements.find(s => s.Sid === 'DenyInsecureTransport')
    expect(tlsStmt).toBeDefined()

    const [, alb] = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')[0]!
    expect(albAttribute(alb, 'access_logs.s3.enabled')).toBe('true')
    expect(albAttribute(alb, 'access_logs.s3.bucket')).toEqual({ Ref: logsBucketId })
    expect(albAttribute(alb, 'access_logs.s3.prefix')).toBe('alb')
    expect(alb.DependsOn).toContain(policyId)
    expect(findCycle(template)).toBeNull()
  })

  it('uses logdelivery.elasticloadbalancing.amazonaws.com in post-August-2022 regions', () => {
    const { template } = generate(containerApp({
      region: 'eu-central-2',
      storage: {
        logs: { encryption: true, retain: true },
      },
      loadBalancer: { enabled: true, accessLogs: { enabled: true, prefix: 'web' } },
    }))

    const [, policy] = resourcesOf(template, 'AWS::S3::BucketPolicy')[0]!
    const elbStmt = policy.Properties.PolicyDocument.Statement.find((s: any) => s.Sid === 'AllowELBAccessLogs')
    expect(elbStmt.Principal).toEqual({ Service: 'logdelivery.elasticloadbalancing.amazonaws.com' })
    expect(elbStmt.Resource['Fn::Join'][1]).toContain('/web')
    expect(findCycle(template)).toBeNull()
  })

  it('refuses a KMS-encrypted logs bucket for ALB access logs (ELB supports SSE-S3 only)', () => {
    expect(() =>
      generate(containerApp({
        storage: {
          logs: { encryption: 'kms', retain: true },
        },
        loadBalancer: { enabled: true, accessLogs: true },
      })),
    ).toThrow(/SSE-S3/i)
  })

  it('creates a dedicated retained SSE-S3 alb-logs bucket when no storage.logs bucket is declared', () => {
    const { template } = generate(containerApp({
      loadBalancer: { enabled: true, accessLogs: true },
    }))

    const buckets = resourcesOf(template, 'AWS::S3::Bucket')
    expect(buckets).toHaveLength(1)
    const [bucketId, bucket] = buckets[0]!
    expect(bucket.Properties.BucketName).toBe('my-app-production-alb-logs')
    expect(bucket.DeletionPolicy).toBe('Retain')
    expect(bucket.UpdateReplacePolicy).toBe('Retain')
    expect(bucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm).toBe('AES256')
    expect(bucket.Properties.PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    })

    const [policyId, policy] = resourcesOf(template, 'AWS::S3::BucketPolicy')[0]!
    expect(policy.DeletionPolicy).toBe('Retain')
    expect(policy.Properties.PolicyDocument.Statement.some((s: any) => s.Sid === 'AllowELBAccessLogs')).toBe(true)
    expect(policy.Properties.PolicyDocument.Statement.some((s: any) => s.Sid === 'DenyInsecureTransport')).toBe(true)

    const [, alb] = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')[0]!
    expect(albAttribute(alb, 'access_logs.s3.bucket')).toEqual({ Ref: bucketId })
    expect(alb.DependsOn).toContain(policyId)
    expect(findCycle(template)).toBeNull()
  })

  it('supports an external pre-existing access-logs bucket and empty prefix without creating a bucket', () => {
    const { template } = generate(containerApp({
      loadBalancer: {
        enabled: true,
        accessLogs: { enabled: true, bucket: 'corp-central-alb-logs', prefix: '' },
      },
    }))

    expect(resourcesOf(template, 'AWS::S3::Bucket')).toHaveLength(0)
    const [, alb] = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')[0]!
    expect(albAttribute(alb, 'access_logs.s3.enabled')).toBe('true')
    expect(albAttribute(alb, 'access_logs.s3.bucket')).toBe('corp-central-alb-logs')
    expect(albAttribute(alb, 'access_logs.s3.prefix')).toBeUndefined()
    expect(findCycle(template)).toBeNull()
  })

  it('emits no orphaned WAF or alb-logs bucket when no ALB exists', () => {
    const { template } = generate(containerApp({
      loadBalancer: {
        enabled: false,
        waf: true,
        accessLogs: true,
        deletionProtection: true,
      },
    }))

    expect(resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')).toHaveLength(0)
    expect(resourcesOf(template, 'AWS::WAFv2::WebACL')).toHaveLength(0)
    expect(resourcesOf(template, 'AWS::WAFv2::WebACLAssociation')).toHaveLength(0)
    expect(resourcesOf(template, 'AWS::S3::Bucket')).toHaveLength(0)
    expect(findCycle(template)).toBeNull()
  })

  it('deep-merges environment loadBalancer overrides and stays acyclic with full compliance stack', () => {
    const { template } = generate(containerApp({
      storage: {
        logs: { encryption: true, retain: true },
      },
      loadBalancer: {
        enabled: true,
        waf: true,
        accessLogs: { enabled: true },
        deletionProtection: true,
      },
      network: { flowLogs: true, privateSubnets: true },
      security: { cloudtrail: true, guardDuty: true, awsConfig: true },
      environments: {
        production: {
          type: 'production',
          infrastructure: {
            loadBalancer: { healthCheck: { path: '/healthz' } },
          },
        },
      },
    }))

    const [, alb] = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer')[0]!
    expect(albAttribute(alb, 'deletion_protection.enabled')).toBe('true')
    expect(albAttribute(alb, 'access_logs.s3.enabled')).toBe('true')
    expect(resourcesOf(template, 'AWS::WAFv2::WebACL')).toHaveLength(1)
    expect(resourcesOf(template, 'AWS::WAFv2::WebACLAssociation')).toHaveLength(1)
    const [, tg] = resourcesOf(template, 'AWS::ElasticLoadBalancingV2::TargetGroup')[0]!
    expect(tg.Properties.HealthCheckPath).toBe('/healthz')
    expect(findCycle(template)).toBeNull()
  })
})
