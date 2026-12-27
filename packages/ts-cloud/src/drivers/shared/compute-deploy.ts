import type { CloudConfig, CloudDriver, DeploySiteReleaseOptions, DeploySiteReleaseResult, EnvironmentType } from '@ts-cloud/core'
import type { RpxLanOptions, RpxLbAppBox } from './rpx-gateway'
import { copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildMailEnv, environmentRegion, hasManagementDashboardSite, linkServicesEnv, resolveAppDatabase, resolveEnvironmentLink, resolveMailProxy, resolveMailService, resolveProjectStackName, sitesForEnvironment } from '@ts-cloud/core'
import { describeCredentialReach, formatCredentialReach, unrelatedReachCount } from '../../deploy/attach-credentials'
import { buildManagementDashboardArtifact, ensureManagementDashboard, managementDashboardSiteNames } from '../../deploy/management-dashboard'
import { isPhpSite, resolveSiteKind, siteInstallBase } from '../../deploy/site-target'
import { buildRecordBackgroundRecipe, buildSiteServicesScript, buildStopSiteServicesScript, siteHasServices } from './app-services'
import { buildSslScript, resolveSslProvider } from './certbot'
import { buildComputeStorageSiteScript } from './compute-storage'
import { buildDatabaseSetupScript, buildManagedDbEnv } from './db-provision'
import { buildAwsArtifactFetch, buildLocalArtifactFetch, buildSiteDeployScript, buildStaticSiteDeployScript, releaseTarballTmpPath, resolveExecStart } from './deploy-script'
import { readDriverState } from './driver-state'
import { buildFleetServicesEnv } from './fleet'
import { buildLinkCheckScript, buildLinkInterfaceScript, buildLinkKeyScript, buildLinkServicesScript, parseLinkPublicKey } from './private-link'
import { buildAttachedHostCleanupDeployScript, buildHostCleanupDeployScript } from './host-cleanup'
import { buildStaggeredRestartDeployScript } from './maintenance'
import { buildHealthCheckScript, buildLaravelDeployScript } from './laravel-deploy'
import { buildManagedServicesProbeScript, declaredManagedServices, formatMissingManagedServicesError, parseMissingManagedServices } from './managed-services-probe'
import { buildNginxVhostScript, resolveNginxSnippet } from './nginx-vhost'
import { resolveNotifications, sendNotifications } from './notifications'
import { buildPhpFpmPoolScript, phpFpmPoolListen } from './php-fpm-pool'
import { buildDeployHistoryHeader, buildRemoveTwinRelease, buildSiteOwnerGuard, releasePaths } from './releases'
import type { WildcardCert, WildcardDnsCredentials } from './rpx-gateway'
import { buildCertManagementCommands, buildRpxConfig, buildRpxFragmentRefreshScript, buildRpxLbConfig, buildRpxProvisionScript, certDomainsForConfig, resolveGatewayLan, resolveGatewayProfile, resolveWildcardDnsCredentials, rpxCertRenewServiceName, usesRpxProxy, wildcardDnsCredentialsCommands, RPX_SERVICE_NAME, RPX_SITES_DIR, rpxReloadFunction } from './rpx-gateway'
import { inferSqliteSharedPath } from './sqlite-shared-path'
import { buildTypesenseEnv, buildTypesenseProvisionScript, typesenseReconcileTimeoutSeconds } from './typesense-provision'

export interface ComputeDeployLogger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
  step(message: string): void
  success(message: string): void
}

/**
 * The concurrency a deploy ships sites at: `compute.deployConcurrency`,
 * whole and at least 1.
 */
export function resolveDeployConcurrency(config: CloudConfig): number {
  const declared = Number(config.infrastructure?.compute?.deployConcurrency ?? 1)
  return Number.isFinite(declared) && declared >= 1 ? Math.floor(declared) : 1
}

/** A logger that tags every line with the site it came from. */
export function prefixedLogger(logger: ComputeDeployLogger, prefix: string): ComputeDeployLogger {
  const tag = (message: string) => `[${prefix}] ${message}`
  return {
    info: message => logger.info(tag(message)),
    warn: message => logger.warn(tag(message)),
    error: message => logger.error(tag(message)),
    step: message => logger.step(tag(message)),
    success: message => logger.success(tag(message)),
  }
}

/**
 * Deploy sites in waves: the first alone, the rest up to `concurrency` at a
 * time. Returns false when any site failed, but only once every site already
 * started has finished, so a failure never leaves another site mid-cutover
 * with nobody watching it.
 *
 * At a concurrency of 1 this is the old one-after-another loop, stopping at
 * the first failure, with unprefixed log lines.
 */
export async function deploySitesInWaves<T>(
  sites: ReadonlyArray<readonly [string, T]>,
  concurrency: number,
  deploy: (name: string, site: T, logger: ComputeDeployLogger) => Promise<boolean>,
  logger: ComputeDeployLogger,
): Promise<boolean> {
  if (concurrency <= 1) {
    for (const [name, site] of sites) {
      if (!(await deploy(name, site, logger)))
        return false
    }
    return true
  }

  const [first, ...rest] = sites
  if (first && !(await deploy(first[0], first[1], logger)))
    return false
  if (rest.length === 0)
    return true

  logger.info(`Deploying ${rest.length} site(s) ${Math.min(concurrency, rest.length)} at a time: ${rest.map(([name]) => name).join(', ')}`)
  let next = 0
  let failed = false
  const lane = async (): Promise<void> => {
    while (next < rest.length && !failed) {
      const [name, site] = rest[next++]!
      if (!(await deploy(name, site, prefixedLogger(logger, name))))
        failed = true
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, rest.length) }, lane))
  return !failed
}

const noopLogger: ComputeDeployLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  step: () => {},
  success: () => {},
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

/**
 * Deploy a single site release tarball to compute targets via the active driver.
 */
