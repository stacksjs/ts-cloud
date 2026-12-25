export * from './config'
export { assertComputeResidency } from './deploy/residency'
export type { ResidencyPolicy, ResidencyEvidence } from './deploy/residency'
export * from './operations'
export * from './auth'
export * from './automation'
export * from './api'
export * from './control-plane'
export * from './security'
export * from './preview'
export * from './fly'
export * from './compose'
export * from './release'
export * from './runtime'
export * from './telemetry'
export * from './spend'

// Edge protection. Three names collide with @ts-cloud/core (which exports a
// concurrency RateLimiter, a CloudFormation RateLimitRule, and an AWS WAF
// WafConfig) and are re-exported under an Edge* prefix; the rest pass through.
export {
  applyControlsToDdos,
  applyControlsToRateLimits,
  applyMitigationFactor,
  DEFAULT_ATTACK_MODE_HOURS,
  defaultRateLimitRules,
  describePosture,
  MAX_CONTROL_HOURS,
  ProtectionControlStore,
  DEFAULT_DDOS_THRESHOLDS,
  DEFAULT_RECURSION_LIMITS,
  escapeSecLang,
  functionFingerprint,
  globMatches,
  globToRegex,
  inspectInvocation,
  isSafePattern,
  isValidCidr,
  parseChain,
  planMitigation,
  propagationHeaders,
  rateLimitHeaders,
  rateLimitKey,
  RateLimiter as EdgeRateLimiter,
  RATE_LIMIT_KEY_SEPARATOR,
  RecursionGuard,
  recursionBlockedResponse,
  renderDdosInstallScript,
  renderNftablesRuleset,
  renderSysctlFile,
  renderWafConfig,
  renderWafInstallScript,
  ruleMatches,
  sysctlHardening,
  wafEventTelemetry,
  CHAIN_HEADER,
  DEPTH_HEADER,
  TRACE_HEADER,
} from './protection'
export type {
  DdosConfig,
  DdosThresholds,
  IpRules,
  ProtectionControls,
  ProtectionPosture,
  TimeBoxedControl,
  InvocationContext,
  MitigationLevel,
  MitigationPlan,
  ParanoiaLevel,
  RateLimitAction,
  RateLimitAlgorithm,
  RateLimitDecision,
  RateLimitKeySource,
  RateLimitKeySpec,
  RateLimitRule as EdgeRateLimitRule,
  RecursionLimits,
  RecursionReason,
  RecursionVerdict,
  RequestDescriptor,
  TrafficSignals,
  WafConfig as EdgeWafConfig,
  WafEvent,
  WafGenerationResult,
  WafMode,
  WafRuleExclusion,
} from './protection'
export {
  AlertEvaluator,
  AlertStore,
  HealthCheckRunner,
  NotificationRouter,
  evaluateTelemetryAlertRules,
  isQuietHours,
} from './alerts'
export type {
  Alert,
  AlertEvaluation,
  AlertRule,
  AlertSample,
  AlertSeverity,
  AlertState,
  HealthCheck as AlertHealthCheck,
  HealthResult as AlertHealthResult,
  HealthStatus as AlertHealthStatus,
  NotificationChannel as AlertNotificationChannel,
  NotificationDelivery as AlertNotificationDelivery,
  NotificationRoute as AlertNotificationRoute,
} from './alerts'
export * from './jobs'
export * from './data-services'
export * from './storage'
export * from './fleet'
export * from './placement'
export * from './regions'
export * from './maintenance'
export * from './media'
export * from './generators'

// Validation exports - functions
export { validateTemplate, validateTemplateSize, validateResourceLimits } from './validation'

// Validation exports - types with prefixed names for conflicts with @ts-cloud/core
export type {
  ValidationError as TemplateValidationError,
  ValidationResult as TemplateValidationResult,
} from './validation'

