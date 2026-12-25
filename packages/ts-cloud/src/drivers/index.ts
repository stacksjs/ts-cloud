export * from './factory'
export { resolveComputeVolumes, buildComputeStorageInstallScript, buildComputeStorageSiteScript } from './shared/compute-storage'
export type { ResolvedComputeVolume, MountedComputeVolume, ComputeStoragePolicy } from './shared/compute-storage'
export { planHetznerVolumes, applyHetznerVolumes } from './hetzner/volumes'
export type { HetznerVolumePlan } from './hetzner/volumes'
export { finalizeReplaceDeploy, planReplaceDeploy, resolveReplaceStrategy, rollbackReplaceDeploy, runReplaceDeploy } from './shared/replace-deploy'
export type { ReplaceDeployState, ReplaceDeployTransport, ReplaceInstance, ReplacePhase, ResolvedReplaceStrategy } from './shared/replace-deploy'
export { withComputeTargets } from './shared/pinned-driver'
export { awsReplaceTransport, REPLACEMENT_ROLE, STANDBY_ROLE } from './aws/replace-transport'
export { applyAwsSnapshotPolicies, buildAwsSnapshotPolicyDetails, planAwsSnapshotPolicies } from './aws/volume-snapshots'
export type { AwsSnapshotPolicyPlan } from './aws/volume-snapshots'
export { awsJobMachineApi, buildJobRunnerScript, jobRunKeys, judgeJobRun, launchJobMachine, listJobRuns, readJobLog, readJobRun, reapJobMachines, resolveJobMachine, resolveJobMachines } from './aws/job-machine'
export type { JobLaunchResult, JobMachineApi, JobReapEvent, JobReapReport, JobStatus, JobStore, ResolvedJobMachine } from './aws/job-machine'
export { AwsDriver } from './aws/driver'
export {
  applyWorkerGroupPlan,
  awsWorkerGroupApi,
  onEc2,
  AwsWorkerGroupApi,
  buildWorkerUserData,
  convergeAwsWorkerGroup,
  DEFAULT_LAUNCH_BACKOFF_SECONDS,
  DEFAULT_SPOT_FALLBACK_SECONDS,
  EC2_USER_DATA_LIMIT,
  flattenQuery,
  LAUNCH_BACKOFF_AFTER,
  LAUNCH_BACKOFF_BASE_SECONDS,
  launchedInstance,
  planLaunchBackoff,
  planMarket,
  planWorkerGroup,
  queryList,
  queryResult,
  spotLaunchRefused,
  spotReclaimed,
  subnetCidr,
  transitionTime,
  UBUNTU_2404_X86_IMAGE,
} from './aws/worker-group'
export type { AwsTransport, AwsWorkerGroupConfig, LaunchBackoff, SpotTrouble, Worker, WorkerGroupPlan, WorkerInstance, WorkerLaunch } from './aws/worker-group'
export { HetznerDriver } from './hetzner/driver'
export { isBoxMode, LocalBoxDriver } from './local-box/driver'
export { assertSshComputeConfig, SSH_DEPLOY_STORAGE_PATH, SSH_SKIP_BOOTSTRAP_ENV, SshDriver } from './ssh/driver'
export type { SshDriverOptions } from './ssh/driver'
export {
  resolveSshHostKeyPolicy,
  resolveSshHosts,
  resolveSshLan,
  resolveSshPort,
  resolveSshPrivateKeyPath,
  resolveSshProfile,
  resolveSshPublicIp,
  resolveSshSettings,
  resolveSshSudo,
  resolveSshUser,
  SSH_DEFAULTS,
} from './ssh/config'
export type { ResolvedSshHost, ResolvedSshSettings, SshHostKeyPolicyName, SshLanConfig, SshOverrides, SshProfile } from './ssh/config'
export {
  assertArchSupported,
  buildSshBootstrapScript,
  RASPBERRY_PI_DEFAULT_SWAP_GB,
  SSH_BOOTSTRAP_MARKER_DIR,
  SSH_BOOTSTRAP_VERSION,
  sshBootstrapMarkerPath,
} from './ssh/bootstrap'
export type { SshBootstrapOptions } from './ssh/bootstrap'
export {
  evaluatePreflight,
  formatPreflightFindings,
  parsePreflightFacts,
  preflightFailed,
  SSH_PREFLIGHT_SCRIPT,
} from './ssh/preflight'
export type { PreflightContext, SshPreflightFacts } from './ssh/preflight'
export { BOOT_PARTITION_LABEL, buildCloudInitFirstBoot, FIRST_BOOT_SCRIPT_PATH } from './ssh/first-boot'
export type { FirstBootBundle, FirstBootIdentity, FirstBootOptions, FirstBootOs, FirstBootWifi } from './ssh/first-boot'
export {
  buildScpArgsFor,
  buildSshArgsFor,
  findKnownHostKey,
  INTERACTIVE_SSH_HOST_KEY_POLICY,
  interactiveSshOptions,
  knownHostsLine,
  knownHostsToken,
  resolveSshHostKey,
  scanHostKey,
  SSH_INSECURE_HOST_KEY_OPTS,
  SSH_KEEPALIVE_OPTS,
  sshHostKeyFingerprint,
  sshKnownHostsPath,
  SystemSshTransport,
} from './shared/ssh-transport'
export type {
  CommandResult,
  CommandRunner,
  InteractiveSshOptions,
  ResolveSshHostKeyOptions,
  ScannedHostKey,
  SshExecOptions,
  SshHostKeyPolicy,
  SshHostKeyResult,
  SshTransport,
  SshTransportOptions,
  SystemSshTransportDeps,
} from './shared/ssh-transport'
export {
  driverStateDir,
  driverStatePath,
  LEGACY_DRIVER_STATE_DIR,
  readDriverState,
  writeDriverState,
} from './shared/driver-state'
export type { DriverState, SshDriverState } from './shared/driver-state'
export { describeScriptSyntaxError, formatSshFailure, summarizeRemoteFailures, surfaceRemoteNotices } from './shared/remote-failure'
export { HetznerClient, normalizeSshPublicKey, resolveHetznerApiToken } from './hetzner/client'
export {
  executeHetznerServerResize,
  isHetznerCapacityError,
  planHetznerServerResize,
} from './hetzner/resize'
export type {
  ExecuteHetznerResizeOptions,
  HetznerResizeHooks,
  HetznerResizePhase,
  HetznerResizePlan,
  HetznerResizeResult,
  HetznerResizeVerification,
} from './hetzner/resize'
export {
  collectHetznerResizeManifest,
  prepareHetznerResize,
  verifyHetznerResize,
} from './hetzner/resize-remote'
export type {
  HetznerRemoteResizeOptions,
  HetznerResizeManifest,
  HetznerRouteProbe,
} from './hetzner/resize-remote'
export {
  applyHetznerHostOptimization,
  buildHetznerHostOptimizationScript,
  collectHetznerHostOptimizationReport,
  resolveHetznerHostOptimizationPlan,
  verifyHetznerHostOptimization,
} from './hetzner/host-optimization'
export type {
  HetznerHostOptimizationOptions,
  HetznerHostOptimizationPlan,
  HetznerHostOptimizationReport,
} from './hetzner/host-optimization'
export {
  acquireResizeLock,
  readResizeCheckpoint,
  resizeCheckpointPath,
  resizeLockPath,
  writeResizeCheckpoint,
} from './hetzner/resize-state'
export type { HetznerResizeCheckpoint } from './hetzner/resize-state'
export { generateUbuntuAppCloudInit, wrapCloudInitUserData } from './hetzner/cloud-init'
export type { CloudInitUserDataExtras } from './hetzner/cloud-init'
export { ensureFirewall, ensureServer, ensureSshKey, serverPublicIpv4 } from './hetzner/provision'
export type {
  EnsuredResource,
  EnsuredServer,
  EnsureFirewallOptions,
  EnsureServerOptions,
  EnsureSshKeyOptions,
} from './hetzner/provision'
export { buildSshArgs, REMOTE_SCRIPT_RUNNER, remoteScriptRunner, scpUpload, sshExec, sshExecOrThrow, waitForCloudInit, waitForSsh } from './shared/remote-exec'
export type { RemoteExecOptions, RemoteExecResult, WaitOptions } from './shared/remote-exec'
export {
  BOX_PANTRY_BIN_DIR,
  BOX_PANTRY_CLI_DIR,
  buildBoxConvergeScript,
  buildBoxSandboxConvergeScript,
  parseBoxReport,
  provisionBox,
  renderBoxUnit,
  renderEnvFile,
} from './shared/box-converge'
export type { BoxProvisionResult, ProvisionBoxOptions } from './shared/box-converge'
export {
  AwsBoxProvisioner,
  buildBoxUserData,
  createBoxProvisioner,
  HetznerBoxProvisioner,
  UBUNTU_2404_AMI_PARAM,
} from './shared/box-provision'
export type {
  AwsBoxProvisionerOptions,
  BoxPort,
  BoxProviderName,
  BoxProvisioner,
  BoxSpec,
  CreateBoxProvisionerOptions,
  ProvisionedBox,
} from './shared/box-provision'
export {
  buildAttachedHostCleanupDeployScript,
  buildHostCleanupDeployScript,
  buildHostCleanupExecutable,
  buildHostCleanupInstallScript,
  DEFAULT_HOST_CLEANUP_ESCALATED,
  DEFAULT_HOST_CLEANUP_HIGH_WATER_PERCENT,
  DEFAULT_HOST_CLEANUP_LOW_WATER_PERCENT,
  DEFAULT_HOST_CLEANUP_RETENTION,
  DEFAULT_HOST_CLEANUP_SCHEDULE,
  HOST_ARTIFACT_CACHE_DIR,
  HOST_CLEANUP_SCRIPT_PATH,
  HOST_CLEANUP_UNIT,
  resolveHostCleanupConfig,
} from './shared/host-cleanup'
export type { ResolvedHostCleanupConfig, ResolvedHostCleanupRetention } from './shared/host-cleanup'
export {
  buildAwsArtifactFetch,
  buildHostCleanupScript,
  buildLocalArtifactFetch,
  buildSiteDeployScript,
  buildStaticSiteDeployScript,
  releaseTarballTmpPath,
  resolveExecStart,
} from './shared/deploy-script'
export {
  deployAllComputeSites,
  deploySiteRelease,
  reloadRpxGateway,
  renewRpxCertificates,
} from './shared/compute-deploy'
// `site:move` refuses to be built for a project whose database lives on the box
// and has no way to be carried, and this is how a caller tells the two apart -
// so it has to be reachable from the package root, alongside the operation that
// demands it.
export { isLocalDatabase } from './shared/db-provision'
export {
  buildRpxConfig,
  buildRpxFragmentRefreshScript,
  buildRpxLbConfig,
  buildRpxProvisionScript,
  buildRpxUpgradeScript,
  deriveRouteId,
  gatewayHostnames,
  hasAutoWwwVariant,
  normalizeRoutePath,
  renderRpxLauncher,
  DEFAULT_RPX_CERTS_DIR,
  RPX_DIR,
  RPX_LAUNCHER_PATH,
  RPX_PUBLIC_TLS_HOLD_VERSION,
  RPX_SERVICE_NAME,
  resolveWildcardDnsCredentials,
  WILDCARD_DNS_CREDENTIALS_DIR,
  wildcardDnsCredentialsPath,
} from './shared/rpx-gateway'
export {
  CERT_COVERAGE_SOURCE,
  certCoverageReport,
  renderCertCoverageCheck,
  RPX_CERT_COVERAGE_WARN_DAYS,
} from './shared/cert-coverage'
export type {
  CertCoverageFragment,
  CertCoverageInput,
  CertCoverageReport,
} from './shared/cert-coverage'
export type {
  BuildRpxConfigOptions,
  BuildRpxFragmentRefreshOptions,
  BuildRpxProvisionOptions,
  BuildRpxUpgradeOptions,
  RpxGatewayConfig,
  RpxLbAppBox,
  RpxRoute,
  WildcardDnsCredentials,
  WildcardDnsProvider,
} from './shared/rpx-gateway'
export {
  buildCloudFrontOriginConfig,
  MANAGED_CACHE_POLICY_DISABLED,
  MANAGED_CACHE_POLICY_OPTIMIZED,
  MANAGED_ORIGIN_REQUEST_POLICY_ALL_VIEWER,
} from './shared/cloudfront-origin'
export type { BuildCloudFrontOriginOptions, OriginFrontedBehavior } from './shared/cloudfront-origin'
export { AccountApplyError, accountReconcileStatements, applyAwsAccount, awsAccountApi, iamTagValue, hasAccountDeclarations, identityPath, identityPolicy, identityPolicyName, identityUserName, jobLauncherStatements, reconcileAwsAccount, s3ReadStatements, s3ReadWriteStatements, s3StorageEntries } from './aws/account'
export type { AccountApi, AccountApplyOptions, AccountApplyResult, IdentityKey } from './aws/account'