export async function deploySiteRelease(
  driver: CloudDriver,
  options: DeploySiteReleaseOptions,
  logger: ComputeDeployLogger = noopLogger,
): Promise<DeploySiteReleaseResult> {
  const { config, environment, siteName, site, slug, sha, runtime, localTarballPath } = options

  const remoteKey = `releases/${siteName}/${sha}.tar.gz`
  const stackName = resolveProjectStackName(config, environment)
  const outputs = await driver.getComputeOutputs({ config, environment })

  const targets = await driver.findComputeTargets({
    slug,
    region: config.project.region,
    environment,
    role: 'app',
    stackName,
  })

  if (targets.length === 0) {
    const hint =
      driver.name === 'aws'
        ? `Stack '${stackName}' has no EC2 instances tagged Project=${slug} Environment=${environment} Role=app, and storage/cloud/state/${stackName}.json pins no live instance. For a shared box, record its instanceId there.`
        : `No Hetzner servers labeled ts-cloud/project=${slug} ts-cloud/environment=${environment} ts-cloud/role=app, and storage/cloud/state/${stackName}.json pins no live server. For a shared box, record its serverId there.`
    return { success: false, error: hint }
  }

  // Auto-wire DB_* / Redis / Meilisearch into the app's environment. In a fleet
  // (dedicated services box), point at the services box's private IP; otherwise
  // use the on-box/managed database host. This applies to PHP AND bun/node/deno
  // server-apps alike — a fleet's app boxes run no local services, so without
  // it a bun app would look for its database on localhost. Explicit site.env
  // values always win.
  const dbEnv = outputs.servicesPrivateIp
    ? buildFleetServicesEnv(outputs.servicesPrivateIp, resolveAppDatabase(config))
    : buildManagedDbEnv(resolveAppDatabase(config))
  // And `MAIL_*`, from the same resolution the box was provisioned with. Empty
  // unless `services.mail` is declared, so nothing changes for a project that
  // sends through a third party. When it is declared, this is the whole point
  // of provisioning it: an application told by hand which port its own mail
  // server is on is one whose `.env` and whose box disagree the first time
  // either changes — and a wrong `MAIL_PORT` raises nothing, it stops sending.
  const mailEnv = buildMailEnv(resolveMailService(config, { environment }))
  const compute = config.infrastructure?.compute
  const typesenseEnv = buildTypesenseEnv(compute?.managedServices?.typesense, outputs.servicesPrivateIp)
  // Cleanup changes shared host state, so only the project that owns the box
  // configures it. An attached one installs the default where there is none,
  // unless it sets `false` and will have nothing to do with it.
  const hostCleanup = !config.cloud?.attachTo
    ? buildHostCleanupDeployScript(compute?.hostCleanup)
    : compute?.hostCleanup === false ? [] : buildAttachedHostCleanupDeployScript()
  const staggeredRestart = buildStaggeredRestartDeployScript({ attached: !!config.cloud?.attachTo })
  // rpx reaches every server-app over loopback. Default the process bind to
  // loopback too, so an application cannot accidentally bypass TLS, route
  // authentication, or proxy policy by listening on the public interface.
  // Explicit site env remains authoritative for uncommon direct-bind setups.
  const proxyEnv: Record<string, string> = usesRpxProxy({ ...compute, proxy: resolveMailProxy(config, { environment }) }) ? { HOST: '127.0.0.1' } : {}
  const productionEnv: Record<string, string> = environment === 'production'
    ? { APP_ENV: 'production', NODE_ENV: 'production' }
    : {}
  // A linked environment uses the other box's PostgreSQL and Redis through the
  // tunnel (environments.<env>.link), not services of its own.
  const link = resolveEnvironmentLink(config, environment)
  const envWithServices: Record<string, string> = {
    ...dbEnv,
    ...(link ? linkServicesEnv(link) : {}),
    ...mailEnv,
    ...typesenseEnv,
    ...proxyEnv,
    ...(site.env || {}),
    // Production is a deployment invariant, not an app-level suggestion.
    // Keep these last so a stale committed site config cannot accidentally
    // select Bun's development exports or dev-only runtime paths on the box.
    ...productionEnv,
  }

  // A SQLite database inside the release directory is thrown away by the next
  // deploy. The script builders share it automatically when the env says where
  // it lives; when the env says SQLite but not where, only the operator can
  // resolve it — so say so here rather than deploying quietly over it.
  const sqlite = inferSqliteSharedPath(envWithServices, site.sharedPaths ?? [])
  if (sqlite.warning) logger.warn(`Site '${siteName}': ${sqlite.warning}`)
  else if (sqlite.path) logger.info(`Site '${siteName}': sharing '${sqlite.path}' so the SQLite database survives deploys.`)

  // PHP/Laravel sites deploy via git clone + atomic releases on the box (no
  // tarball upload). The box clones the repo, runs the deploy script inside the
  // new release, flips `current`, then nginx is (re)pointed at it.
  if (isPhpSite(site)) {
    const phpVersion = site.phpVersion ?? compute?.php?.default ?? compute?.php?.versions?.[0]
    const appBase = siteInstallBase(slug, siteName)

    const siteWithEnv = Object.keys(dbEnv).length > 0 ? { ...site, env: envWithServices } : site

    const deployScript = buildLaravelDeployScript({
      siteName,
      site: siteWithEnv,
      releaseId: sha,
      appBase,
      defaultPhpVersion: phpVersion,
    })

    // nginx vhost (skipped when the operator fronts the box with rpx instead).
    // A `custom` cert is baked straight into the vhost; Let's Encrypt is layered
    // on afterwards by certbot, which rewrites the :80 block to add :443.
    const useNginx = !usesRpxProxy(compute)
    const sslProvider = resolveSslProvider(site)
    const customCert =
      sslProvider === 'custom' && site.ssl?.certPath && site.ssl?.keyPath
        ? { certPath: site.ssl.certPath, keyPath: site.ssl.keyPath }
        : undefined

    // Site isolation (Forge-style): a dedicated Linux user + php-fpm pool. The
    // vhost points at the pool's per-site port instead of the shared php-fpm.
    const poolScript = site.isolation ? buildPhpFpmPoolScript({ siteName, appBase }) : []
    const vhostScript = useNginx
      ? buildNginxVhostScript({
          siteName,
          domain: site.domain || siteName,
          aliases: site.aliases,
          type: site.type,
          appDir: `${appBase}/current`,
          webDirectory: site.webDirectory,
          phpVersion,
          fastcgiPass: site.isolation ? phpFpmPoolListen(siteName) : undefined,
          redirects: site.redirects,
          ssl: customCert,
          auth:
            site.auth && site.auth.enabled !== false && site.auth.password
              ? { username: site.auth.username || 'admin', password: site.auth.password, realm: site.auth.realm }
              : undefined,
          serverSnippet: resolveNginxSnippet(site.nginx, compute?.nginxTemplates),
          clientMaxBodySize: site.nginx?.clientMaxBodySize,
          hsts: site.ssl?.hsts,
          tlsProtocols: site.ssl?.tlsProtocols,
          security: site.security,
        })
      : []
    const sslScript = useNginx ? buildSslScript(site) : []

    // Reconcile queue workers / scheduler / daemons after the release is live.
    const servicesScript = siteHasServices(site)
      ? buildSiteServicesScript({ slug, siteName, site, phpVersion, appBase })
      : []

    // Post-deploy health check (Forge-style): fail the deploy if the live site
    // doesn't respond. Runs last, after the release is flipped + nginx is up.
    const healthCheckScript = useNginx ? buildHealthCheckScript(site) : []

    logger.step(`Deploying PHP site '${siteName}' to ${targets.length} target(s)...`)
    const phpResult = await driver.runRemoteDeploy({
      region: config.project.region,
      targets,
      commands: [
        ...buildSiteOwnerGuard(appBase, slug),
        ...buildComputeStorageSiteScript(appBase, slug),
        ...deployScript,
        ...poolScript,
        ...vhostScript,
        ...sslScript,
        ...servicesScript,
        ...healthCheckScript,
        // Last: until php-fpm and the workers restarted, they were still
        // loading classes from a redeployed commit's previous folder.
        ...buildRemoveTwinRelease(releasePaths(appBase, sha)),
        ...staggeredRestart,
        ...hostCleanup,
      ],
      comment: `ts-cloud deploy ${slug}/${siteName}@${sha}`,
      tags: { Project: slug, Environment: environment, Role: 'app' },
    })

    const notifications = resolveNotifications(config.notifications, site.notifications)
    if (!phpResult.success) {
      await cleanUpAfterFailedDeploy(driver, targets, hostCleanup, logger, config.project.region)
      await sendNotifications(
        notifications,
        'deploy-failed',
        `❌ Deploy of ${slug}/${siteName}@${sha} failed: ${phpResult.error || 'unknown error'}`,
      )
      return {
        success: false,
        error: phpResult.error || 'Remote PHP deploy failed',
        instanceCount: phpResult.instanceCount,
        perInstance: phpResult.perInstance,
      }
    }
    const deployedUrl = site.domain ? ` → https://${site.domain}` : ''
    await sendNotifications(notifications, 'deploy', `✅ Deployed ${slug}/${siteName}@${sha}${deployedUrl}`)
    return {
      success: true,
      instanceCount: phpResult.instanceCount,
      perInstance: phpResult.perInstance,
    }
  }

  if (!localTarballPath)
    return { success: false, error: `Site '${siteName}' requires a release tarball but none was provided` }

  const uploadResult = await driver.uploadRelease({
    config,
    environment,
    localPath: localTarballPath,
    remoteKey,
    targets,
  })

  const tarballPath = releaseTarballTmpPath(slug, siteName, sha)
  const artifactFetch =
    driver.name === 'aws'
      ? buildAwsArtifactFetch(outputs.deployBucketName!, remoteKey, config.project.region || 'us-east-1', tarballPath)
      : buildLocalArtifactFetch(uploadResult.artifactRef, tarballPath)

  // server-static sites are shipped to /var/www/<site> (no systemd); server-app
  // sites run as a systemd service.
  const kind = resolveSiteKind(site)
  // Slug-namespaced install dir — the single source of truth for this site's
  // on-disk release tree (see siteInstallBase). Every downstream path (systemd
  // WorkingDirectory, rpx static root, ownership guard, deploy history) derives
  // from it so a shared box never collides two projects on /var/www/<name>.
  const appBase = siteInstallBase(slug, siteName)
  // Background services must stop/drain on their existing release before its
  // files can be pruned, including the selected private runtime and job assets.
  // An empty desired set must still stop and remove units from earlier releases.
  const servicesScript = buildRecordBackgroundRecipe({ slug, siteName, site, appBase })
  const baseScript =
    kind === 'server-static'
      ? buildStaticSiteDeployScript({
          siteName,
          slug,
          appDir: appBase,
          artifactFetch,
          releaseId: sha,
          keepReleases: site.keepReleases,
          preStartCommands: site.preStart,
          postActivateCommands: servicesScript,
          beforeResetCommands: buildStopSiteServicesScript({ slug, siteName }),
        })
      : buildSiteDeployScript({
          siteName,
          slug,
          appDir: appBase,
          artifactFetch,
          releaseId: sha,
          keepReleases: site.keepReleases,
          // PHP sites branch out above, so a non-PHP runtime is guaranteed here.
          // The release directory as systemd will see it. `%i` is the unit's
          // instance (the release id) and is expanded in ExecStart just as it
          // is in WorkingDirectory, so a start command naming an executable in
          // the release resolves to the release actually being started.
          execStart: resolveExecStart(
            site.start!,
            runtime as 'bun' | 'node' | 'deno',
            `${appBase.replace(/\/+$/, '')}/releases/%i`,
          ),
          envEntries: envWithServices,
          isolation: site.isolation,
          port: site.port,
          preStartCommands: site.preStart,
          postActivateCommands: servicesScript,
          beforeResetCommands: buildStopSiteServicesScript({ slug, siteName }),
          sharedPaths: site.sharedPaths,
          // Ported sites cut over with SO_REUSEPORT overlap + health gate by
          // default; `zeroDowntime: false` opts back into stop/start. Portless
          // sites (workers/schedulers) always stop/start — see the builder.
          zeroDowntime: site.zeroDowntime !== false,
          healthCheckPath: site.healthCheck?.path,
          liveness: site.liveness,
          memoryHigh: site.memoryHigh,
          memoryMax: site.memoryMax,
          memorySwapMax: site.memorySwapMax,
          cpuWeight: site.cpuWeight,
          ioWeight: site.ioWeight,
          tasksMax: site.tasksMax,
          stopTimeout: site.stopTimeout,
        })

  // A static site served on the box can be fronted by nginx (default) with
  // HTTP Basic auth + Let's Encrypt — this is how the ts-cloud UI is published
  // behind htpasswd. When the operator runs rpx instead, skip the vhost.
  const wantsNginxStatic = kind === 'server-static' && !usesRpxProxy(compute) && !!site.domain
  const staticVhost = wantsNginxStatic
    ? buildNginxVhostScript({
        siteName,
        domain: site.domain!,
        aliases: site.aliases,
        type: site.type === 'spa' ? 'spa' : 'static',
        appDir: `${appBase}/current`,
        webDirectory: '',
        redirects: site.redirects,
        auth:
          site.auth && site.auth.enabled !== false && site.auth.password
            ? { username: site.auth.username || 'admin', password: site.auth.password, realm: site.auth.realm }
            : undefined,
        serverSnippet: resolveNginxSnippet(site.nginx, compute?.nginxTemplates),
        clientMaxBodySize: site.nginx?.clientMaxBodySize,
        hsts: site.ssl?.hsts,
        tlsProtocols: site.ssl?.tlsProtocols,
        security: site.security,
      })
    : []
  const staticSsl = wantsNginxStatic ? buildSslScript(site) : []


  const remoteScript = [
    ...buildDeployHistoryHeader(appBase, {
      releaseId: sha,
      commit: sha,
      branch: site.repository?.branch ?? 'main',
    }),
    // After the history header (so a refusal is still recorded), before
    // anything touches the release layout.
    ...buildSiteOwnerGuard(appBase, slug),
    ...buildComputeStorageSiteScript(appBase, slug),
    ...baseScript,
    ...staticVhost,
    ...staticSsl,
    ...staggeredRestart,
    // Refreshes the cleanup timer, then cleans once now (#195).
    ...hostCleanup,
  ]

  logger.step(`Deploying to ${targets.length} target(s)...`)
  const result = await driver.runRemoteDeploy({
    region: config.project.region,
    targets,
    commands: remoteScript,
    comment: `ts-cloud deploy ${slug}/${siteName}@${sha}`,
    tags: {
      Project: slug,
      Environment: environment,
      Role: 'app',
    },
  })

  if (!result.success) {
    await cleanUpAfterFailedDeploy(driver, targets, hostCleanup, logger, config.project.region)
    return {
      success: false,
      error: result.error || 'Remote deploy failed',
      instanceCount: result.instanceCount,
      perInstance: result.perInstance,
    }
  }

  return {
    success: true,
    instanceCount: result.instanceCount,
    perInstance: result.perInstance,
  }
}