// Export AWS module - classes and functions
export {
  AWSClient,
  CloudFormationClient,
  CloudFormationClient as AWSCloudFormationClient,
  CloudFrontClient,
  CloudFrontClient as AWSCloudFrontClient,
  configOrigins,
  s3OriginBucket,
  EC2Client,
  S3Client,
  // TLS-only policy on a bucket a deployer creates itself (stacksjs/stacks#3624)
  ensureBucketRequiresTls,
  Route53Client,
  Route53DomainsClient,
  ACMClient,
  ACMDnsValidator,
  ECRClient,
  ECSClient,
  STSClient,
  SSMClient,
  SecretsManagerClient,
  SESClient,
  EmailClient,
  SNSClient,
  SQSClient,
  LambdaClient,
  CloudWatchLogsClient,
  CloudWatchClient,
  CloudTrailClient,
  ConnectClient,
  ELBv2Client,
  RDSClient,
  DynamoDBClient,
  OpenSearchClient,
  TranscribeClient,
  BedrockClient,
  BedrockRuntimeClient,
  ComprehendClient,
  RekognitionClient,
  TextractClient,
  PollyClient,
  TranslateClient,
  PersonalizeClient,
  KendraClient,
  EventBridgeClient,
  ElastiCacheClient,
  SchedulerClient,
  IAMClient,
  ApplicationAutoScalingClient,
  SmsClient,
  VoiceClient,
  SupportClient,
  EFSClient,
  // The SMS setup surface. `src/aws/index.ts` has always exported these, but
  // this entry re-exports AWS by an explicit list and they were never added to
  // it - so the whole of `setup-sms.ts` was unreachable from the package, and
  // a consumer importing `getSmsInfrastructureStatus` got `undefined` with no
  // error to say why.
  setupSmsInfrastructure,
  getSmsInfrastructureStatus,
  createSmsInfrastructure,
  // AWS End User Messaging, which owns the phone-number inventory. `SmsClient`
  // above sends through SNS and cannot see it.
  SmsVoiceClient,
  // The account-wide settings no stack owns: the IAM password policy and the
  // alarm on use of the root user (stacksjs/stacks#3625).
  planAccountHardening,
  applyAccountHardening,
  awsAccountHardeningApi,
  hardenedPasswordPolicy,
  PASSWORD_POLICY_BASELINE,
  ROOT_USAGE_FILTER_PATTERN,
  ROOT_USAGE_ALARM_NAMES,
} from './aws'

export type {
  SmsSetupConfig,
  SmsSetupResult,
  OriginationPhoneNumber,
  DescribePhoneNumbersParams,
  DescribePhoneNumbersResult,
  SandboxPhone,
  AddSandboxPhoneResult,
  VerifySandboxPhoneResult,
} from './aws'

// Export AWS module - types with prefixed names where needed
export type {
  AWSRequestOptions,
  AWSClientConfig,
  AWSError,
  AWSCredentials as AWSClientCredentials,
  StackParameter,
  StackTag,
  CreateStackOptions,
  UpdateStackOptions,
  DescribeStacksOptions,
  StackEvent,
  Stack,
  InvalidationOptions,
  Distribution,
  CloudFrontItems,
  RawCacheBehavior,
  RawDistributionConfig,
  RawOrigin,
  XmlList,
  S3SyncOptions,
  S3CopyOptions,
  S3ListOptions,
  S3Object,
  BucketPolicyApi,
  AccountHardeningApi,
  AccountHardeningRegionApi,
  AccountHardeningOptions,
  AccountHardeningPlan,
  AccountHardeningChange,
  AccountHardeningGap,
  AccountHardeningResult,
  RootUsageAlarmNames,
  CloudTrailTrail,
  CloudTrailStatus,
  CloudTrailEventSelectors,
  LogMetricFilter,
  LogMetricTransformation,
  MetricAlarm,
  CertificateDetail,
  Certificate as ELBv2Certificate,
  RekognitionS3Object,
  RekognitionBoundingBox,
  TextractS3Object,
  TextractBoundingBox,
  CountryCode,
  ContactType,
  ContactDetail,
  KendraCreateDataSourceCommandInput,
  KendraCreateDataSourceCommandOutput,
  KendraListDataSourcesCommandInput,
  KendraListDataSourcesCommandOutput,
  InvokeModelCommandInput,
  InvokeModelCommandOutput,
  InvokeModelWithResponseStreamCommandInput,
  InvokeModelWithResponseStreamCommandOutput,
  CreateModelCustomizationJobCommandInput,
  CreateModelCustomizationJobCommandOutput,
  GetModelCustomizationJobCommandInput,
  GetModelCustomizationJobCommandOutput,
  ListFoundationModelsCommandInput,
  ListFoundationModelsCommandOutput,
  AttributeValue as DynamoDBAttributeValue,
  KeySchemaElement,
  AttributeDefinition as DynamoDBAttributeDefinition,
} from './aws'

