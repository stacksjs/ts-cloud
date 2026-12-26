/**
 * Infrastructure Generator
 * Generates CloudFormation templates from cloud.config.ts using all Phase 2 modules
 */
import type { CloudConfig, CloudFrontOriginGroups, DatabaseItemConfig, IAMPolicyStatement, ResolvedSftpStorage, ResolvedStorageFailover, ServerPermissions, ServerPermissionsConfig, SftpConfig, StorageFailoverReplica, TlsOnlyBuckets, WafConfig } from '@ts-cloud/core'
import { buildAppUpdatesScript } from '../drivers/shared/app-updates'
import { addBucketPolicyStatements, AI, albAccessLogPolicyStatements, ApiGateway, assertOriginGroupMethods, backupStatements, buildAlbWafResources, buildAwsConfigStack, buildCloudTrailStack, buildGuardDutyStack, buildOriginGroups, buildReplicationConfiguration, buildReplicationRole, buildVpcFlowLogsStack, Cache, CDN, Compute, Database, DNS, Email, FileSystem, generateLogicalId, generateResourceName, isS3RestEndpoint, Monitoring, Network, normalizeAlbLogPrefix, Permissions, Queue, Redirects, requireTlsOnBuckets, resolveAwsInstanceType, resolveDeploymentMode, resolveOriginConnection, resolveStorageFailover, resolveVpcFlowLogGroupName, s3RegionalDomain, Search, Security, serverPermissionStatements, Sftp, Storage, STORAGE_FAILOVER_METADATA_KEY, TemplateBuilder, validateOriginGroups } from '@ts-cloud/core'

/** What the app needs to reach a database the stack creates. */
interface RelationalDatabase {
  /** The logical id of the secret holding the master user and password. */
  secretId: string
  /** Container environment: where the database is. */
  environment: Array<{ Name: string, Value: unknown }>
  /** Container secrets: the user and password, read from the secret. */
  secrets: Array<{ Name: string, ValueFrom: unknown }>
}

export interface GenerationOptions {
  config: CloudConfig
  environment: 'production' | 'staging' | 'development'
  modules?: string[]
}

export class InfrastructureGenerator {
  private builder: TemplateBuilder
  private config: CloudConfig
  private environment: 'production' | 'staging' | 'development'
  private mergedConfig: CloudConfig
  private serverEipLogicalIds: Map<string, string> = new Map()
  /** Failover replicas the generated stack depends on, recorded in the template metadata. */
  private storageFailoverReplicas: StorageFailoverReplica[] = []
  private tlsOnlyBuckets: TlsOnlyBuckets = { secured: [], websiteEndpoint: [] }

  constructor(options: GenerationOptions) {
    this.config = options.config
    this.environment = options.environment
    this.builder = new TemplateBuilder(`${this.config.project.name} - ${this.environment}`)

    // Merge environment-specific infrastructure overrides
    this.mergedConfig = this.mergeEnvironmentConfig()
  }

  /**
   * Merge base config with environment-specific overrides
   */
  private mergeEnvironmentConfig(): CloudConfig {
    const envConfig = this.config.environments[this.environment]
    const envInfra = envConfig?.infrastructure

    if (!envInfra) {
      return this.config
    }

    return {
      ...this.config,
      infrastructure: {
        ...this.config.infrastructure,
        ...envInfra,
        // Deep merge for nested objects
        compute: { ...this.config.infrastructure?.compute, ...envInfra.compute },
        storage: { ...this.config.infrastructure?.storage, ...envInfra.storage },
        functions: { ...this.config.infrastructure?.functions, ...envInfra.functions },
        servers: { ...this.config.infrastructure?.servers, ...envInfra.servers },
        databases: { ...this.config.infrastructure?.databases, ...envInfra.databases },
        cdn: { ...this.config.infrastructure?.cdn, ...envInfra.cdn },
        sftp: envInfra.sftp ?? this.config.infrastructure?.sftp,
        queues: { ...this.config.infrastructure?.queues, ...envInfra.queues },
        redirects: { ...this.config.infrastructure?.redirects, ...envInfra.redirects },
        realtime: { ...this.config.infrastructure?.realtime, ...envInfra.realtime },
        cache: { ...this.config.infrastructure?.cache, ...envInfra.cache },
        fileSystem: { ...this.config.infrastructure?.fileSystem, ...envInfra.fileSystem },
        email: { ...this.config.infrastructure?.email, ...envInfra.email },
        search: { ...this.config.infrastructure?.search, ...envInfra.search },
        ai: { ...this.config.infrastructure?.ai, ...envInfra.ai },
        network: (this.config.infrastructure?.network || envInfra.network)
          ? { ...this.config.infrastructure?.network, ...envInfra.network }
          : undefined,
        security: (this.config.infrastructure?.security || envInfra.security)
          ? { ...this.config.infrastructure?.security, ...envInfra.security }
          : undefined,
        loadBalancer: (this.config.infrastructure?.loadBalancer || envInfra.loadBalancer)
          ? { ...this.config.infrastructure?.loadBalancer, ...envInfra.loadBalancer }
          : undefined,
      },
    }
  }

  /**
   * Check if a resource should be deployed based on conditions
   */
  private shouldDeploy(resource: any): boolean {
    // Check environment conditions
    if (resource.environments && !resource.environments.includes(this.environment)) {
      return false
    }

    // Check feature flag requirements
    if (resource.requiresFeatures) {
      const features = this.config.features || {}
      const hasRequiredFeatures = resource.requiresFeatures.every((feature: string) => features[feature] === true)
      if (!hasRequiredFeatures) {
        return false
      }
    }

    // Check region conditions
    if (resource.regions) {
      const currentRegion = this.config.environments[this.environment]?.region || this.config.project.region
      if (!resource.regions.includes(currentRegion)) {
        return false
      }
    }

    // Check custom condition function
    if (resource.condition && typeof resource.condition === 'function') {
      return resource.condition(this.config, this.environment)
    }

    return true
  }

  private resolveApiOriginPort(): number {
    const configuredPort = (this.mergedConfig.infrastructure as any)?.api?.port ?? (this.mergedConfig as any).ports?.api

    const port = Number(configuredPort || 3008)
    return Number.isFinite(port) && port > 0 ? port : 3008
  }

  private defaultComputeCachePathPatterns(): string[] {
    return [
      '/api/*',
      '/auth/*',
      '/publisher/api/*',
      '/publisher/*',
      '/publish',
      '/publish/*',
      '/analytics/*',
      '/packages/*',
      '/npm/*',
      '/zig/*',
      '/php/*',
      '/commits/*',
      '/health',
      '/dashboard/*',
      '/search',
      '/login',
      '/logout',
      '/signup',
      '/account',
      '/account/*',
    ]
  }

  private shouldRouteStorageBucketToCompute(name: string, storageConfig: { routeCompute?: boolean }): boolean {
    return name === 'public' || storageConfig.routeCompute === true
  }

  /** Physical name of the bucket generated for an `infrastructure.storage` entry. */
  private storageBucketName(slug: string, env: typeof this.environment, name: string): string {
    return this.mergedConfig.infrastructure?.storage?.[name]?.bucket ?? `${slug}-${env}-${name}`
  }

  /** Logical ID of the EFS file system generated for an `infrastructure.fileSystem` entry. */
  private fileSystemLogicalId(slug: string, env: typeof this.environment, name: string): string {
    return generateLogicalId(generateResourceName({ slug: `${slug}-${name}`, environment: env, resourceType: 'efs' }))
  }

  /**
   * Resolve a `storageBucket`/`fileSystem` name reference in `sftp.storage` to the
   * resource this stack generates for it. Returns undefined when the storage config
   * already names a concrete backend, which the Sftp module handles on its own.
   */
  private resolveSftpStorage(
    sftp: SftpConfig,
    slug: string,
    env: typeof this.environment,
  ): ResolvedSftpStorage | undefined {
    const storage = sftp.storage

    if (storage?.type === 'efs' && storage.fileSystem) {
      if (!this.mergedConfig.infrastructure?.fileSystem?.[storage.fileSystem]) {
        throw new Error(`sftp: storage.fileSystem "${storage.fileSystem}" is not defined in infrastructure.fileSystem`)
      }
      return {
        type: 'efs',
        fileSystemId: { Ref: this.fileSystemLogicalId(slug, env, storage.fileSystem) },
        posixProfile: storage.posixProfile,
      }
    }

    if (storage?.type === 's3' && storage.storageBucket) {
      if (!this.mergedConfig.infrastructure?.storage?.[storage.storageBucket]) {
        throw new Error(`sftp: storage.storageBucket "${storage.storageBucket}" is not defined in infrastructure.storage`)
      }
      return { type: 's3', bucket: this.storageBucketName(slug, env, storage.storageBucket) }
    }

    return undefined
  }

  private resolveComputeCachePathPatterns(routes?: string[]): string[] {
    if (routes && routes.length > 0) {
      return routes
    }
    return this.defaultComputeCachePathPatterns()
  }