/**
 * A deploy that died partway never reaches the cleanup at the end of its
 * script, and it is the run most likely to have left a staged upload or a
 * temp tarball behind. Run the cleanup on its own. Best effort: its failure
 * must never replace the deploy's own error.
 */
async function cleanUpAfterFailedDeploy(
  driver: CloudDriver,
  targets: Parameters<CloudDriver['runRemoteDeploy']>[0]['targets'],
  commands: string[],
  logger: ComputeDeployLogger,
  region: string | undefined,
): Promise<void> {
  if (commands.length === 0) return
  try {
    const cleanup = await driver.runRemoteDeploy({ region, targets, commands, comment: 'ts-cloud host cleanup after failed deploy' })
    if (!cleanup.success) logger.warn(`Host cleanup after the failed deploy did not complete: ${cleanup.error || 'unknown error'}`)
  } catch (error) {
    logger.warn(`Host cleanup after the failed deploy did not run: ${(error as Error).message}`)
  }
}

export interface DeployAllSitesOptions {
  /** Reload gateway routes while holding new public certificate issuance. */
  holdPublicTls?: boolean
  config: CloudConfig
  environment: EnvironmentType
  driver: CloudDriver
  sha: string
  runtime: 'bun' | 'node' | 'deno' | 'php'
  tarballForSite: (siteName: string) => string
  logger?: ComputeDeployLogger
  /** Project root used to resolve/build the management dashboard UI. Defaults to `process.cwd()`. */
  cwd?: string
  /**
   * Auto-inject the management dashboard when the caller has not already
   * prepared it. Framework integrations that inject before provisioning must
   * disable this for narrowed single-site deploys, otherwise the dashboard is
   * unexpectedly added back to the narrowed site set.
   */
  managementDashboard?: boolean
  /**
   * The FULL site model for regenerating the rpx gateway, distinct from `config`
   * which may be narrowed to a single site for a partial deploy. The rpx gateway
   * MUST always be reloaded with every route, so a single-site deploy can never
   * drop the other sites' routes. Defaults to `config` when omitted.
   */
  rpxConfig?: CloudConfig
  /**
   * DNS provider keys for the box's wildcard certificate renewals. Written to
   * a root-only file per project, outside every site's `.env`, and only when
   * a site declares a wildcard alias. Defaults to the deploying process's own
   * `CLOUDFLARE_API_TOKEN` or `PORKBUN_API_KEY` / `PORKBUN_SECRET_KEY`,
   * following `infrastructure.dns.provider`, so a site's `env` never has to
   * carry them.
   */
  dnsCredentials?: WildcardDnsCredentials
}