// Multi-provider object storage (AWS S3, Backblaze B2, Hetzner Object Storage)
export { createObjectStorageClient, providerEndpoint, resolveObjectStorage } from './object-storage'
export type {
  ObjectStorageConfig,
  ObjectStorageCredentials,
  ObjectStorageProvider,
  ResolvedObjectStorage,
} from './object-storage'
export { keyMatchesFilters, migrateObjectStorage, remapKey } from './object-storage/migrate'
export type {
  MigrateEndpoint,
  MigrateError,
  MigrateOptions,
  MigratePlanItem,
  MigrateProgress,
  MigrateResult,
  MigrateVerification,
} from './object-storage/migrate'

export * from './ssl'

// Export deployment modules
export {
  deployStaticSite,
  deployStaticSiteFull,
  uploadStaticFiles,
  invalidateCache,
  deleteStaticSite,
  generateStaticSiteTemplate,
  // Cross-region bucket failover (stacksjs/stacks#1159)
  deleteFailoverReplicaBuckets,
  ensureFailoverReplicaBuckets,
  grantFailoverReplicaAccess,
  seedFailoverReplicas,
  // External DNS support
  deployStaticSiteWithExternalDns,
  deployStaticSiteWithExternalDnsFull,
  generateExternalDnsStaticSiteTemplate,
  // High-level helper with smart defaults (Porkbun, non-SPA, etc.)
  deploySite,
  // Per-site deploy-target model (resolver + validation)
  hasProxyUpstream,
  resolveProxyUpstreams,
  resolveSiteDeployTarget,
  resolveSiteKind,
  shipsARelease,
  siteInstallBase,
  validateDeploymentConfig,
  // Co-tenancy on a shared box: the ports the host already serves and for whom,
  // and the config editors that write an attach back. Reachable only since
  // https://github.com/stacksjs/ts-cloud/issues/191.
  addSiteToCloudConfig,
  allocateSitePorts,
  buildHostSitePortsScript,
  HOST_SITES_DIR,
  occupiedHostPorts,
  parseHostSiteFragments,
  parseUpstreamPort,
  removeSiteFromCloudConfig,
  setAttachToInCloudConfig,
  setSitePropertyInCloudConfig,
  updateSiteInCloudConfig,
  // Serverless application pipeline (Laravel-Vapor-equivalent)
  buildAndPushServerlessImage,
  buildFunctionEnv,
  deployServerlessApp,
  infraEnvFromOutputs,
  redeployServerlessApp,
  rollbackServerlessApp,
  runRemoteCommand,
  setMaintenance,
  // Management-dashboard auto-deploy (inject the `dashboard.<apex>` site)
  buildManagementDashboardArtifact,
  dashboardCredentialsFile,
  ensureManagementDashboard,
  MANAGEMENT_DASHBOARD_SITE,
  resolveDashboardAuth,
  resolveUiSource,
} from './deploy'
export {
  collectServerDnsDomains,
  hostAcceptsIpv6,
  IPV6_EXCLUDED_HOST_LABELS,
  normalizePublicIpv6,
  reconcileAddressRecords,
  removeAddressRecords,
  removeStaleServerAddressRecords,
  verifyAddressRecord,
} from './deploy/server-dns'
export type { AddressRecordReport } from './deploy/server-dns'
export * from './cdn'
export type {
  EnsureDashboardLogger,
  ResolvedDashboardAuth,
  StaticSiteConfig,
  DeployResult,
  UploadOptions,
  // External DNS types
  ExternalDnsStaticSiteConfig,
  ExternalDnsDeployResult,
  // Helper types
  DeploySiteConfig,
  DeploySiteResult,
  StaticSiteDnsProvider,
  // Per-site deploy-target model
  SiteDeployKind,
  DeploymentValidationResult,
  // Serverless application pipeline
  BuildImageOptions,
  BuiltImage,
  CodeSource,
  DeployServerlessOptions,
  ResolvedContext,
} from './deploy'