  private createComputeCacheBehavior(pathPattern: string, apiOriginId: string): Record<string, unknown> {
    return {
      PathPattern: pathPattern,
      TargetOriginId: apiOriginId,
      ViewerProtocolPolicy: 'redirect-to-https',
      AllowedMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'POST', 'PATCH', 'DELETE'],
      CachedMethods: ['GET', 'HEAD'],
      Compress: true,
      CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
      OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac',
    }
  }

  private appendComputeAppOrigin(
    origins: any[],
    cacheBehaviors: any[],
    extraDependsOn: string[],
    slug: string,
    env: string,
    pathPatterns: string[],
  ): void {
    const appEipId = this.serverEipLogicalIds.get('app')
    const appInstanceId = this.serverEipLogicalIds.get('appInstance')
    if (!appEipId) {
      return
    }

    const apiOriginId = `EC2-${slug}-${env}-api`
    const serverRegion =
      this.mergedConfig.infrastructure?.servers?.app?.region || this.mergedConfig.project?.region || 'us-east-1'
    const dnsSuffix =
      serverRegion === 'us-east-1' ? '.compute-1.amazonaws.com' : `.${serverRegion}.compute.amazonaws.com`

    const originDomainName = {
      'Fn::Join': ['', ['ec2-', { 'Fn::Join': ['-', { 'Fn::Split': ['.', { Ref: appEipId }] }] }, dnsSuffix]],
    }

    const apiOriginPort = this.resolveApiOriginPort()

    origins.push({
      Id: apiOriginId,
      DomainName: originDomainName,
      CustomOriginConfig: {
        HTTPPort: apiOriginPort,
        HTTPSPort: 443,
        OriginProtocolPolicy: 'http-only',
        OriginSSLProtocols: ['TLSv1.2'],
      },
    })
    extraDependsOn.push(appEipId)
    if (appInstanceId) {
      extraDependsOn.push(appInstanceId)
    }

    for (const pathPattern of pathPatterns) {
      cacheBehaviors.push(this.createComputeCacheBehavior(pathPattern, apiOriginId))
    }
  }

  /**
   * Build a Caddyfile from the sites config. Returns undefined when no
   * site has a `domain` (Caddy install is then skipped — useful for
   * staging EC2 boxes accessed by raw IP).
   *
   * Sites sharing a `domain` collapse into a single block. Within that
   * block, sites with an explicit `path` get `handle <path>` blocks
   * (ordered most-specific first so prefix matches take priority); a
   * site with no `path` (or `path: '/'`) becomes the bare catch-all
   * `handle` at the end.
   */
  private buildCaddyfile(allSites: Array<[string, any]>): string | undefined {
    const sitesWithDomain = allSites.filter(
      ([, s]) => typeof s.domain === 'string' && s.domain && typeof s.port === 'number',
    )
    if (sitesWithDomain.length === 0) return undefined

    const byDomain = new Map<string, Array<{ port: number; path?: string }>>()
    for (const [, site] of sitesWithDomain) {
      const list = byDomain.get(site.domain) ?? []
      list.push({ port: site.port, path: site.path })
      byDomain.set(site.domain, list)
    }

    const blocks: string[] = []
    for (const [domain, sites] of byDomain) {
      // Specific paths first; the catch-all (no path or '/') goes last
      const sorted = [...sites].sort((a, b) => {
        const aIsCatchAll = !a.path || a.path === '/'
        const bIsCatchAll = !b.path || b.path === '/'
        if (aIsCatchAll && !bIsCatchAll) return 1
        if (!aIsCatchAll && bIsCatchAll) return -1
        return (b.path?.length ?? 0) - (a.path?.length ?? 0)
      })

      const handles = sorted.map((s) => {
        const isCatchAll = !s.path || s.path === '/'
        const inner = `reverse_proxy localhost:${s.port}`
        return isCatchAll ? `  handle {\n    ${inner}\n  }` : `  handle ${s.path} {\n    ${inner}\n  }`
      })

      blocks.push(`${domain} {\n${handles.join('\n')}\n}`)
    }

    return blocks.join('\n\n')
  }

  private normalizeMountPath(config: { path?: string; mountPath?: string } | undefined): string | undefined {
    const rawPath = config?.mountPath || config?.path
    if (!rawPath || rawPath === '/') return undefined

    const normalized = `/${rawPath}`.replace(/\/+/g, '/').replace(/\/$/, '')
    return normalized === '/' ? undefined : normalized
  }

  /**
   * Logical ID of the bucket generated for an `infrastructure.storage` entry:
   * the one `Storage.createBucket` gives it, which comes from the bucket's
   * physical name. It used to be built from `{slug}-{env}-s3-{name}`, an id no
   * bucket in the template had, so a path-mounted website bucket was
   * referenced by a resource that did not exist.
   */
  private storageBucketLogicalId(slug: string, env: typeof this.environment, name: string): string {
    return generateLogicalId(this.storageBucketName(slug, env, name))
  }

  /**
   * The logical id of a storage bucket's policy. One id for the life of the
   * bucket: S3 keeps one policy per bucket, CloudFormation refuses to create
   * a second policy resource for it, and deleting a policy resource removes
   * the bucket's policy. The name is the one the CloudFront grant shipped
   * under, so stacks that already have it keep it.
   */
  private storageBucketPolicyLogicalId(bucketLogicalId: string): string {
    return `${bucketLogicalId}CloudFrontPolicy`
  }

  /**
   * What the app's role in this stack may reach (stacksjs/stacks#3624): the
   * buckets the stack declares under `storage` and the keys they are
   * encrypted under, the mail domain it sends from with the stack's
   * configuration set, and the parameters under `/<slug>/<environment>`.
   * A list the project gives in `permissions` replaces the one derived
   * here; `buckets`, `bucketKeyArns` and `statements` have nothing derived
   * and are added.
   *
   * @param where the config path of `configured`, for the error a wrong
   *   `storage` name gets.
   */
  private appPermissions(slug: string, env: typeof this.environment, configured: ServerPermissionsConfig | undefined, where: string): ServerPermissions {
    const storage = this.mergedConfig.infrastructure?.storage ?? {}
    const declared = Object.keys(storage)
    const entries = configured?.storage ?? declared
    for (const name of entries) {
      if (declared.includes(name)) continue
      throw new Error(
        `${where}.storage names ${JSON.stringify(name)}, which is not an entry of infrastructure.storage (${declared.length > 0 ? `it has ${declared.join(', ')}` : 'it has none'}). A bucket this stack does not declare goes in ${where}.buckets, by its bucket name.`,
      )
    }

    // The identity and the configuration set this stack creates for
    // `infrastructure.email`, under the names it creates them with.
    const email = this.mergedConfig.infrastructure?.email
    const mailDomain = email ? email.domain || this.mergedConfig.infrastructure?.dns?.domain : undefined
    const ownConfigurationSets = mailDomain && email?.configurationSet !== false
      ? [generateResourceName({ slug, environment: env, resourceType: 'ses-config' })]
      : []

    return {
      buckets: [...entries.map(name => this.storageBucketName(slug, env, name)), ...(configured?.buckets ?? [])],
      bucketKeyArns: [
        // The AWS managed key needs no grant: it admits S3 for the account.
        ...entries.flatMap((name) => {
          const entry = storage[name]!
          return entry.encryption === 'kms' && entry.kmsKeyArn ? [entry.kmsKeyArn] : []
        }),
        ...(configured?.bucketKeyArns ?? []),
      ],
      emailIdentities: configured?.emailIdentities ?? (mailDomain ? [mailDomain] : []),
      emailConfigurationSets: configured?.emailConfigurationSets ?? ownConfigurationSets,
      parameterPaths: configured?.parameterPaths ?? [`/${slug}/${env}`],
      statements: configured?.statements ?? [],
    }
  }

  private pathMountRewriteFunctionCode(mountPath: string, rewriteStyle: 'directory' | 'flat' = 'directory'): string {
    return `function handler(event) { var request = event.request; var prefix = ${JSON.stringify(mountPath)}; var rewriteStyle = ${JSON.stringify(rewriteStyle)}; var uri = request.uri; if (uri === prefix) { uri = '/'; } else if (uri.indexOf(prefix + '/') === 0) { uri = uri.substring(prefix.length); } if (uri === '' || uri === '/') { request.uri = '/index.html'; return request; } if (uri.endsWith('/')) { request.uri = uri + 'index.html'; return request; } var lastSegment = uri.substring(uri.lastIndexOf('/') + 1); if (lastSegment.indexOf('.') === -1) { request.uri = rewriteStyle === 'flat' ? uri + '.html' : uri + '/index.html'; return request; } request.uri = uri; return request; }`
  }

  /**
   * Generate complete infrastructure
   * Auto-detects what to generate based on configuration
   */
  generate(): this {
    const slug = this.mergedConfig.project.slug
    const env = this.environment

    // Auto-detect and generate based on what's configured (using merged config)
    // If functions or API are defined, generate serverless resources
    const hasServerlessConfig = !!(
      (this.mergedConfig.infrastructure?.functions &&
        Object.keys(this.mergedConfig.infrastructure.functions).length > 0) ||
      this.mergedConfig.infrastructure?.api
    )

    // If servers are defined, generate server resources
    const hasServerConfig = !!(
      this.mergedConfig.infrastructure?.servers && Object.keys(this.mergedConfig.infrastructure.servers).length > 0
    )

    // Presence of `infrastructure.compute` is the deploy-mode declaration:
    //   present → EC2 mode (provision EC2 + IAM + SG + EIP + deploy staging bucket)
    //   absent  → static mode (sites go through the lightweight S3+CloudFront path)
    // Every site in this environment deploys as a systemd service on the
    // shared EC2 instance.
    const hasComputeAppConfig = !!this.mergedConfig.infrastructure?.compute

    // If containers are defined, generate ECS/Fargate resources
    // Only generate when mode is 'serverless' or containers are explicitly configured
    const mode = this.mergedConfig.mode || 'server'
    const hasContainerConfig = !!(
      mode === 'serverless' &&
      this.mergedConfig.infrastructure?.containers &&
      Object.keys(this.mergedConfig.infrastructure.containers).length > 0
    )

    // Generate network resources first if containers need them
    if (hasContainerConfig) {
      this.generateNetworkInfrastructure(slug, env)
      this.generateContainerInfrastructure(slug, env)
    }

    if (hasServerlessConfig) {
      this.generateServerless(slug, env)
    }

    if (hasServerConfig) {
      this.generateServer(slug, env)
    }

    if (hasComputeAppConfig) {
      this.generateComputeApp(slug, env)
    }

    // If jumpBox is configured, generate bastion host
    const jumpBoxConfig = this.mergedConfig.infrastructure?.jumpBox
    if (jumpBoxConfig) {
      this.generateJumpBox(slug, env)
    }

    // Always generate shared infrastructure (storage, CDN, databases, etc.)
    this.storageFailoverReplicas = []
    this.generateSharedInfrastructure(slug, env)

    // The deployer reads this to create each replica before the stack and to
    // grant the distribution access to it after (see deploy/storage-failover).
    if (this.storageFailoverReplicas.length > 0) {
      this.builder.addMetadata(STORAGE_FAILOVER_METADATA_KEY, this.storageFailoverReplicas)
    }

    // A bucket has one policy, and CloudFormation will not create a policy
    // resource for a bucket that already has one, so the logical id that owns
    // a storage bucket's policy is the same whatever is in it: the id its
    // CloudFront grant has always had. Turning `website` on or off later then
    // updates that one resource in place.
    const storagePolicyIds = new Map<string, string>()
    for (const [name, storageConfig] of Object.entries(this.mergedConfig.infrastructure?.storage ?? {})) {
      const bucketLogicalId = this.storageBucketLogicalId(slug, env, name)
      if (this.builder.getResources()[bucketLogicalId]?.Type !== 'AWS::S3::Bucket') continue
      storagePolicyIds.set(bucketLogicalId, this.storageBucketPolicyLogicalId(bucketLogicalId))
      // Statements the project adds to the bucket's policy (`storage.<name>.policy`).
      addBucketPolicyStatements(this.builder.getResources(), bucketLogicalId, storageConfig.policy ?? [], storagePolicyIds.get(bucketLogicalId))
    }

    // ALB hardening (stacksjs/stacks#3622): deletion protection, access logs to
    // an SSE-S3 bucket (reusing `storage.logs` when declared), and a regional
    // AWS WAFv2 Web ACL with AWSManagedRulesCommonRuleSet. Runs before
    // `requireTlsOnBuckets` so any logs bucket policy it writes gets the
    // TLS-only statement merged into the same CloudFormation resource.
    this.applyAlbHardening(slug, env, storagePolicyIds)

    // Every bucket in the stack refuses a request made without TLS. It runs
    // last, over whatever the steps above emitted, so a bucket added by any
    // of them is covered without its author having to remember.
    this.tlsOnlyBuckets = requireTlsOnBuckets(this.builder.getResources(), {
      policyLogicalId: bucketLogicalId => storagePolicyIds.get(bucketLogicalId) ?? `${bucketLogicalId}Policy`,
    })

    // Apply global tags if specified
    if (this.config.tags) {
      this.applyGlobalTags(this.config.tags)
    }

    return this
  }

  /**
   * Which buckets of the last {@link generate} deny requests made without
   * TLS, and which were left out because they are served from the S3 website
   * endpoint, which speaks HTTP only.
   */
  getTlsOnlyBuckets(): TlsOnlyBuckets {
    return { secured: [...this.tlsOnlyBuckets.secured], websiteEndpoint: [...this.tlsOnlyBuckets.websiteEndpoint] }
  }

  /**
   * Failover replicas of the last {@link generate}, empty when no bucket sets
   * failover. The template metadata holds the same list under the
   * TsCloud::StorageFailover key.
   */
  getStorageFailoverReplicas(): StorageFailoverReplica[] {
    return [...this.storageFailoverReplicas]
  }

  /**
   * Apply ALB deletion protection, access logs (SSE-S3 bucket + ELB delivery
   * policy), and regional WAFv2 Web ACL association (stacksjs/stacks#3622) to
   * any Application Load Balancer emitted by this stack.
   */
  private applyAlbHardening(
    slug: string,
    env: typeof this.environment,
    storagePolicyIds: Map<string, string>,
  ): void {
    const resources = this.builder.getResources()
    const albs = Object.entries(resources).filter(([, res]) => {
      if (res.Type !== 'AWS::ElasticLoadBalancingV2::LoadBalancer') return false
      const lbType = (res.Properties as { Type?: unknown } | undefined)?.Type
      return lbType === undefined || lbType === 'application'
    })
    if (albs.length === 0) return

    const lbConfig = this.mergedConfig.infrastructure?.loadBalancer
    const securityWaf = this.mergedConfig.infrastructure?.security?.waf
    const region = this.config.environments[this.environment]?.region || this.config.project.region || 'us-east-1'

    const addAlbAttribute = (alb: any, key: string, value: unknown): void => {
      const props = (alb.Properties ??= {})
      const attrs: Array<{ Key: string, Value: unknown }> = Array.isArray(props.LoadBalancerAttributes)
        ? props.LoadBalancerAttributes
        : (props.LoadBalancerAttributes = [])
      const existingIdx = attrs.findIndex(attr => attr.Key === key)
      if (existingIdx >= 0) {
        attrs[existingIdx] = { Key: key, Value: value }
      } else {
        attrs.push({ Key: key, Value: value })
      }
    }

    const addAlbDependsOn = (alb: any, dep: string): void => {
      if (!alb.DependsOn) {
        alb.DependsOn = [dep]
      } else if (typeof alb.DependsOn === 'string') {
        if (alb.DependsOn !== dep) alb.DependsOn = [alb.DependsOn, dep]
      } else if (Array.isArray(alb.DependsOn) && !alb.DependsOn.includes(dep)) {
        alb.DependsOn.push(dep)
      }
    }

    // 1. Deletion protection
    if (lbConfig?.deletionProtection === true) {
      for (const [, alb] of albs) {
        addAlbAttribute(alb, 'deletion_protection.enabled', 'true')
      }
    }

    // 2. Access logs to an SSE-S3 bucket
    const accessLogsSetting = lbConfig?.accessLogs
    const accessLogsEnabled = accessLogsSetting === true
      || (typeof accessLogsSetting === 'object' && accessLogsSetting !== null && accessLogsSetting.enabled !== false)

    if (accessLogsEnabled) {
      const accessLogsObj = typeof accessLogsSetting === 'object' && accessLogsSetting !== null ? accessLogsSetting : {}
      const prefix = normalizeAlbLogPrefix(accessLogsObj.prefix)
      const storageEntries = Object.entries(this.mergedConfig.infrastructure?.storage ?? {})

      let bucketRef: string | Record<string, unknown>
      let dependsOnPolicyId: string | undefined

      const matchingStorage = accessLogsObj.bucket
        ? storageEntries.find(([name]) => name === accessLogsObj.bucket || this.storageBucketName(slug, env, name) === accessLogsObj.bucket)
        : storageEntries.find(([name]) => name === 'logs')

      if (matchingStorage) {
        const [storageName, storageCfg] = matchingStorage
        if (storageCfg.encryption === 'kms') {
          throw new Error(
            `infrastructure.loadBalancer.accessLogs: bucket "${storageName}" uses encryption: 'kms', but Elastic Load Balancing delivers access logs to SSE-S3 buckets only. Keep SSE-S3 (encryption: true) on the logs bucket.`,
          )
        }
        const bucketLogicalId = this.storageBucketLogicalId(slug, env, storageName)
        if (resources[bucketLogicalId]?.Type === 'AWS::S3::Bucket') {
          const policyLogicalId = storagePolicyIds.get(bucketLogicalId) ?? this.storageBucketPolicyLogicalId(bucketLogicalId)
          storagePolicyIds.set(bucketLogicalId, policyLogicalId)
          addBucketPolicyStatements(
            resources,
            bucketLogicalId,
            albAccessLogPolicyStatements({
              bucketArn: { 'Fn::GetAtt': [bucketLogicalId, 'Arn'] },
              region,
              prefix,
            }),
            policyLogicalId,
          )
          bucketRef = { Ref: bucketLogicalId }
          dependsOnPolicyId = policyLogicalId
        } else {
          bucketRef = this.storageBucketName(slug, env, storageName)
        }
      } else if (accessLogsObj.bucket) {
        // External pre-existing S3 bucket name
        bucketRef = accessLogsObj.bucket
      } else {
        // No `storage.logs` bucket declared: create a dedicated retained SSE-S3 bucket.
        const { bucket, logicalId: albLogsBucketId } = Storage.createBucket({
          slug,
          name: 'alb-logs',
          environment: env,
          bucketName: `${slug}-${env}-alb-logs`,
          encryption: true,
          versioning: false,
          retain: accessLogsObj.retain !== false,
          public: false,
        })
        this.builder.addResource(albLogsBucketId, bucket)
        const albLogsPolicyId = `${albLogsBucketId}Policy`
        addBucketPolicyStatements(
          resources,
          albLogsBucketId,
          albAccessLogPolicyStatements({
            bucketArn: { 'Fn::GetAtt': [albLogsBucketId, 'Arn'] },
            region,
            prefix,
          }),
          albLogsPolicyId,
        )
        bucketRef = { Ref: albLogsBucketId }
        dependsOnPolicyId = albLogsPolicyId
      }

      for (const [, alb] of albs) {
        addAlbAttribute(alb, 'access_logs.s3.enabled', 'true')
        addAlbAttribute(alb, 'access_logs.s3.bucket', bucketRef)
        if (prefix) {
          addAlbAttribute(alb, 'access_logs.s3.prefix', prefix)
        }
        if (dependsOnPolicyId) {
          addAlbDependsOn(alb, dependsOnPolicyId)
        }
      }
    }

    // 3. Regional WAFv2 Web ACL attached directly to the ALB
    const lbWaf = lbConfig?.waf
    let resolvedWaf: WafConfig | undefined
    if (lbWaf === false || (typeof lbWaf === 'object' && lbWaf !== null && lbWaf.enabled === false)) {
      resolvedWaf = undefined
    } else if (lbWaf === true) {
      resolvedWaf = {}
    } else if (typeof lbWaf === 'object' && lbWaf !== null) {
      resolvedWaf = lbWaf
    } else if (securityWaf?.enabled === true) {
      resolvedWaf = securityWaf
    }

    if (resolvedWaf) {
      const [primaryAlbId] = albs[0]!
      const built = buildAlbWafResources({
        slug,
        environment: env,
        albLogicalId: primaryAlbId,
        config: resolvedWaf,
      })
      for (const [logicalId, resource] of Object.entries(built.resources)) {
        this.builder.addResource(logicalId, resource)
      }
      for (const [outputId, output] of Object.entries(built.outputs)) {
        this.builder.addOutput(outputId, output as any)
      }
      for (let i = 1; i < albs.length; i++) {
        const [extraAlbId] = albs[i]!
        this.builder.addResource(`${built.logicalIds.webAcl}Association${i + 1}`, {
          Type: 'AWS::WAFv2::WebACLAssociation',
          Properties: {
            ResourceArn: { Ref: extraAlbId },
            WebACLArn: { 'Fn::GetAtt': [built.logicalIds.webAcl, 'Arn'] },
          },
          DependsOn: [built.logicalIds.webAcl, extraAlbId],
        } as any)
      }
    }
  }

  /**
   * Apply global tags to all resources
   */
  private applyGlobalTags(tags: Record<string, string>): void {
    // This would iterate through all resources in the builder and add tags
    // Implementation depends on TemplateBuilder structure
  }

  /**
   * Generate VPC/Network infrastructure required by ECS/Fargate
   */
  private generateNetworkInfrastructure(slug: string, env: typeof this.environment): void {
    // Idempotent — skip if VPC already generated
    if (this.builder.hasResource('VPC')) return

    const networkConfig = this.mergedConfig.infrastructure?.network
    const cidr = networkConfig?.cidr || '10.0.0.0/16'

    // VPC
    const { vpc, logicalId: vpcId } = Network.createVpc({
      slug,
      environment: env,
      cidr,
      enableDnsHostnames: true,
      enableDnsSupport: true,
    })
    this.builder.addResource('VPC', vpc)

    // Internet Gateway
    const igwId = `${slug}${env}IGW`.replace(/[^a-zA-Z0-9]/g, '')
    this.builder.addResource(igwId, {
      Type: 'AWS::EC2::InternetGateway',
      Properties: {
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}-igw` },
          { Key: 'Environment', Value: env },
        ],
      },
    } as any)

    // Attach IGW to VPC
    const attachId = `${slug}${env}IGWAttach`.replace(/[^a-zA-Z0-9]/g, '')
    this.builder.addResource(attachId, {
      Type: 'AWS::EC2::VPCGatewayAttachment',
      Properties: {
        VpcId: { Ref: 'VPC' },
        InternetGatewayId: { Ref: igwId },
      },
    } as any)

    // Public Route Table
    const routeTableId = `${slug}${env}PublicRT`.replace(/[^a-zA-Z0-9]/g, '')
    this.builder.addResource(routeTableId, {
      Type: 'AWS::EC2::RouteTable',
      Properties: {
        VpcId: { Ref: 'VPC' },
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}-public-rt` },
          { Key: 'Environment', Value: env },
        ],
      },
    } as any)

    // Default route to IGW
    this.builder.addResource(`${slug}${env}PublicRoute`.replace(/[^a-zA-Z0-9]/g, ''), {
      Type: 'AWS::EC2::Route',
      Properties: {
        RouteTableId: { Ref: routeTableId },
        DestinationCidrBlock: '0.0.0.0/0',
        GatewayId: { Ref: igwId },
      },
      DependsOn: attachId,
    } as any)

    // Public Subnets (2 AZs for ALB requirement)
    const region = this.mergedConfig.environments[env]?.region || this.mergedConfig.project.region || 'us-east-1'
    const azSuffixes = ['a', 'b']

    for (let i = 0; i < 2; i++) {
      const subnetLogicalId = `PublicSubnet${i + 1}`
      this.builder.addResource(subnetLogicalId, {
        Type: 'AWS::EC2::Subnet',
        Properties: {
          VpcId: { Ref: 'VPC' },
          CidrBlock: `10.0.${i}.0/24`,
          AvailabilityZone: `${region}${azSuffixes[i]}`,
          MapPublicIpOnLaunch: true,
          Tags: [
            { Key: 'Name', Value: `${slug}-${env}-public-${azSuffixes[i]}` },
            { Key: 'Environment', Value: env },
          ],
        },
      } as any)

      // Associate subnet with route table
      this.builder.addResource(`${subnetLogicalId}RTAssoc`, {
        Type: 'AWS::EC2::SubnetRouteTableAssociation',
        Properties: {
          SubnetId: { Ref: subnetLogicalId },
          RouteTableId: { Ref: routeTableId },
        },
      } as any)
    }

    if (this.usesPrivateAppSubnets()) {
      const natMode = networkConfig?.natGateway ?? 'single'
      this.ensurePrivateSubnets(slug, env, natMode, attachId)
    }
  }

  /** Whether app-tier workloads (ECS, realtime, cache, EFS) should run in private subnets. */
  private usesPrivateAppSubnets(): boolean {
    return this.mergedConfig.infrastructure?.network?.privateSubnets === true
  }

  /** Subnets for app-tier workloads (private when `network.privateSubnets` is enabled, else public). */
  private appTierSubnets(): Array<{ Ref: string }> {
    return this.usesPrivateAppSubnets()
      ? [{ Ref: 'PrivateSubnet1' }, { Ref: 'PrivateSubnet2' }]
      : [{ Ref: 'PublicSubnet1' }, { Ref: 'PublicSubnet2' }]
  }

  /**
   * Ensure two private subnets (`PrivateSubnet1`, `PrivateSubnet2`) exist in
   * two availability zones, optionally routed to the internet through a single
   * or per-AZ NAT Gateway for outbound app-tier traffic (ECR, AWS APIs, etc.).
   * Idempotent: shared cleanly between app-tier workloads and RDS databases.
   */
  private ensurePrivateSubnets(
    slug: string,
    env: typeof this.environment,
    natMode: boolean | 'single' | 'perAz',
    igwAttachId?: string,
  ): void {
    if (this.builder.hasResource('PrivateSubnet1')) return

    const region = this.mergedConfig.environments[env]?.region || this.mergedConfig.project.region || 'us-east-1'
    const azSuffixes = ['a', 'b']
    const resolvedAttachId = igwAttachId || `${slug}${env}IGWAttach`.replace(/[^a-zA-Z0-9]/g, '')

    for (let i = 0; i < 2; i++) {
      const subnetLogicalId = `PrivateSubnet${i + 1}`
      this.builder.addResource(subnetLogicalId, {
        Type: 'AWS::EC2::Subnet',
        Properties: {
          VpcId: { Ref: 'VPC' },
          // The public subnets hold 10.0.0.0/24 and 10.0.1.0/24.
          CidrBlock: `10.0.${10 + i}.0/24`,
          AvailabilityZone: `${region}${azSuffixes[i]}`,
          MapPublicIpOnLaunch: false,
          Tags: [
            { Key: 'Name', Value: `${slug}-${env}-private-${azSuffixes[i]}` },
            { Key: 'Environment', Value: env },
          ],
        },
      } as any)
    }

    if (natMode === 'perAz') {
      for (let i = 0; i < 2; i++) {
        const idx = i + 1
        const eipId = `${slug}${env}NatEIP${idx}`.replace(/[^a-zA-Z0-9]/g, '')
        const natId = `${slug}${env}NatGateway${idx}`.replace(/[^a-zA-Z0-9]/g, '')
        const rtId = `${slug}${env}PrivateRT${idx}`.replace(/[^a-zA-Z0-9]/g, '')
        const routeId = `${slug}${env}PrivateRoute${idx}`.replace(/[^a-zA-Z0-9]/g, '')

        this.builder.addResource(eipId, {
          Type: 'AWS::EC2::EIP',
          DependsOn: resolvedAttachId,
          Properties: {
            Domain: 'vpc',
            Tags: [
              { Key: 'Name', Value: `${slug}-${env}-nat-eip-${azSuffixes[i]}` },
              { Key: 'Environment', Value: env },
            ],
          },
        } as any)

        this.builder.addResource(natId, {
          Type: 'AWS::EC2::NatGateway',
          DependsOn: resolvedAttachId,
          Properties: {
            AllocationId: { 'Fn::GetAtt': [eipId, 'AllocationId'] },
            SubnetId: { Ref: `PublicSubnet${idx}` },
            Tags: [
              { Key: 'Name', Value: `${slug}-${env}-nat-${azSuffixes[i]}` },
              { Key: 'Environment', Value: env },
            ],
          },
        } as any)

        this.builder.addResource(rtId, {
          Type: 'AWS::EC2::RouteTable',
          Properties: {
            VpcId: { Ref: 'VPC' },
            Tags: [
              { Key: 'Name', Value: `${slug}-${env}-private-rt-${azSuffixes[i]}` },
              { Key: 'Environment', Value: env },
            ],
          },
        } as any)

        this.builder.addResource(routeId, {
          Type: 'AWS::EC2::Route',
          Properties: {
            RouteTableId: { Ref: rtId },
            DestinationCidrBlock: '0.0.0.0/0',
            NatGatewayId: { Ref: natId },
          },
        } as any)

        this.builder.addResource(`PrivateSubnet${idx}RTAssoc`, {
          Type: 'AWS::EC2::SubnetRouteTableAssociation',
          Properties: {
            SubnetId: { Ref: `PrivateSubnet${idx}` },
            RouteTableId: { Ref: rtId },
          },
        } as any)
      }
      return
    }

    const routeTableId = `${slug}${env}PrivateRT`.replace(/[^a-zA-Z0-9]/g, '')
    this.builder.addResource(routeTableId, {
      Type: 'AWS::EC2::RouteTable',
      Properties: {
        VpcId: { Ref: 'VPC' },
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}-private-rt` },
          { Key: 'Environment', Value: env },
        ],
      },
    } as any)

    if (natMode === true || natMode === 'single') {
      const eipId = `${slug}${env}NatEIP`.replace(/[^a-zA-Z0-9]/g, '')
      const natId = `${slug}${env}NatGateway`.replace(/[^a-zA-Z0-9]/g, '')
      const routeId = `${slug}${env}PrivateRoute`.replace(/[^a-zA-Z0-9]/g, '')

      this.builder.addResource(eipId, {
        Type: 'AWS::EC2::EIP',
        DependsOn: resolvedAttachId,
        Properties: {
          Domain: 'vpc',
          Tags: [
            { Key: 'Name', Value: `${slug}-${env}-nat-eip` },
            { Key: 'Environment', Value: env },
          ],
        },
      } as any)

      this.builder.addResource(natId, {
        Type: 'AWS::EC2::NatGateway',
        DependsOn: resolvedAttachId,
        Properties: {
          AllocationId: { 'Fn::GetAtt': [eipId, 'AllocationId'] },
          SubnetId: { Ref: 'PublicSubnet1' },
          Tags: [
            { Key: 'Name', Value: `${slug}-${env}-nat` },
            { Key: 'Environment', Value: env },
          ],
        },
      } as any)

      this.builder.addResource(routeId, {
        Type: 'AWS::EC2::Route',
        Properties: {
          RouteTableId: { Ref: routeTableId },
          DestinationCidrBlock: '0.0.0.0/0',
          NatGatewayId: { Ref: natId },
        },
      } as any)
    }

    for (let i = 0; i < 2; i++) {
      const subnetLogicalId = `PrivateSubnet${i + 1}`
      this.builder.addResource(`${subnetLogicalId}RTAssoc`, {
        Type: 'AWS::EC2::SubnetRouteTableAssociation',
        Properties: {
          SubnetId: { Ref: subnetLogicalId },
          RouteTableId: { Ref: routeTableId },
        },
      } as any)
    }
  }

  /**
   * Two private subnets in two availability zones for the stack's databases,
   * and the RDS subnet group over them. Reuses `PrivateSubnet1` and
   * `PrivateSubnet2` when already created for private app-tier networking;
   * otherwise creates isolated private subnets with no internet route.
   */
  private generateDatabaseSubnetGroup(slug: string, env: typeof this.environment): string {
    const groupId = `${slug}${env}DatabaseSubnetGroup`.replace(/[^a-zA-Z0-9]/g, '')
    if (this.builder.hasResource(groupId)) return groupId

    this.ensurePrivateSubnets(slug, env, false)

    this.builder.addResource(groupId, {
      Type: 'AWS::RDS::DBSubnetGroup',
      Properties: {
        DBSubnetGroupDescription: `Private subnets for the ${slug}-${env} databases`,
        SubnetIds: [{ Ref: 'PrivateSubnet1' }, { Ref: 'PrivateSubnet2' }],
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}-db-subnets` },
          { Key: 'Environment', Value: env },
        ],
      },
    } as any)

    return groupId
  }

  /**
   * The security groups of the stack's compute in its VPC: those of its
   * container services, its instances and its functions. A database admits
   * these and nothing else.
   */
  private computeSecurityGroupsInVpc(): Array<{ Ref: string }> {
    const resources = this.builder.getResources() as Record<string, any>
    const referenced: unknown[] = []
    for (const resource of Object.values(resources)) {
      if (resource.Type === 'AWS::ECS::Service')
        referenced.push(...(resource.Properties?.NetworkConfiguration?.AwsvpcConfiguration?.SecurityGroups ?? []))
      else if (resource.Type === 'AWS::EC2::Instance')
        referenced.push(...(resource.Properties?.SecurityGroupIds ?? []))
      else if (resource.Type === 'AWS::Lambda::Function')
        referenced.push(...(resource.Properties?.VpcConfig?.SecurityGroupIds ?? []))
    }

    const groups: Array<{ Ref: string }> = []
    for (const reference of referenced) {
      const id = (reference as { Ref?: unknown } | null)?.Ref
      if (typeof id !== 'string' || groups.some(group => group.Ref === id)) continue
      const group = resources[id]
      if (group?.Type === 'AWS::EC2::SecurityGroup' && group.Properties?.VpcId?.Ref === 'VPC') groups.push({ Ref: id })
    }
    return groups
  }

  /**
   * A Postgres or MySQL instance (stacksjs/stacks#3623).
   *
   * The master password is generated by Secrets Manager and the instance
   * reads it through a dynamic reference, so no password is ever written into
   * the template. The generator used to write the configured one, or a
   * literal default. The instance sits in private subnets, admits only the
   * stack's own compute on its port, keeps at least a week of backups and
   * encrypts its storage: what the CIS AWS Foundations benchmark checks of a
   * live RDS instance.
   */
  private generateRelationalDatabase(slug: string, env: typeof this.environment, name: string, dbConfig: DatabaseItemConfig): RelationalDatabase {
    const engine = dbConfig.engine === 'mysql' ? 'mysql' : 'postgres'
    const setting = `infrastructure.databases.${name}`
    const outputPrefix = `${name.replace(/[^a-zA-Z0-9]/g, '')}Database`

    if ((dbConfig as { password?: unknown }).password !== undefined) {
      throw new Error(
        `${setting}.password: a database password is not written into the template. `
        + `The master password is generated in AWS Secrets Manager, and the stack output ${outputPrefix}SecretArn names the secret. Remove the setting.`,
      )
    }

    const retention = dbConfig.backupRetentionDays ?? 7
    if (!Number.isInteger(retention) || retention < 7 || retention > 35) {
      throw new Error(`${setting}.backupRetentionDays must be a whole number of days from 7 to 35, got ${retention}. RDS keeps at most 35, and fewer than 7 fails the benchmark's backup check.`)
    }

    this.generateNetworkInfrastructure(slug, env)
    const subnetGroupId = this.generateDatabaseSubnetGroup(slug, env)

    const id = `${slug}${env}${name}Database`.replace(/[^a-zA-Z0-9]/g, '')
    const secretId = `${id}Secret`
    const securityGroupId = `${id}SecurityGroup`
    const port = engine === 'postgres' ? 5432 : 3306
    // RDS refuses `admin` as the Postgres master user: the word is reserved there.
    const username = dbConfig.username || (engine === 'postgres' ? 'postgres' : 'admin')
    // A database name is letters, digits and underscores, starting with a letter.
    const key = name.replace(/[^a-zA-Z0-9_]/g, '')
    const databaseName = dbConfig.databaseName || (/^[a-z]/i.test(key) ? key : `db${key}`)
    const tags = (suffix: string): Array<{ Key: string, Value: string }> => [
      { Key: 'Name', Value: `${slug}-${env}-${name}${suffix}` },
      { Key: 'Environment', Value: env },
    ]

    this.builder.addResource(secretId, {
      Type: 'AWS::SecretsManager::Secret',
      // A snapshot restores with the password it was taken under, so the
      // secret outlives the instance.
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
      Properties: {
        Description: `Master user and password of the ${name} database of ${slug}-${env}`,
        GenerateSecretString: {
          SecretStringTemplate: JSON.stringify({ username }),
          GenerateStringKey: 'password',
          PasswordLength: 32,
          // Letters and digits only, so it can sit unquoted in a URL or an env file.
          ExcludePunctuation: true,
        },
        Tags: tags('-db-credentials'),
      },
    } as any)

    this.builder.addResource(securityGroupId, {
      Type: 'AWS::EC2::SecurityGroup',
      Properties: {
        // An EC2 description takes no apostrophes.
        GroupDescription: `The ${name} database of ${slug}-${env}, reachable from the stack compute only`,
        VpcId: { Ref: 'VPC' },
        SecurityGroupIngress: this.computeSecurityGroupsInVpc().map(source => ({
          IpProtocol: 'tcp',
          FromPort: port,
          ToPort: port,
          SourceSecurityGroupId: source,
          Description: `${engine} from the stack compute`,
        })),
        Tags: tags('-db-sg'),
      },
    } as any)

    this.builder.addResource(id, {
      Type: 'AWS::RDS::DBInstance',
      DeletionPolicy: 'Snapshot',
      UpdateReplacePolicy: 'Snapshot',
      Properties: {
        DBInstanceIdentifier: `${slug}-${env}-${name}`,
        Engine: engine,
        EngineVersion: dbConfig.version || (engine === 'postgres' ? '16' : '8.4'),
        DBInstanceClass: dbConfig.instanceClass || 'db.t3.micro',
        AllocatedStorage: String(dbConfig.allocatedStorage ?? dbConfig.storage ?? 20),
        ...(dbConfig.maxAllocatedStorage ? { MaxAllocatedStorage: dbConfig.maxAllocatedStorage } : {}),
        StorageType: 'gp3',
        StorageEncrypted: true,
        ...(dbConfig.kmsKeyId ? { KmsKeyId: dbConfig.kmsKeyId } : {}),
        DBName: databaseName,
        MasterUsername: username,
        MasterUserPassword: { 'Fn::Sub': `{{resolve:secretsmanager:\${${secretId}}:SecretString:password}}` },
        DBSubnetGroupName: { Ref: subnetGroupId },
        VPCSecurityGroups: [{ Ref: securityGroupId }],
        PubliclyAccessible: false,
        MultiAZ: dbConfig.multiAZ === true,
        BackupRetentionPeriod: retention,
        ...(dbConfig.preferredBackupWindow ? { PreferredBackupWindow: dbConfig.preferredBackupWindow } : {}),
        ...(dbConfig.preferredMaintenanceWindow ? { PreferredMaintenanceWindow: dbConfig.preferredMaintenanceWindow } : {}),
        AutoMinorVersionUpgrade: true,
        CopyTagsToSnapshot: true,
        DeletionProtection: dbConfig.deletionProtection !== false,
        EnableCloudwatchLogsExports: engine === 'postgres' ? ['postgresql'] : ['error', 'general', 'slowquery'],
        Tags: tags('-db'),
      },
    } as any)

    // Adds the instance's host, port and database name to the secret.
    this.builder.addResource(`${secretId}Attachment`, {
      Type: 'AWS::SecretsManager::SecretTargetAttachment',
      Properties: {
        SecretId: { Ref: secretId },
        TargetId: { Ref: id },
        TargetType: 'AWS::RDS::DBInstance',
      },
    } as any)

    this.builder.addOutput(`${outputPrefix}Endpoint`, {
      Description: `Host of the ${name} database`,
      Value: { 'Fn::GetAtt': [id, 'Endpoint.Address'] },
    })
    this.builder.addOutput(`${outputPrefix}Port`, {
      Description: `Port of the ${name} database`,
      Value: { 'Fn::GetAtt': [id, 'Endpoint.Port'] },
    })
    this.builder.addOutput(`${outputPrefix}SecretArn`, {
      Description: `Secret holding the master user and password of the ${name} database`,
      Value: { Ref: secretId },
    })

    return {
      secretId,
      environment: [
        { Name: 'DB_CONNECTION', Value: engine },
        { Name: 'DB_HOST', Value: { 'Fn::GetAtt': [id, 'Endpoint.Address'] } },
        { Name: 'DB_PORT', Value: { 'Fn::GetAtt': [id, 'Endpoint.Port'] } },
        { Name: 'DB_DATABASE', Value: databaseName },
        // RDS Postgres refuses a connection without TLS.
        { Name: 'DB_SSL', Value: 'true' },
      ],
      secrets: [
        { Name: 'DB_USERNAME', ValueFrom: { 'Fn::Sub': `\${${secretId}}:username::` } },
        { Name: 'DB_PASSWORD', ValueFrom: { 'Fn::Sub': `\${${secretId}}:password::` } },
      ],
    }
  }

  /**
   * Tells the app's containers where the database is: its endpoint as plain
   * environment, its user and password as secrets ECS reads from Secrets
   * Manager when a task starts, with the task execution role. A variable a
   * container already sets is left alone.
   */
  private connectContainersToDatabase(database: RelationalDatabase): void {
    const resources = this.builder.getResources() as Record<string, any>
    const executionRoles = new Set<string>()

    for (const resource of Object.values(resources)) {
      if (resource.Type !== 'AWS::ECS::TaskDefinition') continue
      for (const container of resource.Properties?.ContainerDefinitions ?? []) {
        const environment: Array<{ Name: string }> = container.Environment ?? []
        const secrets: Array<{ Name: string }> = container.Secrets ?? []
        const taken = new Set([...environment, ...secrets].map(entry => entry.Name))
        container.Environment = [...environment, ...database.environment.filter(entry => !taken.has(entry.Name))]
        container.Secrets = [...secrets, ...database.secrets.filter(entry => !taken.has(entry.Name))]
      }
      const roleId = resource.Properties?.ExecutionRoleArn?.['Fn::GetAtt']?.[0]
      if (typeof roleId === 'string') executionRoles.add(roleId)
    }

    for (const roleId of executionRoles) {
      const role = resources[roleId]
      if (role?.Type !== 'AWS::IAM::Role') continue
      role.Properties.Policies = [
        ...(role.Properties.Policies ?? []),
        {
          PolicyName: 'DatabaseSecretRead',
          PolicyDocument: {
            Version: '2012-10-17',
            Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: { Ref: database.secretId } }],
          },
        },
      ]
    }
  }

  /**
   * Generate ECS/Fargate container infrastructure
   * Creates ECS Cluster, Task Definition, Service, ALB, Security Groups, IAM roles, etc.
   */
  private generateContainerInfrastructure(slug: string, env: typeof this.environment): void {
    const containers = this.mergedConfig.infrastructure?.containers
    if (!containers) return

    const lbConfig = this.mergedConfig.infrastructure?.loadBalancer
    const sslConfig = this.mergedConfig.infrastructure?.ssl
    const dnsConfig = this.mergedConfig.infrastructure?.dns

    // ========================================
    // ACM Certificate (if SSL is configured)
    // ========================================
    let certificateLogicalId: string | undefined
    if (sslConfig?.enabled && sslConfig.domains?.length) {
      if (sslConfig.certificateArn) {
        // Use existing certificate ARN - no resource needed
      } else {
        const domain = sslConfig.domains[0]
        const subdomains = sslConfig.domains.slice(1).map((d: string) => {
          // If it's already a full domain (e.g. www.example.com), extract subdomain
          if (d.includes('.') && d.endsWith(domain)) {
            return d.replace(`.${domain}`, '')
          }
          return d
        })

        const { certificate, logicalId } = Security.createCertificate({
          domain,
          subdomains,
          slug,
          environment: env,
          validationMethod: 'DNS',
          hostedZoneId: dnsConfig?.hostedZoneId,
        })

        certificateLogicalId = logicalId
        this.builder.addResource(logicalId, certificate)
      }
    }

    // ========================================
    // ECS Cluster
    // ========================================
    const clusterLogicalId = 'ECSCluster'
    this.builder.addResource(clusterLogicalId, {
      Type: 'AWS::ECS::Cluster',
      Properties: {
        ClusterName: `${slug}-${env}`,
        ClusterSettings: [{ Name: 'containerInsights', Value: 'enabled' }],
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}` },
          { Key: 'Environment', Value: env },
        ],
      },
    } as any)

    // ========================================
    // ALB Security Group
    // ========================================
    const albSgId = `${slug}${env}ALBSecurityGroup`.replace(/[^a-zA-Z0-9]/g, '')
    this.builder.addResource(albSgId, {
      Type: 'AWS::EC2::SecurityGroup',
      Properties: {
        GroupDescription: `ALB security group for ${slug}-${env}`,
        VpcId: { Ref: 'VPC' },
        SecurityGroupIngress: [
          { IpProtocol: 'tcp', FromPort: 80, ToPort: 80, CidrIp: '0.0.0.0/0', Description: 'HTTP' },
          { IpProtocol: 'tcp', FromPort: 443, ToPort: 443, CidrIp: '0.0.0.0/0', Description: 'HTTPS' },
        ],
        SecurityGroupEgress: [{ IpProtocol: '-1', CidrIp: '0.0.0.0/0', Description: 'Allow all outbound' }],
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}-alb-sg` },
          { Key: 'Environment', Value: env },
        ],
      },
    } as any)

    // ========================================
    // ECS Task Security Group
    // ========================================
    const ecsSgId = `${slug}${env}ECSSecurityGroup`.replace(/[^a-zA-Z0-9]/g, '')

    // Iterate over containers to build container-specific resources
    for (const [name, containerConfig] of Object.entries(containers)) {
      const port = (containerConfig as any).port || 3000

      this.builder.addResource(ecsSgId, {
        Type: 'AWS::EC2::SecurityGroup',
        Properties: {
          GroupDescription: `ECS tasks security group for ${slug}-${env}`,
          VpcId: { Ref: 'VPC' },
          SecurityGroupIngress: [
            {
              IpProtocol: 'tcp',
              FromPort: port,
              ToPort: port,
              SourceSecurityGroupId: { Ref: albSgId },
              Description: 'Allow traffic from ALB',
            },
          ],
          SecurityGroupEgress: [{ IpProtocol: '-1', CidrIp: '0.0.0.0/0', Description: 'Allow all outbound' }],
          Tags: [
            { Key: 'Name', Value: `${slug}-${env}-ecs-sg` },
            { Key: 'Environment', Value: env },
          ],
        },
      } as any)

      // ========================================
      // ECS Task Execution Role
      // ========================================
      const execRoleId = `${slug}${env}TaskExecRole`.replace(/[^a-zA-Z0-9]/g, '')
      this.builder.addResource(execRoleId, {
        Type: 'AWS::IAM::Role',
        Properties: {
          RoleName: `${slug}-${env}-ecs-exec-role`,
          AssumeRolePolicyDocument: {
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Principal: { Service: 'ecs-tasks.amazonaws.com' },
                Action: 'sts:AssumeRole',
              },
            ],
          },
          ManagedPolicyArns: ['arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy'],
          Policies: [
            {
              PolicyName: 'ECRPullPolicy',
              PolicyDocument: {
                Version: '2012-10-17',
                Statement: [
                  {
                    Effect: 'Allow',
                    Action: [
                      'ecr:GetAuthorizationToken',
                      'ecr:BatchCheckLayerAvailability',
                      'ecr:GetDownloadUrlForLayer',
                      'ecr:BatchGetImage',
                      'logs:CreateLogStream',
                      'logs:PutLogEvents',
                    ],
                    Resource: '*',
                  },
                ],
              },
            },
          ],
        },
      } as any)

      // ========================================
      // ECS Task Role
      // ========================================
      // What the app in the container may reach: its own log group, and the
      // buckets, mail domain and parameters that are the app's own. The role
      // used to allow S3 reads and writes, and log writes, on every resource
      // in the account (stacksjs/stacks#3624).
      const logGroupId = `${slug}${env}${name}LogGroup`.replace(/[^a-zA-Z0-9]/g, '')
      const taskStatements: IAMPolicyStatement[] = [
        {
          Sid: 'AppLogs',
          Effect: 'Allow',
          Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
          // A log group's Arn attribute ends in `:*`, which is its streams.
          Resource: { 'Fn::GetAtt': [logGroupId, 'Arn'] },
        },
        ...serverPermissionStatements(this.appPermissions(slug, env, containerConfig.permissions, `infrastructure.containers.${name}.permissions`)),
      ]
      const taskRoleId = `${slug}${env}TaskRole`.replace(/[^a-zA-Z0-9]/g, '')
      this.builder.addResource(taskRoleId, {
        Type: 'AWS::IAM::Role',
        Properties: {
          RoleName: `${slug}-${env}-ecs-task-role`,
          AssumeRolePolicyDocument: {
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Principal: { Service: 'ecs-tasks.amazonaws.com' },
                Action: 'sts:AssumeRole',
              },
            ],
          },
          Policies: [
            {
              PolicyName: 'TaskPolicy',
              PolicyDocument: { Version: '2012-10-17', Statement: taskStatements },
            },
          ],
        },
      } as any)

      // ========================================
      // CloudWatch Log Group
      // ========================================
      const logGroupName = `/ecs/${slug}-${env}-${name}`
      this.builder.addResource(logGroupId, {
        Type: 'AWS::Logs::LogGroup',
        Properties: {
          LogGroupName: logGroupName,
          RetentionInDays: 30,
        },
      } as any)

      // ========================================
      // ECS Task Definition
      // ========================================
      const taskDefId = `${slug}${env}${name}TaskDef`.replace(/[^a-zA-Z0-9]/g, '')
      const cpu = String((containerConfig as any).cpu || 512)
      const memory = String((containerConfig as any).memory || 1024)

      this.builder.addResource(taskDefId, {
        Type: 'AWS::ECS::TaskDefinition',
        Properties: {
          Family: `${slug}-${env}-${name}`,
          NetworkMode: 'awsvpc',
          RequiresCompatibilities: ['FARGATE'],
          Cpu: cpu,
          Memory: memory,
          ExecutionRoleArn: { 'Fn::GetAtt': [execRoleId, 'Arn'] },
          TaskRoleArn: { 'Fn::GetAtt': [taskRoleId, 'Arn'] },
          ContainerDefinitions: [
            {
              Name: name,
              Image: containerConfig.image || {
                'Fn::Sub': `\${AWS::AccountId}.dkr.ecr.\${AWS::Region}.amazonaws.com/${slug}:latest`,
              },
              Essential: true,
              PortMappings: [
                {
                  ContainerPort: port,
                  Protocol: 'tcp',
                },
              ],
              LogConfiguration: {
                LogDriver: 'awslogs',
                Options: {
                  'awslogs-group': logGroupName,
                  'awslogs-region': { Ref: 'AWS::Region' },
                  'awslogs-stream-prefix': name,
                },
              },
              HealthCheck: {
                Command: [
                  'CMD-SHELL',
                  `curl -f http://localhost:${port}${(containerConfig as any).healthCheck || '/health'} || exit 1`,
                ],
                Interval: 30,
                Timeout: 5,
                Retries: 3,
                StartPeriod: 60,
              },
            },
          ],
          Tags: [
            { Key: 'Name', Value: `${slug}-${env}-${name}` },
            { Key: 'Environment', Value: env },
          ],
        },
        DependsOn: [execRoleId, taskRoleId, logGroupId],
      } as any)

      // ========================================
      // Application Load Balancer
      // ========================================
      const albId = `${slug}${env}ALB`.replace(/[^a-zA-Z0-9]/g, '')
      if (lbConfig?.enabled !== false) {
        this.builder.addResource(albId, {
          Type: 'AWS::ElasticLoadBalancingV2::LoadBalancer',
          Properties: {
            Name: `${slug}-${env}-alb`,
            Scheme: 'internet-facing',
            Type: 'application',
            Subnets: [{ Ref: 'PublicSubnet1' }, { Ref: 'PublicSubnet2' }],
            SecurityGroups: [{ Ref: albSgId }],
            Tags: [
              { Key: 'Name', Value: `${slug}-${env}-alb` },
              { Key: 'Environment', Value: env },
            ],
          },
        } as any)

        // Target Group
        const tgId = `${slug}${env}TargetGroup`.replace(/[^a-zA-Z0-9]/g, '')
        const healthCheckPath = lbConfig?.healthCheck?.path || (containerConfig as any).healthCheck || '/health'
        this.builder.addResource(tgId, {
          Type: 'AWS::ElasticLoadBalancingV2::TargetGroup',
          Properties: {
            Name: `${slug}-${env}-tg`,
            Port: port,
            Protocol: 'HTTP',
            VpcId: { Ref: 'VPC' },
            TargetType: 'ip',
            HealthCheckPath: healthCheckPath,
            HealthCheckIntervalSeconds: lbConfig?.healthCheck?.interval || 30,
            HealthyThresholdCount: lbConfig?.healthCheck?.healthyThreshold || 2,
            UnhealthyThresholdCount: lbConfig?.healthCheck?.unhealthyThreshold || 5,
            HealthCheckTimeoutSeconds: 10,
            Tags: [
              { Key: 'Name', Value: `${slug}-${env}-tg` },
              { Key: 'Environment', Value: env },
            ],
          },
        } as any)

        // HTTP Listener (redirect to HTTPS if SSL, otherwise forward)
        const httpListenerId = `${slug}${env}HTTPListener`.replace(/[^a-zA-Z0-9]/g, '')
        if (sslConfig?.enabled && sslConfig?.redirectHttp) {
          this.builder.addResource(httpListenerId, {
            Type: 'AWS::ElasticLoadBalancingV2::Listener',
            Properties: {
              LoadBalancerArn: { Ref: albId },
              Port: 80,
              Protocol: 'HTTP',
              DefaultActions: [
                {
                  Type: 'redirect',
                  RedirectConfig: {
                    Protocol: 'HTTPS',
                    Port: '443',
                    StatusCode: 'HTTP_301',
                  },
                },
              ],
            },
          } as any)
        } else {
          this.builder.addResource(httpListenerId, {
            Type: 'AWS::ElasticLoadBalancingV2::Listener',
            Properties: {
              LoadBalancerArn: { Ref: albId },
              Port: 80,
              Protocol: 'HTTP',
              DefaultActions: [
                {
                  Type: 'forward',
                  TargetGroupArn: { Ref: tgId },
                },
              ],
            },
          } as any)
        }

        // HTTPS Listener (if SSL is configured)
        if (sslConfig?.enabled) {
          const certArn = sslConfig.certificateArn || (certificateLogicalId ? { Ref: certificateLogicalId } : undefined)

          if (certArn) {
            const httpsListenerId = `${slug}${env}HTTPSListener`.replace(/[^a-zA-Z0-9]/g, '')
            this.builder.addResource(httpsListenerId, {
              Type: 'AWS::ElasticLoadBalancingV2::Listener',
              Properties: {
                LoadBalancerArn: { Ref: albId },
                Port: 443,
                Protocol: 'HTTPS',
                Certificates: [{ CertificateArn: certArn }],
                DefaultActions: [
                  {
                    Type: 'forward',
                    TargetGroupArn: { Ref: tgId },
                  },
                ],
                SslPolicy: 'ELBSecurityPolicy-TLS13-1-2-2021-06',
              },
            } as any)
          }
        }

        // ========================================
        // ECS Service (with load balancer)
        // ========================================
        const serviceId = `${slug}${env}${name}Service`.replace(/[^a-zA-Z0-9]/g, '')
        const desiredCount = (containerConfig as any).desiredCount || 1

        this.builder.addResource(serviceId, {
          Type: 'AWS::ECS::Service',
          Properties: {
            ServiceName: `${slug}-${env}-${name}`,
            Cluster: { Ref: clusterLogicalId },
            TaskDefinition: { Ref: taskDefId },
            DesiredCount: desiredCount,
            LaunchType: 'FARGATE',
            NetworkConfiguration: {
              AwsvpcConfiguration: {
                AssignPublicIp: this.usesPrivateAppSubnets() ? 'DISABLED' : 'ENABLED',
                SecurityGroups: [{ Ref: ecsSgId }],
                Subnets: this.appTierSubnets(),
              },
            },
            LoadBalancers: [
              {
                ContainerName: name,
                ContainerPort: port,
                TargetGroupArn: { Ref: tgId },
              },
            ],
            HealthCheckGracePeriodSeconds: 120,
            Tags: [
              { Key: 'Name', Value: `${slug}-${env}-${name}` },
              { Key: 'Environment', Value: env },
            ],
          },
          DependsOn: [taskDefId, httpListenerId, tgId],
        } as any)

        // ========================================
        // Auto Scaling
        // ========================================
        const autoScaling = (containerConfig as any).autoScaling
        if (autoScaling) {
          const scalableTargetId = `${slug}${env}${name}ScalableTarget`.replace(/[^a-zA-Z0-9]/g, '')
          this.builder.addResource(scalableTargetId, {
            Type: 'AWS::ApplicationAutoScaling::ScalableTarget',
            Properties: {
              MaxCapacity: autoScaling.max || 10,
              MinCapacity: autoScaling.min || 1,
              ResourceId: { 'Fn::Sub': `service/\${${clusterLogicalId}}/${slug}-${env}-${name}` },
              ScalableDimension: 'ecs:service:DesiredCount',
              ServiceNamespace: 'ecs',
              RoleARN: {
                'Fn::Sub':
                  'arn:aws:iam::${AWS::AccountId}:role/aws-service-role/ecs.application-autoscaling.amazonaws.com/AWSServiceRoleForApplicationAutoScaling_ECSService',
              },
            },
            DependsOn: serviceId,
          } as any)

          if (autoScaling.targetCpuUtilization) {
            this.builder.addResource(`${slug}${env}${name}CPUScaling`.replace(/[^a-zA-Z0-9]/g, ''), {
              Type: 'AWS::ApplicationAutoScaling::ScalingPolicy',
              Properties: {
                PolicyName: `${slug}-${env}-${name}-cpu-scaling`,
                PolicyType: 'TargetTrackingScaling',
                ScalingTargetId: { Ref: scalableTargetId },
                TargetTrackingScalingPolicyConfiguration: {
                  PredefinedMetricSpecification: {
                    PredefinedMetricType: 'ECSServiceAverageCPUUtilization',
                  },
                  TargetValue: autoScaling.targetCpuUtilization,
                  ScaleInCooldown: 300,
                  ScaleOutCooldown: 60,
                },
              },
            } as any)
          }

          if (autoScaling.targetMemoryUtilization) {
            this.builder.addResource(`${slug}${env}${name}MemoryScaling`.replace(/[^a-zA-Z0-9]/g, ''), {
              Type: 'AWS::ApplicationAutoScaling::ScalingPolicy',
              Properties: {
                PolicyName: `${slug}-${env}-${name}-memory-scaling`,
                PolicyType: 'TargetTrackingScaling',
                ScalingTargetId: { Ref: scalableTargetId },
                TargetTrackingScalingPolicyConfiguration: {
                  PredefinedMetricSpecification: {
                    PredefinedMetricType: 'ECSServiceAverageMemoryUtilization',
                  },
                  TargetValue: autoScaling.targetMemoryUtilization,
                  ScaleInCooldown: 300,
                  ScaleOutCooldown: 60,
                },
              },
            } as any)
          }
        }

        // ========================================
        // Route53 DNS Record for API
        // ========================================
        if (dnsConfig?.domain && dnsConfig?.hostedZoneId) {
          this.builder.addResource(`${slug}${env}ApiDnsRecord`.replace(/[^a-zA-Z0-9]/g, ''), {
            Type: 'AWS::Route53::RecordSet',
            Properties: {
              HostedZoneId: dnsConfig.hostedZoneId,
              Name: `api.${dnsConfig.domain}`,
              Type: 'A',
              AliasTarget: {
                DNSName: { 'Fn::GetAtt': [albId, 'DNSName'] },
                HostedZoneId: { 'Fn::GetAtt': [albId, 'CanonicalHostedZoneID'] },
              },
            },
          } as any)
        }

        // ========================================
        // Outputs
        // ========================================
        this.builder.addOutput('ECSClusterArn', {
          Description: 'ECS Cluster ARN',
          Value: { 'Fn::GetAtt': [clusterLogicalId, 'Arn'] },
          Export: { Name: { 'Fn::Sub': '${AWS::StackName}-ecs-cluster-arn' } as any },
        })

        this.builder.addOutput('ECSServiceName', {
          Description: 'ECS Service Name',
          Value: `${slug}-${env}-${name}`,
          Export: { Name: { 'Fn::Sub': '${AWS::StackName}-ecs-service-name' } as any },
        })

        this.builder.addOutput('LoadBalancerDNS', {
          Description: 'Application Load Balancer DNS Name',
          Value: { 'Fn::GetAtt': [albId, 'DNSName'] },
          Export: { Name: { 'Fn::Sub': '${AWS::StackName}-alb-dns' } as any },
        })
      } else {
        // No load balancer - create service without ALB attachment
        const serviceId = `${slug}${env}${name}Service`.replace(/[^a-zA-Z0-9]/g, '')
        this.builder.addResource(serviceId, {
          Type: 'AWS::ECS::Service',
          Properties: {
            ServiceName: `${slug}-${env}-${name}`,
            Cluster: { Ref: clusterLogicalId },
            TaskDefinition: { Ref: taskDefId },
            DesiredCount: (containerConfig as any).desiredCount || 1,
            LaunchType: 'FARGATE',
            NetworkConfiguration: {
              AwsvpcConfiguration: {
                AssignPublicIp: this.usesPrivateAppSubnets() ? 'DISABLED' : 'ENABLED',
                SecurityGroups: [{ Ref: ecsSgId }],
                Subnets: this.appTierSubnets(),
              },
            },
            Tags: [
              { Key: 'Name', Value: `${slug}-${env}-${name}` },
              { Key: 'Environment', Value: env },
            ],
          },
          DependsOn: [taskDefId],
        } as any)
      }

      // Only process the first container for now (primary API container)
      break
    }

    // S3 Bucket Outputs are generated in generateSharedInfrastructure()
  }

  /**
   * Generate serverless infrastructure (Lambda, ECS Fargate)
   */
  private generateServerless(slug: string, env: typeof this.environment): void {
    // Example: Lambda function
    if (this.mergedConfig.infrastructure?.functions) {
      for (const [name, fnConfig] of Object.entries(this.mergedConfig.infrastructure.functions)) {
        // Check if this function should be deployed
        if (!this.shouldDeploy(fnConfig)) {
          continue
        }
        // Create Lambda execution role
        const { role, logicalId: roleLogicalId } = Permissions.createRole({
          slug,
          environment: env,
          roleName: `${slug}-${env}-${name}-role`,
          servicePrincipal: 'lambda.amazonaws.com',
          managedPolicyArns: ['arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole'],
        })

        this.builder.addResource(roleLogicalId, role)

        const { lambdaFunction, logicalId } = Compute.createLambdaFunction({
          slug,
          environment: env,
          functionName: `${slug}-${env}-${name}`,
          handler: fnConfig.handler || 'index.handler',
          runtime: fnConfig.runtime || 'nodejs20.x',
          code: {
            zipFile: fnConfig.code || 'export const handler = async () => ({ statusCode: 200 });',
          },
          role: roleLogicalId,
          timeout: fnConfig.timeout,
          memorySize: fnConfig.memorySize,
        })

        this.builder.addResource(logicalId, lambdaFunction)
      }
    }

    // Example: API Gateway
    if (this.mergedConfig.infrastructure?.api) {
      const { restApi, logicalId } = ApiGateway.createRestApi({
        slug,
        environment: env,
        apiName: `${slug}-${env}-api`,
      })

      this.builder.addResource(logicalId, restApi)
    }
  }

  /**
   * Generate server infrastructure (EC2)
   * Creates a full stack per server: EC2 instance + security group + IAM role + instance profile + EIP
   */
  private generateServer(slug: string, env: typeof this.environment): void {
    if (!this.mergedConfig.infrastructure?.servers) return

    const servers = this.mergedConfig.infrastructure.servers
    const computeConfig = this.mergedConfig.infrastructure?.compute
    const sslConfig = this.mergedConfig.infrastructure?.ssl as
      { enabled?: boolean; letsEncrypt?: { email?: string } } | undefined

    // Check if any server needs a new VPC
    const needsVpc = Object.values(servers).some((s) => !s.privateNetwork || s.privateNetwork === 'create')

    if (needsVpc) {
      this.generateNetworkInfrastructure(slug, env)
    }

    // Generate each server
    for (const [name, serverConfig] of Object.entries(servers)) {
      // Resolve instance type: explicit instanceType > size lookup > compute default > fallback
      const resolvedInstanceType = resolveAwsInstanceType({
        size: (serverConfig.instanceType || serverConfig.size || computeConfig?.size) as string | undefined,
        architecture: computeConfig?.architecture,
        fallback: 'micro',
      })

      // Determine UserData
      const serverType = serverConfig.type || 'app'
      let userData = serverConfig.userData || serverConfig.startupScript

      if (!userData) {
        // Auto-generate UserData based on server type
        userData = Compute.UserData.generateAppServerScript({
          runtime: 'bun',
          runtimeVersion: serverConfig.bunVersion || 'latest',
          webServer: 'none',
          domain: serverConfig.domain,
          enableSsl: !!sslConfig?.enabled,
          sslEmail: sslConfig?.letsEncrypt?.email,
          installRedis: serverType === 'cache',
          installDatabaseClients: !!serverConfig.database,
        })
      }

      // Resolve VPC and subnet IDs
      const vpcId =
        serverConfig.privateNetwork && serverConfig.privateNetwork !== 'create'
          ? serverConfig.privateNetwork
          : ({ Ref: 'VPC' } as unknown as string)

      const subnetId = serverConfig.subnet || ({ Ref: 'PublicSubnet1' } as unknown as string)

      // Determine allowed ports — add SMTP/IMAP ports when email server is enabled.
      // SSH (port 22) is closed by default (SSM Session Manager is used); open only
      // to explicit `sshCidrs`, or to 0.0.0.0/0 when `allowSsh: true` is opted in.
      const emailConfig = this.mergedConfig.infrastructure?.email
      const emailServerEnabled = !!emailConfig?.server?.enabled
      const serverSshCidrs = serverConfig.sshCidrs ?? this.mergedConfig.infrastructure?.compute?.sshCidrs
      const hasSshCidrs = Array.isArray(serverSshCidrs) && serverSshCidrs.length > 0
      const openWorldSsh = serverConfig.allowSsh === true && !hasSshCidrs
      const ports = [...(openWorldSsh ? [22] : []), 80, 443, this.resolveApiOriginPort()]
      if (emailServerEnabled) {
        ports.push(25, 465, 587, 143, 993)
      }

      // Create full server stack (SG + IAM role + instance profile + EC2 + EIP)
      const stack = Compute.createServerModeStack({
        slug: `${slug}-${name}`,
        environment: env,
        vpcId,
        subnetId,
        instanceType: resolvedInstanceType,
        keyName: serverConfig.keyName || ((hasSshCidrs || openWorldSsh) ? `${slug}-${env}` : undefined),
        domain: serverConfig.domain,
        userData,
        volumeSize: serverConfig.diskSize || 20,
        imageId: serverConfig.image,
        allowedPorts: ports,
        sshCidrs: hasSshCidrs ? serverSshCidrs : undefined,
        permissions: this.appPermissions(slug, env, serverConfig.permissions, `infrastructure.servers.${name}.permissions`),
      })

      // Add all resources from the stack to the template
      for (const [logicalId, resource] of Object.entries(stack.resources)) {
        this.builder.addResource(logicalId, resource)
      }

      // Track EIP and instance IDs for CloudFront API routing
      this.serverEipLogicalIds.set(name, stack.outputs.eipLogicalId)
      this.serverEipLogicalIds.set(`${name}Instance`, stack.outputs.instanceLogicalId)

      // Add outputs for this server
      this.builder.addOutput(`${name}InstanceId`, {
        Value: { Ref: stack.outputs.instanceLogicalId },
        Description: `Instance ID for ${name} server`,
      })
      this.builder.addOutput(`${name}PublicIp`, {
        Value: { Ref: stack.outputs.eipLogicalId },
        Description: `Public IP for ${name} server`,
      })
    }
  }

  /**
   * Generate the new Forge-style EC2 app stack from `infrastructure.compute`.
   *
   * Creates:
   *  - A deploy staging S3 bucket (`<slug>-<env>-deploy`) with 7-day lifecycle.
   *    Holds release tarballs that the EC2 instance pulls during `cloud deploy`.
   *  - An EC2 instance + IAM role + security group + EIP via Compute.createServerModeStack().
   *  - User Data that bootstraps Bun, system packages, and a systemd `app.service` skeleton.
   *  - Tags on the EC2 instance (Project / Environment / Role / ManagedBy) so
   *    the deploy command can target by tag instead of instance ID.
   *
   * Triggered when `infrastructure.compute.start` is set (the signal that
   * "this compute is hosting an app, not just an opaque server").
   */
  private generateComputeApp(slug: string, env: typeof this.environment): void {
    const compute = this.mergedConfig.infrastructure?.compute
    if (!compute) return

    const sites = this.mergedConfig.sites || {}
    const allSites = Object.entries(sites)

    const dnsConfig = this.mergedConfig.infrastructure?.dns
    const domain = dnsConfig?.domain
    const dbEngine = this.mergedConfig.infrastructure?.database

    // Resolve instance type from `size` shorthand. When the value isn't a
    // known shorthand (nano/micro/small/...), treat it as a raw instance type
    // (e.g. 't2.small') — matches the jump-box path's behavior and lets a
    // 1-vCPU instance fit accounts capped at the default vCPU quota.
    const resolvedInstanceType = resolveAwsInstanceType({
      size: compute.size,
      architecture: compute.architecture,
      fallback: 'micro',
    })

    // Need a VPC + subnet for the instance
    if (!this.builder.hasResource('VPC')) {
      this.generateNetworkInfrastructure(slug, env)
    }

    // Build a Caddyfile from the sites config when any site has a domain.
    // Caddy goes in front of the systemd-managed app services and handles
    // TLS termination + path/host routing. Sites sharing a `domain` get
    // grouped into one block, ordered with explicit `path`s first and the
    // catch-all (`/` or unset) last so prefix matches win.
    const caddyfile = this.buildCaddyfile(allSites)

    // Bootstrap script — app-agnostic. Per-site systemd services are
    // written by the deploy command at deploy time, not at boot.
    const bootstrap = Compute.UserData.generateBunAppScript({
      runtime: compute.runtime || 'bun',
      runtimeVersion: compute.runtimeVersion || 'latest',
      systemPackages: compute.systemPackages,
      database: dbEngine,
      caddyfile,
    })

    // Self-updating tools declared on the compute block get their systemd
    // timer appended to the bootstrap, so a project declares the binary and
    // the unit and never writes the scheduling shell itself.
    const appUpdates = buildAppUpdatesScript(compute.appUpdates)
    const userData = appUpdates.length > 0
      ? `${bootstrap}\n${appUpdates.join('\n')}\n`
      : bootstrap

    // Open every port that any site needs
    const sitePorts = allSites
      .map(([, s]: [string, any]) => s.port as number | undefined)
      .filter((p): p is number => typeof p === 'number' && ![80, 443].includes(p))
    const apiOriginPort = this.resolveApiOriginPort()

    // Provision the deploy staging bucket
    const deployBucketLogicalId = `${slug}${env}DeployBucket`.replace(/[^a-zA-Z0-9]/g, '')
    const deployBucketName = `${slug}-${env}-deploy`
    this.builder.addResource(deployBucketLogicalId, {
      Type: 'AWS::S3::Bucket',
      Properties: {
        BucketName: deployBucketName,
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
        LifecycleConfiguration: {
          Rules: [
            {
              Id: 'expire-old-releases',
              Status: 'Enabled',
              ExpirationInDays: 7,
              Prefix: 'releases/',
            },
          ],
        },
        Tags: [
          { Key: 'Project', Value: slug },
          { Key: 'Environment', Value: env },
          { Key: 'ManagedBy', Value: 'ts-cloud' },
        ],
      },
    } as any)

    const permissions = this.appPermissions(slug, env, compute.permissions, 'infrastructure.compute.permissions')

    const hasComputeSshCidrs = Array.isArray(compute.sshCidrs) && compute.sshCidrs.length > 0
    const openComputeWorldSsh = compute.allowSsh === true && !hasComputeSshCidrs

    // Create EC2 + IAM + SG + EIP via the existing helper
    const stack = Compute.createServerModeStack({
      slug: `${slug}-app`,
      environment: env,
      vpcId: { Ref: 'VPC' } as unknown as string,
      subnetId: { Ref: 'PublicSubnet1' } as unknown as string,
      instanceType: resolvedInstanceType,
      // Only attach a key pair when SSH is opted in — otherwise CloudFormation
      // rejects the launch because the named key pair doesn't exist (and
      // wouldn't be reachable anyway with port 22 closed).
      keyName: (hasComputeSshCidrs || openComputeWorldSsh) ? `${slug}-${env}` : undefined,
      domain,
      userData,
      volumeSize: compute.disk?.size || 20,
      imageId: compute.image,
      // SSH (port 22) is closed by default — deploys go through SSM Run Command
      // and shell access is via SSM Session Manager. Use `compute.sshCidrs` to
      // allow specific CIDRs, or `compute.allowSsh: true` for world access.
      allowedPorts: [...(openComputeWorldSsh ? [22] : []), 80, 443, apiOriginPort, ...sitePorts],
      sshCidrs: hasComputeSshCidrs ? compute.sshCidrs : undefined,
      permissions: {
        ...permissions,
        // Scheduled backups that use the server's own credentials write
        // under one prefix of their bucket, which need not be a bucket of
        // this stack.
        statements: [...backupStatements(compute.backups), ...(permissions.statements ?? [])],
      },
    })

    // Add the canonical Project / Environment / Role / ManagedBy tags to the EC2
    // instance so the deploy command can target by tag (not instance ID).
    // createServerModeStack doesn't know about our app-level tags, so we
    // augment its instance resource here.
    const instance = stack.resources[stack.outputs.instanceLogicalId] as any
    if (instance?.Properties) {
      const existingTags = instance.Properties.Tags || []
      instance.Properties.Tags = [
        ...existingTags,
        { Key: 'Project', Value: slug },
        { Key: 'Environment', Value: env },
        { Key: 'Role', Value: 'app' },
        { Key: 'ManagedBy', Value: 'ts-cloud' },
      ]
    }

    // Grant the instance's IAM role read access to the deploy bucket
    // so the SSM-driven `aws s3 cp` works at deploy time.
    const role = stack.resources[stack.outputs.roleLogicalId] as any
    if (role?.Properties) {
      role.Properties.Policies = role.Properties.Policies || []
      role.Properties.Policies.push({
        PolicyName: 'DeployBucketRead',
        PolicyDocument: {
          Version: '2012-10-17',
          Statement: [
            {
              Effect: 'Allow',
              Action: ['s3:GetObject', 's3:ListBucket'],
              Resource: [`arn:aws:s3:::${deployBucketName}`, `arn:aws:s3:::${deployBucketName}/*`],
            },
          ],
        },
      })
    }

    // Register all of createServerModeStack's resources
    for (const [logicalId, resource] of Object.entries(stack.resources)) {
      this.builder.addResource(logicalId, resource)
    }

    // Stack outputs that `cloud deploy` reads at deploy time
    this.builder.addOutput('deployBucketName', {
      Value: { Ref: deployBucketLogicalId },
      Description: 'S3 bucket where release tarballs are uploaded',
    })
    this.builder.addOutput('appInstanceId', {
      Value: { Ref: stack.outputs.instanceLogicalId },
      Description: 'EC2 instance ID for the app server',
    })
    this.builder.addOutput('appPublicIp', {
      Value: { Ref: stack.outputs.eipLogicalId },
      Description: 'Public IP for the app server',
    })

    // Track for CloudFront API routing if a public site reuses this EC2
    this.serverEipLogicalIds.set('app', stack.outputs.eipLogicalId)
    this.serverEipLogicalIds.set('appInstance', stack.outputs.instanceLogicalId)
  }

  /**
   * The EFS file system `infrastructure.jumpBox.mountEfs` names: an
   * `infrastructure.fileSystem` entry by name, `true` for the only one, or an
   * EFS id. `true` used to emit `{ Ref: 'FileSystem' }`, a logical id the
   * generator never creates, so the template failed validation.
   */
  private jumpBoxFileSystemId(slug: string, env: typeof this.environment, mountEfs: true | string): string | { Ref: string } {
    const declared = Object.keys(this.mergedConfig.infrastructure?.fileSystem ?? {})

    if (typeof mountEfs === 'string')
      return declared.includes(mountEfs) ? { Ref: this.fileSystemLogicalId(slug, env, mountEfs) } : mountEfs

    if (declared.length === 1)
      return { Ref: this.fileSystemLogicalId(slug, env, declared[0]!) }

    throw new Error(declared.length === 0
      ? 'infrastructure.jumpBox.mountEfs is true, but infrastructure.fileSystem declares no file system. Declare one, or set mountEfs to an EFS id.'
      : `infrastructure.jumpBox.mountEfs is true, but infrastructure.fileSystem declares ${declared.length} (${declared.join(', ')}). Set mountEfs to the name of the one to mount.`)
  }

  /**
   * Generate jump box / bastion host infrastructure
   */
  private generateJumpBox(slug: string, env: typeof this.environment): void {
    const raw = this.mergedConfig.infrastructure?.jumpBox
    if (!raw) return

    // Normalize: `true` becomes default config
    const jumpBoxConfig = raw === true ? {} : raw
    if (jumpBoxConfig.enabled === false) return

    // Ensure VPC exists (jumpbox needs to be in a VPC)
    // generateNetworkInfrastructure is idempotent — it checks for existing VPC resource
    this.generateNetworkInfrastructure(slug, env)

    // Resolve instance type from size
    const sizeKey = jumpBoxConfig.size || 'micro'
    const sizeSpec = (Compute.InstanceSize.specs as Record<string, { instanceType: string }>)[sizeKey as string]
    const instanceType = sizeSpec?.instanceType || (sizeKey as string) || 't3.micro'

    // One instance, whatever the options: size, key, EFS and database tools
    // combine. Each used to pick a preset, so `databaseTools` dropped the size
    // and the EFS mount, and `mountEfs` dropped the size.
    const result = Compute.createJumpBox({
      slug,
      environment: env,
      vpcId: { Ref: 'VPC' } as unknown as string,
      subnetId: { Ref: 'PublicSubnet1' } as unknown as string,
      // No default key pair: one named `<slug>-<env>` had to exist before the
      // deploy or the instance failed to launch. Access is SSM Session Manager.
      keyName: jumpBoxConfig.keyName,
      instanceType,
      allowedCidrs: jumpBoxConfig.allowedCidrs,
      mountEfs: jumpBoxConfig.mountEfs
        ? { fileSystemId: this.jumpBoxFileSystemId(slug, env, jumpBoxConfig.mountEfs), mountPath: jumpBoxConfig.mountPath || '/mnt/efs' }
        : undefined,
      databaseTools: jumpBoxConfig.databaseTools,
    })

    // Add all resources
    for (const [logicalId, resource] of Object.entries(result.resources)) {
      this.builder.addResource(logicalId, resource)
    }

    // Add outputs
    this.builder.addOutput('JumpBoxInstanceId', {
      Value: { Ref: result.instanceLogicalId },
      Description: 'The ID of the JumpBox EC2 instance (use with SSM Session Manager or SSH)',
    })
  }

  /**
   * Generate shared infrastructure (storage, database, etc.)
   */
  private generateSharedInfrastructure(slug: string, env: typeof this.environment): void {
    const sslConfig = this.mergedConfig.infrastructure?.ssl
    const dnsConfig = this.mergedConfig.infrastructure?.dns
    const domain = dnsConfig?.domain
    const hostedZoneId = dnsConfig?.hostedZoneId

    // Track CloudFront distribution logical IDs for website buckets
    // so we can create DNS records after all distributions are created
    const websiteBucketDistributions: Array<{
      name: string
      bucketLogicalId: string
      distLogicalId: string
      oacLogicalId: string
      aliases: string[]
    }> = []

    // ========================================
    // ACM Certificate for CloudFront
    // ========================================
    // CloudFront requires certs in us-east-1. Create one covering all website domains.
    let cfCertificateLogicalId: string | undefined
    let cfCertificateArn: string | undefined

    if (sslConfig?.certificateArn) {
      // Use existing certificate ARN
      cfCertificateArn = sslConfig.certificateArn
    } else if (sslConfig?.enabled && domain && hostedZoneId) {
      // Auto-create certificate covering the configured website domains.
      const sslDomains = sslConfig.domains || [domain]
      const primaryDomain = sslDomains[0]
      const subdomains = sslDomains.slice(1).map((d: string) => {
        if (d.includes('.') && d.endsWith(primaryDomain)) {
          return d.replace(`.${primaryDomain}`, '')
        }
        return d
      })

      const { certificate, logicalId: certLogicalId } = Security.createCertificate({
        domain: primaryDomain,
        subdomains,
        slug,
        environment: env,
        validationMethod: 'DNS',
        hostedZoneId,
      })

      cfCertificateLogicalId = certLogicalId
      this.builder.addResource(certLogicalId, certificate)
    }

    // ========================================
    // Storage buckets
    // ========================================
    if (this.mergedConfig.infrastructure?.storage) {
      // Determine if any website bucket exists (needs shared OAC)
      const hasWebsiteBuckets = Object.entries(this.mergedConfig.infrastructure.storage).some(([, cfg]) => cfg.website)

      // Create a shared Origin Access Control for all website buckets
      let sharedOacLogicalId: string | undefined
      if (hasWebsiteBuckets && (cfCertificateLogicalId || cfCertificateArn)) {
        sharedOacLogicalId = `${slug}${env}CloudFrontOAC`.replace(/[^a-zA-Z0-9]/g, '')
        this.builder.addResource(sharedOacLogicalId, {
          Type: 'AWS::CloudFront::OriginAccessControl',
          Properties: {
            OriginAccessControlConfig: {
              Name: `${slug}-${env}-s3-oac`,
              Description: `OAC for ${slug} ${env} S3 website buckets`,
              OriginAccessControlOriginType: 's3',
              SigningBehavior: 'always',
              SigningProtocol: 'sigv4',
            },
          },
        } as any)
      }

      const pathMountedWebsiteBuckets = Object.entries(this.mergedConfig.infrastructure.storage)
        .map(([bucketName, bucketConfig]) => ({
          name: bucketName,
          config: bucketConfig,
          mountPath: this.normalizeMountPath(bucketConfig),
          rewriteStyle: bucketConfig.pathRewriteStyle || 'directory',
          logicalId: this.storageBucketLogicalId(slug, env, bucketName),
        }))
        .filter((bucket) => bucket.name !== 'public' && bucket.config.website && bucket.mountPath)

      for (const [name, storageConfig] of Object.entries(this.mergedConfig.infrastructure.storage)) {
        // For website buckets served via CloudFront, don't make them public directly
        // CloudFront OAC will handle access
        const serveViaCloudFront = !!(storageConfig.website && sharedOacLogicalId)
        const physicalBucketName = this.storageBucketName(slug, env, name)
        // CloudFront reads a KMS-encrypted origin only when the key's policy
        // admits it, and the policy of an AWS managed key cannot be changed.
        if (serveViaCloudFront && storageConfig.encryption === 'kms' && !storageConfig.kmsKeyArn) {
          throw new Error(
            `infrastructure.storage.${name}: a bucket served through CloudFront cannot be encrypted under the AWS managed key (encryption: 'kms' with no kmsKeyArn), since CloudFront cannot be allowed to use that key. Name a customer managed key in kmsKeyArn whose policy lets cloudfront.amazonaws.com decrypt, or keep encryption: true.`,
          )
        }
        const { bucket, logicalId } = Storage.createBucket({
          slug,
          name,
          environment: env,
          bucketName: physicalBucketName,
          versioning: storageConfig.versioning,
          encryption: storageConfig.encryption,
          kmsKeyArn: storageConfig.kmsKeyArn,
          retain: storageConfig.retain,
          // Don't set public if serving via CloudFront - OAC handles access
          public: serveViaCloudFront ? false : storageConfig.public,
        })

        // Cross-region failover (stacksjs/stacks#1159): a replica bucket in a
        // second region behind the same distribution. The replica itself is
        // created by the deployer (a stack can only make buckets in its own
        // region); this stack replicates into it and serves from it.
        const mountPathForFailover = this.normalizeMountPath(storageConfig)
        let failover: ResolvedStorageFailover | undefined
        if (storageConfig.failover) {
          const where = `infrastructure.storage.${name}`
          if (!serveViaCloudFront || !domain || (mountPathForFailover && name !== 'public')) {
            throw new Error(
              `${where}.failover needs this bucket to be served by its own CloudFront distribution: a website bucket (website: true), not mounted under the path of another site, with infrastructure.dns.domain set and SSL configured (infrastructure.ssl.certificateArn, or ssl.enabled with dns.hostedZoneId).`,
            )
          }
          failover = resolveStorageFailover({
            failover: storageConfig.failover,
            primaryBucket: physicalBucketName,
            primaryRegion: this.mergedConfig.project.region || 'us-east-1',
            where,
          })
          if (failover.replicate && bucket.Properties) {
            const roleLogicalId = `${logicalId}FailoverReplicationRole`
            this.builder.addResource(
              roleLogicalId,
              buildReplicationRole({ primaryBucket: physicalBucketName, replicaBucket: failover.replicaBucket }),
            )
            // S3 replication requires versioning on both buckets.
            const bucketProperties: Record<string, any> = bucket.Properties
            bucketProperties.VersioningConfiguration = { Status: 'Enabled' }
            bucketProperties.ReplicationConfiguration = buildReplicationConfiguration({
              replicaBucket: failover.replicaBucket,
              roleArn: { 'Fn::GetAtt': [roleLogicalId, 'Arn'] },
            })
          }
        }

        // For CloudFront-served buckets, allow bucket policies (needed for OAC)
        // but block direct public access via ACLs
        if (serveViaCloudFront && bucket.Properties) {
          bucket.Properties.PublicAccessBlockConfiguration = {
            BlockPublicAcls: true,
            IgnorePublicAcls: true,
            BlockPublicPolicy: false, // Allow CloudFront bucket policy
            RestrictPublicBuckets: false, // Allow CloudFront access via policy
          }
        }

        this.builder.addResource(logicalId, bucket)

        // Enable website hosting if configured
        if (storageConfig.website) {
          const websiteConfig = typeof storageConfig.website === 'object' ? storageConfig.website : {}
          const enhanced = Storage.enableWebsiteHosting(
            bucket,
            websiteConfig.indexDocument || 'index.html',
            websiteConfig.errorDocument,
          )
          this.builder.addResource(logicalId, enhanced)
        }

        // ========================================
        // CloudFront distribution for website buckets
        // ========================================
        const mountPath = this.normalizeMountPath(storageConfig)
        if (serveViaCloudFront && sharedOacLogicalId && domain && !(mountPath && name !== 'public')) {
          const distLogicalId = `${slug}${env}${name}CDN`.replace(/[^a-zA-Z0-9]/g, '')

          // Determine aliases for this bucket
          // Explicit aliases take precedence over the convention-based defaults
          const aliases: string[] = []
          if (storageConfig.aliases && storageConfig.aliases.length > 0) {
            aliases.push(...storageConfig.aliases)
          } else if (name === 'public') {
            // Main site: domain + www
            aliases.push(domain)
            if (sslConfig?.domains?.includes(`www.${domain}`)) {
              aliases.push(`www.${domain}`)
            }
          } else if (name === 'docs') {
            aliases.push(`docs.${domain}`)
          } else if (name === 'blog') {
            aliases.push(`blog.${domain}`)
          }
          // Other website buckets without explicit aliases don't get automatic aliases

          // Determine error page behavior
          // SPA mode is opt-in — default is SSG (URL rewriting + proper 404 pages)
          const websiteConfig = typeof storageConfig.website === 'object' ? storageConfig.website : {}
          const isSpa = storageConfig.spa === true
          const errorDocument = websiteConfig.errorDocument || (isSpa ? 'index.html' : '404.html')

          const customErrorResponses: any[] = []
          if (isSpa) {
            // SPA: route all 403/404 to index.html for client-side routing
            customErrorResponses.push(
              { ErrorCode: 403, ResponseCode: 200, ResponsePagePath: '/index.html', ErrorCachingMinTTL: 300 },
              { ErrorCode: 404, ResponseCode: 200, ResponsePagePath: '/index.html', ErrorCachingMinTTL: 300 },
            )
          } else {
            // Docs: show proper error page
            customErrorResponses.push(
              { ErrorCode: 403, ResponseCode: 404, ResponsePagePath: `/${errorDocument}`, ErrorCachingMinTTL: 300 },
              { ErrorCode: 404, ResponseCode: 404, ResponsePagePath: `/${errorDocument}`, ErrorCachingMinTTL: 300 },
            )
          }

          // Build viewer certificate
          const viewerCertificate: any =
            cfCertificateArn && aliases.length > 0
              ? {
                  AcmCertificateArn: cfCertificateArn,
                  SslSupportMethod: 'sni-only',
                  MinimumProtocolVersion: 'TLSv1.2_2021',
                }
              : cfCertificateLogicalId && aliases.length > 0
                ? {
                    AcmCertificateArn: { Ref: cfCertificateLogicalId },
                    SslSupportMethod: 'sni-only',
                    MinimumProtocolVersion: 'TLSv1.2_2021',
                  }
                : { CloudFrontDefaultCertificate: true }

          const originId = `S3-${slug}-${env}-${name}`
          const region = this.mergedConfig.project.region || 'us-east-1'

          // For non-SPA static sites, create a CloudFront Function to rewrite URLs.
          // Appends .html to extensionless paths (e.g., /about → /about.html) for SSG flat-file output,
          // and index.html to directory paths (e.g., / → /index.html).
          let cfFunctionLogicalId: string | undefined
          if (!isSpa) {
            cfFunctionLogicalId = `${slug}${env}${name}UrlRewrite`.replace(/[^a-zA-Z0-9]/g, '')
            this.builder.addResource(cfFunctionLogicalId, {
              Type: 'AWS::CloudFront::Function',
              Properties: {
                Name: `${slug}-${env}-${name}-url-rewrite`,
                AutoPublish: true,
                FunctionConfig: {
                  Comment: `URL rewrite for ${slug} ${env} ${name} - appends .html to extensionless paths`,
                  Runtime: 'cloudfront-js-2.0',
                },
                FunctionCode: `function handler(event) { var request = event.request; var uri = request.uri; if (uri.endsWith('/')) { request.uri += 'index.html'; }
else if (!uri.includes('.')) { request.uri += '.html'; } return request; }`,
              },
            } as any)
          }

          // For the public distribution, add EC2 origin for /api/* routing if servers exist
          const origins: any[] = [
            {
              Id: originId,
              // Use S3 REST endpoint (not website endpoint) for OAC
              DomainName: { 'Fn::Sub': `\${${logicalId}}.s3.${region}.amazonaws.com` },
              OriginPath: '',
              S3OriginConfig: {
                OriginAccessIdentity: '', // Required but empty when using OAC
              },
              OriginAccessControlId: { Ref: sharedOacLogicalId },
            },
          ]

          const cacheBehaviors: any[] = []
          const extraDependsOn: string[] = []

          // Route dynamic app paths to compute (EC2) when enabled for this bucket
          if (this.shouldRouteStorageBucketToCompute(name, storageConfig)) {
            this.appendComputeAppOrigin(
              origins,
              cacheBehaviors,
              extraDependsOn,
              slug,
              env,
              this.resolveComputeCachePathPatterns(storageConfig.computeRoutes),
            )

            for (const mountedBucket of pathMountedWebsiteBuckets) {
              const mountedOriginId = `S3-${slug}-${env}-${mountedBucket.name}`
              const mountedFunctionLogicalId = `${slug}${env}${mountedBucket.name}PathMountRewrite`.replace(
                /[^a-zA-Z0-9]/g,
                '',
              )

              this.builder.addResource(mountedFunctionLogicalId, {
                Type: 'AWS::CloudFront::Function',
                Properties: {
                  Name: `${slug}-${env}-${mountedBucket.name}-path-mount-rewrite`,
                  AutoPublish: true,
                  FunctionConfig: {
                    Comment: `Path mount rewrite for ${slug} ${env} ${mountedBucket.name} at ${mountedBucket.mountPath}`,
                    Runtime: 'cloudfront-js-2.0',
                  },
                  FunctionCode: this.pathMountRewriteFunctionCode(mountedBucket.mountPath!, mountedBucket.rewriteStyle),
                },
              } as any)

              origins.push({
                Id: mountedOriginId,
                DomainName: { 'Fn::Sub': `\${${mountedBucket.logicalId}}.s3.${region}.amazonaws.com` },
                OriginPath: '',
                S3OriginConfig: {
                  OriginAccessIdentity: '',
                },
                OriginAccessControlId: { Ref: sharedOacLogicalId },
              })

              extraDependsOn.push(mountedBucket.logicalId, mountedFunctionLogicalId)

              for (const pathPattern of [mountedBucket.mountPath!, `${mountedBucket.mountPath}/*`]) {
                cacheBehaviors.push({
                  PathPattern: pathPattern,
                  TargetOriginId: mountedOriginId,
                  ViewerProtocolPolicy: 'redirect-to-https',
                  AllowedMethods: ['GET', 'HEAD', 'OPTIONS'],
                  CachedMethods: ['GET', 'HEAD', 'OPTIONS'],
                  Compress: true,
                  // Path-mounted buckets can rewrite different mount roots to the
                  // same origin URI (for example /docs and /blog -> /index.html).
                  // Disable CloudFront object caching for these HTML-heavy mounts
                  // so sibling origins cannot poison each other's cache entries.
                  CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
                  FunctionAssociations: [
                    {
                      EventType: 'viewer-request',
                      FunctionARN: { 'Fn::GetAtt': [mountedFunctionLogicalId, 'FunctionARN'] },
                    },
                  ],
                })
              }
            }
          }

          // Origin failover: the replica joins the primary in an origin group
          // and the default behavior (GET/HEAD/OPTIONS only) serves from it.
          // Compute and path-mount behaviors keep their own origins.
          let storageOriginGroups: CloudFrontOriginGroups | undefined
          let defaultTargetOriginId = originId
          if (failover) {
            const failoverOriginId = `${originId}-failover`
            Object.assign(origins[0], failover.primaryConnection)
            origins.push({
              Id: failoverOriginId,
              DomainName: s3RegionalDomain(failover.replicaBucket, failover.replicaRegion),
              OriginPath: '',
              S3OriginConfig: { OriginAccessIdentity: '' },
              // One OAC signs for any bucket; the replica policy names this distribution.
              OriginAccessControlId: { Ref: sharedOacLogicalId },
            })
            storageOriginGroups = buildOriginGroups({
              primaryOriginId: originId,
              secondaryOriginId: failoverOriginId,
              statusCodes: failover.statusCodes,
            })
            defaultTargetOriginId = storageOriginGroups.Items[0].Id
          }

          const distribution: any = {
            Type: 'AWS::CloudFront::Distribution',
            DependsOn: [
              logicalId,
              sharedOacLogicalId,
              ...(cfFunctionLogicalId ? [cfFunctionLogicalId] : []),
              ...extraDependsOn,
            ],
            Properties: {
              DistributionConfig: {
                Enabled: true,
                Comment: `${slug} ${env} ${name} site`,
                DefaultRootObject: 'index.html',
                Origins: origins,
                ...(storageOriginGroups ? { OriginGroups: storageOriginGroups } : {}),
                DefaultCacheBehavior: {
                  TargetOriginId: defaultTargetOriginId,
                  ViewerProtocolPolicy: 'redirect-to-https',
                  AllowedMethods: ['GET', 'HEAD', 'OPTIONS'],
                  CachedMethods: ['GET', 'HEAD', 'OPTIONS'],
                  Compress: true,
                  // Use CachingOptimized managed policy
                  CachePolicyId: '658327ea-f89d-4fab-a63d-7e88639e58f6',
                  // Add URL rewrite function for non-SPA sites
                  ...(cfFunctionLogicalId
                    ? {
                        FunctionAssociations: [
                          {
                            EventType: 'viewer-request',
                            FunctionARN: { 'Fn::GetAtt': [cfFunctionLogicalId, 'FunctionARN'] },
                          },
                        ],
                      }
                    : {}),
                },
                ...(cacheBehaviors.length > 0 ? { CacheBehaviors: cacheBehaviors } : {}),
                ...(aliases.length > 0 ? { Aliases: aliases } : {}),
                ViewerCertificate: viewerCertificate,
                PriceClass: 'PriceClass_100',
                HttpVersion: 'http2and3',
                IPV6Enabled: true,
                CustomErrorResponses: customErrorResponses,
              },
            },
          }

          // If using stack-created certificate, add dependency
          if (cfCertificateLogicalId) {
            distribution.DependsOn.push(cfCertificateLogicalId)
          }

          if (failover) {
            validateOriginGroups(distribution.Properties.DistributionConfig, `infrastructure.storage.${name}`)
            this.storageFailoverReplicas.push({
              name,
              primaryBucket: physicalBucketName,
              primaryRegion: region,
              replicaBucket: failover.replicaBucket,
              replicaRegion: failover.replicaRegion,
              replicate: failover.replicate,
              distributionArnOutput: `${name}CloudFrontDistributionArn`,
            })
            this.builder.addOutput(`${name}CloudFrontDistributionArn`, {
              Value: { 'Fn::Sub': `arn:\${AWS::Partition}:cloudfront::\${AWS::AccountId}:distribution/\${${distLogicalId}}` },
              Description: `CloudFront distribution ARN for ${name} (scopes the bucket policy of the failover replica)`,
            })
            this.builder.addOutput(`${name}FailoverBucketName`, {
              Value: failover.replicaBucket,
              Description: `Failover replica bucket for ${name} (${failover.replicaRegion}), outside this stack`,
            })
          }

          this.builder.addResource(distLogicalId, distribution)

          // S3 Bucket Policy - allow CloudFront OAC to read objects
          const policyLogicalId = this.storageBucketPolicyLogicalId(logicalId)
          this.builder.addResource(policyLogicalId, {
            Type: 'AWS::S3::BucketPolicy',
            DependsOn: [logicalId, distLogicalId],
            Properties: {
              Bucket: { Ref: logicalId },
              PolicyDocument: {
                Version: '2012-10-17',
                Statement: [
                  {
                    Sid: 'AllowCloudFrontServicePrincipal',
                    Effect: 'Allow',
                    Principal: {
                      Service: 'cloudfront.amazonaws.com',
                    },
                    Action: 's3:GetObject',
                    Resource: { 'Fn::Sub': `arn:aws:s3:::\${${logicalId}}/*` },
                    Condition: {
                      StringEquals: {
                        'AWS:SourceArn': {
                          'Fn::Sub': `arn:aws:cloudfront::\${AWS::AccountId}:distribution/\${${distLogicalId}}`,
                        },
                      },
                    },
                  },
                ],
              },
            },
          } as any)

          if (this.shouldRouteStorageBucketToCompute(name, storageConfig)) {
            for (const mountedBucket of pathMountedWebsiteBuckets) {
              const mountedPolicyLogicalId = this.storageBucketPolicyLogicalId(mountedBucket.logicalId)
              this.builder.addResource(mountedPolicyLogicalId, {
                Type: 'AWS::S3::BucketPolicy',
                DependsOn: [mountedBucket.logicalId, distLogicalId],
                Properties: {
                  Bucket: { Ref: mountedBucket.logicalId },
                  PolicyDocument: {
                    Version: '2012-10-17',
                    Statement: [
                      {
                        Sid: 'AllowCloudFrontServicePrincipal',
                        Effect: 'Allow',
                        Principal: {
                          Service: 'cloudfront.amazonaws.com',
                        },
                        Action: 's3:GetObject',
                        Resource: { 'Fn::Sub': `arn:aws:s3:::\${${mountedBucket.logicalId}}/*` },
                        Condition: {
                          StringEquals: {
                            'AWS:SourceArn': {
                              'Fn::Sub': `arn:aws:cloudfront::\${AWS::AccountId}:distribution/\${${distLogicalId}}`,
                            },
                          },
                        },
                      },
                    ],
                  },
                },
              } as any)
            }
          }

          // Track for DNS record creation
          if (aliases.length > 0) {
            websiteBucketDistributions.push({
              name,
              bucketLogicalId: logicalId,
              distLogicalId,
              oacLogicalId: sharedOacLogicalId,
              aliases,
            })
          }

          // CloudFront distribution outputs
          this.builder.addOutput(`${name}CloudFrontDomain`, {
            Value: { 'Fn::GetAtt': [distLogicalId, 'DomainName'] },
            Description: `CloudFront domain for ${name}`,
          })

          this.builder.addOutput(`${name}CloudFrontDistributionId`, {
            Value: { Ref: distLogicalId },
            Description: `CloudFront distribution ID for ${name}`,
          })
        }

        // Add bucket name output
        this.builder.addOutput(`${name}BucketName`, {
          Value: { Ref: logicalId },
          Description: `S3 bucket name for ${name}`,
        })

        // Map well-known bucket names for deploy action
        if (name === 'public') {
          this.builder.addOutput('FrontendBucketName', {
            Value: { Ref: logicalId },
            Description: 'Frontend S3 bucket name',
          })
        }
        if (name === 'docs') {
          this.builder.addOutput('DocsBucketName', {
            Value: { Ref: logicalId },
            Description: 'Documentation S3 bucket name',
          })
        }
        if (name === 'blog') {
          this.builder.addOutput('BlogBucketName', {
            Value: { Ref: logicalId },
            Description: 'Blog S3 bucket name',
          })
        }
      }
    }

    // ========================================
    // SFTP (AWS Transfer Family)
    // ========================================
    if (this.mergedConfig.infrastructure?.sftp) {
      const sftpConfig = this.mergedConfig.infrastructure.sftp
      const result = Sftp.create({
        ...sftpConfig,
        storage: this.resolveSftpStorage(sftpConfig, slug, env) ?? sftpConfig.storage,
        slug,
        environment: env,
      })
      for (const [logicalId, resource] of Object.entries(result.resources))
        this.builder.addResource(logicalId, resource)
      this.builder.addOutput('SftpServerId', {
        Value: { Ref: result.serverLogicalId },
        Description: 'AWS Transfer Family SFTP server ID',
      })
      this.builder.addOutput('SftpEndpoint', {
        Value: { 'Fn::Sub': `\${${result.serverLogicalId}}.server.transfer.\${AWS::Region}.amazonaws.com` },
        Description: 'AWS Transfer Family SFTP endpoint',
      })
      this.builder.addOutput('SftpStorageDomain', {
        Value: result.domain,
        Description: 'Storage backing the SFTP server (EFS or S3)',
      })
    }

    // ========================================
    // Route53 DNS records for CloudFront distributions
    // ========================================
    if (hostedZoneId && websiteBucketDistributions.length > 0) {
      for (const { name, distLogicalId, aliases } of websiteBucketDistributions) {
        for (const alias of aliases) {
          const safeName = alias.replace(/\./g, '').replace(/[^a-zA-Z0-9]/g, '')

          // A record (IPv4) alias → CloudFront
          this.builder.addResource(`${safeName}ARecord`, {
            Type: 'AWS::Route53::RecordSet',
            DependsOn: [distLogicalId],
            Properties: {
              HostedZoneId: hostedZoneId,
              Name: alias,
              Type: 'A',
              AliasTarget: {
                DNSName: { 'Fn::GetAtt': [distLogicalId, 'DomainName'] },
                HostedZoneId: 'Z2FDTNDATAQYW2', // CloudFront global hosted zone ID
                EvaluateTargetHealth: false,
              },
            },
          } as any)

          // AAAA record (IPv6) alias → CloudFront
          this.builder.addResource(`${safeName}AAAARecord`, {
            Type: 'AWS::Route53::RecordSet',
            DependsOn: [distLogicalId],
            Properties: {
              HostedZoneId: hostedZoneId,
              Name: alias,
              Type: 'AAAA',
              AliasTarget: {
                DNSName: { 'Fn::GetAtt': [distLogicalId, 'DomainName'] },
                HostedZoneId: 'Z2FDTNDATAQYW2', // CloudFront global hosted zone ID
                EvaluateTargetHealth: false,
              },
            },
          } as any)
        }
      }
    }

    // API routes are handled by the Bun server on EC2, routed via CloudFront /api/* behavior

    // Databases
    if (this.mergedConfig.infrastructure?.databases) {
      const databases = Object.entries(this.mergedConfig.infrastructure.databases)
      const relational = databases.filter(([, dbConfig]) => dbConfig.engine === 'postgres' || dbConfig.engine === 'mysql')
      for (const [name, dbConfig] of databases) {
        if (dbConfig.engine === 'dynamodb') {
          const { table, logicalId } = Database.createTable({
            slug,
            environment: env,
            tableName: `${slug}-${env}-${name}`,
            partitionKey: (dbConfig.partitionKey || { name: 'id', type: 'S' }) as {
              name: string
              type: 'S' | 'N' | 'B'
            },
            sortKey: dbConfig.sortKey as any,
          })

          this.builder.addResource(logicalId, table)
        } else if (dbConfig.engine === 'postgres' || dbConfig.engine === 'mysql') {
          const database = this.generateRelationalDatabase(slug, env, name, dbConfig)
          // With one database the app's containers are told where it is.
          // With several the app has to say which it uses, from the outputs.
          if (relational.length === 1) this.connectContainersToDatabase(database)
        }
      }
    }

    // CDN (optional standalone distributions — supports compute path routing)
    if (this.mergedConfig.infrastructure?.cdn) {
      for (const [name, cdnConfig] of Object.entries(this.mergedConfig.infrastructure.cdn)) {
        if (!cdnConfig.origin) {
          continue
        }

        const customDomain =
          typeof cdnConfig.customDomain === 'string'
            ? cdnConfig.customDomain
            : cdnConfig.customDomain?.domain || cdnConfig.domain
        const explicitCertificateArn =
          typeof cdnConfig.customDomain === 'object' ? cdnConfig.customDomain?.certificateArn : cdnConfig.certificateArn
        const resolvedCertArn = explicitCertificateArn || cfCertificateArn

        const distLogicalId = `${slug}${env}${name}CDN`.replace(/[^a-zA-Z0-9]/g, '')
        const originId = `S3-${slug}-${env}-${name}-cdn`
        const origins: any[] = [
          {
            Id: originId,
            DomainName: cdnConfig.origin,
            OriginPath: '',
            S3OriginConfig: {
              OriginAccessIdentity: '',
            },
            OriginShield: cdnConfig.originShield
              ? {
                  Enabled: true,
                  OriginShieldRegion:
                    cdnConfig.originShieldRegion ||
                    this.mergedConfig.environments[env]?.region ||
                    this.mergedConfig.project.region ||
                    'us-east-1',
                }
              : { Enabled: false },
            ...resolveOriginConnection(cdnConfig, `infrastructure.cdn.${name}`),
          },
        ]
        const cacheBehaviors: any[] = []
        const extraDependsOn: string[] = []

        // Origin failover: group the primary with a secondary origin and serve
        // the default behavior from the group.
        const defaultAllowedMethods = ['GET', 'HEAD', 'OPTIONS']
        let defaultTargetOriginId = originId
        let originGroups: CloudFrontOriginGroups | undefined
        if (cdnConfig.failoverOrigin) {
          assertOriginGroupMethods(defaultAllowedMethods, `the default cache behavior of infrastructure.cdn.${name}`)
          const failoverOriginId = `${originId}-failover`
          const secondary =
            typeof cdnConfig.failoverOrigin === 'string' ? { domain: cdnConfig.failoverOrigin } : cdnConfig.failoverOrigin
          if (!secondary.domain) {
            throw new Error(`infrastructure.cdn.${name}.failoverOrigin.domain is required`)
          }
          if (secondary.domain === cdnConfig.origin) {
            throw new Error(`infrastructure.cdn.${name}: failoverOrigin must differ from origin (both are ${cdnConfig.origin})`)
          }
          origins.push({
            Id: failoverOriginId,
            DomainName: secondary.domain,
            OriginPath: secondary.originPath || '',
            ...(isS3RestEndpoint(secondary.domain)
              ? { S3OriginConfig: { OriginAccessIdentity: '' } }
              : { CustomOriginConfig: { HTTPPort: 80, HTTPSPort: 443, OriginProtocolPolicy: 'https-only' } }),
            OriginShield: { Enabled: false },
            ...resolveOriginConnection(secondary, `infrastructure.cdn.${name}.failoverOrigin`),
          })
          originGroups = buildOriginGroups({
            primaryOriginId: originId,
            secondaryOriginId: failoverOriginId,
            statusCodes: cdnConfig.failoverStatusCodes,
          })
          defaultTargetOriginId = originGroups.Items[0].Id
        } else if (cdnConfig.failoverStatusCodes) {
          throw new Error(`infrastructure.cdn.${name}: failoverStatusCodes needs failoverOrigin to fail over to`)
        }

        if (cdnConfig.routeCompute) {
          this.appendComputeAppOrigin(
            origins,
            cacheBehaviors,
            extraDependsOn,
            slug,
            env,
            this.resolveComputeCachePathPatterns(cdnConfig.computeRoutes),
          )
        }

        const viewerCertificate: any =
          resolvedCertArn && customDomain
            ? {
                AcmCertificateArn:
                  cfCertificateLogicalId && !explicitCertificateArn ? { Ref: cfCertificateLogicalId } : resolvedCertArn,
                SslSupportMethod: 'sni-only',
                MinimumProtocolVersion: 'TLSv1.2_2021',
              }
            : { CloudFrontDefaultCertificate: true }

        const distributionDependsOn = [...extraDependsOn]
        if (cfCertificateLogicalId && !explicitCertificateArn && customDomain) {
          distributionDependsOn.push(cfCertificateLogicalId)
        }

        const distribution: any = {
          Type: 'AWS::CloudFront::Distribution',
          ...(distributionDependsOn.length > 0 ? { DependsOn: distributionDependsOn } : {}),
          Properties: {
            DistributionConfig: {
              Enabled: true,
              Comment: `${slug} ${env} ${name} CDN`,
              DefaultRootObject: 'index.html',
              Origins: origins,
              ...(originGroups ? { OriginGroups: originGroups } : {}),
              DefaultCacheBehavior: {
                TargetOriginId: defaultTargetOriginId,
                ViewerProtocolPolicy: 'redirect-to-https',
                AllowedMethods: defaultAllowedMethods,
                CachedMethods: ['GET', 'HEAD', 'OPTIONS'],
                Compress: cdnConfig.compress !== false,
                CachePolicyId: '658327ea-f89d-4fab-a63d-7e88639e58f6',
              },
              ...(cacheBehaviors.length > 0 ? { CacheBehaviors: cacheBehaviors } : {}),
              ...(customDomain && resolvedCertArn ? { Aliases: [customDomain] } : {}),
              ViewerCertificate: viewerCertificate,
              PriceClass: 'PriceClass_100',
              HttpVersion: cdnConfig.http3 ? 'http2and3' : 'http2',
            },
          },
        }

        validateOriginGroups(distribution.Properties.DistributionConfig, `infrastructure.cdn.${name}`)
        this.builder.addResource(distLogicalId, distribution)

        if (hostedZoneId && customDomain && resolvedCertArn) {
          const safeName = customDomain.replace(/\./g, '').replace(/[^a-zA-Z0-9]/g, '')
          this.builder.addResource(`${safeName}CdnARecord`, {
            Type: 'AWS::Route53::RecordSet',
            DependsOn: [
              distLogicalId,
              ...(cfCertificateLogicalId && !explicitCertificateArn ? [cfCertificateLogicalId] : []),
            ],
            Properties: {
              HostedZoneId: hostedZoneId,
              Name: customDomain,
              Type: 'A',
              AliasTarget: {
                HostedZoneId: 'Z2FDTNDATAQYW2',
                DNSName: { 'Fn::GetAtt': [distLogicalId, 'DomainName'] },
              },
            },
          } as any)
        }
      }
    }

    // Queues (SQS)
    if (this.mergedConfig.infrastructure?.queues) {
      for (const [name, queueConfig] of Object.entries(this.mergedConfig.infrastructure.queues)) {
        // Check if this queue should be deployed
        if (!this.shouldDeploy(queueConfig)) {
          continue
        }

        // Create the main queue
        const { queue, logicalId } = Queue.createQueue({
          slug,
          environment: env,
          name: `${slug}-${env}-${name}`,
          fifo: queueConfig.fifo,
          visibilityTimeout: queueConfig.visibilityTimeout,
          messageRetentionPeriod: queueConfig.messageRetentionPeriod,
          delaySeconds: queueConfig.delaySeconds,
          maxMessageSize: queueConfig.maxMessageSize,
          receiveMessageWaitTime: queueConfig.receiveMessageWaitTime,
          contentBasedDeduplication: queueConfig.contentBasedDeduplication,
          encrypted: queueConfig.encrypted,
          kmsKeyId: queueConfig.kmsKeyId,
        })

        this.builder.addResource(logicalId, queue)

        // Create dead letter queue if enabled
        let dlqLogicalId: string | undefined
        if (queueConfig.deadLetterQueue) {
          const { deadLetterQueue, updatedSourceQueue, deadLetterLogicalId } = Queue.createDeadLetterQueue(logicalId, {
            slug,
            environment: env,
            maxReceiveCount: queueConfig.maxReceiveCount,
          })

          dlqLogicalId = deadLetterLogicalId
          this.builder.addResource(deadLetterLogicalId, deadLetterQueue)

          // Update the main queue with redrive policy
          const resources = this.builder.getResources()
          const existingQueue = resources[logicalId]
          if (existingQueue?.Properties) {
            existingQueue.Properties.RedrivePolicy = updatedSourceQueue.Properties?.RedrivePolicy
          }
        }

        // Lambda trigger (Event Source Mapping)
        if (queueConfig.trigger) {
          const triggerConfig = queueConfig.trigger
          const functionLogicalId = `${slug}${env}${triggerConfig.functionName}`.replace(/[^a-zA-Z0-9]/g, '')

          const eventSourceMapping = {
            Type: 'AWS::Lambda::EventSourceMapping',
            Properties: {
              EventSourceArn: { 'Fn::GetAtt': [logicalId, 'Arn'] },
              FunctionName: { Ref: functionLogicalId },
              BatchSize: triggerConfig.batchSize || 10,
              MaximumBatchingWindowInSeconds: triggerConfig.batchWindow || 0,
              Enabled: true,
              ...(triggerConfig.reportBatchItemFailures !== false && {
                FunctionResponseTypes: ['ReportBatchItemFailures'],
              }),
              ...(triggerConfig.maxConcurrency && {
                ScalingConfig: {
                  MaximumConcurrency: triggerConfig.maxConcurrency,
                },
              }),
              ...(triggerConfig.filterPattern && {
                FilterCriteria: {
                  Filters: [{ Pattern: JSON.stringify(triggerConfig.filterPattern) }],
                },
              }),
            },
            DependsOn: [logicalId, functionLogicalId],
          }

          this.builder.addResource(`${logicalId}Trigger`, eventSourceMapping as any)
        }

        // CloudWatch Alarms
        if (queueConfig.alarms?.enabled) {
          const alarmsConfig = queueConfig.alarms

          // Create SNS topic for notifications if emails are provided
          let alarmTopicArn = alarmsConfig.notificationTopicArn
          if (!alarmTopicArn && alarmsConfig.notificationEmails?.length) {
            const topicLogicalId = `${logicalId}AlarmTopic`
            this.builder.addResource(topicLogicalId, {
              Type: 'AWS::SNS::Topic',
              Properties: {
                TopicName: `${slug}-${env}-${name}-alarms`,
                DisplayName: `${name} Queue Alarms`,
              },
            } as any)

            // Add email subscriptions
            alarmsConfig.notificationEmails.forEach((email, idx) => {
              this.builder.addResource(`${topicLogicalId}Sub${idx}`, {
                Type: 'AWS::SNS::Subscription',
                Properties: {
                  TopicArn: { Ref: topicLogicalId },
                  Protocol: 'email',
                  Endpoint: email,
                },
              } as any)
            })

            alarmTopicArn = { Ref: topicLogicalId } as any
          }

          // Queue depth alarm
          const depthThreshold = alarmsConfig.queueDepthThreshold || 1000
          this.builder.addResource(`${logicalId}DepthAlarm`, {
            Type: 'AWS::CloudWatch::Alarm',
            Properties: {
              AlarmName: `${slug}-${env}-${name}-queue-depth`,
              AlarmDescription: `Queue ${name} depth exceeds ${depthThreshold} messages`,
              MetricName: 'ApproximateNumberOfMessagesVisible',
              Namespace: 'AWS/SQS',
              Statistic: 'Average',
              Period: 300,
              EvaluationPeriods: 2,
              Threshold: depthThreshold,
              ComparisonOperator: 'GreaterThanThreshold',
              Dimensions: [{ Name: 'QueueName', Value: { 'Fn::GetAtt': [logicalId, 'QueueName'] } }],
              ...(alarmTopicArn && { AlarmActions: [alarmTopicArn], OKActions: [alarmTopicArn] }),
            },
          } as any)

          // Message age alarm
          const ageThreshold = alarmsConfig.messageAgeThreshold || 3600
          this.builder.addResource(`${logicalId}AgeAlarm`, {
            Type: 'AWS::CloudWatch::Alarm',
            Properties: {
              AlarmName: `${slug}-${env}-${name}-message-age`,
              AlarmDescription: `Queue ${name} oldest message exceeds ${ageThreshold} seconds`,
              MetricName: 'ApproximateAgeOfOldestMessage',
              Namespace: 'AWS/SQS',
              Statistic: 'Maximum',
              Period: 300,
              EvaluationPeriods: 2,
              Threshold: ageThreshold,
              ComparisonOperator: 'GreaterThanThreshold',
              Dimensions: [{ Name: 'QueueName', Value: { 'Fn::GetAtt': [logicalId, 'QueueName'] } }],
              ...(alarmTopicArn && { AlarmActions: [alarmTopicArn], OKActions: [alarmTopicArn] }),
            },
          } as any)

          // DLQ alarm (if DLQ is enabled)
          if (dlqLogicalId && alarmsConfig.dlqAlarm !== false) {
            this.builder.addResource(`${dlqLogicalId}Alarm`, {
              Type: 'AWS::CloudWatch::Alarm',
              Properties: {
                AlarmName: `${slug}-${env}-${name}-dlq-messages`,
                AlarmDescription: `Dead letter queue for ${name} has messages`,
                MetricName: 'ApproximateNumberOfMessagesVisible',
                Namespace: 'AWS/SQS',
                Statistic: 'Sum',
                Period: 300,
                EvaluationPeriods: 1,
                Threshold: 0,
                ComparisonOperator: 'GreaterThanThreshold',
                Dimensions: [{ Name: 'QueueName', Value: { 'Fn::GetAtt': [dlqLogicalId, 'QueueName'] } }],
                ...(alarmTopicArn && { AlarmActions: [alarmTopicArn] }),
              },
            } as any)
          }
        }

        // SNS Subscription
        if (queueConfig.subscribe) {
          const subConfig = queueConfig.subscribe

          // Determine topic ARN
          let topicArn = subConfig.topicArn
          if (!topicArn && subConfig.topicName) {
            // Reference existing topic in the stack
            topicArn = { Ref: subConfig.topicName } as any
          }

          if (topicArn) {
            // Queue policy to allow SNS to send messages
            this.builder.addResource(`${logicalId}SnsPolicy`, {
              Type: 'AWS::SQS::QueuePolicy',
              Properties: {
                Queues: [{ Ref: logicalId }],
                PolicyDocument: {
                  Version: '2012-10-17',
                  Statement: [
                    {
                      Effect: 'Allow',
                      Principal: { Service: 'sns.amazonaws.com' },
                      Action: 'sqs:SendMessage',
                      Resource: { 'Fn::GetAtt': [logicalId, 'Arn'] },
                      Condition: {
                        ArnEquals: { 'aws:SourceArn': topicArn },
                      },
                    },
                  ],
                },
              },
            } as any)

            // SNS Subscription
            const subscriptionProps: Record<string, any> = {
              TopicArn: topicArn,
              Protocol: 'sqs',
              Endpoint: { 'Fn::GetAtt': [logicalId, 'Arn'] },
              RawMessageDelivery: subConfig.rawMessageDelivery || false,
            }

            if (subConfig.filterPolicy) {
              subscriptionProps.FilterPolicy = subConfig.filterPolicy
              subscriptionProps.FilterPolicyScope = subConfig.filterPolicyScope || 'MessageAttributes'
            }

            this.builder.addResource(`${logicalId}SnsSub`, {
              Type: 'AWS::SNS::Subscription',
              Properties: subscriptionProps,
              DependsOn: `${logicalId}SnsPolicy`,
            } as any)
          }
        }
      }
    }

    // Realtime (WebSocket)
    if (this.mergedConfig.infrastructure?.realtime?.enabled) {
      const realtimeMode = this.mergedConfig.infrastructure.realtime.mode || 'serverless'
      if (realtimeMode === 'server') {
        this.generateRealtimeServerResources(slug, env)
      } else {
        this.generateRealtimeResources(slug, env)
      }
    }

    // Redirects (domain + path)
    const redirectsConfig = this.mergedConfig.infrastructure?.redirects
    if (redirectsConfig) {
      const targetDomain = redirectsConfig.target || this.mergedConfig.infrastructure?.dns?.domain || ''
      const protocol = redirectsConfig.protocol || 'https'

      // Domain redirects — each source domain gets an S3 redirect bucket
      if (redirectsConfig.domains?.length && targetDomain) {
        for (const sourceDomain of redirectsConfig.domains) {
          const { bucket, bucketPolicy, logicalId, policyLogicalId } = Redirects.createDomainRedirectBucket({
            slug,
            environment: env,
            sourceDomain,
            targetDomain,
            protocol,
          })

          this.builder.addResource(logicalId, bucket)
          this.builder.addResource(policyLogicalId, bucketPolicy)
        }
      }

      // Path redirects — CloudFront Function for URL rewrites
      if (redirectsConfig.paths && Object.keys(redirectsConfig.paths).length > 0) {
        const rules = Redirects.fromMapping(redirectsConfig.paths, {
          statusCode: redirectsConfig.statusCode || 301,
        })

        const { function: redirectFn, logicalId } = Redirects.createPathRedirectFunction({
          slug,
          environment: env,
          rules,
        })

        this.builder.addResource(logicalId, redirectFn)
      }
    }

    // Monitoring
    if (this.mergedConfig.infrastructure?.monitoring?.alarms) {
      // An alarm that names no metric watches the stack's own compute: EC2
      // CPU in server mode, Lambda errors in serverless mode.
      const serverMode = resolveDeploymentMode(this.mergedConfig) === 'server'
      for (const [name, alarmConfig] of Object.entries(this.mergedConfig.infrastructure.monitoring.alarms)) {
        const { alarm, logicalId } = Monitoring.createAlarm({
          slug,
          environment: env,
          alarmName: `${slug}-${env}-${name}`,
          metricName: alarmConfig.metricName || (serverMode ? 'CPUUtilization' : 'Errors'),
          namespace: alarmConfig.namespace || (serverMode ? 'AWS/EC2' : 'AWS/Lambda'),
          threshold: alarmConfig.threshold || 1,
          comparisonOperator: (alarmConfig.comparisonOperator || 'GreaterThanThreshold') as 'GreaterThanThreshold',
        })

        this.builder.addResource(logicalId, alarm)
      }
    }

    // CloudTrail, GuardDuty, AWS Config, and VPC Flow Logs security stacks (stacksjs/stacks#3619, #3620, #3621)
    const securityConfig = this.mergedConfig.infrastructure?.security
    const networkConfig = this.mergedConfig.infrastructure?.network
    const cloudtrailSetting = securityConfig?.cloudtrail
    const guardDutySetting = securityConfig?.guardDuty
    const awsConfigSetting = securityConfig?.awsConfig
    const flowLogsSetting = networkConfig?.flowLogs

    const cloudtrailConfig = cloudtrailSetting === true
      ? {}
      : (typeof cloudtrailSetting === 'object' && cloudtrailSetting !== null && cloudtrailSetting.enabled !== false)
          ? cloudtrailSetting
          : undefined
    const guardDutyConfig = guardDutySetting === true
      ? {}
      : (typeof guardDutySetting === 'object' && guardDutySetting !== null && guardDutySetting.enabled !== false)
          ? guardDutySetting
          : undefined
    const awsConfigConfig = awsConfigSetting === true
      ? {}
      : (typeof awsConfigSetting === 'object' && awsConfigSetting !== null && awsConfigSetting.enabled !== false)
          ? awsConfigSetting
          : undefined
    const flowLogsConfig = flowLogsSetting === true
      ? {}
      : (typeof flowLogsSetting === 'object' && flowLogsSetting !== null && flowLogsSetting.enabled !== false)
          ? flowLogsSetting
          : undefined

    const hasOrWillHaveVpc = Boolean(
      this.builder.hasResource('VPC')
      || this.mergedConfig.infrastructure?.cache
      || this.mergedConfig.infrastructure?.fileSystem
      || this.mergedConfig.infrastructure?.search,
    )
    if (flowLogsConfig && hasOrWillHaveVpc) {
      this.generateNetworkInfrastructure(slug, env)
    }

    const cloudtrailEnabled = cloudtrailConfig !== undefined
    const guardDutyEnabled = guardDutyConfig !== undefined
    const awsConfigEnabled = awsConfigConfig !== undefined
    const flowLogsEnabled = Boolean(flowLogsConfig && this.builder.hasResource('VPC'))

    const guardDutyUsesSharedTopic = Boolean(guardDutyEnabled && !guardDutyConfig?.alarmTopicArn)
    const awsConfigUsesSharedTopic = Boolean(awsConfigEnabled && !awsConfigConfig?.alarmTopicArn)
    const awsConfigUsesSharedKms = Boolean(awsConfigEnabled && !awsConfigConfig?.kmsKeyArn)
    const flowLogsUsesSharedKms = Boolean(flowLogsEnabled && !flowLogsConfig?.kmsKeyArn)

    let sharedKmsKeyRef: string | Record<string, unknown> | undefined
    let sharedAlarmTopicRef: string | Record<string, unknown> | undefined
    let sharedAlarmTopicId: string | undefined
    let topicPolicyAlreadyCreated = false

    if (cloudtrailEnabled && cloudtrailConfig) {
      const extraAlarmEmails: string[] = []
      if (guardDutyUsesSharedTopic && guardDutyConfig?.alarmEmails)
        extraAlarmEmails.push(...guardDutyConfig.alarmEmails)
      if (awsConfigUsesSharedTopic && awsConfigConfig?.alarmEmails)
        extraAlarmEmails.push(...awsConfigConfig.alarmEmails)

      const extraLogGroupArns: Array<Record<string, unknown>> = []
      if (flowLogsUsesSharedKms && flowLogsConfig && !cloudtrailConfig.kmsKeyArn) {
        const flowLogGroupName = resolveVpcFlowLogGroupName(slug, env, flowLogsConfig)
        extraLogGroupArns.push({
          'Fn::Sub': `arn:\${AWS::Partition}:logs:\${AWS::Region}:\${AWS::AccountId}:log-group:${flowLogGroupName}`,
        })
      }

      const built = buildCloudTrailStack({
        slug,
        environment: env,
        config: cloudtrailConfig,
        allowEventBridgeKms: Boolean((guardDutyUsesSharedTopic || awsConfigUsesSharedTopic) && !cloudtrailConfig.alarmTopicArn),
        allowAwsConfigKms: Boolean(awsConfigUsesSharedKms && !cloudtrailConfig.kmsKeyArn),
        extraAlarmEmails,
        extraLogGroupArns,
      })
      for (const [logicalId, resource] of Object.entries(built.resources)) {
        this.builder.addResource(logicalId, resource)
      }
      for (const [outputId, output] of Object.entries(built.outputs)) {
        this.builder.addOutput(outputId, output as any)
      }
      sharedKmsKeyRef = built.kmsKeyRef
      sharedAlarmTopicRef = built.alarmTopicRef
      sharedAlarmTopicId = built.logicalIds.alarmTopic
    }

    if (guardDutyEnabled && guardDutyConfig) {
      const extraAlarmEmails = (!sharedAlarmTopicRef && awsConfigUsesSharedTopic && awsConfigConfig?.alarmEmails)
        ? awsConfigConfig.alarmEmails
        : undefined
      const built = buildGuardDutyStack({
        slug,
        environment: env,
        config: guardDutyConfig,
        sharedKmsKeyRef,
        sharedAlarmTopicRef,
        sharedAlarmTopicId,
        topicPolicyAlreadyCreated,
        allowAwsConfigKms: Boolean(!sharedKmsKeyRef && awsConfigUsesSharedKms),
        extraAlarmEmails,
      })
      for (const [logicalId, resource] of Object.entries(built.resources)) {
        this.builder.addResource(logicalId, resource)
      }
      for (const [outputId, output] of Object.entries(built.outputs)) {
        this.builder.addOutput(outputId, output as any)
      }
      if (!sharedKmsKeyRef && built.kmsKeyRef)
        sharedKmsKeyRef = built.kmsKeyRef
      if (!sharedAlarmTopicRef && built.logicalIds.alarmTopic) {
        sharedAlarmTopicRef = built.alarmTopicRef
        sharedAlarmTopicId = built.logicalIds.alarmTopic
      }
      if (built.logicalIds.alarmTopicPolicy)
        topicPolicyAlreadyCreated = true
    }

    if (awsConfigEnabled && awsConfigConfig) {
      const built = buildAwsConfigStack({
        slug,
        environment: env,
        config: awsConfigConfig,
        sharedKmsKeyRef,
        sharedAlarmTopicRef,
        sharedAlarmTopicId,
        topicPolicyAlreadyCreated,
      })
      for (const [logicalId, resource] of Object.entries(built.resources)) {
        this.builder.addResource(logicalId, resource)
      }
      for (const [outputId, output] of Object.entries(built.outputs)) {
        this.builder.addOutput(outputId, output as any)
      }
    }

    if (flowLogsEnabled && flowLogsConfig) {
      const built = buildVpcFlowLogsStack({
        slug,
        environment: env,
        vpcLogicalId: 'VPC',
        config: flowLogsConfig,
        sharedKmsKeyRef: cloudtrailEnabled ? sharedKmsKeyRef : undefined,
      })
      for (const [logicalId, resource] of Object.entries(built.resources)) {
        this.builder.addResource(logicalId, resource)
      }
      for (const [outputId, output] of Object.entries(built.outputs)) {
        this.builder.addOutput(outputId, output as any)
      }
    }

    // Cache (ElastiCache Redis/Memcached)
    const cacheConfig = this.mergedConfig.infrastructure?.cache
    if (cacheConfig) {
      const cacheType = cacheConfig.type || 'redis'

      if (cacheType === 'redis') {
        // Ensure VPC exists for cache subnet group
        this.generateNetworkInfrastructure(slug, env)

        const redisConfig = cacheConfig.redis || {}
        const { replicationGroup, subnetGroup, logicalId, subnetGroupId } = Cache.createRedis({
          slug,
          environment: env,
          nodeType: redisConfig.nodeType || cacheConfig.nodeType || 'cache.t3.micro',
          engineVersion: redisConfig.engineVersion || '7.1',
          port: redisConfig.port || 6379,
          numCacheClusters: redisConfig.numCacheNodes || 2,
          automaticFailover: redisConfig.automaticFailoverEnabled !== false,
          atRestEncryption: true,
          transitEncryption: true,
          snapshotRetentionDays: redisConfig.snapshotRetentionLimit || 7,
          snapshotWindow: redisConfig.snapshotWindow,
          subnetIds: this.appTierSubnets() as unknown as string[],
        })

        this.builder.addResource(logicalId, replicationGroup)
        if (subnetGroup && subnetGroupId) {
          this.builder.addResource(subnetGroupId, subnetGroup)
        }

        this.builder.addOutput('CacheEndpoint', {
          Value: { 'Fn::GetAtt': [logicalId, 'PrimaryEndPoint.Address'] } as any,
          Description: 'Redis primary endpoint address',
        })
        this.builder.addOutput('CachePort', {
          Value: { 'Fn::GetAtt': [logicalId, 'PrimaryEndPoint.Port'] } as any,
          Description: 'Redis primary endpoint port',
        })
      } else if (cacheType === 'memcached') {
        this.generateNetworkInfrastructure(slug, env)

        const mcConfig = cacheConfig.elasticache || {}
        const { cluster, subnetGroup, logicalId, subnetGroupId } = Cache.createMemcached({
          slug,
          environment: env,
          nodeType: mcConfig.nodeType || cacheConfig.nodeType || 'cache.t3.micro',
          engineVersion: mcConfig.engineVersion || '1.6.22',
          numCacheNodes: mcConfig.numCacheNodes || 2,
          subnetIds: this.appTierSubnets() as unknown as string[],
        })

        this.builder.addResource(logicalId, cluster)
        if (subnetGroup && subnetGroupId) {
          this.builder.addResource(subnetGroupId, subnetGroup)
        }

        this.builder.addOutput('CacheEndpoint', {
          Value: { 'Fn::GetAtt': [logicalId, 'ConfigurationEndpoint.Address'] } as any,
          Description: 'Memcached configuration endpoint address',
        })
      }
    }

    // Email (SES)
    const emailConfig = this.mergedConfig.infrastructure?.email
    if (emailConfig) {
      const domain = emailConfig.domain || this.mergedConfig.infrastructure?.dns?.domain
      if (domain) {
        // Verify domain identity
        const { emailIdentity, logicalId: identityLogicalId } = Email.verifyDomain({
          domain,
          slug,
          environment: env,
          enableDkim: emailConfig.enableDkim !== false,
          dkimKeyLength: emailConfig.dkimKeyLength || 'RSA_2048_BIT',
        })
        this.builder.addResource(identityLogicalId, emailIdentity)

        // Create configuration set
        if (emailConfig.configurationSet !== false) {
          const { configurationSet, logicalId: configSetLogicalId } = Email.createConfigurationSet({
            slug,
            environment: env,
          })
          this.builder.addResource(configSetLogicalId, configurationSet)
        }

        // DNS records (SPF, DKIM, DMARC) if hosted zone is available
        const hostedZoneId = emailConfig.hostedZoneId || this.mergedConfig.infrastructure?.dns?.hostedZoneId
        if (hostedZoneId) {
          // DKIM CNAME records (using Fn::GetAtt to reference tokens from the SES identity)
          if (emailConfig.enableDkim !== false) {
            for (let i = 1; i <= 3; i++) {
              const dkimLogicalId = `DkimRecord${i}${domain.replace(/\./g, '')}`
              this.builder.addResource(dkimLogicalId, {
                Type: 'AWS::Route53::RecordSet',
                DependsOn: [identityLogicalId],
                Properties: {
                  HostedZoneId: hostedZoneId,
                  Name: { 'Fn::GetAtt': [identityLogicalId, `DkimDNSTokenName${i}`] },
                  Type: 'CNAME',
                  TTL: 1800,
                  ResourceRecords: [{ 'Fn::GetAtt': [identityLogicalId, `DkimDNSTokenValue${i}`] }],
                },
              })
            }
          }

          const { record: spfRecord, logicalId: spfLogicalId } = Email.createSpfRecord(domain, hostedZoneId)
          this.builder.addResource(spfLogicalId, spfRecord)

          const { record: dmarcRecord, logicalId: dmarcLogicalId } = Email.createDmarcRecord(domain, hostedZoneId, {
            policy: 'none',
            reportingEmail: emailConfig.dmarcReportingEmail || `dmarc-reports@${domain}`,
          })
          this.builder.addResource(dmarcLogicalId, dmarcRecord)
        }

        this.builder.addOutput('EmailDomain', {
          Value: domain,
          Description: 'SES verified email domain',
        })

        // Inbound email pipeline (when server.enabled is true)
        const emailServerConfig = emailConfig.server
        if (emailServerConfig?.enabled && hostedZoneId) {
          const region = this.mergedConfig.environments[env]?.region || this.mergedConfig.project.region || 'us-east-1'
          const emailBucketName = `${slug}-${env}-email`

          // Create IAM role for email Lambda functions
          const { role, policy, roleLogicalId, policyLogicalId } = Email.createEmailLambdaRole({
            slug,
            environment: env,
            s3BucketArn: `arn:aws:s3:::${emailBucketName}`,
            sesIdentityArn: `arn:aws:ses:${region}:*:identity/${domain}`,
          })
          this.builder.addResource(roleLogicalId, role)
          this.builder.addResource(policyLogicalId, policy)

          // Create inbound email Lambda
          const {
            function: inboundLambda,
            permission,
            logicalId: inboundId,
            permissionLogicalId,
          } = Email.createInboundEmailLambda({
            slug,
            environment: env,
            roleArn: { 'Fn::GetAtt': [roleLogicalId, 'Arn'] } as unknown as string,
            s3BucketName: emailBucketName,
            organizedPrefix: 'mailboxes/',
          })
          this.builder.addResource(inboundId, inboundLambda)
          this.builder.addResource(permissionLogicalId, permission)

          // Create receipt rule set, receipt rule, and MX record
          const inboundSetup = Email.createInboundEmailSetup({
            slug,
            environment: env,
            domain,
            s3BucketName: emailBucketName,
            s3KeyPrefix: 'inbox/',
            region,
            hostedZoneId,
            lambdaFunctionArn: { 'Fn::GetAtt': [inboundId, 'Arn'] } as unknown as string,
            scanEnabled: emailServerConfig.scan !== false,
          })
          for (const [id, resource] of Object.entries(inboundSetup.resources)) {
            // SES receipt rule must wait for Lambda permission to exist
            if ((resource as any).Type === 'AWS::SES::ReceiptRule') {
              ;(resource as any).DependsOn = [permissionLogicalId, inboundId]
            }
            this.builder.addResource(id, resource)
          }

          this.builder.addOutput('InboundEmailLambda', {
            Value: { Ref: inboundId } as any,
            Description: 'Inbound email processing Lambda function',
          })

          this.builder.addOutput('EmailBucket', {
            Value: emailBucketName,
            Description: 'S3 bucket for email storage',
          })

          // Create mail.{domain} A record pointing to the app server's EIP
          const appEipLogicalId = this.serverEipLogicalIds.get('app')
          if (appEipLogicalId && hostedZoneId) {
            const mailSubdomain = (emailServerConfig as any)?.subdomain || 'mail'
            const mailDomain = `${mailSubdomain}.${domain}`
            const safeMailName = mailDomain.replace(/[^a-zA-Z0-9]/g, '')

            this.builder.addResource(`${safeMailName}ARecord`, {
              Type: 'AWS::Route53::RecordSet',
              Properties: {
                HostedZoneId: hostedZoneId,
                Name: mailDomain,
                Type: 'A',
                TTL: '300',
                ResourceRecords: [{ Ref: appEipLogicalId }],
              },
            } as any)
          }

          this.builder.addOutput('MailHost', {
            Value: `mail.${domain}`,
            Description: 'Mail server hostname for SMTP/IMAP clients',
          })
        }
      }
    }

    // Search (OpenSearch)
    const searchConfig = this.mergedConfig.infrastructure?.search
    if (searchConfig) {
      const searchVpc = searchConfig.vpc
        ? {
            subnetIds: [{ Ref: 'PublicSubnet1' } as unknown as string],
            securityGroupIds: [] as string[],
          }
        : undefined

      if (searchVpc) {
        this.generateNetworkInfrastructure(slug, env)
      }

      const { domain: searchDomain, logicalId: searchLogicalId } = Search.createDomain({
        slug,
        environment: env,
        engineVersion: searchConfig.engineVersion || 'OpenSearch_2.11',
        instanceType: searchConfig.instanceType || 't3.small.search',
        instanceCount: searchConfig.instanceCount || 1,
        volumeSize: searchConfig.volumeSize || 10,
        volumeType: searchConfig.volumeType || 'gp3',
        dedicatedMaster: searchConfig.dedicatedMaster || false,
        dedicatedMasterType: searchConfig.dedicatedMasterType,
        dedicatedMasterCount: searchConfig.dedicatedMasterCount || 3,
        multiAz: searchConfig.multiAz || false,
        encryption: searchConfig.encryption || { atRest: true, nodeToNode: true },
        advancedSecurity: searchConfig.advancedSecurity,
        autoTune: searchConfig.autoTune !== false,
        vpc: searchVpc,
      })

      this.builder.addResource(searchLogicalId, searchDomain)

      this.builder.addOutput('SearchDomainEndpoint', {
        Value: { 'Fn::GetAtt': [searchLogicalId, 'DomainEndpoint'] } as any,
        Description: 'OpenSearch domain endpoint',
      })
      this.builder.addOutput('SearchDomainArn', {
        Value: { 'Fn::GetAtt': [searchLogicalId, 'Arn'] } as any,
        Description: 'OpenSearch domain ARN',
      })
    }

    // File System (EFS)
    const fileSystemConfig = this.mergedConfig.infrastructure?.fileSystem
    if (fileSystemConfig && Object.keys(fileSystemConfig).length > 0) {
      this.generateNetworkInfrastructure(slug, env)

      for (const [name, fsConfig] of Object.entries(fileSystemConfig)) {
        // Create the EFS file system
        const { fileSystem, logicalId: fsLogicalId } = FileSystem.createFileSystem({
          slug: `${slug}-${name}`,
          environment: env,
          encrypted: fsConfig.encrypted !== false,
          performanceMode: fsConfig.performanceMode || 'generalPurpose',
          throughputMode: fsConfig.throughputMode || 'bursting',
          enableBackup: true,
        })

        this.builder.addResource(fsLogicalId, fileSystem)

        // Create EFS security group
        const { securityGroup, logicalId: sgLogicalId } = FileSystem.createEfsSecurityGroup({
          slug: `${slug}-${name}`,
          environment: env,
          vpcId: { Ref: 'VPC' } as unknown as string,
          sourceCidrBlocks: ['10.0.0.0/16'],
        })

        this.builder.addResource(sgLogicalId, securityGroup)

        // Create mount targets in each subnet
        const { mountTargets, logicalIds: mtLogicalIds } = FileSystem.createMultiAzMountTargets(fsLogicalId, {
          slug: `${slug}-${name}`,
          environment: env,
          subnetIds: this.appTierSubnets() as unknown as string[],
          securityGroupId: { Ref: sgLogicalId } as unknown as string,
        })

        for (let i = 0; i < mountTargets.length; i++) {
          this.builder.addResource(mtLogicalIds[i], mountTargets[i])
        }

        this.builder.addOutput(`${name}FileSystemId`, {
          Value: { Ref: fsLogicalId },
          Description: `EFS file system ID for ${name}`,
        })
      }
    }

    // AI (Bedrock)
    const aiConfig = this.mergedConfig.infrastructure?.ai
    if (aiConfig) {
      const service = aiConfig.service || 'ecs'
      const models = aiConfig.models || ['*']
      const allowStreaming = aiConfig.allowStreaming !== false

      let result: { role: any; logicalId: string }

      if (service === 'ecs') {
        result = AI.enableBedrockForEcs({
          slug,
          environment: env,
          models,
          allowStreaming,
        })
      } else if (service === 'ec2') {
        result = AI.enableBedrockForEc2({
          slug,
          environment: env,
          models,
          allowStreaming,
        })
      } else if (service === 'lambda') {
        result = AI.enableBedrockForLambda({
          slug,
          environment: env,
          models,
          allowStreaming,
        })
      } else {
        // Custom service principal
        result = AI.createBedrockRole(service, {
          slug,
          environment: env,
          models,
          allowStreaming,
        })
      }

      this.builder.addResource(result.logicalId, result.role)

      // Also create a standalone policy if async invocation is needed
      if (aiConfig.allowAsync) {
        const { policy, logicalId: policyLogicalId } = AI.createBedrockPolicy({
          slug,
          environment: env,
          models,
          allowStreaming,
          allowAsync: true,
        })
        this.builder.addResource(policyLogicalId, policy)
      }

      this.builder.addOutput('BedrockRoleArn', {
        Value: { 'Fn::GetAtt': [result.logicalId, 'Arn'] } as any,
        Description: 'IAM role ARN with Bedrock permissions',
      })
    }
  }

  /**
   * Generate Realtime (WebSocket) infrastructure
   * Creates API Gateway WebSocket API, Lambda handlers, DynamoDB tables
   */
  private generateRealtimeResources(slug: string, env: typeof this.environment): void {
    const config = this.mergedConfig.infrastructure?.realtime
    if (!config) return

    const apiName = config.name || `${slug}-${env}-realtime`
    const scalingConfig = config.scaling || {}
    const storageConfig = config.storage || { type: 'dynamodb' }
    const handlerMemory = scalingConfig.handlerMemory || 256
    const handlerTimeout = scalingConfig.handlerTimeout || 30

    // ========================================
    // DynamoDB Tables for Connection Management
    // ========================================
    const connectionsTableId = `${slug}${env}RealtimeConnections`.replace(/[^a-zA-Z0-9]/g, '')
    const channelsTableId = `${slug}${env}RealtimeChannels`.replace(/[^a-zA-Z0-9]/g, '')

    if (storageConfig.type === 'dynamodb') {
      const dynamoConfig = storageConfig.dynamodb || {}
      const billingMode = dynamoConfig.billingMode || 'PAY_PER_REQUEST'

      // Connections table - stores active WebSocket connections
      this.builder.addResource(connectionsTableId, {
        Type: 'AWS::DynamoDB::Table',
        Properties: {
          TableName: `${slug}-${env}-realtime-connections`,
          BillingMode: billingMode,
          AttributeDefinitions: [
            { AttributeName: 'connectionId', AttributeType: 'S' },
            { AttributeName: 'userId', AttributeType: 'S' },
          ],
          KeySchema: [{ AttributeName: 'connectionId', KeyType: 'HASH' }],
          GlobalSecondaryIndexes: [
            {
              IndexName: 'userId-index',
              KeySchema: [{ AttributeName: 'userId', KeyType: 'HASH' }],
              Projection: { ProjectionType: 'ALL' },
              ...(billingMode === 'PROVISIONED' && {
                ProvisionedThroughput: {
                  ReadCapacityUnits: dynamoConfig.readCapacity || 5,
                  WriteCapacityUnits: dynamoConfig.writeCapacity || 5,
                },
              }),
            },
          ],
          TimeToLiveSpecification: {
            AttributeName: 'ttl',
            Enabled: true,
          },
          ...(billingMode === 'PROVISIONED' && {
            ProvisionedThroughput: {
              ReadCapacityUnits: dynamoConfig.readCapacity || 5,
              WriteCapacityUnits: dynamoConfig.writeCapacity || 5,
            },
          }),
          ...(dynamoConfig.pointInTimeRecovery && {
            PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
          }),
          Tags: [
            { Key: 'Name', Value: `${slug}-${env}-realtime-connections` },
            { Key: 'Environment', Value: env },
          ],
        },
      } as any)

      // Channels table - stores channel subscriptions
      this.builder.addResource(channelsTableId, {
        Type: 'AWS::DynamoDB::Table',
        Properties: {
          TableName: `${slug}-${env}-realtime-channels`,
          BillingMode: billingMode,
          AttributeDefinitions: [
            { AttributeName: 'channel', AttributeType: 'S' },
            { AttributeName: 'connectionId', AttributeType: 'S' },
          ],
          KeySchema: [
            { AttributeName: 'channel', KeyType: 'HASH' },
            { AttributeName: 'connectionId', KeyType: 'RANGE' },
          ],
          GlobalSecondaryIndexes: [
            {
              IndexName: 'connectionId-index',
              KeySchema: [{ AttributeName: 'connectionId', KeyType: 'HASH' }],
              Projection: { ProjectionType: 'ALL' },
              ...(billingMode === 'PROVISIONED' && {
                ProvisionedThroughput: {
                  ReadCapacityUnits: dynamoConfig.readCapacity || 5,
                  WriteCapacityUnits: dynamoConfig.writeCapacity || 5,
                },
              }),
            },
          ],
          TimeToLiveSpecification: {
            AttributeName: 'ttl',
            Enabled: true,
          },
          ...(billingMode === 'PROVISIONED' && {
            ProvisionedThroughput: {
              ReadCapacityUnits: dynamoConfig.readCapacity || 5,
              WriteCapacityUnits: dynamoConfig.writeCapacity || 5,
            },
          }),
          Tags: [
            { Key: 'Name', Value: `${slug}-${env}-realtime-channels` },
            { Key: 'Environment', Value: env },
          ],
        },
      } as any)
    }

    // ========================================
    // IAM Role for WebSocket Handlers
    // ========================================
    const roleId = `${slug}${env}RealtimeRole`.replace(/[^a-zA-Z0-9]/g, '')

    this.builder.addResource(roleId, {
      Type: 'AWS::IAM::Role',
      Properties: {
        RoleName: `${slug}-${env}-realtime-handler-role`,
        AssumeRolePolicyDocument: {
          Version: '2012-10-17',
          Statement: [
            {
              Effect: 'Allow',
              Principal: { Service: 'lambda.amazonaws.com' },
              Action: 'sts:AssumeRole',
            },
          ],
        },
        ManagedPolicyArns: ['arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole'],
        Policies: [
          {
            PolicyName: 'RealtimeHandlerPolicy',
            PolicyDocument: {
              Version: '2012-10-17',
              Statement: [
                {
                  Effect: 'Allow',
                  Action: [
                    'dynamodb:GetItem',
                    'dynamodb:PutItem',
                    'dynamodb:DeleteItem',
                    'dynamodb:Query',
                    'dynamodb:Scan',
                    'dynamodb:UpdateItem',
                  ],
                  Resource: [
                    { 'Fn::GetAtt': [connectionsTableId, 'Arn'] },
                    { 'Fn::Sub': `\${${connectionsTableId}.Arn}/index/*` },
                    { 'Fn::GetAtt': [channelsTableId, 'Arn'] },
                    { 'Fn::Sub': `\${${channelsTableId}.Arn}/index/*` },
                  ],
                },
                {
                  Effect: 'Allow',
                  Action: 'execute-api:ManageConnections',
                  Resource: { 'Fn::Sub': 'arn:aws:execute-api:${AWS::Region}:${AWS::AccountId}:*/*' },
                },
              ],
            },
          },
        ],
      },
    } as any)

    // ========================================
    // Lambda Handlers for WebSocket Routes
    // ========================================
    const connectHandlerId = `${slug}${env}RealtimeConnect`.replace(/[^a-zA-Z0-9]/g, '')
    const disconnectHandlerId = `${slug}${env}RealtimeDisconnect`.replace(/[^a-zA-Z0-9]/g, '')
    const messageHandlerId = `${slug}${env}RealtimeMessage`.replace(/[^a-zA-Z0-9]/g, '')

    // $connect handler
    this.builder.addResource(connectHandlerId, {
      Type: 'AWS::Lambda::Function',
      Properties: {
        FunctionName: `${slug}-${env}-realtime-connect`,
        Runtime: 'nodejs20.x',
        Handler: 'index.handler',
        Role: { 'Fn::GetAtt': [roleId, 'Arn'] },
        MemorySize: handlerMemory,
        Timeout: handlerTimeout,
        Environment: {
          Variables: {
            CONNECTIONS_TABLE: { Ref: connectionsTableId },
            CHANNELS_TABLE: { Ref: channelsTableId },
            ENVIRONMENT: env,
          },
        },
        Code: {
          ZipFile: this.generateConnectHandlerCode(),
        },
      },
      DependsOn: [roleId, connectionsTableId],
    } as any)

    // $disconnect handler
    this.builder.addResource(disconnectHandlerId, {
      Type: 'AWS::Lambda::Function',
      Properties: {
        FunctionName: `${slug}-${env}-realtime-disconnect`,
        Runtime: 'nodejs20.x',
        Handler: 'index.handler',
        Role: { 'Fn::GetAtt': [roleId, 'Arn'] },
        MemorySize: handlerMemory,
        Timeout: handlerTimeout,
        Environment: {
          Variables: {
            CONNECTIONS_TABLE: { Ref: connectionsTableId },
            CHANNELS_TABLE: { Ref: channelsTableId },
            ENVIRONMENT: env,
          },
        },
        Code: {
          ZipFile: this.generateDisconnectHandlerCode(),
        },
      },
      DependsOn: [roleId, connectionsTableId, channelsTableId],
    } as any)

    // $default (message) handler
    this.builder.addResource(messageHandlerId, {
      Type: 'AWS::Lambda::Function',
      Properties: {
        FunctionName: `${slug}-${env}-realtime-message`,
        Runtime: 'nodejs20.x',
        Handler: 'index.handler',
        Role: { 'Fn::GetAtt': [roleId, 'Arn'] },
        MemorySize: handlerMemory,
        Timeout: handlerTimeout,
        Environment: {
          Variables: {
            CONNECTIONS_TABLE: { Ref: connectionsTableId },
            CHANNELS_TABLE: { Ref: channelsTableId },
            ENVIRONMENT: env,
          },
        },
        Code: {
          ZipFile: this.generateMessageHandlerCode(),
        },
      },
      DependsOn: [roleId, connectionsTableId, channelsTableId],
    } as any)

    // ========================================
    // API Gateway WebSocket API
    // ========================================
    const apiId = `${slug}${env}RealtimeApi`.replace(/[^a-zA-Z0-9]/g, '')

    this.builder.addResource(apiId, {
      Type: 'AWS::ApiGatewayV2::Api',
      Properties: {
        Name: apiName,
        ProtocolType: 'WEBSOCKET',
        RouteSelectionExpression: '$request.body.action',
        Tags: {
          Name: apiName,
          Environment: env,
        },
      },
    } as any)

    // Lambda permissions for API Gateway
    const connectPermId = `${connectHandlerId}Permission`
    const disconnectPermId = `${disconnectHandlerId}Permission`
    const messagePermId = `${messageHandlerId}Permission`

    this.builder.addResource(connectPermId, {
      Type: 'AWS::Lambda::Permission',
      Properties: {
        FunctionName: { Ref: connectHandlerId },
        Action: 'lambda:InvokeFunction',
        Principal: 'apigateway.amazonaws.com',
        SourceArn: { 'Fn::Sub': `arn:aws:execute-api:\${AWS::Region}:\${AWS::AccountId}:\${${apiId}}/*/$connect` },
      },
    } as any)

    this.builder.addResource(disconnectPermId, {
      Type: 'AWS::Lambda::Permission',
      Properties: {
        FunctionName: { Ref: disconnectHandlerId },
        Action: 'lambda:InvokeFunction',
        Principal: 'apigateway.amazonaws.com',
        SourceArn: { 'Fn::Sub': `arn:aws:execute-api:\${AWS::Region}:\${AWS::AccountId}:\${${apiId}}/*/$disconnect` },
      },
    } as any)

    this.builder.addResource(messagePermId, {
      Type: 'AWS::Lambda::Permission',
      Properties: {
        FunctionName: { Ref: messageHandlerId },
        Action: 'lambda:InvokeFunction',
        Principal: 'apigateway.amazonaws.com',
        SourceArn: { 'Fn::Sub': `arn:aws:execute-api:\${AWS::Region}:\${AWS::AccountId}:\${${apiId}}/*/$default` },
      },
    } as any)

    // Integrations
    const connectIntegId = `${apiId}ConnectInteg`
    const disconnectIntegId = `${apiId}DisconnectInteg`
    const messageIntegId = `${apiId}MessageInteg`

    this.builder.addResource(connectIntegId, {
      Type: 'AWS::ApiGatewayV2::Integration',
      Properties: {
        ApiId: { Ref: apiId },
        IntegrationType: 'AWS_PROXY',
        IntegrationUri: {
          'Fn::Sub': `arn:aws:apigateway:\${AWS::Region}:lambda:path/2015-03-31/functions/\${${connectHandlerId}.Arn}/invocations`,
        },
      },
    } as any)

    this.builder.addResource(disconnectIntegId, {
      Type: 'AWS::ApiGatewayV2::Integration',
      Properties: {
        ApiId: { Ref: apiId },
        IntegrationType: 'AWS_PROXY',
        IntegrationUri: {
          'Fn::Sub': `arn:aws:apigateway:\${AWS::Region}:lambda:path/2015-03-31/functions/\${${disconnectHandlerId}.Arn}/invocations`,
        },
      },
    } as any)

    this.builder.addResource(messageIntegId, {
      Type: 'AWS::ApiGatewayV2::Integration',
      Properties: {
        ApiId: { Ref: apiId },
        IntegrationType: 'AWS_PROXY',
        IntegrationUri: {
          'Fn::Sub': `arn:aws:apigateway:\${AWS::Region}:lambda:path/2015-03-31/functions/\${${messageHandlerId}.Arn}/invocations`,
        },
      },
    } as any)

    // Routes
    this.builder.addResource(`${apiId}ConnectRoute`, {
      Type: 'AWS::ApiGatewayV2::Route',
      Properties: {
        ApiId: { Ref: apiId },
        RouteKey: '$connect',
        AuthorizationType: 'NONE',
        Target: { 'Fn::Sub': `integrations/\${${connectIntegId}}` },
      },
    } as any)

    this.builder.addResource(`${apiId}DisconnectRoute`, {
      Type: 'AWS::ApiGatewayV2::Route',
      Properties: {
        ApiId: { Ref: apiId },
        RouteKey: '$disconnect',
        Target: { 'Fn::Sub': `integrations/\${${disconnectIntegId}}` },
      },
    } as any)

    this.builder.addResource(`${apiId}DefaultRoute`, {
      Type: 'AWS::ApiGatewayV2::Route',
      Properties: {
        ApiId: { Ref: apiId },
        RouteKey: '$default',
        Target: { 'Fn::Sub': `integrations/\${${messageIntegId}}` },
      },
    } as any)

    // Stage
    const stageId = `${apiId}Stage`
    this.builder.addResource(stageId, {
      Type: 'AWS::ApiGatewayV2::Stage',
      Properties: {
        ApiId: { Ref: apiId },
        StageName: env,
        AutoDeploy: true,
        DefaultRouteSettings: {
          ThrottlingBurstLimit: scalingConfig.messagesPerSecond || 1000,
          ThrottlingRateLimit: scalingConfig.messagesPerSecond || 1000,
        },
      },
    } as any)

    // ========================================
    // CloudWatch Alarms (if monitoring enabled)
    // ========================================
    if (config.monitoring?.enabled) {
      const monitoringConfig = config.monitoring
      let alarmTopicArn = monitoringConfig.notificationTopicArn

      // Create SNS topic if emails provided
      if (!alarmTopicArn && monitoringConfig.notificationEmails?.length) {
        const topicId = `${apiId}AlarmTopic`
        this.builder.addResource(topicId, {
          Type: 'AWS::SNS::Topic',
          Properties: {
            TopicName: `${slug}-${env}-realtime-alarms`,
            DisplayName: 'Realtime WebSocket Alarms',
          },
        } as any)

        monitoringConfig.notificationEmails.forEach((email, idx) => {
          this.builder.addResource(`${topicId}Sub${idx}`, {
            Type: 'AWS::SNS::Subscription',
            Properties: {
              TopicArn: { Ref: topicId },
              Protocol: 'email',
              Endpoint: email,
            },
          } as any)
        })

        alarmTopicArn = { Ref: topicId } as any
      }

      // Connection count alarm
      if (monitoringConfig.connectionThreshold) {
        this.builder.addResource(`${apiId}ConnectionAlarm`, {
          Type: 'AWS::CloudWatch::Alarm',
          Properties: {
            AlarmName: `${slug}-${env}-realtime-connections`,
            AlarmDescription: `WebSocket connections exceed ${monitoringConfig.connectionThreshold}`,
            MetricName: 'ConnectCount',
            Namespace: 'AWS/ApiGateway',
            Statistic: 'Sum',
            Period: 300,
            EvaluationPeriods: 2,
            Threshold: monitoringConfig.connectionThreshold,
            ComparisonOperator: 'GreaterThanThreshold',
            Dimensions: [{ Name: 'ApiId', Value: { Ref: apiId } }],
            ...(alarmTopicArn && { AlarmActions: [alarmTopicArn] }),
          },
        } as any)
      }

      // Error rate alarm
      if (monitoringConfig.errorThreshold) {
        this.builder.addResource(`${apiId}ErrorAlarm`, {
          Type: 'AWS::CloudWatch::Alarm',
          Properties: {
            AlarmName: `${slug}-${env}-realtime-errors`,
            AlarmDescription: `WebSocket errors exceed ${monitoringConfig.errorThreshold}/min`,
            MetricName: 'ExecutionError',
            Namespace: 'AWS/ApiGateway',
            Statistic: 'Sum',
            Period: 60,
            EvaluationPeriods: 3,
            Threshold: monitoringConfig.errorThreshold,
            ComparisonOperator: 'GreaterThanThreshold',
            Dimensions: [{ Name: 'ApiId', Value: { Ref: apiId } }],
            ...(alarmTopicArn && { AlarmActions: [alarmTopicArn] }),
          },
        } as any)
      }
    }

    // ========================================
    // Outputs
    // ========================================
    this.builder.addOutput(`${apiId}Endpoint`, {
      Description: 'WebSocket API endpoint URL',
      Value: { 'Fn::Sub': `wss://\${${apiId}}.execute-api.\${AWS::Region}.amazonaws.com/${env}` },
      Export: { Name: { 'Fn::Sub': `\${AWS::StackName}-realtime-endpoint` } as any },
    })

    this.builder.addOutput(`${apiId}Id`, {
      Description: 'WebSocket API ID',
      Value: { Ref: apiId },
      Export: { Name: { 'Fn::Sub': `\${AWS::StackName}-realtime-api-id` } as any },
    })
  }

  /**
   * Generate $connect Lambda handler code
   */
  private generateConnectHandlerCode(): string {
    return `
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');

const client = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(client);

exports.handler = async (event) => {
  const connectionId = event.requestContext.connectionId;
  const userId = event.queryStringParameters?.userId || 'anonymous';
  const ttl = Math.floor(Date.now() / 1000) + 86400; // 24 hours

  try {
    await docClient.send(new PutCommand({
      TableName: process.env.CONNECTIONS_TABLE,
      Item: {
        connectionId,
        userId,
        connectedAt: new Date().toISOString(),
        ttl,
      },
    }));

    return { statusCode: 200, body: 'Connected' };
  }
catch (error) {
    console.error('Connect error:', error);
    return { statusCode: 500, body: 'Failed to connect' };
  }
};
`.trim()
  }

  /**
   * Generate $disconnect Lambda handler code
   */
  private generateDisconnectHandlerCode(): string {
    return `
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, DeleteCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');

const client = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(client);

exports.handler = async (event) => {
  const connectionId = event.requestContext.connectionId;

  try {
    // Remove connection record
    await docClient.send(new DeleteCommand({
      TableName: process.env.CONNECTIONS_TABLE,
      Key: { connectionId },
    }));

    // Remove all channel subscriptions for this connection
    const subscriptions = await docClient.send(new QueryCommand({
      TableName: process.env.CHANNELS_TABLE,
      IndexName: 'connectionId-index',
      KeyConditionExpression: 'connectionId = :cid',
      ExpressionAttributeValues: { ':cid': connectionId },
    }));

    if (subscriptions.Items) {
      for (const sub of subscriptions.Items) {
        await docClient.send(new DeleteCommand({
          TableName: process.env.CHANNELS_TABLE,
          Key: { channel: sub.channel, connectionId },
        }));
      }
    }

    return { statusCode: 200, body: 'Disconnected' };
  }
catch (error) {
    console.error('Disconnect error:', error);
    return { statusCode: 500, body: 'Failed to disconnect' };
  }
};
`.trim()
  }

  /**
   * Generate $default (message) Lambda handler code
   */
  private generateMessageHandlerCode(): string {
    return `
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, DeleteCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { ApiGatewayManagementApiClient, PostToConnectionCommand } = require('@aws-sdk/client-apigatewaymanagementapi');

const dynamoClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(dynamoClient);

exports.handler = async (event) => {
  const connectionId = event.requestContext.connectionId;
  const endpoint = \`https://\${event.requestContext.domainName}/\${event.requestContext.stage}\`;
  const apiClient = new ApiGatewayManagementApiClient({ endpoint });

  let body;
  try {
    body = JSON.parse(event.body);
  }
catch {
    return { statusCode: 400, body: 'Invalid JSON' };
  }

  const { action, channel, data } = body;

  try {
    switch (action) {
      case 'subscribe': {
        const ttl = Math.floor(Date.now() / 1000) + 86400;
        await docClient.send(new PutCommand({
          TableName: process.env.CHANNELS_TABLE,
          Item: { channel, connectionId, subscribedAt: new Date().toISOString(), ttl },
        }));
        return { statusCode: 200, body: JSON.stringify({ action: 'subscribed', channel }) };
      }

      case 'unsubscribe': {
        await docClient.send(new DeleteCommand({
          TableName: process.env.CHANNELS_TABLE,
          Key: { channel, connectionId },
        }));
        return { statusCode: 200, body: JSON.stringify({ action: 'unsubscribed', channel }) };
      }

      case 'broadcast': {
        // Get all subscribers for the channel
        const subscribers = await docClient.send(new QueryCommand({
          TableName: process.env.CHANNELS_TABLE,
          KeyConditionExpression: 'channel = :channel',
          ExpressionAttributeValues: { ':channel': channel },
        }));

        const message = JSON.stringify({ channel, event: body.event, data });

        // Send to all subscribers
        const sendPromises = (subscribers.Items || []).map(async (sub) => {
          try {
            await apiClient.send(new PostToConnectionCommand({
              ConnectionId: sub.connectionId,
              Data: message,
            }));
          }
catch (error) {
            if (error.statusCode === 410) {
              // Connection is stale, remove it
              await docClient.send(new DeleteCommand({
                TableName: process.env.CHANNELS_TABLE,
                Key: { channel, connectionId: sub.connectionId },
              }));
            }
          }
        });

        await Promise.all(sendPromises);
        return { statusCode: 200, body: JSON.stringify({ action: 'broadcasted', channel, recipients: subscribers.Items?.length || 0 }) };
      }

      case 'ping': {
        return { statusCode: 200, body: JSON.stringify({ action: 'pong', timestamp: Date.now() }) };
      }

      default:
        return { statusCode: 400, body: JSON.stringify({ error: 'Unknown action', action }) };
    }
  }
catch (error) {
    console.error('Message handler error:', error);
    return { statusCode: 500, body: JSON.stringify({ error: 'Internal error' }) };
  }
};
`.trim()
  }

  /**
   * Generate Realtime Server Mode infrastructure (ts-broadcasting)
   * Creates ECS/EC2 resources for running the Bun WebSocket server
   */
  private generateRealtimeServerResources(slug: string, env: typeof this.environment): void {
    const config = this.mergedConfig.infrastructure?.realtime
    if (!config) return

    const serverConfig = config.server || {}
    const port = serverConfig.port || 6001
    const instances = serverConfig.instances || 1

    // ========================================
    // Security Group for WebSocket Server
    // ========================================
    const sgId = `${slug}${env}RealtimeSG`.replace(/[^a-zA-Z0-9]/g, '')

    this.builder.addResource(sgId, {
      Type: 'AWS::EC2::SecurityGroup',
      Properties: {
        GroupDescription: `Security group for ${slug} realtime WebSocket server`,
        GroupName: `${slug}-${env}-realtime-sg`,
        VpcId: { Ref: 'VPC' },
        SecurityGroupIngress: [
          {
            IpProtocol: 'tcp',
            FromPort: port,
            ToPort: port,
            CidrIp: '0.0.0.0/0',
            Description: 'WebSocket connections',
          },
          {
            IpProtocol: 'tcp',
            FromPort: 443,
            ToPort: 443,
            CidrIp: '0.0.0.0/0',
            Description: 'HTTPS/WSS connections',
          },
        ],
        SecurityGroupEgress: [
          {
            IpProtocol: '-1',
            CidrIp: '0.0.0.0/0',
            Description: 'Allow all outbound',
          },
        ],
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}-realtime-sg` },
          { Key: 'Environment', Value: env },
        ],
      },
    } as any)

    // ========================================
    // ECS Task Definition for ts-broadcasting
    // ========================================
    const taskDefId = `${slug}${env}RealtimeTaskDef`.replace(/[^a-zA-Z0-9]/g, '')
    const taskRoleId = `${slug}${env}RealtimeTaskRole`.replace(/[^a-zA-Z0-9]/g, '')
    const execRoleId = `${slug}${env}RealtimeExecRole`.replace(/[^a-zA-Z0-9]/g, '')
    const logGroupId = `${slug}${env}RealtimeLogs`.replace(/[^a-zA-Z0-9]/g, '')

    // Task execution role
    this.builder.addResource(execRoleId, {
      Type: 'AWS::IAM::Role',
      Properties: {
        RoleName: `${slug}-${env}-realtime-exec-role`,
        AssumeRolePolicyDocument: {
          Version: '2012-10-17',
          Statement: [
            {
              Effect: 'Allow',
              Principal: { Service: 'ecs-tasks.amazonaws.com' },
              Action: 'sts:AssumeRole',
            },
          ],
        },
        ManagedPolicyArns: ['arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy'],
      },
    } as any)

    // Task role (for the application)
    this.builder.addResource(taskRoleId, {
      Type: 'AWS::IAM::Role',
      Properties: {
        RoleName: `${slug}-${env}-realtime-task-role`,
        AssumeRolePolicyDocument: {
          Version: '2012-10-17',
          Statement: [
            {
              Effect: 'Allow',
              Principal: { Service: 'ecs-tasks.amazonaws.com' },
              Action: 'sts:AssumeRole',
            },
          ],
        },
        Policies: [
          {
            PolicyName: 'RealtimeTaskPolicy',
            PolicyDocument: {
              Version: '2012-10-17',
              Statement: [
                {
                  Effect: 'Allow',
                  Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
                  // Its own log group, whose Arn attribute ends in `:*`:
                  // the group's streams. It was every log group's.
                  Resource: { 'Fn::GetAtt': [logGroupId, 'Arn'] },
                },
                // Add ElastiCache access if Redis is enabled
                ...(serverConfig.redis?.enabled
                  ? [
                      {
                        Effect: 'Allow',
                        Action: ['elasticache:DescribeCacheClusters', 'elasticache:DescribeReplicationGroups'],
                        Resource: '*',
                      },
                    ]
                  : []),
              ],
            },
          },
        ],
      },
    } as any)

    // Build environment variables for ts-broadcasting
    const envVars: Array<{ Name: string; Value: any }> = [
      { Name: 'BROADCAST_HOST', Value: serverConfig.host || '0.0.0.0' },
      { Name: 'BROADCAST_PORT', Value: String(port) },
      { Name: 'NODE_ENV', Value: env === 'production' ? 'production' : 'development' },
    ]

    if (serverConfig.redis?.enabled) {
      if (serverConfig.redis.useElastiCache) {
        envVars.push({ Name: 'REDIS_HOST', Value: { 'Fn::GetAtt': ['CacheCluster', 'RedisEndpoint.Address'] } })
        envVars.push({ Name: 'REDIS_PORT', Value: { 'Fn::GetAtt': ['CacheCluster', 'RedisEndpoint.Port'] } })
      } else {
        envVars.push({ Name: 'REDIS_HOST', Value: serverConfig.redis.host || 'localhost' })
        envVars.push({ Name: 'REDIS_PORT', Value: String(serverConfig.redis.port || 6379) })
      }
      if (serverConfig.redis.keyPrefix) {
        envVars.push({ Name: 'REDIS_KEY_PREFIX', Value: serverConfig.redis.keyPrefix })
      }
    }

    // Task definition
    this.builder.addResource(taskDefId, {
      Type: 'AWS::ECS::TaskDefinition',
      Properties: {
        Family: `${slug}-${env}-realtime`,
        NetworkMode: 'awsvpc',
        RequiresCompatibilities: ['FARGATE'],
        Cpu: '512',
        Memory: '1024',
        ExecutionRoleArn: { 'Fn::GetAtt': [execRoleId, 'Arn'] },
        TaskRoleArn: { 'Fn::GetAtt': [taskRoleId, 'Arn'] },
        ContainerDefinitions: [
          {
            Name: 'realtime',
            Image: { 'Fn::Sub': `\${AWS::AccountId}.dkr.ecr.\${AWS::Region}.amazonaws.com/${slug}-realtime:latest` },
            Essential: true,
            PortMappings: [
              {
                ContainerPort: port,
                Protocol: 'tcp',
              },
            ],
            Environment: envVars,
            LogConfiguration: {
              LogDriver: 'awslogs',
              Options: {
                'awslogs-group': `/ecs/${slug}-${env}-realtime`,
                'awslogs-region': { Ref: 'AWS::Region' },
                'awslogs-stream-prefix': 'realtime',
              },
            },
            HealthCheck: {
              Command: [
                'CMD-SHELL',
                `curl -f http://localhost:${port}${serverConfig.healthCheckPath || '/health'} || exit 1`,
              ],
              Interval: 30,
              Timeout: 5,
              Retries: 3,
              StartPeriod: 60,
            },
          },
        ],
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}-realtime` },
          { Key: 'Environment', Value: env },
        ],
      },
      DependsOn: [execRoleId, taskRoleId],
    } as any)

    // CloudWatch Log Group
    this.builder.addResource(logGroupId, {
      Type: 'AWS::Logs::LogGroup',
      Properties: {
        LogGroupName: `/ecs/${slug}-${env}-realtime`,
        RetentionInDays: 30,
      },
    } as any)

    // ========================================
    // ECS Service
    // ========================================
    const serviceId = `${slug}${env}RealtimeService`.replace(/[^a-zA-Z0-9]/g, '')

    this.builder.addResource(serviceId, {
      Type: 'AWS::ECS::Service',
      Properties: {
        ServiceName: `${slug}-${env}-realtime`,
        Cluster: { Ref: 'ECSCluster' },
        TaskDefinition: { Ref: taskDefId },
        DesiredCount: instances,
        LaunchType: 'FARGATE',
        NetworkConfiguration: {
          AwsvpcConfiguration: {
            AssignPublicIp: this.usesPrivateAppSubnets() ? 'DISABLED' : 'ENABLED',
            SecurityGroups: [{ Ref: sgId }],
            Subnets: this.appTierSubnets(),
          },
        },
        HealthCheckGracePeriodSeconds: 60,
        Tags: [
          { Key: 'Name', Value: `${slug}-${env}-realtime` },
          { Key: 'Environment', Value: env },
        ],
      },
      DependsOn: [taskDefId, sgId, logGroupId],
    } as any)

    // ========================================
    // Auto Scaling (if configured)
    // ========================================
    if (serverConfig.autoScaling) {
      const scalingConfig = serverConfig.autoScaling
      const scalableTargetId = `${slug}${env}RealtimeScalableTarget`.replace(/[^a-zA-Z0-9]/g, '')

      this.builder.addResource(scalableTargetId, {
        Type: 'AWS::ApplicationAutoScaling::ScalableTarget',
        Properties: {
          MaxCapacity: scalingConfig.max || 10,
          MinCapacity: scalingConfig.min || 1,
          ResourceId: { 'Fn::Sub': `service/\${ECSCluster}/${slug}-${env}-realtime` },
          RoleARN: {
            'Fn::Sub':
              'arn:aws:iam::${AWS::AccountId}:role/aws-service-role/ecs.application-autoscaling.amazonaws.com/AWSServiceRoleForApplicationAutoScaling_ECSService',
          },
          ScalableDimension: 'ecs:service:DesiredCount',
          ServiceNamespace: 'ecs',
        },
        DependsOn: serviceId,
      } as any)

      // CPU-based scaling policy
      if (scalingConfig.targetCPU) {
        this.builder.addResource(`${slug}${env}RealtimeCPUPolicy`.replace(/[^a-zA-Z0-9]/g, ''), {
          Type: 'AWS::ApplicationAutoScaling::ScalingPolicy',
          Properties: {
            PolicyName: `${slug}-${env}-realtime-cpu-scaling`,
            PolicyType: 'TargetTrackingScaling',
            ScalingTargetId: { Ref: scalableTargetId },
            TargetTrackingScalingPolicyConfiguration: {
              PredefinedMetricSpecification: {
                PredefinedMetricType: 'ECSServiceAverageCPUUtilization',
              },
              TargetValue: scalingConfig.targetCPU,
              ScaleInCooldown: 300,
              ScaleOutCooldown: 60,
            },
          },
        } as any)
      }
    }

    // ========================================
    // CloudWatch Alarms (if monitoring enabled)
    // ========================================
    if (config.monitoring?.enabled) {
      const monitoringConfig = config.monitoring
      let alarmTopicArn = monitoringConfig.notificationTopicArn

      if (!alarmTopicArn && monitoringConfig.notificationEmails?.length) {
        const topicId = `${slug}${env}RealtimeAlarmTopic`.replace(/[^a-zA-Z0-9]/g, '')
        this.builder.addResource(topicId, {
          Type: 'AWS::SNS::Topic',
          Properties: {
            TopicName: `${slug}-${env}-realtime-alarms`,
            DisplayName: 'Realtime Server Alarms',
          },
        } as any)

        monitoringConfig.notificationEmails.forEach((email, idx) => {
          this.builder.addResource(`${topicId}Sub${idx}`, {
            Type: 'AWS::SNS::Subscription',
            Properties: {
              TopicArn: { Ref: topicId },
              Protocol: 'email',
              Endpoint: email,
            },
          } as any)
        })

        alarmTopicArn = { Ref: topicId } as any
      }

      // CPU alarm
      this.builder.addResource(`${slug}${env}RealtimeCPUAlarm`.replace(/[^a-zA-Z0-9]/g, ''), {
        Type: 'AWS::CloudWatch::Alarm',
        Properties: {
          AlarmName: `${slug}-${env}-realtime-high-cpu`,
          AlarmDescription: 'Realtime server CPU utilization is high',
          MetricName: 'CPUUtilization',
          Namespace: 'AWS/ECS',
          Statistic: 'Average',
          Period: 300,
          EvaluationPeriods: 2,
          Threshold: 80,
          ComparisonOperator: 'GreaterThanThreshold',
          Dimensions: [
            { Name: 'ClusterName', Value: { Ref: 'ECSCluster' } },
            { Name: 'ServiceName', Value: `${slug}-${env}-realtime` },
          ],
          ...(alarmTopicArn && { AlarmActions: [alarmTopicArn] }),
        },
        DependsOn: serviceId,
      } as any)

      // Memory alarm
      this.builder.addResource(`${slug}${env}RealtimeMemoryAlarm`.replace(/[^a-zA-Z0-9]/g, ''), {
        Type: 'AWS::CloudWatch::Alarm',
        Properties: {
          AlarmName: `${slug}-${env}-realtime-high-memory`,
          AlarmDescription: 'Realtime server memory utilization is high',
          MetricName: 'MemoryUtilization',
          Namespace: 'AWS/ECS',
          Statistic: 'Average',
          Period: 300,
          EvaluationPeriods: 2,
          Threshold: 80,
          ComparisonOperator: 'GreaterThanThreshold',
          Dimensions: [
            { Name: 'ClusterName', Value: { Ref: 'ECSCluster' } },
            { Name: 'ServiceName', Value: `${slug}-${env}-realtime` },
          ],
          ...(alarmTopicArn && { AlarmActions: [alarmTopicArn] }),
        },
        DependsOn: serviceId,
      } as any)
    }

    // ========================================
    // Outputs
    // ========================================
    this.builder.addOutput(`${slug}${env}RealtimeEndpoint`.replace(/[^a-zA-Z0-9]/g, ''), {
      Description: 'Realtime WebSocket server endpoint',
      Value: { 'Fn::Sub': `wss://${slug}-${env}-realtime.\${AWS::Region}.elb.amazonaws.com:${port}` },
      Export: { Name: { 'Fn::Sub': `\${AWS::StackName}-realtime-endpoint` } as any },
    })
  }

  /**
   * Generate broadcast.config.ts content for ts-broadcasting
   */
  generateBroadcastConfig(): string {
    const config = this.mergedConfig.infrastructure?.realtime
    if (!config || config.mode !== 'server') return ''

    const serverConfig = config.server || {}

    return `import type { BroadcastConfig } from 'ts-broadcasting'

export default {
  verbose: ${this.environment !== 'production'},
  driver: '${serverConfig.driver || 'bun'}',
  default: 'bun',

  connections: {
    bun: {
      driver: 'bun',
      host: process.env.BROADCAST_HOST || '${serverConfig.host || '0.0.0.0'}',
      port: Number(process.env.BROADCAST_PORT) || ${serverConfig.port || 6001},
      scheme: '${serverConfig.scheme || 'wss'}',
      options: {
        idleTimeout: ${serverConfig.idleTimeout || 120},
        maxPayloadLength: ${serverConfig.maxPayloadLength || 16 * 1024 * 1024},
        backpressureLimit: ${serverConfig.backpressureLimit || 1024 * 1024},
        closeOnBackpressureLimit: ${serverConfig.closeOnBackpressureLimit || false},
        sendPings: ${serverConfig.sendPings !== false},
        perMessageDeflate: ${serverConfig.perMessageDeflate !== false},
      },
    },
  },
${
  serverConfig.redis?.enabled
    ? `
  redis: {
    host: process.env.REDIS_HOST || '${serverConfig.redis.host || 'localhost'}',
    port: Number(process.env.REDIS_PORT) || ${serverConfig.redis.port || 6379},
    ${serverConfig.redis.password ? `password: process.env.REDIS_PASSWORD || '${serverConfig.redis.password}',` : ''}
    database: ${serverConfig.redis.database || 0},
    keyPrefix: '${serverConfig.redis.keyPrefix || 'broadcasting:'}',
  },
`
    : ''
}
${
  serverConfig.rateLimit?.enabled
    ? `
  rateLimit: {
    max: ${serverConfig.rateLimit.max || 100},
    window: ${serverConfig.rateLimit.window || 60000},
    perChannel: ${serverConfig.rateLimit.perChannel !== false},
    perUser: ${serverConfig.rateLimit.perUser !== false},
  },
`
    : ''
}
${
  serverConfig.loadManagement?.enabled
    ? `
  loadManagement: {
    enabled: true,
    maxConnections: ${serverConfig.loadManagement.maxConnections || 10000},
    maxSubscriptionsPerConnection: ${serverConfig.loadManagement.maxSubscriptionsPerConnection || 100},
    shedLoadThreshold: ${serverConfig.loadManagement.shedLoadThreshold || 0.8},
  },
`
    : ''
}
} satisfies BroadcastConfig
`
  }

  /**
   * Generate YAML output
   */
  toYAML(): string {
    return this.builder.toYAML()
  }

  /**
   * Generate JSON output
   */
  toJSON(): string {
    return this.builder.toJSON()
  }

  /**
   * Get the template builder
   */
  getBuilder(): TemplateBuilder {
    return this.builder
  }
}