/** The keys to hand the box, or none: a project without a wildcard is never sent any. */
function wildcardDnsCredentialsFor(
  rpxConfig: { wildcardCerts?: WildcardCert[] },
  explicit: WildcardDnsCredentials | undefined,
): WildcardDnsCredentials | undefined {
  if (!rpxConfig.wildcardCerts?.length) return undefined
  return explicit ?? resolveWildcardDnsCredentials(process.env, rpxConfig.wildcardCerts[0]?.dnsProvider)
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/**
 * Reconcile only the auto-managed dashboard units for one project. Dashboard
 * host derivation can legitimately change when ownership metadata is fixed;
 * without this bounded cleanup, the superseded unit remains enabled forever
 * and can keep crash-looping on its old port. Release data and shared dashboard
 * state stay on disk for recovery.
 */
export function buildManagementDashboardServiceReconciliationScript(
  slug: string,
  desiredSiteNames: string[],
  serverOwner = false,
  desiredDomains: string[] = [],
): string[] {
  const prefix = `${slug}-dashboard-`
  const desiredUnits = desiredSiteNames.map(siteName => `${slug}-${siteName}.service`)
  const routeReconciliation = serverOwner
    ? [
        `export TS_CLOUD_DASHBOARD_KEEP_DOMAINS=${shellSingleQuote(JSON.stringify(desiredDomains))}`,
        `TS_CLOUD_DASHBOARD_ROUTES_CHANGED=$(/usr/local/bin/bun --bun -e ${shellSingleQuote(`
          const { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } = require('node:fs')
          const { join } = require('node:path')
          const root = '/etc/rpx/sites.d'
          const project = ${JSON.stringify(slug)}
          const file = join(root, project + '.json')
          const keep = new Set(JSON.parse(process.env.TS_CLOUD_DASHBOARD_KEEP_DOMAINS || '[]').map(domain => domain.toLowerCase()))
          let config
          try { config = JSON.parse(readFileSync(file, 'utf8')) } catch { process.exit(0) }
          if (!Array.isArray(config.proxies)) process.exit(0)
          const proxies = config.proxies.filter((route) => {
            const domain = typeof route?.to === 'string' ? route.to.toLowerCase() : ''
            if (!/^(?:dashboard|cloud)\\./.test(domain) || keep.has(domain)) return true
            const siteName = domain.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
            return !existsSync('/var/www/' + project + '-' + siteName)
          })
          if (proxies.length === config.proxies.length) process.exit(0)
          const temporary = file + '.tmp-' + process.pid
          const mode = statSync(file).mode & 0o777
          writeFileSync(temporary, JSON.stringify({ ...config, proxies }, null, 2) + '\\n', { mode })
          chmodSync(temporary, mode)
          renameSync(temporary, file)
          process.stdout.write('1')
        `)})`,
        'if [ "$TS_CLOUD_DASHBOARD_ROUTES_CHANGED" = 1 ]; then',
        ...rpxReloadFunction(),
        `__tsc_rpx_reload ${RPX_SITES_DIR}/${slug}.json "$(sha256sum ${RPX_SITES_DIR}/${slug}.json | cut -d' ' -f1)" || { [ "$?" = 1 ] || systemctl restart ${RPX_SERVICE_NAME}; }`,
        'fi',
      ]
    : []

  return [
    'set -euo pipefail',
    `TS_CLOUD_DASHBOARD_PREFIX=${shellSingleQuote(prefix)}`,
    `TS_CLOUD_DASHBOARD_DESIRED=${shellSingleQuote(` ${desiredUnits.join(' ')} `)}`,
    // A dashboard owns its app, zero-downtime instances and watchdog together.
    // Stop an obsolete watchdog before removing its service, including when a
    // previous deploy left only the timer. Never reset another app's failures.
    'ts_cloud_remove_dashboard_family() {',
    '  local TS_CLOUD_FAMILY="$1" TS_CLOUD_UNIT_FILE TS_CLOUD_UNIT TS_CLOUD_INSTANCE',
    '  systemctl disable --now "$TS_CLOUD_FAMILY-liveness.timer" 2>/dev/null || true',
    '  systemctl reset-failed "$TS_CLOUD_FAMILY-liveness.timer" 2>/dev/null || true',
    '  rm -f "/etc/systemd/system/$TS_CLOUD_FAMILY-liveness.timer"',
    '  for TS_CLOUD_INSTANCE in $(systemctl list-units --all --plain --no-legend --type=service "$TS_CLOUD_FAMILY@*.service" 2>/dev/null | awk \'{print $1}\' || true); do',
    '    systemctl disable --now "$TS_CLOUD_INSTANCE" 2>/dev/null || true',
    '    systemctl reset-failed "$TS_CLOUD_INSTANCE" 2>/dev/null || true',
    '  done',
    '  for TS_CLOUD_UNIT_FILE in "/etc/systemd/system/$TS_CLOUD_FAMILY.service" "/etc/systemd/system/$TS_CLOUD_FAMILY@"*.service "/etc/systemd/system/$TS_CLOUD_FAMILY-liveness.service"; do',
    '    [ -e "$TS_CLOUD_UNIT_FILE" ] || continue',
    '    TS_CLOUD_UNIT=$(basename "$TS_CLOUD_UNIT_FILE")',
    '    systemctl disable --now "$TS_CLOUD_UNIT" 2>/dev/null || true',
    '    systemctl reset-failed "$TS_CLOUD_UNIT" 2>/dev/null || true',
    '    rm -f "$TS_CLOUD_UNIT_FILE"',
    '  done',
    '}',
    'for TS_CLOUD_UNIT_FILE in /etc/systemd/system/*.service /etc/systemd/system/*-liveness.timer; do',
    '  [ -e "$TS_CLOUD_UNIT_FILE" ] || continue',
    '  TS_CLOUD_UNIT=$(basename "$TS_CLOUD_UNIT_FILE")',
    '  case "$TS_CLOUD_UNIT" in',
    '    "$TS_CLOUD_DASHBOARD_PREFIX"*.service|"$TS_CLOUD_DASHBOARD_PREFIX"*-liveness.timer)',
    '      TS_CLOUD_FAMILY="${TS_CLOUD_UNIT%.service}"',
    '      TS_CLOUD_FAMILY="${TS_CLOUD_FAMILY%.timer}"',
    '      TS_CLOUD_FAMILY="${TS_CLOUD_FAMILY%%@*}"',
    '      case "$TS_CLOUD_DASHBOARD_DESIRED" in *" $TS_CLOUD_FAMILY.service "*) continue ;; esac',
    '      TS_CLOUD_FAMILY="${TS_CLOUD_FAMILY%-liveness}"',
    '      case "$TS_CLOUD_DASHBOARD_DESIRED" in *" $TS_CLOUD_FAMILY.service "*) continue ;; esac',
    '      ts_cloud_remove_dashboard_family "$TS_CLOUD_FAMILY"',
    '      ;;',
    '  esac',
    'done',
    'systemctl daemon-reload',
    ...routeReconciliation,
  ]
}

async function reconcileManagementDashboardServices(
  driver: CloudDriver,
  options: DeployAllSitesOptions,
  logger: ComputeDeployLogger,
): Promise<boolean> {
  const { config, environment } = options
  const slug = config.project.slug
  const configuredSites = options.rpxConfig?.sites ?? config.sites ?? {}
  const stackName = resolveProjectStackName(config, environment)
  const targets = await driver.findComputeTargets({ slug, environment, role: 'app', stackName, region: config.project.region })
  if (targets.length === 0) return true

  const result = await driver.runRemoteDeploy({
    region: config.project.region,
    targets,
    commands: buildManagementDashboardServiceReconciliationScript(
      slug,
      Object.keys(configuredSites),
      !config.cloud?.attachTo,
      Object.values(configuredSites)
        .map(site => site.domain)
        .filter((domain): domain is string => typeof domain === 'string'),
    ),
    comment: `ts-cloud reconcile management dashboard ${slug}`,
    tags: {
      Project: slug,
      Environment: environment,
      Role: 'app',
    },
  })
  if (!result.success) {
    logger.error(`Management dashboard reconciliation failed: ${result.error || 'unknown error'}`)
    return false
  }
  return true
}

/**
 * Attach mode: report what this deploy's credential can actually reach.
 *
 * Attaching resolves the owner's box by LISTING the provider with the ATTACHING
 * project's own credential. That listing is the whole mechanism, and it has a
 * consequence the config never states — the owner's box has to be visible to
 * this credential, so both projects share one provider project, and on a
 * provider without per-resource scoping that means write over every server in
 * it. Three apps that each owned one box become three pipelines that each reach
 * all three.
 *
 * Reported, never enforced. The trade is frequently worth making, and a deploy
 * that started failing on upgrade would teach operators to silence it rather
 * than to read it. The quiet case stays quiet: when the reach is exactly the two
 * projects being joined, this is one info line, because a warning that fires
 * every time is a warning nobody reads.
 *
 * @see https://github.com/stacksjs/ts-cloud/issues/169
 */
async function reportAttachCredentialReach(
  driver: CloudDriver,
  options: DeployAllSitesOptions,
  logger: ComputeDeployLogger,
): Promise<void> {
  const { config } = options
  const ownerSlug = config.cloud?.attachTo
  // A driver that cannot enumerate reports no radius rather than a wrong one.
  if (!ownerSlug || !driver.listReachableResources) return

  let resources
  try {
    resources = await driver.listReachableResources()
  } catch (error) {
    // Never fail a deploy over the advisory. A token that cannot list is a
    // problem the real work reports far better than this can.
    logger.warn(`Could not determine this credential's reach: ${error instanceof Error ? error.message : String(error)}`)
    return
  }

  const reach = describeCredentialReach(resources, { ownerSlug, selfSlug: config.project.slug })
  const surprising = unrelatedReachCount(reach) > 0
  for (const line of formatCredentialReach(reach, { ownerSlug, selfSlug: config.project.slug })) {
    if (surprising) logger.warn(line)
    else logger.info(line)
  }
}

/**
 * Attach mode: install and reconcile the on-box services this project owns on
 * the shared host (`tenantOwned`). Everything else on the host is its owner's;
 * a service only this project uses is this project's to keep current, or no
 * deploy ever would. Runs before the preflight, which then finds it running.
 *
 * Returns `false` when the reconcile failed or the host refused it.
 */
async function reconcileTenantOwnedServices(
  driver: CloudDriver,
  options: DeployAllSitesOptions,
  logger: ComputeDeployLogger,
): Promise<boolean> {
  const { config, environment } = options
  const ownerSlug = config.cloud?.attachTo
  const typesense = config.infrastructure?.compute?.managedServices?.typesense
  if (!ownerSlug || !typesense || !typesense.tenantOwned) return true

  const slug = config.project.slug
  const stackName = resolveProjectStackName(config, environment)
  const targets = await driver.findComputeTargets({ slug, environment, role: 'app', stackName, region: config.project.region })
  // No targets: the site deploy itself reports that error authoritatively.
  if (targets.length === 0) return true

  logger.step(`Reconciling Typesense, which ${slug} owns on '${ownerSlug}'...`)
  const result = await driver.runRemoteDeploy({
    region: config.project.region,
    targets,
    commands: ['set -e', ...buildTypesenseProvisionScript(typesense, { tenant: slug })],
    comment: `ts-cloud reconcile tenant Typesense ${slug}`,
    timeoutSeconds: typesenseReconcileTimeoutSeconds(typesense),
    tags: { Project: slug, Environment: environment, Role: 'app' },
  })
  if (!result.success) {
    logger.error(`Reconciling Typesense on '${ownerSlug}' failed: ${result.error || 'unknown error'}`)
    return false
  }
  logger.success(`Typesense is current on ${result.instanceCount} target(s)`)
  return true
}

/**
 * Attach mode preflight: does the owner's box actually provide the on-box
 * services this project declares?
 *
 * Attach mode provisions nothing — that is the whole point of riding someone
 * else's box — so `managedServices` here is a statement about what the HOST is
 * expected to already run, not a request to install anything. When the host
 * does not run it, every step built on top of it is doomed: the database ensure
 * below talks to an engine that is not there, and the app ships with a
 * connection string pointing at a closed port.
 *
 * Catching that here costs one SSH round-trip and turns an afternoon of
 * guessing into one sentence. A probe that cannot run (no targets, no output)
 * never blocks the deploy: this is a preflight, not a gate.
 *
 * Returns `false` only when the box positively reported a declared service
 * missing.
 */
async function preflightAttachedHostServices(
  driver: CloudDriver,
  options: DeployAllSitesOptions,
  logger: ComputeDeployLogger,
): Promise<boolean> {
  const { config, environment } = options
  const ownerSlug = config.cloud?.attachTo
  if (!ownerSlug) return true

  const declared = declaredManagedServices(config.infrastructure?.compute?.managedServices)
  if (declared.length === 0) return true

  const slug = config.project.slug
  const stackName = resolveProjectStackName(config, environment)
  const targets = await driver.findComputeTargets({ slug, environment, role: 'app', stackName, region: config.project.region })
  // No targets: the site deploy itself reports that error authoritatively.
  if (targets.length === 0) return true

  const result = await driver.runRemoteDeploy({
    region: config.project.region,
    targets,
    commands: buildManagedServicesProbeScript(declared, config.infrastructure?.compute?.managedServices),
    comment: `ts-cloud preflight managed services ${slug}`,
    tags: { Project: slug, Environment: environment, Role: 'app' },
  })
  if (!result.success) {
    // The probe itself failing says nothing about the services. Deploy on and
    // let the real work report its own error.
    logger.warn(`Could not check '${ownerSlug}' for the declared services: ${result.error || 'unknown error'}`)
    return true
  }

  const missing = new Set<string>()
  for (const instance of result.perInstance) {
    for (const name of parseMissingManagedServices(instance.output, declared)) missing.add(name)
  }
  if (missing.size === 0) return true

  logger.error(formatMissingManagedServicesError([...missing], ownerSlug, targets[0]?.publicIp))
  return false
}

/**
 * Attach mode (`cloud.attachTo`): this project rides a box its OWNER provisioned,
 * so no cloud-init of ours ever ran the on-box database setup — the tenant role
 * and database simply do not exist unless someone creates them by hand. When the
 * config declares on-box managed services plus an app database (via the canonical
 * `infrastructure.appDatabase` or the deprecated `infrastructure.compute.database`
 * alias), ensure both exist before the first site ships.
 *
 * This deliberately runs the SAME script the provisioning path splices into
 * cloud-init ({@link buildDatabaseSetupScript}) — one code path, never a parallel
 * mechanism. It is idempotent: a `DO` block guards the role (creating it, or
 * syncing its password like a re-provision) and `\gexec` conditionally creates
 * the database. It touches ONLY the configured tenant role/database (+ any
 * configured extra users) against the box's co-located engine — never the engine
 * install (the owner manages services), never another tenant's database.
 * Owned installations that request password authentication also reconcile their
 * host policy on every deploy. An attached tenant cannot alter that policy.
 *
 * Returns `true` when there is nothing to ensure or the ensure succeeded.
 */
async function ensureComputeDatabase(
  driver: CloudDriver,
  options: DeployAllSitesOptions,
  logger: ComputeDeployLogger,
): Promise<boolean> {
  const { config, environment } = options
  const compute = config.infrastructure?.compute
  const database = resolveAppDatabase(config)
  if (config.cloud?.attachTo && database?.requireLocalPasswordAuth)
    throw new Error('PostgreSQL host authentication can only be managed by an owned compute installation')
  const postgres = compute?.managedServices?.postgres
  if (config.cloud?.attachTo && typeof postgres === 'object' && postgres?.settings && Object.keys(postgres.settings).length > 0)
    throw new Error('PostgreSQL server settings can only be managed by an owned compute installation')
  if (!config.cloud?.attachTo && !database?.requireLocalPasswordAuth) return true
  const commands = buildDatabaseSetupScript(database, compute?.managedServices ?? {})
  if (commands.length === 0) return true

  const slug = config.project.slug
  const stackName = resolveProjectStackName(config, environment)
  const targets = await driver.findComputeTargets({
    slug,
    region: config.project.region,
    environment,
    role: 'app',
    stackName,
  })
  if (targets.length === 0) {
    // No targets: the site deploy itself reports that error authoritatively.
    return true
  }

  logger.step(`Ensuring database '${database?.name}' + role exist on the shared box...`)
  const result = await driver.runRemoteDeploy({
    region: config.project.region,
    targets,
    commands,
    comment: `ts-cloud ensure database ${slug}/${database?.name}`,
    tags: {
      Project: slug,
      Environment: environment,
      Role: 'app',
    },
  })
  if (!result.success) {
    logger.error(`Ensuring database '${database?.name}' failed: ${result.error || 'unknown error'}`)
    return false
  }
  logger.success(`Database '${database?.name}' is ready on ${result.instanceCount} target(s)`)
  return true
}

/**
 * Bring up the private link an environment declares (`environments.<env>.link`)
 * and prove it: both boxes make their own key and only public keys cross, the
 * box reached listens for this one and opens PostgreSQL and Redis on its end of
 * the tunnel, and this box reaches each of them through it. Runs on every
 * deploy of the linking environment; every step is idempotent. A link joins
 * one box to one box.
 */
export async function ensurePrivateLink(
  driver: CloudDriver,
  options: Pick<DeployAllSitesOptions, 'config' | 'environment'>,
  logger: ComputeDeployLogger,
): Promise<boolean> {
  const { config, environment } = options
  const link = resolveEnvironmentLink(config, environment)
  if (!link) return true
  const slug = config.project.slug
  const side = async (env: string) => {
    const region = environmentRegion(config, env)
    const targets = await driver.findComputeTargets({ slug, environment: env as EnvironmentType, role: 'app', stackName: resolveProjectStackName(config, env as EnvironmentType), region })
    return { env, region, targets }
  }
  const [from, to] = await Promise.all([side(link.from), side(link.to)])
  for (const box of [from, to]) {
    if (box.targets.length !== 1) {
      logger.error(`Private link ${link.from} -> ${link.to}: '${box.env}' has ${box.targets.length} app boxes; a link joins exactly one box to one box`)
      return false
    }
  }
  if (!to.targets[0]!.publicIp) {
    logger.error(`Private link ${link.from} -> ${link.to}: '${link.to}' has no public IPv4 address to reach the tunnel at`)
    return false
  }
  const run = (box: typeof from, commands: string[], comment: string) =>
    driver.runRemoteDeploy({ region: box.region, targets: box.targets, commands, comment, tags: { Project: slug, Environment: box.env, Role: 'app' } })

  logger.step(`Private link: ${link.from} -> ${link.to} (${link.services.join(', ')})`)
  const keys: Record<string, string> = {}
  for (const box of [from, to]) {
    const result = await run(box, buildLinkKeyScript(), `ts-cloud private link key ${slug}/${box.env}`)
    const key = result.success ? parseLinkPublicKey(result.perInstance[0]?.output) : null
    if (!key) {
      logger.error(`Private link: no WireGuard key from '${box.env}': ${result.error || result.perInstance[0]?.error || 'its output carried no public key'}`)
      return false
    }
    keys[box.env] = key
  }

  const database = resolveAppDatabase(config)
  const reached = await run(to, [
    ...buildLinkInterfaceScript({ address: link.toAddress, listenPort: link.port, peer: { name: link.from, publicKey: keys[link.from]!, address: link.fromAddress } }),
    ...buildLinkServicesScript({ link, database }),
  ], `ts-cloud private link ${slug}/${link.to} for ${link.from}`)
  for (const line of (reached.perInstance[0]?.output ?? '').split('\n').filter(l => l.startsWith('[ts-cloud]')))
    logger.warn(line)
  if (!reached.success) {
    logger.error(`Private link: setting up '${link.to}' failed: ${reached.error || reached.perInstance[0]?.error || 'unknown error'}`)
    return false
  }

  const reaching = await run(from, [
    ...buildLinkInterfaceScript({ address: link.fromAddress, peer: { name: link.to, publicKey: keys[link.to]!, address: link.toAddress, endpoint: `${to.targets[0]!.publicIp}:${link.port}` } }),
    ...buildLinkCheckScript({ link, databasePort: database?.port }),
  ], `ts-cloud private link ${slug}/${link.from} to ${link.to}`)
  if (!reaching.success) {
    const said = (reaching.perInstance[0]?.output ?? '').split('\n').find(l => l.startsWith('[ts-cloud]'))
    logger.error(`Private link: ${said ?? reaching.error ?? reaching.perInstance[0]?.error ?? 'unknown error'}`)
    return false
  }
  logger.success(`Private link up: '${link.from}' reaches ${link.services.join(' and ')} on '${link.to}' at ${link.toAddress}`)
  return true
}

/**
 * Deploy every site that targets the compute server — both dynamic apps
 * (`server` + `start`, run as systemd services) and static sites (`server`
 * without `start`, shipped to `/var/www/<site>`). Bucket sites are skipped.
 */
export async function deployAllComputeSites(options: DeployAllSitesOptions): Promise<boolean> {
  const { config, environment, driver, sha, runtime, tarballForSite, logger = noopLogger } = options
  const slug = config.project.slug
  const cwd = options.cwd ?? process.cwd()

  // Auto-inject the management dashboard (the @ts-cloud/ui stx app) so EVERY
  // consumer of this shared path — the ts-cloud CLI, Stacks' `buddy deploy`, or
  // any other driver-API caller — ships the cockpit alongside the app. Idempotent:
  // a no-op when the CLI already injected it or the user configured one.
  const autoDashboard = options.managementDashboard !== false
  const hadDashboard = hasManagementDashboardSite(config)
  if (autoDashboard)
    ensureManagementDashboard(config, { cwd, environment, routeSites: options.rpxConfig?.sites, logger: { info: logger.info, warn: logger.warn } })
  // The dashboard sites WE injected this deploy — one per apex domain (all share
  // the same UI artifact). Empty when the user configured one by hand.
  const injectedDashboardSites = !autoDashboard || hadDashboard ? [] : managementDashboardSiteNames(config)
  // Keep the rpx route source in sync so the gateway routes every dashboard too
  // (it may be a different object than `config` on a single-site deploy).
  if (autoDashboard && options.rpxConfig && options.rpxConfig !== config && !hasManagementDashboardSite(options.rpxConfig))
    ensureManagementDashboard(options.rpxConfig, { cwd, environment, logger: { info: () => {}, warn: () => {} } })
  if (
    autoDashboard &&
    !(await reconcileManagementDashboardServices(driver, options, logger))
  )
    return false

  // When WE injected the dashboard(s) (e.g. a Stacks deploy that never built a
  // tarball for it), build its artifact ONCE and reuse it for every per-apex
  // host. If the build fails, drop all injected dashboard sites so a UI build
  // hiccup can never block the real app deploy.
  let dashboardTarball: string | null = null
  // Each injected dashboard host needs its OWN local tarball file: the release
  // upload derives the staging filename per-site, so pointing several sites at
  // one shared path left the per-apex hosts (dashboard-<other-domain>) without a
  // staged tarball — only the primary `dashboard` landed, and the rest failed
  // their `cp` from staging. Build once, then copy per site.
  const dashboardTarballBySite = new Map<string, string>()
  if (injectedDashboardSites.length > 0) {
    dashboardTarball = buildManagementDashboardArtifact(config.sites?.[injectedDashboardSites[0]] as any, {
      cwd,
      slug,
      sha,
      siteName: injectedDashboardSites[0],
      logger: { info: logger.info, warn: logger.warn },
    })
    if (!dashboardTarball) {
      logger.warn('Management dashboard: no artifact available — skipping dashboard site(s) for this deploy.')
      for (const name of injectedDashboardSites) {
        if (config.sites) delete (config.sites as Record<string, unknown>)[name]
      }
    } else {
      for (const name of injectedDashboardSites) {
        if (name === injectedDashboardSites[0]) {
          dashboardTarballBySite.set(name, dashboardTarball)
          continue
        }
        try {
          const copy = join(tmpdir(), `${slug}-${name}-${sha}.tar.gz`)
          copyFileSync(dashboardTarball, copy)
          dashboardTarballBySite.set(name, copy)
        } catch {
          dashboardTarballBySite.set(name, dashboardTarball)
        }
      }
    }
  }

  // Each site as this environment runs it: a replica environment may drop the
  // primary's migrations, scheduler or queue workers (environments.<env>.sites).
  const sites = sitesForEnvironment(config, environment)
  const deployable = Object.entries(sites).filter(([name, site]) => {
    if (!site) return false
    const kind = resolveSiteKind(site)
    if (kind === 'bucket') {
      logger.warn(`Site '${name}' targets a bucket — skipping (handled by the static-site path, not compute).`)
      return false
    }
    // Redirect-only sites ship nothing — they become a gateway redirect route in
    // reloadRpxGateway. Nothing to build/upload here.
    if (kind === 'redirect') return false
    // Proxy-only sites ship nothing either: reloadRpxGateway routes them to an
    // upstream ts-cloud does not manage. Packaging one would look for a `root`
    // it has no reason to declare, and restarting one would fight whatever
    // actually supervises that service.
    if (kind === 'proxy') return false
    return true
  })

  // No releases to ship does NOT mean nothing to do: the gateway is regenerated
  // from the FULL sites model, so a project whose sites are all routes (every
  // one a `redirect` or a `proxyTo`) still needs its fragment and cert units
  // written. Returning here left such a project silently untouched — the deploy
  // ran green and the box kept a hand-maintained fragment.
  if (deployable.length === 0) return reloadRpxGateway(options)

  // Attach mode (`cloud.attachTo`): state the credential radius this attach
  // implies before it is acted on. Advisory — see the function.
  await reportAttachCredentialReach(driver, options, logger)

  // Attach mode (`cloud.attachTo`): before anything is built ON the owner's
  // services, confirm the owner's box actually runs them.
  // Attach mode (`cloud.attachTo`): services this project alone uses on the
  // shared host are its own to install and keep current.
  if (!(await reconcileTenantOwnedServices(driver, options, logger))) return false

  if (!(await preflightAttachedHostServices(driver, options, logger))) return false

  // Attach mode (`cloud.attachTo`): the shared box was provisioned by its OWNER,
  // so no cloud-init of ours ever ran this project's on-box database setup — the
  // tenant role + database would not exist unless someone created them by hand.
  // Ensure them before the first site ships (idempotent; no-op otherwise).
  if (!(await ensureComputeDatabase(driver, options, logger))) return false

  // A linked environment (environments.<env>.link): the tunnel is up and the
  // other box's services answer through it, or nothing ships.
  if (!(await ensurePrivateLink(driver, options, logger))) return false

  // Use the internally-built dashboard tarball when we injected it; otherwise the
  // consumer supplies every tarball (the CLI builds the dashboard in its own loop).
  const tarballFor = (siteName: string): string => dashboardTarballBySite.get(siteName) ?? tarballForSite(siteName)

  const deployOne = async (siteName: string, site: (typeof deployable)[number][1], log: ComputeDeployLogger): Promise<boolean> => {
    log.step(`Deploying site: ${siteName}`)
    // PHP/Laravel sites clone from git on the box — no local tarball to build.
    const localTarballPath = isPhpSite(site) ? undefined : tarballFor(siteName)
    const result = await deploySiteRelease(
      driver,
      {
        config,
        environment,
        siteName,
        site,
        slug,
        sha,
        runtime,
        localTarballPath,
      },
      log,
    )

    if (!result.success) {
      log.error(`Deploy of '${siteName}' failed: ${result.error || 'unknown error'}`)
      if (result.perInstance) {
        for (const inst of result.perInstance) {
          log.error(`  ${inst.instanceId}: ${inst.status}${inst.error ? ` — ${inst.error}` : ''}`)
        }
      }
      return false
    }

    log.success(`Deployed ${slug}/${siteName}@${sha} to ${result.instanceCount} target(s)`)
    if (result.perInstance) {
      for (const inst of result.perInstance) {
        log.info(`  ✓ ${inst.instanceId}: ${inst.status}`)
      }
    }
    return true
  }

  if (!(await deploySitesInWaves(deployable, resolveDeployConcurrency(config), deployOne, logger)))
    return false

  // After shipping every server site, regenerate the rpx gateway config from
  // the (now-current) sites model and reload it, so newly added
  // server-app/server-static sites appear in the gateway automatically. Opt-in
  // via `compute.proxy.engine === 'rpx'`; a no-op otherwise.
  const reloaded = await reloadRpxGateway(options)
  if (!reloaded) return false

  return true
}

/**
 * Regenerate the rpx gateway config from the sites model and (re)start the
 * gateway. No-op (returns `true`) unless `compute.proxy.engine === 'rpx'`.
 *
 * Two shapes, resolved by probing for a dedicated load-balancer target:
 *  - **Fleet** (bun-style: one rpx LB box fronts N gateway-less app boxes) —
 *    rewrite ONLY the LB's route fragment with the multi-upstream LB config
 *    ({@link buildRpxLbConfig} + {@link buildRpxFragmentRefreshScript}).
 *  - **Single box** — the gateway is co-located with the app, so the full
 *    provision script runs on the app targets. Re-runnable: it rewrites the
 *    launcher + unit and `systemctl restart`s, reloading the new routes.
 */
/**
 * The LAN gateway settings for a deploy, with the box's address filled in from
 * the driver state the adopt recorded.
 *
 * The address matters because it is an iPAddress SAN on the LAN certificate:
 * derived only from `cloud.config.ts` it would be absent, the leaf would be
 * re-minted without it on the next deploy, and reaching the box by address
 * over HTTPS would start failing on a machine where it had been working.
 */
async function resolveDeployLan(
  config: CloudConfig,
  stackName: string,
  cwd?: string,
): Promise<RpxLanOptions | undefined> {
  const lan = resolveGatewayLan(config)
  if (!lan || lan.tls === 'off') return lan
  const state = await readDriverState(stackName, cwd)
  const lanIp = state?.provider === 'ssh' ? state.lanIp : undefined
  return lanIp ? { ...lan, ip: lanIp } : lan
}

export async function reloadRpxGateway(options: DeployAllSitesOptions): Promise<boolean> {
  const { config, environment, driver, logger = noopLogger } = options
  // Always regenerate the gateway from the FULL site model (never a single-site
  // subset), so a partial deploy can never drop the other sites' routes.
  const routeSource = options.rpxConfig ?? config
  const proxy = resolveMailProxy(routeSource, { environment }) ?? resolveMailProxy(config, { environment })
  if (proxy?.engine !== 'rpx') return true

  const sites = routeSource.sites || {}
  const slug = config.project.slug
  const stackName = resolveProjectStackName(config, environment)

  // Fleet path. Running the app-target provision script here (the old
  // behavior) installed a pointless single-box gateway on every app box —
  // which by design run NO gateway of their own — while the LB box that
  // actually fronts the traffic kept its first-boot routes forever.
  const lbTargets = await driver.findComputeTargets({
    slug,
    region: config.project.region,
    environment,
    role: 'lb',
    stackName,
  })
  if (lbTargets.length > 0) {
    const appTargets = await driver.findComputeTargets({
      slug,
      region: config.project.region,
      environment,
      role: 'app',
      stackName,
    })
    const appBoxes: RpxLbAppBox[] = appTargets.map((t) => ({ privateIp: t.privateIp, publicIp: t.publicIp }))
    const lbConfig = buildRpxLbConfig(sites, appBoxes, { proxy, slug, holdPublicTls: options.holdPublicTls })
    if (lbConfig.proxies.length === 0) {
      logger.warn('rpx gateway: no server sites with a domain to route — skipping gateway reload.')
      return true
    }

    logger.step(`Reloading the load balancer's rpx gateway with ${lbConfig.proxies.length} route(s)...`)
    const result = await driver.runRemoteDeploy({
      region: config.project.region,
      targets: lbTargets,
      commands: buildRpxFragmentRefreshScript({
        config: lbConfig,
        slug,
        preserveManagementDashboardRoutes: options.managementDashboard === false,
      }),
      comment: `ts-cloud rpx gateway reload ${slug}`,
      tags: {
        Project: slug,
        Environment: environment,
        Role: 'lb',
      },
    })

    if (!result.success) {
      logger.error(`rpx gateway reload failed: ${result.error || 'unknown error'}`)
      return false
    }
    logger.success(`rpx gateway reloaded on ${result.instanceCount} load balancer(s)`)
    return true
  }

  // A LAN box's gateway settings have to be re-derived on EVERY deploy. This
  // rewrites the same `sites.d/<slug>.json` the bootstrap wrote, so omitting
  // them here would silently strip the local CA from a working box on its
  // next deploy and leave it serving a certificate nothing trusts.
  const lan = await resolveDeployLan(config, stackName, options.cwd)
  const rpxConfig = buildRpxConfig(sites, { proxy, dnsProvider: config.infrastructure?.dns?.provider, slug, lan, holdPublicTls: options.holdPublicTls, mail: resolveMailService(config, { environment }) })
  if (rpxConfig.proxies.length === 0) {
    logger.warn('rpx gateway: no server sites with a domain to route — skipping gateway reload.')
    return true
  }

  const targets = await driver.findComputeTargets({
    slug,
    region: config.project.region,
    environment,
    role: 'app',
    stackName,
  })
  if (targets.length === 0) {
    logger.warn('rpx gateway: no compute targets found — skipping gateway reload.')
    return true
  }

  // A project that attaches to someone else's compute is a TENANT of that
  // box's gateway: it writes its own routes and renews its own certs, and
  // leaves the rpx install, the compiled launcher and the systemd unit to the
  // owner. Without this, every tenant deploy reinstalled and recompiled the
  // shared gateway at whatever version that ONE project asked for.
  const tenant = Boolean(config.cloud?.attachTo)
  if (tenant && (proxy.version || proxy.tlsxVersion)) {
    logger.warn(
      `rpx gateway: ignoring proxy.version/tlsxVersion — this project attaches to '${config.cloud?.attachTo}' and the gateway belongs to that box's owner.`,
    )
  }

  logger.step(`Reloading rpx gateway with ${rpxConfig.proxies.length} route(s)...`)
  const script = buildRpxProvisionScript({
    proxy,
    config: rpxConfig,
    slug,
    tenant,
    dnsCredentials: wildcardDnsCredentialsFor(rpxConfig, options.dnsCredentials),
    // Same reason as `lan` above: this rewrites the gateway's systemd unit, so
    // a profile-tuned memory ceiling has to be re-derived or the next deploy
    // resets a Pi to the cloud-box defaults.
    profile: resolveGatewayProfile(config),
    preserveManagementDashboardRoutes: options.managementDashboard === false,
  })
  const result = await driver.runRemoteDeploy({
    region: config.project.region,
    targets,
    commands: script,
    comment: `ts-cloud rpx gateway reload ${slug}`,
    tags: {
      Project: slug,
      Environment: environment,
      Role: 'app',
    },
  })

  if (!result.success) {
    logger.error(`rpx gateway reload failed: ${result.error || 'unknown error'}`)
    return false
  }
  logger.success(`rpx gateway reloaded on ${result.instanceCount} target(s)`)
  return true
}

/**
 * Request the first production certificates after DNS has been reconciled.
 * Provisioning installs the per-project renewal unit, but ACME HTTP-01 cannot
 * succeed until the domain points at the new box. This deliberately runs after
 * DNS and targets the same gateway box selected by reloadRpxGateway.
 */
export async function renewRpxCertificates(
  options: Pick<DeployAllSitesOptions, 'config' | 'environment' | 'driver' | 'logger' | 'rpxConfig' | 'holdPublicTls' | 'dnsCredentials'>,
): Promise<boolean> {
  if (options.holdPublicTls) return true
  const { config, environment, driver, logger = noopLogger } = options
  const routeSource = options.rpxConfig ?? config
  const proxy = resolveMailProxy(routeSource, { environment }) ?? resolveMailProxy(config, { environment })
  if (proxy?.engine !== 'rpx' || !proxy.onDemandTls) return true

  const rpxConfig = buildRpxConfig(routeSource.sites || {}, { proxy, dnsProvider: config.infrastructure?.dns?.provider, slug: config.project.slug, mail: resolveMailService(config, { environment }) })
  if (rpxConfig.proxies.length === 0) return true
  const certDomains = certDomainsForConfig(rpxConfig)
  if (certDomains.length === 0) return true

  const slug = config.project.slug
  const stackName = resolveProjectStackName(config, environment)
  let role: 'lb' | 'app' = 'lb'
  let targets = await driver.findComputeTargets({ slug, environment, role, stackName, region: config.project.region })
  if (targets.length === 0) {
    role = 'app'
    targets = await driver.findComputeTargets({ slug, environment, role, stackName, region: config.project.region })
  }
  if (targets.length === 0) {
    logger.warn('rpx TLS: no gateway targets found - skipping certificate issuance.')
    return true
  }

  logger.step('Issuing rpx TLS certificates after DNS reconciliation...')
  const certChecks = certDomains
    .map(domain => `test -s ${shellQuote(`${rpxConfig.productionCerts.certsDir}/${domain}.crt`)}`)
    .join(' && ')
  const service = rpxCertRenewServiceName(slug)
  // A gateway first booted under a TLS hold has no public renewal service yet.
  const installRenewal = buildCertManagementCommands({ proxy, config: rpxConfig, slug, tenant: Boolean(config.cloud?.attachTo) })
  const result = await driver.runRemoteDeploy({
    region: config.project.region,
    targets,
    commands: [
      [
        // Outside the branch: a unit that already exists is only started, and
        // it reads the same root-only file a fresh install would.
        ...wildcardDnsCredentialsCommands(slug, rpxConfig.wildcardCerts ?? [], wildcardDnsCredentialsFor(rpxConfig, options.dnsCredentials)),
        `if [ -f /etc/systemd/system/${service} ]; then`,
        `systemctl start ${service}`,
        'else',
        ...installRenewal,
        'fi',
      ].join('\n'),
      certChecks,
    ],
    comment: `ts-cloud rpx TLS issuance ${slug}`,
    tags: {
      Project: slug,
      Environment: environment,
      Role: role,
    },
  })
  if (!result.success) {
    logger.error(`rpx TLS issuance failed: ${result.error || 'unknown error'}`)
    return false
  }
  logger.success(`rpx TLS certificates reconciled on ${result.instanceCount} gateway target(s)`)
  return true
}