// Export cloud drivers
export {
  createCloudDriver,
  resolveComputeVolumes,
  buildComputeStorageInstallScript,
  buildComputeStorageSiteScript,
  planHetznerVolumes,
  applyHetznerVolumes,
  CloudDriverFactory,
  cloudDrivers,
  AwsDriver,
  HetznerDriver,
  // Bring-your-own hosts over SSH (a Raspberry Pi, a colocated box).
  SshDriver,
  SystemSshTransport,
  resolveSshSettings,
  buildSshBootstrapScript,
  SSH_BOOTSTRAP_VERSION,
  evaluatePreflight,
  formatPreflightFindings,
  parsePreflightFacts,
  preflightFailed,
  SSH_PREFLIGHT_SCRIPT,
  buildCloudInitFirstBoot,
  driverStatePath,
  readDriverState,
  writeDriverState,
  HetznerClient,
  resolveHetznerApiToken,
  normalizeSshPublicKey,
  ensureFirewall,
  ensureServer,
  ensureSshKey,
  serverPublicIpv4,
  sshExec,
  sshExecOrThrow,
  scpUpload,
  waitForSsh,
  waitForCloudInit,
  buildSshArgs,
  generateUbuntuAppCloudInit,
  wrapCloudInitUserData,
  buildHostCleanupScript,
  buildAttachedHostCleanupDeployScript,
  buildHostCleanupDeployScript,
  buildHostCleanupInstallScript,
  resolveHostCleanupConfig,
  buildSiteDeployScript,
  buildStaticSiteDeployScript,
  resolveExecStart,
  deployAllComputeSites,
  deploySiteRelease,
  // `site:move` refuses to be built for a project whose database lives on
  // the box and has no way to be carried; this is how a caller tells that
  // case from an external database, so it belongs beside the operation.
  isLocalDatabase,
  // Re-exported so a deploy can re-run cert issuance and reload after DNS
  // lands: a brand-new subdomain has no A record when the gateway is first
  // reloaded, so ACME cannot have issued a certificate for it yet.
  reloadRpxGateway,
  buildRpxUpgradeScript,
  renewRpxCertificates,
  RPX_PUBLIC_TLS_HOLD_VERSION,
  // The hostnames the gateway will answer. A DNS reconciler has to publish
  // exactly this set — anything it misses resolves without a certificate of
  // its own and gets served the fallback cert, which on a shared box belongs
  // to another tenant.
  gatewayHostnames,
  hasAutoWwwVariant,
  // Where the box keeps its real per-domain certificates. `site:move`'s
  // certificate scripts all take this directory, so a caller that cannot
  // read it here has to hardcode the path - which is the duplication that
  // drifts the day the gateway's layout changes.
  DEFAULT_RPX_CERTS_DIR,
  // The gateway config and the script that rewrites one project's route
  // fragment and restarts the assembler. `site:move`'s `refreshTargetGateway`
  // has to run against the TARGET box specifically, which `reloadRpxGateway`
  // cannot do - it deploys to the driver's own compute targets, and during a
  // move those are still the source.
  buildRpxConfig,
  buildRpxFragmentRefreshScript,
  // The DNS keys a wildcard certificate renews with, and the root-only file
  // on the box that holds them. A framework that filters what reaches a
  // site's `.env` resolves and passes them itself (`dnsCredentials`).
  resolveWildcardDnsCredentials,
  WILDCARD_DNS_CREDENTIALS_DIR,
  wildcardDnsCredentialsPath,
  // Host-key policy for interactive sessions: checked by default, unlike a deploy.
  buildSshArgsFor,
  INTERACTIVE_SSH_HOST_KEY_POLICY,
  interactiveSshOptions,
  resolveSshHostKey,
  sshKnownHostsPath,
} from './drivers'
export type { CreateCloudDriverOptions } from './drivers/factory'
export type {
  DriverState,
  FirstBootBundle,
  FirstBootIdentity,
  FirstBootOs,
  InteractiveSshOptions,
  ResolvedSshSettings,
  ResolveSshHostKeyOptions,
  SshDriverOptions,
  SshDriverState,
  SshHostKeyPolicy,
  SshPreflightFacts,
  SshTransport,
  SshTransportOptions,
  WildcardDnsCredentials,
  WildcardDnsProvider,
} from './drivers'
export {
  dashboardActions,
  resolveDashboardAction,
  sanitizeCloudConfig,
  startLocalDashboardServer,
} from './deploy/local-dashboard-server'
export type {
  DashboardAction,
  LocalDashboardServer,
  LocalDashboardServerOptions,
} from './deploy/local-dashboard-server'

// Export DNS providers
export {
  createDnsProvider,
  detectDnsProvider,
  providerOfNameservers,
  servingProvider,
  DnsProviderFactory,
  dnsProviders,
  PorkbunProvider,
  GoDaddyProvider,
  Route53Provider,
  // Every other provider is surfaced here, and the Cloudflare CDN reconciler
  // takes a CloudflareProvider INSTANCE — so leaving the class reachable only
  // through the `/dns` subpath made the documented flow impossible to write
  // from the package root, while `CloudflareProviderOptions` right below
  // exported fine and made the gap look like a bug in the consumer's import.
  applyDeclaredZoneSettings,
  CloudflareProvider,
  delegateZone,
  delegateZoneFromConfig,
  describeDelegation,
  describeZoneSettings,
  isNameserverRegistrar,
  isZoneHost,
  policyTag,
  qualifyName,
  reconcileDeclaredRecords,
  resolveDeclaredRecords,
  sameNameservers,
  UnifiedDnsValidator,
  createPorkbunValidator,
  createGoDaddyValidator,
  createRoute53Validator,
} from './dns'
export type {
  CloudflareAllowedServer,
  CloudflareManagedHeaders,
  CloudflareProviderOptions,
  CloudflareRule,
  CloudflareRulesetPhase,
  CloudflareZoneSetting,
} from './dns/cloudflare'
export { CLOUDFLARE_MANAGED_RULE_PREFIX } from './dns/cloudflare'

// Provider-neutral Git source connections, repository bindings, and webhooks
export * from './source'
export * from './queue'
export * from './backups'
export * from './configuration'
export type {
  DnsProvider,
  DnsProviderConfig,
  DnsRecord,
  DnsRecordType,
  DnsRecordResult,
  CreateRecordResult,
  DeleteRecordResult,
  ListRecordsResult,
} from './dns'
export { PROXIABLE_RECORD_TYPES } from './dns'
export type { MtaStsMode, MtaStsPolicy } from './drivers/shared/mta-sts'
export { buildMtaStsPolicy, buildMtaStsServer, MTA_STS_PORT } from './drivers/shared/mta-sts'
export type {
  MigratedRecord,
  SkippedRecord,
  ZoneMigrationPlan,
  ZoneMigrationReport,
  ZoneParityReport,
} from './dns'
export {
  applyZoneMigration,
  exportRoute53Zone,
  planZoneMigration,
  verifyZoneParity,
} from './dns'
export type {
  DeclaredRecord,
  DeclaredRecordInput,
  DeclaredRecordOutcome,
  DeclaredRecordsReport,
} from './dns'

// Re-export core functionality (these take precedence for common types)
export * from '@ts-cloud/core'

// Re-export @ts-cloud/aws-types with explicit handling for duplicates
// Note: @ts-cloud/core also exports CloudFormation* types, so we skip re-exporting them here
// to avoid duplicates. Users can import directly from @ts-cloud/aws-types if needed.
export type {
  // S3 types
  S3Bucket,
  S3BucketPolicy,
  // CloudFront types
  CloudFrontDistribution,
  CloudFrontOriginAccessControl,
  CloudFrontCacheBehavior,
  CloudFrontOrigin,
} from '@ts-cloud/aws-types'

// Cloudflare Pages: direct-upload static site hosting
export * from './pages'

// Cloudflare R2: buckets, custom domains and S3 credentials, reconciled on deploy
export * from './kv'
export * from './analytics-engine'
export * from './r2'

// Cloudflare Workers: bundled, uploaded and given custom domains on deploy
export * from './workers'

// The AWS account side of a project deployed over SSH: buckets, identities,
// budgets and alarms, converged by `cloud account:apply` and on deploy
export { AccountApplyError, accountReconcileStatements, applyAwsAccount, awsAccountApi, iamTagValue, hasAccountDeclarations, identityPath, identityPolicy, identityPolicyName, identityUserName, jobLauncherStatements, reconcileAwsAccount, s3ReadStatements, s3ReadWriteStatements, s3StorageEntries } from './drivers/aws/account'
export type { AccountApi, AccountApplyOptions, AccountApplyResult, IdentityKey } from './drivers/aws/account'

// Verifying SNS messages an app's HTTPS endpoint receives (alarms, budgets)
export { clearSnsCertificateCache, confirmSnsSubscription, isSnsUrl, parseSnsMessage, SnsMessageError, snsStringToSign, verifySnsMessage } from './aws/sns-message'
export type { SnsMessage, SnsMessageType, VerifySnsMessageOptions } from './aws/sns-message'

// Google Cloud (GCP) native clients, unified multi-cloud monitoring, object storage adapter, and CDN purge
export * from './gcp'
export * from './monitoring'
export * from './object-storage'
export * from './cdn'

// zig-search optimized node provisioning, multi-cloud BYOC cluster lifecycle, kernel/NVMe tuning & IAM
export {
  ZIG_SEARCH_CLOUD_CATALOG,
  ZIG_SEARCH_DEFAULT_DATA_DIR,
  ZIG_SEARCH_OWNER_FILE,
  ZIG_SEARCH_SYSCTL_PROFILE,
  buildZigSearchBackupScript,
  buildZigSearchEnv,
  buildZigSearchFirewallScript,
  buildZigSearchKernelTuningScript,
  buildZigSearchProvisionScript,
  buildZigSearchProxyScript,
  buildZigSearchReplicaSyncScript,
  generateZigSearchIamPolicy,
  planZigSearchCluster,
  resolveZigSearch,
  resolveZigSearchBackupTarget,
} from './drivers/shared/zigsearch-provision'
export type {
  ResolvedZigSearch,
  ZigSearchCloudProvider,
  ZigSearchClusterNodePlan,
  ZigSearchClusterPlan,
  ZigSearchClusterSize,
  ZigSearchClusterSpec,
  ZigSearchConsensusMode,
  ZigSearchIamPolicy,
  ZigSearchProviderCatalog,
  ZigSearchProviderInstanceProfile,
  ZigSearchProvisionOptions,
} from './drivers/shared/zigsearch-provision'
