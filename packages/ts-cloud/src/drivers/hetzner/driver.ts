import type { ApplyComputeChangesOptions, CloudConfig, CloudDriver, ComputeChangePlan, ComputeProxyConfig, ComputeStackOutputs, ComputeTarget, FindComputeTargetsOptions, ProvisionComputeOptions, ReachableResource, RemoteDeployResult, RunRemoteDeployOptions, SiteConfig, UploadReleaseOptions, UploadReleaseResult } from '@ts-cloud/core'
import type { EnvironmentType } from '@ts-cloud/core'
import type { RpxLbAppBox } from '../shared/rpx-gateway'
import type { HetznerFirewall, HetznerFirewallRule, HetznerServer } from './client'
import type { HetznerDriverState } from './state'
import { execFileSync, execSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { linkListenPorts, mailFirewallPorts, resolveDeployBucketName, resolveMailProxy, resolveMailService, resolveProjectStackName } from '@ts-cloud/core'
import { normalizePublicIpv6 } from '../../deploy/server-dns'
import { buildComputeProvisionScripts, buildOwnedServicesReconcileScript } from '../shared/compute-provision'
import { buildComputeStorageInstallScript, resolveComputeVolumes } from '../shared/compute-storage'
import { buildDiscardUploadScript, buildPublishUploadScript, HOST_ARTIFACT_CACHE_DIR } from '../shared/deploy-script'
import { buildFleetServicesBoxProvision, resolveFleetTopology } from '../shared/fleet'
import { buildAutoUpdatesScript } from '../shared/maintenance'
import { buildMonitoringScript } from '../shared/monitoring'
import { buildNotifierScript } from '../shared/notifications'
import { buildPhpProvisionScript } from '../shared/php-provision'
import { remoteScriptRunner, SCP_SSH_TRANSPORT_ARGS } from '../shared/remote-exec'
import { ownedScriptRunner, runLeasedCommand } from '../shared/owned-script'
import { describeScriptSyntaxError, formatSshFailure, summarizeRemoteFailures, surfaceRemoteNotices } from '../shared/remote-failure'
import { buildRpxConfig, buildRpxFragmentRefreshScript, buildRpxLbConfig, buildRpxProvisionScript, usesRpxProxy } from '../shared/rpx-gateway'
import { sftpFirewallPorts } from '../shared/sftp-provision'
import { buildAuthorizedKeysScript } from '../shared/ssh-keys'
import { HetznerClient } from './client'
import { ensureSshKey as registerSshKey } from './provision'
import { planServerReverseDns } from './reverse-dns'
import { generateUbuntuAppCloudInit, wrapCloudInitUserData } from './cloud-init'
import { resolveHetznerApiToken, resolveHetznerImage, resolveHetznerSettings } from './config'
import { buildHetznerFirewallRules, buildHetznerSshRule } from './firewall-rules'
import { matchesTsCloudLabels, matchesTsCloudProject, resolveHetznerServerType, TS_CLOUD_LABEL_PREFIX, tsCloudLabels } from './instance-sizes'
import { executeHetznerServerResize, planHetznerServerResize } from './resize'
import { prepareHetznerResize, verifyHetznerResize } from './resize-remote'
import { readDriverState, writeDriverState } from './state'
import type { ReplaceDeployState, ReplaceDeployTransport, ResolvedReplaceStrategy } from '../shared/replace-deploy'
import { resolveReplaceStrategy } from '../shared/replace-deploy'
import { buildFloatingIpHostScript, ensureProjectFloatingIps, floatingIpAddress, HETZNER_ADDRESS_ROLE, HETZNER_REPLACEMENT_ROLE, HETZNER_STANDBY_ROLE, hetznerReplaceTransport, hetznerReplaceUnavailableReason } from './replace-transport'
import { applyHetznerVolumes, planHetznerVolumes } from './volumes'

/** Output cap for SCP/SSH children — large enough for verbose tar extraction. */
const SSH_MAX_BUFFER = 1024 * 1024 * 256

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// The failure helpers moved to `../shared/remote-failure` so the ssh driver can
// share them without importing this module; re-exported for existing callers.
export { describeScriptSyntaxError, formatSshFailure }

export interface HetznerDriverOptions {
  residency?: { countries: string[], locations?: string[] }
  apiToken?: string
  /**
   * Permit SSH-only deploy operations to use an existing local state pin when
   * no provider token is available. Intended for tenants attached to compute
   * owned and provisioned by another project.
   */
  allowStateOnly?: boolean
  sshPrivateKeyPath?: string
  sshPublicKeyPath?: string
  sshUser?: string
  location?: string
  client?: HetznerClient
  /**
   * After the server reports `running`, block until SSH is reachable and
   * cloud-init has finished before returning from provisioning. Disable in
   * tests (or fast-path provisioning) to avoid real network waits.
   * @default true
   */
  waitForBoot?: boolean
  /** Clock for a replace deploy's retain window (tests pass a fake). @default Date.now */
  now?: () => number
  /**
   * Tunables for the SSH-readiness / cloud-init wait loops. Overridable so
   * tests can use tiny intervals.
   */
  bootWait?: {
    /** Delay between SSH probe attempts (ms). @default 5000 */
    sshIntervalMs?: number
    /** Max time to wait for SSH to accept connections (ms). @default 300000 */
    sshTimeoutMs?: number
    /** Delay between `cloud-init status` polls (ms). @default 5000 */
    cloudInitIntervalMs?: number
    /** Max time to wait for cloud-init to finish (ms). @default 600000 */
    cloudInitTimeoutMs?: number
  }
}

export class HetznerDriver implements CloudDriver {
  readonly name = 'hetzner' as const
  readonly usesCloudFormation = false

  private client: HetznerClient
  private sshPrivateKeyPath: string
  private sshPublicKeyPath: string
  private sshUser: string
  private location: string
  private stateOnly: boolean
  private residency?: HetznerDriverOptions['residency']
  private waitForBoot: boolean
  private now: () => number
  private bootWait: Required<NonNullable<HetznerDriverOptions['bootWait']>>

  async applyComputeChanges(options: ApplyComputeChangesOptions): Promise<ComputeChangePlan> {
    const { config, environment } = options
    if (config.cloud?.attachTo) throw new Error('Only the compute owner may reconcile server size and volumes')
    const compute = config.infrastructure?.compute
    if (compute?.resize && !compute.size) throw new Error('compute.resize requires an explicit compute.size')
    const declarations = resolveComputeVolumes(config, environment)
    const topology = resolveFleetTopology(compute ?? {})
    if (topology.appServers > 1 || topology.dedicatedServices) throw new Error('Managed compute volumes currently require a single app server')
    const outputs = await this.getComputeOutputs(options)
    if (!outputs.appInstanceId) throw new Error('No existing compute server found; provision the server first')
    const server = await this.client.getServer(Number(outputs.appInstanceId))
    const volumes = await planHetznerVolumes(this.client, server, declarations)
    const resize = !options.storageOnly && compute?.resize && compute.size
      ? await planHetznerServerResize(this.client, server.id, resolveHetznerServerType(compute.size), compute.resize.upgradeDisk !== false)
      : undefined
    const plan: ComputeChangePlan = {
      serverId: String(server.id),
      changes: volumes.flatMap(volume => volume.actions.map(action => ({ resource: volume.declaration.name, action, detail: `${volume.declaration.size} GB at ${volume.declaration.mountPath}` }))),
    }
    if (compute?.deploymentStorage) plan.changes.push({ resource: compute.deploymentStorage.volume, action: 'place-deployments',
      detail: `Reconcile release directories${compute.deploymentStorage.includeBackups !== false ? ' and deployment backups' : ''} on the volume; ${compute.deploymentStorage.migrateExisting ? 'verify and migrate existing files' : 'refuse nonempty directories'}` })
    if (compute?.persistentStorage) plan.changes.push({ resource: compute.persistentStorage.volume, action: 'place-persistent-data', detail: `Verify and migrate ${compute.persistentStorage.paths.length} persistent directories with declared writers stopped during cutover` })
    if (resize && !resize.alreadyComplete) {
      if (!resize.capacityAvailable) {
        if (compute?.resize?.whenUnavailable !== 'keep-current') throw new Error(`${resize.targetType.name} is unavailable in ${resize.location}`)
        plan.waitingForCapacity = `${resize.targetType.name} unavailable in ${resize.location}; keeping ${server.server_type.name} running`
      }
      else plan.changes.push({ resource: server.name, action: 'resize', detail: `${server.server_type.name} to ${resize.targetType.name}` })
    }
    if (options.dryRun) return plan
    if (plan.waitingForCapacity) console.warn(`[ts-cloud] ${plan.waitingForCapacity}`)
    const mounted = await applyHetznerVolumes(this.client, server, volumes)
    const targets: ComputeTarget[] = [{ id: String(server.id), name: server.name, publicIp: server.public_net.ipv4?.ip }]
    const commands = [
      ...buildNotifierScript(config.notifications),
      ...(compute?.volumes || compute?.deploymentStorage ? buildComputeStorageInstallScript({ volumes: mounted, deploymentStorage: compute?.deploymentStorage, persistentStorage: compute?.persistentStorage, webRoot: '/var/www' }) : []),
      ...(compute?.monitoring !== false ? buildMonitoringScript(compute?.monitoring) : []),
    ]
    if (commands.length) {
      const result = await this.runRemoteDeploy({ targets, commands, timeoutSeconds: 7200, comment: 'ts-cloud apply configured compute storage' })
      if (!result.success) throw new Error(result.error || result.perInstance.map(instance => instance.error || instance.output).join('\n'))
    }
    if (resize?.capacityAvailable && !resize.alreadyComplete) {
      const remote = { host: targets[0].publicIp!, user: this.sshUser, identityFile: this.sshPrivateKeyPath }
      const result = await executeHetznerServerResize({ client: this.client, serverId: server.id,
        targetType: resize.targetType.name, upgradeDisk: resize.upgradeDisk,
        hooks: {
          preflight: () => prepareHetznerResize(remote),
          afterBoot: (_server, target, manifest, context) => verifyHetznerResize(remote, target, manifest!, context),
        } })
      if (result.status !== 'completed' && result.status !== 'already-complete') throw new Error(`Resize did not complete: ${result.status}`)
    }
    return plan
  }

  constructor(options: HetznerDriverOptions = {}) {
    this.residency = options.residency
    const apiToken = resolveHetznerApiToken(options.apiToken)
    this.stateOnly = !options.client && !apiToken && options.allowStateOnly === true
    if (!options.client && !apiToken && !this.stateOnly) {
      throw new Error(
        'Hetzner API token required. Set hetzner.apiToken in cloud.config.ts or HCLOUD_TOKEN / HETZNER_API_TOKEN.',
      )
    }
    this.client =
      options.client ??
      new HetznerClient({
        apiToken: apiToken ?? '',
      })
    // Every Hetzner setting resolves through one chain (see ./config), so the
    // driver, the API client and the dashboard cannot disagree about where a
    // box lives or which key reaches it.
    const settings = resolveHetznerSettings(undefined, {
      sshPrivateKeyPath: options.sshPrivateKeyPath,
      sshPublicKeyPath: options.sshPublicKeyPath,
      sshUser: options.sshUser,
      location: options.location,
    })
    this.sshPrivateKeyPath = settings.sshPrivateKeyPath
    this.sshPublicKeyPath = settings.sshPublicKeyPath
    this.sshUser = settings.sshUser
    this.location = settings.location
    this.waitForBoot = options.waitForBoot ?? true
    this.now = options.now ?? Date.now
    this.bootWait = {
      sshIntervalMs: options.bootWait?.sshIntervalMs ?? 5000,
      sshTimeoutMs: options.bootWait?.sshTimeoutMs ?? 300000,
      cloudInitIntervalMs: options.bootWait?.cloudInitIntervalMs ?? 5000,
      cloudInitTimeoutMs: options.bootWait?.cloudInitTimeoutMs ?? 600000,
    }
  }

  async provisionComputeInfrastructure(options: ProvisionComputeOptions): Promise<ComputeStackOutputs> {
    const { config, environment } = options
    const slug = config.project.slug
    const compute = config.infrastructure?.compute
    if (!compute) {
      throw new Error('infrastructure.compute is required to provision Hetzner compute')
    }

    // An attached project is a tenant of an existing ts-cloud box. Resolve the
    // owner's targets and pin them into this project's state before any of the
    // normal provisioning/reconciliation work runs. In particular, an
    // attacher must never create a firewall, SSH key, network, or server under
    // its own slug: the owner remains the sole infrastructure lifecycle owner.
    if (config.cloud?.attachTo) {
      return this.attachToComputeInfrastructure(config.cloud.attachTo, config, environment)
    }

    const stackName = resolveProjectStackName(config, environment)
    const serverName = `${slug}-${environment}-app`

    // Fleet topology: a load-balanced multi-app deployment takes a separate
    // provisioning path. Which path depends on the runtime:
    //  - PHP (Forge-style): `provisionFleet` — nginx/php-fpm app boxes fronted
    //    by Hetzner's own native Load Balancer product.
    //  - bun/node/deno: `provisionBunFleet` — app boxes running the runtime
    //    directly, fronted by a dedicated box running the rpx gateway in
    //    load-balancing mode (rpx v0.11.24+ multi-upstream routes).
    // A bun app with an explicit `servicesServer` (dedicated DB/cache box, no
    // multi-app-server requirement) is a secondary edge case: it still wants a
    // dedicated services box (provider/runtime-agnostic infra), so we route it
    // through the same bun-fleet path, which handles `dedicatedServices` too —
    // see provisionBunFleet's services-box step.
    const phpBox = compute.runtime === 'php' || !!compute.php
    const topology = resolveFleetTopology(compute)
    if (compute.reverseDns && (topology.dedicatedServices || topology.appServers > 1)) throw new Error('Reverse DNS currently requires a single owned app server')
    const residency = config.cloud?.residency || this.residency
    const { assertComputeResidency } = await import('../../deploy/residency')
    const assertServerResidency = (server: HetznerServer): void => {
      if (residency) assertComputeResidency(residency, { country: server.location?.country || server.datacenter?.location?.country, location: server.location?.name || server.datacenter?.location?.name })
    }
    if (residency) {
      if (topology.dedicatedServices || topology.appServers > 1) throw new Error('Residency policy currently requires single-host compute')
      const location = await this.client.getLocation(config.hetzner?.location || this.location)
      assertComputeResidency(residency, { country: location.country, location: location.name })
    }
    if (topology.dedicatedServices || topology.appServers > 1) {
      return phpBox ? this.provisionFleet(options, topology) : this.provisionBunFleet(options, topology)
    }

    // Desired-access resources are reconciled on EVERY provision — `deploy`
    // calls this each run, so a firewall rule change (new/removed site port,
    // allowSsh flipped) or a rotated SSH key must apply to a reused box, not
    // just a freshly created one. `ensureFirewall` syncs rules in place and
    // `ensureSshKey` is find-or-create, so this is idempotent.
    const labels = tsCloudLabels(slug, environment, 'app')
    const sites = config.sites || {}

    // ts-cloud does not run a reverse proxy on the box by default, so raw site
    // ports must remain reachable for an operator-owned proxy or direct access.
    // An rpx-backed box is different: every upstream is reached over loopback,
    // and publishing those ports bypasses TLS, route auth, redirects, and every
    // other gateway policy. Keep them out of the provider firewall entirely.
    const sitePorts = usesRpxProxy(compute) ? [] : this.collectUpstreamPorts(sites)
    const firewallName = `${slug}-${environment}-app-fw`
    const { firewall } = await this.ensureFirewall(
      firewallName,
      labels,
      buildHetznerFirewallRules({
        // ts-cloud deploys over SSH (SCP + remote systemd setup), so SSH must be
        // reachable. Restrict to `compute.sshCidrs` when provided, or close with
        // `allowSsh: false`.
        allowSsh: compute.allowSsh !== false,
        sshCidrs: compute.sshCidrs,
        sitePorts,
        udpPorts: linkListenPorts(config, environment),
        // An SFTP server on the box is only reachable if its port is open.
        allowedPorts: [
          ...(compute.firewall?.allowedPorts ?? []),
          ...sftpFirewallPorts(config.infrastructure?.sftp),
          ...mailFirewallPorts(resolveMailService(config, { environment })),
        ],
      }),
    )
    const sshKeyId = await this.ensureSshKey(slug, environment, labels)

    const existing = await readDriverState(stackName)
    if (existing?.serverId) {
      const server = await this.tryGetServer(existing.serverId)
      // Removing attachTo must not turn its historical shared-host pin into
      // ownership of that host. Rediscover or provision this project's server.
      if (server && server.status !== 'off' && server.labels?.['ts-cloud/project'] === slug && server.labels?.['ts-cloud/environment'] === environment) {
        assertServerResidency(server)
        await this.reconcileReverseDns(options, server)
        if (compute.resize || compute.volumes || compute.deploymentStorage) await this.applyComputeChanges(options)
        this.reconcileOwnedServices(options, server)
        return this.outputsFromState({ ...existing, ...await this.ensureReplaceAddress(options, server) }, server)
      }
    }

    // Idempotency: even without local state (e.g. CI ran on a fresh checkout),
    // a server may already exist from a prior deploy. Look it up by ts-cloud
    // labels before creating a duplicate, and rehydrate local state from it.
    const alreadyRunning = await this.findExistingServer(slug, environment, serverName)
    if (alreadyRunning && alreadyRunning.status !== 'off') {
      assertServerResidency(alreadyRunning)
      const rehydrated: HetznerDriverState = {
        provider: 'hetzner',
        stackName,
        serverId: alreadyRunning.id,
        serverName: alreadyRunning.name,
        publicIp: alreadyRunning.public_net.ipv4?.ip,
        publicIpv6: normalizePublicIpv6(alreadyRunning.public_net.ipv6?.ip),
        deployStoragePath: '/var/ts-cloud/staging',
        sshUser: this.sshUser,
      }
      await writeDriverState(stackName, rehydrated)
      if (compute.resize || compute.volumes || compute.deploymentStorage) await this.applyComputeChanges(options)
      this.reconcileOwnedServices(options, alreadyRunning)
      await this.reconcileReverseDns(options, alreadyRunning)
      return this.outputsFromState({ ...rehydrated, ...await this.ensureReplaceAddress(options, alreadyRunning) }, alreadyRunning)
    }

    const userData = this.buildAppUserData(options)

    const serverType = resolveHetznerServerType(compute.size)
    const image = resolveHetznerImage(config)

    const { server, action } = await this.client.createServer({
      name: serverName,
      serverType,
      image,
      location: config.hetzner?.location || this.location,
      userData,
      labels,
      sshKeys: sshKeyId ? [sshKeyId] : undefined,
      firewalls: [{ firewall: firewall.id }],
    })

    await this.client.waitForAction(action.id)
    const running = await this.client.waitForServerRunning(server.id)
    assertServerResidency(running)
    await this.reconcileReverseDns(options, running)

    const state: HetznerDriverState = {
      provider: 'hetzner',
      stackName,
      serverId: running.id,
      serverName: running.name,
      firewallId: firewall.id,
      publicIp: running.public_net.ipv4?.ip,
      publicIpv6: normalizePublicIpv6(running.public_net.ipv6?.ip),
      deployStoragePath: '/var/ts-cloud/staging',
      sshUser: this.sshUser,
    }
    await writeDriverState(stackName, state)

    // The server reports `running` the moment the VM powers on, but cloud-init
    // (apt, runtime install) is still going. Deploying now races the
    // bootstrap — SSH may be refused or `bun` may be missing. Wait for SSH to
    // come up, then for cloud-init to finish, before handing back outputs.
    const ip = running.public_net.ipv4?.ip
    if (ip && this.waitForBoot) {
      await this.waitForSshReady(ip)
      await this.waitForCloudInit(ip)
    }

    if (compute.resize || compute.volumes || compute.deploymentStorage) await this.applyComputeChanges(options)
    // A managed service whose data lives on a volume (a Typesense dataDir)
    // deferred itself at first boot, before the volume was attached.
    if (compute.volumes && ip && this.waitForBoot) this.reconcileOwnedServices(options, running)
    return this.outputsFromState({ ...state, ...await this.ensureReplaceAddress(options, running) }, running)
  }

  /**
   * The cloud-init user data an app server boots with: the machine provisioning
   * and, when rpx fronts the box, the gateway. A replace deploy's replacement
   * boots from the same, so it comes up as the box it replaces did.
   */
  private buildAppUserData(options: ProvisionComputeOptions): string {
    const { config, environment } = options
    const compute = config.infrastructure!.compute!
    const sites = config.sites || {}
    // Opt-in rpx gateway: generate the route config from the sites model and
    // install + start it on :80/:443 at first boot. Off by default.
    const mailProxy = resolveMailProxy(config, { environment })
    const rpxProvision =
      mailProxy?.engine === 'rpx'
        ? buildRpxProvisionScript({
            proxy: mailProxy,
            config: buildRpxConfig(sites, { proxy: mailProxy, dnsProvider: config.infrastructure?.dns?.provider, slug: config.project.slug, holdPublicTls: options.holdPublicTls, mail: resolveMailService(config, { environment }) }),
            slug: config.project.slug,
            bunBin: compute.runtime === 'node' || compute.runtime === 'deno' ? undefined : '/usr/local/bin/bun',
          })
        : undefined

    // Machine provisioning (PHP/nginx + services + db + firewall + updates +
    // monitoring + ssh keys + notifier + backups). Composed by the shared
    // builder so a cold boot and a golden-image bake install the same stack.
    const provision = buildComputeProvisionScripts(config, { environment })

    // When booting a pre-baked golden image, the stack is already installed —
    // skip the install-heavy steps for a near-instant boot.
    const baked = compute.bakedImage === true

    const bootstrap = generateUbuntuAppCloudInit({
      runtime: provision.runtime,
      runtimeVersion: provision.runtimeVersion,
      systemPackages: compute.systemPackages,
      database: config.infrastructure?.database,
      phpProvision: provision.phpProvision,
      servicesProvision: provision.servicesProvision,
      rpxProvision,
      baked,
      swapGb: compute.swapGb,
    })
    const userData = wrapCloudInitUserData(bootstrap)
    return userData
  }

  /**
   * Provision a load-balanced fleet: a private network, a dedicated services
   * box (DB/cache/search), N app servers (nginx + php-fpm), and a load
   * balancer fronting the app servers. App servers connect to the services box
   * over the private network (wired into their `.env` at deploy time).
   */
  private async provisionFleet(
    options: ProvisionComputeOptions,
    topology: ReturnType<typeof resolveFleetTopology>,
  ): Promise<ComputeStackOutputs> {
    const { config, environment } = options
    const slug = config.project.slug
    const compute = config.infrastructure!.compute!
    const stackName = resolveProjectStackName(config, environment)
    const serverType = resolveHetznerServerType(compute.size)
    const image = resolveHetznerImage(config)
    const location = config.hetzner?.location || this.location
    const baked = compute.bakedImage === true

    // Idempotency: a prior fleet (by LB label) → return its outputs.
    const existingState = await readDriverState(stackName)
    if (existingState?.loadBalancerId) {
      const lbs = await this.client.listLoadBalancers().catch(() => [])
      const lb = lbs.find((l) => l.id === existingState.loadBalancerId)
      if (lb) {
        return {
          appPublicIp: lb.public_net?.ipv4?.ip,
          loadBalancerIp: lb.public_net?.ipv4?.ip,
          servicesPrivateIp: existingState.servicesPrivateIp,
          deployStoragePath: '/var/ts-cloud/staging',
          sshUser: this.sshUser,
        }
      }
    }

    const sshKeyId = await this.ensureSshKey(slug, environment, tsCloudLabels(slug, environment, 'app'))

    // 1. Private network connecting the whole fleet.
    const netName = `${slug}-${environment}-net`
    const networks = await this.client.listNetworks().catch(() => [])
    const network =
      networks.find((n) => n.name === netName) ??
      (await this.client.createNetwork({ name: netName, labels: tsCloudLabels(slug, environment, 'app') }))

    // 2. Firewalls. App servers: SSH + 80/443. Services box: SSH + DB/cache/
    //    search reachable only from the private network range.
    const fleetSshRule = buildHetznerSshRule({ allowSsh: compute.allowSsh !== false, sshCidrs: compute.sshCidrs })
    const { firewall: appFw } = await this.ensureFirewall(
      `${slug}-${environment}-app-fw`,
      tsCloudLabels(slug, environment, 'app'),
      buildHetznerFirewallRules({
        allowSsh: compute.allowSsh !== false,
        sshCidrs: compute.sshCidrs,
        sitePorts: [],
        allowedPorts: compute.firewall?.allowedPorts,
      }),
    )
    const { firewall: svcFw } = await this.ensureFirewall(
      `${slug}-${environment}-services-fw`,
      tsCloudLabels(slug, environment, 'services'),
      [
        ...(fleetSshRule ? [fleetSshRule] : []),
        { direction: 'in', protocol: 'tcp', port: '3306', source_ips: [network.ip_range] },
        { direction: 'in', protocol: 'tcp', port: '5432', source_ips: [network.ip_range] },
        { direction: 'in', protocol: 'tcp', port: '6379', source_ips: [network.ip_range] },
        { direction: 'in', protocol: 'tcp', port: '7700', source_ips: [network.ip_range] },
      ],
    )

    // 3. Services box — DB/cache/search only (no php/nginx). DB backups (when
    //    enabled) run here, where the database lives — never on the app boxes.
    const servicesProvision = buildFleetServicesBoxProvision(config)
    const servicesUserData = wrapCloudInitUserData(
      generateUbuntuAppCloudInit({ runtime: 'php', servicesProvision, baked, swapGb: compute.swapGb }),
    )
    // Idempotent: reuse an existing services box (by role label) rather than
    // creating a duplicate on re-run.
    const all = await this.client.listServers().catch(() => [])
    const newServerIds: number[] = []
    let svcServer = all.find((s) => matchesTsCloudLabels(s.labels, slug, environment, 'services'))
    if (!svcServer) {
      const { server, action } = await this.client.createServer({
        name: `${slug}-${environment}-services`,
        serverType: resolveHetznerServerType(
          typeof compute.servicesServer === 'object' ? compute.servicesServer.size : compute.size,
        ),
        image,
        location,
        userData: servicesUserData,
        labels: tsCloudLabels(slug, environment, 'services'),
        sshKeys: sshKeyId ? [sshKeyId] : undefined,
        firewalls: [{ firewall: svcFw.id }],
        networks: [network.id],
      })
      await this.client.waitForAction(action.id)
      svcServer = await this.client.waitForServerRunning(server.id)
      newServerIds.push(server.id)
    }
    const servicesServerId = svcServer.id
    const servicesPrivateIp =
      svcServer.private_net?.[0]?.ip ?? (await this.client.getServer(servicesServerId)).private_net?.[0]?.ip

    // 4. App servers — php + nginx, services installed remotely (not here).
    const appProvision = [
      ...buildAutoUpdatesScript(true),
      ...buildMonitoringScript(true),
      ...buildAuthorizedKeysScript(compute.sshKeys),
      ...buildNotifierScript(config.notifications),
    ]
    const appPhp = buildPhpProvisionScript({
      versions: compute.php?.versions,
      default: compute.php?.default,
      extensions: compute.php?.extensions,
      installNginx: !usesRpxProxy(compute),
      optimizeForProduction: compute.php?.optimizeForProduction,
      ini: compute.php?.ini,
    })
    const appUserData = wrapCloudInitUserData(
      generateUbuntuAppCloudInit({
        runtime: 'php',
        phpProvision: appPhp,
        servicesProvision: appProvision,
        baked,
        swapGb: compute.swapGb,
      }),
    )

    // Reconcile the app-server set to the desired count: reuse existing ones,
    // create only the delta, and destroy extras on scale-down (so stale boxes
    // don't keep serving traffic via the LB's label selector).
    const existingApp = all.filter((s) => matchesTsCloudLabels(s.labels, slug, environment, 'app'))
    const appServerIds: number[] = existingApp.map((s) => s.id)
    if (existingApp.length > topology.appServers) {
      for (const extra of existingApp.slice(topology.appServers)) {
        await this.client.deleteServer(extra.id).catch(() => {})
        appServerIds.splice(appServerIds.indexOf(extra.id), 1)
      }
    }
    for (let i = existingApp.length; i < topology.appServers; i++) {
      const { server, action } = await this.client.createServer({
        name: `${slug}-${environment}-app-${i + 1}`,
        serverType,
        image,
        location,
        userData: appUserData,
        labels: tsCloudLabels(slug, environment, 'app'),
        sshKeys: sshKeyId ? [sshKeyId] : undefined,
        firewalls: [{ firewall: appFw.id }],
        networks: [network.id],
      })
      await this.client.waitForAction(action.id)
      appServerIds.push(server.id)
      newServerIds.push(server.id)
    }

    // Wait for SSH + cloud-init on freshly-created boxes before returning, so
    // the deploy doesn't race the bootstrap (php/nginx/services installs).
    if (this.waitForBoot && newServerIds.length > 0) {
      await Promise.all(
        newServerIds.map(async (id) => {
          const running = await this.client.waitForServerRunning(id)
          const ip = running.public_net.ipv4?.ip
          if (ip) {
            await this.waitForSshReady(ip)
            await this.waitForCloudInit(ip)
          }
        }),
      )
    }

    // 5. Load balancer fronting the app servers — only when the topology calls
    // for one (a single app server + dedicated services box needs no LB).
    const lbName = `${slug}-${environment}-lb`
    let lbIp: string | undefined
    let lbId: number | undefined
    if (topology.loadBalancer) {
      const lbs = await this.client.listLoadBalancers().catch(() => [])
      const lb =
        lbs.find((l) => l.name === lbName) ??
        (await this.client.createLoadBalancer({
          name: lbName,
          location,
          network: network.id,
          labels: tsCloudLabels(slug, environment, 'lb'),
          labelSelector: `ts-cloud/project=${slug},ts-cloud/environment=${environment},ts-cloud/role=app`,
          services: [
            { listenPort: 80, destinationPort: 80 },
            { listenPort: 443, destinationPort: 443 },
          ],
        }))
      lbId = lb.id
      lbIp = lb.public_net?.ipv4?.ip
    }

    // Public endpoint: the LB if present, else the (single) app server's IP.
    const appPublicIp =
      lbIp ?? (await this.client.getServer(appServerIds[0]).catch(() => undefined))?.public_net.ipv4?.ip

    const state: HetznerDriverState = {
      provider: 'hetzner',
      stackName,
      networkId: network.id,
      loadBalancerId: lbId,
      servicesServerId,
      servicesPrivateIp,
      publicIp: appPublicIp,
      deployStoragePath: '/var/ts-cloud/staging',
      sshUser: this.sshUser,
    }
    await writeDriverState(stackName, state)

    return {
      appPublicIp,
      loadBalancerIp: lbIp,
      servicesPrivateIp,
      deployStoragePath: '/var/ts-cloud/staging',
      sshUser: this.sshUser,
    }
  }

  /**
   * Provision a load-balanced **bun/node/deno** fleet: a private network, N
   * app servers running the runtime directly (no local rpx gateway — the LB
   * box reaches them over the private network), and ONE dedicated box running
   * only the rpx gateway in load-balancing mode, fronting every `server-app`
   * site's port across all app boxes (rpx v0.11.24+ multi-upstream routes with
   * health-check failover — see {@link buildRpxLbConfig}).
   *
   * Mirrors {@link provisionFleet}'s idempotency/reconciliation/teardown
   * patterns (reuse-by-label, create only the delta, destroy extras on
   * scale-down), but fronts the app boxes with rpx instead of Hetzner's native
   * Load Balancer product — this is the bun/rpx analogue of that PHP path.
   *
   * Edge case: a bun app that sets `compute.servicesServer` explicitly (wants
   * a dedicated DB/cache box) but only ever runs one app server still lands
   * here (see the `topology.dedicatedServices` dispatch condition) — in that
   * case we still provision the dedicated services box (provider/runtime
   * -agnostic infra, reusing the same PHP-fleet services-box mechanism is
   * unnecessary since bun app servers need no PHP/nginx either way) but only
   * stand up the rpx LB box when `topology.loadBalancer` is actually true
   * (i.e. more than one app server, or `compute.server?.loadBalancer`).
   */
  private async provisionBunFleet(
    options: ProvisionComputeOptions,
    topology: ReturnType<typeof resolveFleetTopology>,
  ): Promise<ComputeStackOutputs> {
    const { config, environment } = options
    const slug = config.project.slug
    const compute = config.infrastructure!.compute!
    const stackName = resolveProjectStackName(config, environment)
    const serverType = resolveHetznerServerType(compute.size)
    const image = resolveHetznerImage(config)
    const location = config.hetzner?.location || this.location
    const baked = compute.bakedImage === true
    const sites = config.sites || {}

    // Idempotency: a prior bun fleet (by LB server label) → return its outputs.
    const existingState = await readDriverState(stackName)
    if (existingState?.lbServerId) {
      const lb = await this.tryGetServer(existingState.lbServerId)
      if (lb && lb.status !== 'off') {
        // The fleet itself is reused as-is, but the LB's gateway routes must
        // still track the CURRENT sites model + CURRENT app boxes — its route
        // fragment was last written at first boot, so a site added (or an
        // upstream changed) since then would 404/502 without this refresh.
        const rpxProxy = compute.proxy?.engine === 'rpx' ? compute.proxy : { engine: 'rpx' as const }
        const appTargets = await this.findComputeTargets({ slug, environment, role: 'app', stackName })
        this.refreshLbRoutes(
          lb,
          sites,
          appTargets.map((t) => ({ privateIp: t.privateIp, publicIp: t.publicIp })),
          rpxProxy,
          slug,
          options.holdPublicTls,
        )
        return {
          appPublicIp: lb.public_net.ipv4?.ip ?? existingState.publicIp,
          loadBalancerIp: lb.public_net.ipv4?.ip ?? existingState.publicIp,
          servicesPrivateIp: existingState.servicesPrivateIp,
          deployStoragePath: '/var/ts-cloud/staging',
          sshUser: this.sshUser,
        }
      }
    }

    const sshKeyId = await this.ensureSshKey(slug, environment, tsCloudLabels(slug, environment, 'app'))

    // 1. Private network connecting the whole fleet.
    const netName = `${slug}-${environment}-net`
    const networks = await this.client.listNetworks().catch(() => [])
    const network =
      networks.find((n) => n.name === netName) ??
      (await this.client.createNetwork({ name: netName, labels: tsCloudLabels(slug, environment, 'app') }))

    // 2. Firewalls. App servers: SSH + each site's app port, reachable only
    //    from the private network (the LB reaches them privately) plus SSH
    //    from anywhere (ts-cloud deploys over SSH). LB box: SSH + 80/443 from
    //    anywhere (it's the public entry point). Services box (edge case):
    //    SSH + DB/cache/search reachable only from the private network.
    const sitePorts = this.collectUpstreamPorts(sites)
    const bunFleetSshRule = buildHetznerSshRule({ allowSsh: compute.allowSsh !== false, sshCidrs: compute.sshCidrs })
    const { firewall: appFw } = await this.ensureFirewall(
      `${slug}-${environment}-app-fw`,
      tsCloudLabels(slug, environment, 'app'),
      [
        ...(bunFleetSshRule ? [bunFleetSshRule] : []),
        ...sitePorts.map((port) => ({
          direction: 'in' as const,
          protocol: 'tcp' as const,
          port: String(port),
          source_ips: [network.ip_range],
          description: `ts-cloud port ${port} (private, LB-only)`,
        })),
      ],
    )
    const { firewall: lbFw } = await this.ensureFirewall(
      `${slug}-${environment}-lb-fw`,
      tsCloudLabels(slug, environment, 'lb'),
      buildHetznerFirewallRules({
        allowSsh: compute.allowSsh !== false,
        sshCidrs: compute.sshCidrs,
        sitePorts: [],
        allowedPorts: compute.firewall?.allowedPorts,
      }),
    )

    // 3. Dedicated services box — edge case for a bun app that wants a shared
    //    DB/cache off the app boxes. Reuses the same services-box mechanism as
    //    the PHP fleet path (it's provider/runtime-agnostic infra: just MySQL/
    //    Redis/Meilisearch on a box), since bun app servers need no PHP/nginx
    //    either way.
    const all = await this.client.listServers().catch(() => [])
    const newServerIds: number[] = []
    let servicesServerId: number | undefined
    let servicesPrivateIp: string | undefined
    // Unlike the PHP fleet path (which always needs a shared DB for multiple
    // php-fpm boxes to point at), a bun/node/deno fleet has no such inherent
    // requirement — plenty of bun apps are stateless or use an external
    // managed database. Only stand up the dedicated services box when the
    // caller actually asked for on-box services (`servicesServer` or
    // `managedServices` explicitly set), not merely because `appServers > 1`.
    const wantsServicesBox = !!compute.servicesServer || !!compute.managedServices
    const dedicatedServicesHere = topology.dedicatedServices && wantsServicesBox
    if (dedicatedServicesHere) {
      const { firewall: svcFw } = await this.ensureFirewall(
        `${slug}-${environment}-services-fw`,
        tsCloudLabels(slug, environment, 'services'),
        [
          ...(bunFleetSshRule ? [bunFleetSshRule] : []),
          { direction: 'in', protocol: 'tcp', port: '3306', source_ips: [network.ip_range] },
          { direction: 'in', protocol: 'tcp', port: '5432', source_ips: [network.ip_range] },
          { direction: 'in', protocol: 'tcp', port: '6379', source_ips: [network.ip_range] },
          { direction: 'in', protocol: 'tcp', port: '7700', source_ips: [network.ip_range] },
        ],
      )
      const servicesProvision = buildFleetServicesBoxProvision(config)
      const servicesUserData = wrapCloudInitUserData(
        generateUbuntuAppCloudInit({ runtime: 'bun', servicesProvision, baked, swapGb: compute.swapGb }),
      )
      let svcServer = all.find((s) => matchesTsCloudLabels(s.labels, slug, environment, 'services'))
      if (!svcServer) {
        const { server, action } = await this.client.createServer({
          name: `${slug}-${environment}-services`,
          serverType: resolveHetznerServerType(
            typeof compute.servicesServer === 'object' ? compute.servicesServer.size : compute.size,
          ),
          image,
          location,
          userData: servicesUserData,
          labels: tsCloudLabels(slug, environment, 'services'),
          sshKeys: sshKeyId ? [sshKeyId] : undefined,
          firewalls: [{ firewall: svcFw.id }],
          networks: [network.id],
        })
        await this.client.waitForAction(action.id)
        svcServer = await this.client.waitForServerRunning(server.id)
        newServerIds.push(server.id)
      }
      servicesServerId = svcServer.id
      servicesPrivateIp =
        svcServer.private_net?.[0]?.ip ?? (await this.client.getServer(servicesServerId)).private_net?.[0]?.ip
    }

    // 4. App servers — the runtime directly, NO local rpx gateway (the LB box
    //    reaches them directly over the private network). When a dedicated
    //    services box carries the DB/cache/search, the app boxes must NOT also
    //    install those engines locally (a second MySQL/Redis per app box that
    //    nothing should ever use) nor the DB backups (they'd dump an empty
    //    local database nightly) — strip both from the box provision; the
    //    deploy wires DB/Redis/Meilisearch env at the services box's private
    //    IP instead (see deploySiteRelease).
    const appBoxCompute = dedicatedServicesHere
      ? { ...compute, managedServices: undefined, backups: undefined }
      : compute
    const appProvisionScripts = buildComputeProvisionScripts({
      ...config,
      infrastructure: { ...config.infrastructure, compute: appBoxCompute },
    }, { environment })
    const appUserData = wrapCloudInitUserData(
      generateUbuntuAppCloudInit({
        runtime: appProvisionScripts.runtime,
        runtimeVersion: appProvisionScripts.runtimeVersion,
        systemPackages: compute.systemPackages,
        database: config.infrastructure?.database,
        servicesProvision: appProvisionScripts.servicesProvision,
        baked,
        swapGb: compute.swapGb,
        // No rpxProvision: app boxes in fleet mode do not run their own gateway.
      }),
    )

    // Reconcile the app-server set to the desired count: reuse existing ones,
    // create only the delta, and destroy extras on scale-down (so stale boxes
    // never end up in the LB's upstream list).
    const existingApp = all.filter((s) => matchesTsCloudLabels(s.labels, slug, environment, 'app'))
    const appServerIds: number[] = existingApp.map((s) => s.id)
    if (existingApp.length > topology.appServers) {
      for (const extra of existingApp.slice(topology.appServers)) {
        await this.client.deleteServer(extra.id).catch(() => {})
        appServerIds.splice(appServerIds.indexOf(extra.id), 1)
      }
    }
    for (let i = existingApp.length; i < topology.appServers; i++) {
      const { server, action } = await this.client.createServer({
        name: `${slug}-${environment}-app-${i + 1}`,
        serverType,
        image,
        location,
        userData: appUserData,
        labels: tsCloudLabels(slug, environment, 'app'),
        sshKeys: sshKeyId ? [sshKeyId] : undefined,
        firewalls: [{ firewall: appFw.id }],
        networks: [network.id],
      })
      await this.client.waitForAction(action.id)
      appServerIds.push(server.id)
      newServerIds.push(server.id)
    }

    // Wait for SSH + cloud-init on freshly-created app/services boxes before
    // continuing, so neither the LB provisioning below nor a subsequent deploy
    // races the bootstrap.
    if (this.waitForBoot && newServerIds.length > 0) {
      await Promise.all(
        newServerIds.map(async (id) => {
          const running = await this.client.waitForServerRunning(id)
          const ip = running.public_net.ipv4?.ip
          if (ip) {
            await this.waitForSshReady(ip)
            await this.waitForCloudInit(ip)
          }
        }),
      )
    }

    // Resolve every app box's private (preferred) or public IP for the LB's
    // rpx config — re-fetch a reused box that wasn't already in `all` (or whose
    // cached snapshot predates its network attachment, so `private_net` is
    // still empty there) so the LB always gets a real, current address.
    const appBoxes: RpxLbAppBox[] = []
    for (const id of appServerIds) {
      let server = all.find((s) => s.id === id)
      if (!server || !server.private_net?.[0]?.ip) server = await this.client.getServer(id).catch(() => server)
      appBoxes.push({ privateIp: server?.private_net?.[0]?.ip, publicIp: server?.public_net.ipv4?.ip })
    }

    // 5. Dedicated rpx load-balancer box — only when the topology calls for
    //    one (a single app server needs no LB in front of it).
    const lbName = `${slug}-${environment}-lb`
    let lbId: number | undefined
    let lbIp: string | undefined
    if (topology.loadBalancer) {
      let lbServer = all.find((s) => matchesTsCloudLabels(s.labels, slug, environment, 'lb'))
      // The LB box is an rpx gateway by definition in a bun fleet, even when the
      // project never set `proxy.engine: 'rpx'` explicitly.
      const rpxProxy = compute.proxy?.engine === 'rpx' ? compute.proxy : { engine: 'rpx' as const }
      if (!lbServer) {
        const lbRpxProvision = buildRpxProvisionScript({
          proxy: rpxProxy,
          config: buildRpxLbConfig(sites, appBoxes, { proxy: rpxProxy, slug, holdPublicTls: options.holdPublicTls }),
          slug,
          bunBin:
            appProvisionScripts.runtime === 'node' || appProvisionScripts.runtime === 'deno'
              ? undefined
              : '/usr/local/bin/bun',
        })
        const lbUserData = wrapCloudInitUserData(
          generateUbuntuAppCloudInit({
            runtime: 'bun',
            rpxProvision: lbRpxProvision,
            baked: false, // the LB box is gateway-only; it always needs the runtime + rpx installed fresh.
          }),
        )
        const lbSize = typeof compute.loadBalancer === 'object' ? compute.loadBalancer.size : undefined
        const { server, action } = await this.client.createServer({
          name: lbName,
          serverType: resolveHetznerServerType(lbSize ?? 'micro'),
          image,
          location,
          userData: lbUserData,
          labels: tsCloudLabels(slug, environment, 'lb'),
          sshKeys: sshKeyId ? [sshKeyId] : undefined,
          firewalls: [{ firewall: lbFw.id }],
          networks: [network.id],
        })
        await this.client.waitForAction(action.id)
        lbServer = await this.client.waitForServerRunning(server.id)
        if (this.waitForBoot) {
          const ip = lbServer.public_net.ipv4?.ip
          if (ip) {
            await this.waitForSshReady(ip)
            await this.waitForCloudInit(ip)
          }
        }
      } else {
        // Reused LB box: cloud-init only runs at first boot, so its route
        // fragment still holds whatever sites/upstreams were current back then.
        // Rewrite it from the just-reconciled fleet so added/removed sites and
        // app-fleet scale changes actually reach the gateway.
        this.refreshLbRoutes(lbServer, sites, appBoxes, rpxProxy, slug, options.holdPublicTls)
      }
      lbId = lbServer.id
      lbIp = lbServer.public_net.ipv4?.ip
    }

    // Public endpoint: the LB if present, else the (single) app server's IP.
    // Set BOTH appPublicIp and loadBalancerIp to the LB's IP so callers that
    // only read appPublicIp (single-IP-reading call sites) keep working.
    const appPublicIp =
      lbIp ?? (await this.client.getServer(appServerIds[0]).catch(() => undefined))?.public_net.ipv4?.ip

    const state: HetznerDriverState = {
      provider: 'hetzner',
      stackName,
      networkId: network.id,
      lbServerId: lbId,
      appServerIds,
      servicesServerId,
      servicesPrivateIp,
      publicIp: appPublicIp,
      deployStoragePath: '/var/ts-cloud/staging',
      sshUser: this.sshUser,
    }
    await writeDriverState(stackName, state)

    return {
      appPublicIp,
      loadBalancerIp: lbIp,
      servicesPrivateIp,
      deployStoragePath: '/var/ts-cloud/staging',
      sshUser: this.sshUser,
    }
  }

  /**
   * Tear down the compute — single server or full fleet (load balancer, all
   * app + services servers, firewalls, the private network, and the SSH key
   * this project created) — and clear local state.
   *
   * Only resources ts-cloud created for this project and environment are
   * removed; anything it merely reused (an SSH key already on the account, say)
   * is left where it is.
   */
  async destroyCompute(options: ProvisionComputeOptions): Promise<{ destroyed: string[] }> {
    const { config, environment } = options
    const slug = config.project.slug
    const stackName = resolveProjectStackName(config, environment)
    const state = await readDriverState(stackName)
    const destroyed: string[] = []

    // 1. Load balancer first (so it stops referencing the network).
    const lbName = `${slug}-${environment}-lb`
    const lbs = await this.client.listLoadBalancers().catch(() => [])
    const lb = lbs.find((l) => l.name === lbName)
    if (lb) {
      // Only report what was actually removed — don't claim success on failure.
      try {
        await this.client.deleteLoadBalancer(lb.id)
        destroyed.push(`load balancer ${lbName}`)
      } catch {
        /* surfaced by the leftover resource on the next run */
      }
    }

    // 2. All servers for this project/env (app + services + lb roles), via
    //    state + labels, deduped. `lb` here is the bun-fleet's dedicated rpx
    //    box (a real server) — distinct from the PHP fleet's native Hetzner
    //    Load Balancer resource already torn down in step 1.
    const allServers = await this.client.listServers().catch(() => [])
    const serverIds = new Set<number>()
    for (const s of allServers) {
      if (
        matchesTsCloudLabels(s.labels, slug, environment, 'app') ||
        matchesTsCloudLabels(s.labels, slug, environment, HETZNER_REPLACEMENT_ROLE) ||
        matchesTsCloudLabels(s.labels, slug, environment, HETZNER_STANDBY_ROLE) ||
        matchesTsCloudLabels(s.labels, slug, environment, 'services') ||
        matchesTsCloudLabels(s.labels, slug, environment, 'lb')
      )
        serverIds.add(s.id)
    }
    if (state?.serverId) serverIds.add(state.serverId)
    if (state?.servicesServerId) serverIds.add(state.servicesServerId)
    if (state?.lbServerId) serverIds.add(state.lbServerId)
    for (const id of state?.appServerIds ?? []) serverIds.add(id)
    for (const id of serverIds) {
      try {
        await this.client.deleteServer(id)
        destroyed.push(`server ${id}`)
      } catch {
        /* leftover surfaces on the next teardown */
      }
    }

    // Floating IPs a replace deploy strategy gave the project (they are billed while they exist).
    for (const ip of (await this.client.listFloatingIps().catch(() => [])).filter(ip => matchesTsCloudLabels(ip.labels, slug, environment, HETZNER_ADDRESS_ROLE))) {
      try {
        // Hetzner refuses to delete an assigned Floating IP, and deleting its
        // server above does not unassign it before this runs.
        if (ip.server !== null) await this.client.waitForAction((await this.client.unassignFloatingIp(ip.id)).id)
        await this.client.deleteFloatingIp(ip.id)
        destroyed.push(`floating ip ${ip.ip}`)
      } catch {
        /* leftover surfaces on the next teardown */
      }
    }

    // 3. Firewalls (retry — can't delete until detached from deleting servers).
    const firewalls = await this.client.listFirewalls().catch(() => [])
    for (const name of [
      `${slug}-${environment}-app-fw`,
      `${slug}-${environment}-services-fw`,
      `${slug}-${environment}-lb-fw`,
    ]) {
      const fw = firewalls.find((f) => f.name === name)
      if (!fw) continue
      for (let i = 0; i < 12; i++) {
        try {
          await this.client.deleteFirewall(fw.id)
          destroyed.push(`firewall ${name}`)
          break
        } catch {
          await this.sleep(3000)
        }
      }
    }

    // 4. Private network (after servers detach).
    const netName = `${slug}-${environment}-net`
    const networks = await this.client.listNetworks().catch(() => [])
    const net = networks.find((n) => n.name === netName)
    if (net) {
      for (let i = 0; i < 12; i++) {
        try {
          await this.client.deleteNetwork(net.id)
          destroyed.push(`network ${netName}`)
          break
        } catch {
          await this.sleep(3000)
        }
      }
    }

    // 5. SSH keys this project created. Only labelled keys are ours: when the
    //    public key was already on the account, `ensureSshKey` reuses it and
    //    labels nothing, so a shared or personal key is never deleted here.
    //    Deleting the key does not lock anyone out of a surviving box — Hetzner
    //    reads it at server creation, and it lives in authorized_keys after.
    const sshKeys = await this.client.listSshKeys().catch(() => [])
    // Select first: deleting while walking the client's own list would skip
    // entries if that list is the collection being mutated.
    const ourKeys = sshKeys.filter((key) => matchesTsCloudProject(key.labels, slug, environment))
    for (const key of ourKeys) {
      try {
        await this.client.deleteSshKey(key.id)
        destroyed.push(`ssh key ${key.name}`)
      }
      catch {
        /* leftover surfaces on the next teardown */
      }
    }

    await writeDriverState(stackName, { provider: 'hetzner', stackName }).catch(() => {})
    return { destroyed }
  }

  /**
   * With `compute.deployStrategy: { type: 'replace' }`, the project serves on a
   * pair of Floating IPs that a replace deploy moves to the new box. Create
   * them on `server` when missing, hold them on its interface, and record them;
   * the outputs then name them, so DNS moves to them on this deploy.
   */
  private async ensureReplaceAddress(options: ProvisionComputeOptions, server: HetznerServer): Promise<Partial<HetznerDriverState>> {
    const { config, environment } = options
    if (!resolveReplaceStrategy(config)) return {}
    const ips = await ensureProjectFloatingIps(this.client, config.project.slug, environment, server)
    await this.runOnServer(server, buildFloatingIpHostScript(ips), 'ts-cloud hold the Floating IPs', 300)
    const recorded = { floatingIpv4: floatingIpAddress(ips.ipv4), floatingIpv6: floatingIpAddress(ips.ipv6) }
    const stackName = resolveProjectStackName(config, environment)
    const state = await readDriverState(stackName)
    if (state) await writeDriverState(stackName, { ...state, ...recorded })
    return recorded
  }

  /** Run commands on one server over SSH at its own address, throwing with the remote output. */
  private async runOnServer(server: HetznerServer, commands: string[], comment: string, timeoutSeconds: number): Promise<void> {
    const result = await this.runRemoteDeploy({ targets: [{ id: String(server.id), name: server.name, publicIp: server.public_net.ipv4?.ip }], commands, comment, timeoutSeconds })
    if (!result.success) throw new Error(`${comment} failed on ${server.id}: ${result.error || result.perInstance.map(instance => instance.error || instance.output).join('\n')}`)
  }

  /**
   * The transport a replace deploy (`compute.deployStrategy: { type: 'replace' }`)
   * runs on: a second server from the same config, the `move` volumes, and the
   * project's Floating IPs as the address. See `./replace-transport`.
   */
  replaceDeployTransport(options: { config: CloudConfig, environment: EnvironmentType, strategy: ResolvedReplaceStrategy, deploy: (target: ComputeTarget) => Promise<void> }): ReplaceDeployTransport {
    const { config, environment } = options
    if (config.cloud?.attachTo) throw new Error('Only the compute owner may replace the server')
    const compute = config.infrastructure?.compute ?? {}
    const topology = resolveFleetTopology(compute)
    if (topology.appServers > 1 || topology.dedicatedServices) throw new Error("compute.deployStrategy 'replace' needs a single app server")
    if (compute.reverseDns) throw new Error("compute.reverseDns cannot be combined with compute.deployStrategy 'replace' on Hetzner yet: the PTR record is set on the box's own address, not on the Floating IP that serves")
    const stackName = resolveProjectStackName(config, environment)
    const provisionOptions: ProvisionComputeOptions = { config, environment }
    return hetznerReplaceTransport({
      client: this.client,
      config,
      environment,
      strategy: options.strategy,
      launch: (name, location) => this.launchReplacementServer(provisionOptions, name, location),
      run: (server, commands, comment, timeoutSeconds) => this.runOnServer(server, commands, comment, timeoutSeconds),
      deploy: async (target) => {
        this.reconcileOwnedServices(provisionOptions, await this.client.getServer(Number(target.id)))
        await options.deploy(target)
      },
      save: async (state, serving) => {
        const existing = await readDriverState(stackName)
        await writeDriverState(stackName, {
          ...(existing ?? { provider: 'hetzner', stackName, deployStoragePath: '/var/ts-cloud/staging', sshUser: this.sshUser }),
          replace: state,
          ...(serving ? { serverId: serving.id, serverName: serving.name, publicIp: serving.public_net.ipv4?.ip, publicIpv6: normalizePublicIpv6(serving.public_net.ipv6?.ip) } : {}),
        } as HetznerDriverState)
      },
      now: this.now,
      sleep: ms => this.sleep(ms),
    })
  }

  async readReplaceState(config: CloudConfig, environment: EnvironmentType): Promise<ReplaceDeployState | undefined> {
    const state = await readDriverState(resolveProjectStackName(config, environment))
    return state?.provider === 'hetzner' ? state.replace : undefined
  }

  /** Why this deploy cannot be a replace deploy yet (no Floating IPs for DNS to point at), or null. */
  async replaceUnavailableReason(config: CloudConfig, environment: EnvironmentType): Promise<string | null> {
    return hetznerReplaceUnavailableReason(this.client, config.project.slug, environment)
  }

  /** Boot a replacement app server from the same config, in `location`, as `app-replacement`. */
  private async launchReplacementServer(options: ProvisionComputeOptions, name: string, location: string): Promise<HetznerServer> {
    const { config, environment } = options
    const slug = config.project.slug
    const firewallName = `${slug}-${environment}-app-fw`
    const firewall = (await this.client.listFirewalls()).find(item => item.name === firewallName)
    if (!firewall) throw new Error(`Firewall ${firewallName} was not found; deploy in place once to create it`)
    const sshKeyId = await this.ensureSshKey(slug, environment, tsCloudLabels(slug, environment, 'app'))
    const { server, action } = await this.client.createServer({
      name,
      serverType: resolveHetznerServerType(config.infrastructure?.compute?.size),
      image: resolveHetznerImage(config),
      location,
      userData: this.buildAppUserData(options),
      labels: tsCloudLabels(slug, environment, HETZNER_REPLACEMENT_ROLE),
      sshKeys: sshKeyId ? [sshKeyId] : undefined,
      firewalls: [{ firewall: firewall.id }],
    })
    await this.client.waitForAction(action.id)
    const running = await this.client.waitForServerRunning(server.id)
    const ip = running.public_net.ipv4?.ip
    if (!ip) throw new Error(`The replacement ${running.id} has no public IPv4 address to deploy to`)
    if (this.waitForBoot) {
      await this.waitForSshReady(ip)
      await this.waitForCloudInit(ip)
    }
    return running
  }

  async getComputeOutputs(options: ProvisionComputeOptions): Promise<ComputeStackOutputs> {
    const stackName = resolveProjectStackName(options.config, options.environment)
    const state = await readDriverState(stackName)
    if (state?.serverId) {
      // Tolerate a stale pin: a box deleted out-of-band makes getServer throw
      // (404), which crashed every deploy instead of falling through to the
      // label/state re-discovery below.
      const server = await this.tryGetServer(state.serverId)
      if (server) return this.outputsFromState(state, server)
    }
    // Bun+rpx fleet: no single serverId, but a dedicated rpx LB server — refresh
    // its public IP (state.publicIp may be stale) and surface it as both
    // appPublicIp and loadBalancerIp.
    if (state?.lbServerId) {
      const lb = await this.tryGetServer(state.lbServerId)
      const lbIp = lb?.public_net.ipv4?.ip ?? state.publicIp
      return {
        ...this.outputsFromState(state),
        appPublicIp: lbIp,
        loadBalancerIp: lbIp,
      }
    }
    // PHP fleet: no single serverId, but state carries the LB IP + services IP.
    if (state?.loadBalancerId || state?.servicesPrivateIp) {
      return this.outputsFromState(state)
    }

    const targets = await this.findComputeTargets({
      slug: options.config.project.slug,
      environment: options.environment,
      role: 'app',
      stackName: resolveProjectStackName(options.config, options.environment),
    })
    const first = targets[0]
    return {
      deployStoragePath: '/var/ts-cloud/staging',
      appInstanceId: first?.id,
      appPublicIp: first?.publicIp,
      sshUser: this.sshUser,
    }
  }

  async uploadRelease(options: UploadReleaseOptions): Promise<UploadReleaseResult> {
    const targets = options.targets?.length
      ? options.targets
      : await this.findComputeTargets({
          slug: options.config.project.slug,
          environment: options.environment,
          role: 'app',
          stackName: resolveProjectStackName(options.config, options.environment),
        })

    if (targets.length === 0) {
      throw new Error('No Hetzner compute targets found for release upload')
    }

    // Keep the site and a per-upload nonce in the staging filename. `remoteKey` is
    // `releases/<siteName>/<sha>.tar.gz`; collapsing it to just `<sha>.tar.gz`
    // made every site sharing a commit SHA (i.e. all of them, every deploy)
    // upload to ONE staging file — a later site's upload clobbered an earlier
    // site's tarball before its extract ran, cross-contaminating releases.
    // The nonce also isolates two CI/manual deploys of the SAME site and SHA:
    // the per-site remote deploy lock serializes extraction, but uploads happen
    // before that lock is acquired and therefore must never share a path.
    const stagingStem = options.remoteKey.replace(/^releases\//, '').replace(/\.tar\.gz$/, '').replace(/\//g, '-')
    const stagingName = `${stagingStem}-${randomUUID()}.tar.gz`
    const remotePath = `/var/ts-cloud/staging/${stagingName}`
    const digest = await sha256File(options.localPath)
    const artifactDir = HOST_ARTIFACT_CACHE_DIR
    const cachedPath = `${artifactDir}/${digest}.tar.gz`
    for (const target of targets) {
      if (!target.publicIp) {
        throw new Error(`Target ${target.id} has no public IP for SCP upload`)
      }

      // Releases commonly deploy the exact same source tree to several
      // services. Keep one immutable, content-addressed copy on the box and
      // stage each site with a server-local copy. On a slow WAN this turns the
      // second and subsequent site uploads from minutes into milliseconds.
      const stageCached = [
        'set -euo pipefail',
        `mkdir -p ${shellQuote(artifactDir)} /var/ts-cloud/staging`,
        `test -s ${shellQuote(cachedPath)}`,
        `cp -- ${shellQuote(cachedPath)} ${shellQuote(remotePath)}`,
      ].join('\n')
      try {
        this.sshExec(target.publicIp, stageCached)
        continue
      } catch {
        // Cache miss: upload to a nonce-scoped temporary name, atomically
        // publish it, then copy it to this deployment's unique staging path.
      }

      // Retention for the cache (and for `.tmp` uploads stranded by a deploy
      // that died mid-transfer) is buildHostCleanupScript's job, so it runs on
      // every deploy and on the cleanup timer, not only on a cache miss.
      const uploadPath = `${artifactDir}/.${digest}-${randomUUID()}.tmp`
      try {
        this.scpToHost(target.publicIp, options.localPath, uploadPath)
        this.sshExec(target.publicIp, buildPublishUploadScript(uploadPath, cachedPath, remotePath))
      } catch (error) {
        // Best effort: a partial upload is useless. When the connection itself
        // is what failed this cannot reach the box either, and the cleanup's
        // one-hour `.tmp` rule collects the orphan instead.
        try {
          this.sshExec(target.publicIp, buildDiscardUploadScript(uploadPath))
        } catch {}
        throw error
      }
    }

    return { artifactRef: remotePath }
  }

  async findComputeTargets(options: FindComputeTargetsOptions): Promise<ComputeTarget[]> {
    const { assertComputeResidency } = await import('../../deploy/residency')
    const role = options.role || 'app'
    const toTarget = (server: HetznerServer): ComputeTarget => {
      if (this.residency) assertComputeResidency(this.residency, { country: server.location?.country || server.datacenter?.location?.country, location: server.location?.name || server.datacenter?.location?.name })
      return {
      id: String(server.id),
      name: server.name,
      publicIp: server.public_net.ipv4?.ip,
      publicIpv6: normalizePublicIpv6(server.public_net.ipv6?.ip),
      privateIp: server.private_net?.[0]?.ip,
      status: server.status,
      }
    }

    // A clean rollback runner has no local deploy pin. An explicit attachment
    // names the owning fleet and must never fall through to adopt-on-rename.
    const owner = options.attachTo
    if (owner && !this.stateOnly) {
      const servers = await this.client.listServers()
      return servers.filter(server => server.status !== 'off' && matchesTsCloudLabels(server.labels, owner, options.environment, role)).map(toTarget)
    }

    // 1) State pinning: a project that rides a shared box records its server
    //    in `storage/cloud/state/<stack>.json`, but the box's labels belong to the
    //    project that provisioned it (`ts-cloud/project` holds one value), so
    //    its own historic labels may still point at a dedicated server. Trust
    //    the explicit state file's ids before label discovery so attach-mode
    //    migrations cannot silently deploy back to the old server. Pins are
    //    re-resolved via the API so a deleted server is never targeted and the
    //    IP is always fresh. Without this, the moment a SECOND managed app
    //    server appears in the account, step 3's uniqueness requirement fails
    //    and shared-box projects lose their deploy target entirely.
    if (role === 'app' || role === 'lb' || role === 'services') {
      const state = await readDriverState(options.stackName ?? `${options.slug}-${options.environment}`)
      const pinnedIds = [
        ...new Set(
          role === 'app'
            ? [state?.serverId, ...(state?.appServerIds ?? [])]
            : role === 'lb'
              ? [state?.lbServerId]
              : [state?.servicesServerId],
        ),
      ].filter((id): id is number => typeof id === 'number')
      if (this.stateOnly) {
        if (this.residency) throw new Error('Residency requires fresh provider evidence; a local state pin alone is insufficient')
        if (pinnedIds.length > 0 && state?.publicIp) {
          return pinnedIds.map((id) => ({
            id: String(id),
            name: id === state.serverId ? state.serverName : undefined,
            publicIp: state.publicIp,
            publicIpv6: state.publicIpv6,
            status: 'running',
          }))
        }
        if (role !== 'app')
          return []
        throw new Error(
          `Hetzner API token required because '${options.stackName ?? `${options.slug}-${options.environment}`}' has no complete local compute state pin.`,
        )
      }

      const servers = await this.client.listServers()
      if (pinnedIds.length > 0) {
        const pinned: HetznerServer[] = []
        for (const id of pinnedIds) {
          const server = servers.find((candidate) => candidate.id === id) ?? (await this.tryGetServer(id))
          // Reject an internally inconsistent pin before it can send a
          // database or deploy operation to another production project.
          // Attach-mode pins remain valid because they store the owner's real
          // server name alongside its id.
          if (id === state?.serverId && state.serverName && server?.name !== state.serverName) continue
          if (server && server.status !== 'off') pinned.push(server)
        }
        if (pinned.length > 0) return pinned.map(toTarget)
      }

      // 2) Exact match by this project's labels when there is no live state pin.
      const exact = servers.filter((server) =>
        matchesTsCloudLabels(server.labels, options.slug, options.environment, role),
      )
      if (exact.length > 0) return exact.map(toTarget)

      // 3) Adopt-on-rename (mirrors findExistingServer): when a project's slug
      //    changed but the same box still serves it, target the unique ts-cloud
      //    app server for this environment rather than reporting none - only when
      //    unambiguous, so a release never ships to another project's server.
      if (role === 'app') {
        const candidates = servers.filter(
          (server) =>
            server.status !== 'off' &&
            server.labels?.[`${TS_CLOUD_LABEL_PREFIX}/managed-by`] === 'ts-cloud' &&
            server.labels?.[`${TS_CLOUD_LABEL_PREFIX}/environment`] === options.environment &&
            server.labels?.[`${TS_CLOUD_LABEL_PREFIX}/role`] === 'app',
        )
        if (candidates.length === 1) return candidates.map(toTarget)
      }

      return []
    }

    if (this.stateOnly) {
      throw new Error(`Hetzner API token required to discover '${role}' compute targets.`)
    }

    const servers = await this.client.listServers()
    const exact = servers.filter((server) =>
      matchesTsCloudLabels(server.labels, options.slug, options.environment, role),
    )
    if (exact.length > 0) return exact.map(toTarget)

    return []
  }

  /**
   * Attach this project to compute owned by another ts-cloud project.
   *
   * The owner's Hetzner labels are the source of truth. We write a tenant-local
   * state pin so all later deploy operations resolve the same app/LB targets,
   * even when several unrelated managed boxes exist in the Hetzner project.
   */
  private async attachToComputeInfrastructure(
    ownerSlug: string,
    config: ProvisionComputeOptions['config'],
    environment: ProvisionComputeOptions['environment'],
  ): Promise<ComputeStackOutputs> {
    const servers = await this.client.listServers()
    const running = (role: 'app' | 'lb' | 'services') =>
      servers.filter(
        (server) => server.status !== 'off' && matchesTsCloudLabels(server.labels, ownerSlug, environment, role),
      )

    const appServers = running('app')
    if (appServers.length === 0) {
      throw new Error(
        `Cannot attach '${config.project.slug}' to '${ownerSlug}': no running Hetzner app server is labeled for ${ownerSlug}/${environment}. Deploy the owner project first.`,
      )
    }

    const lbServer = running('lb')[0]
    const servicesServer = running('services')[0]
    const primaryApp = appServers[0]
    const publicGateway = lbServer ?? primaryApp
    const stackName = resolveProjectStackName(config, environment)
    const state: HetznerDriverState = {
      provider: 'hetzner',
      stackName,
      serverId: primaryApp.id,
      serverName: primaryApp.name,
      appServerIds: appServers.map((server) => server.id),
      lbServerId: lbServer?.id,
      servicesServerId: servicesServer?.id,
      servicesPrivateIp: servicesServer?.private_net?.[0]?.ip,
      publicIp: publicGateway.public_net.ipv4?.ip,
      deployStoragePath: '/var/ts-cloud/staging',
      sshUser: this.sshUser,
    }
    await writeDriverState(stackName, state)

    return this.outputsFromState(state)
  }

  /**
   * Every server this token can see. On Hetzner that is every server in the
   * provider project, because a Cloud API token is project-scoped with Read or
   * Read & Write and no per-resource scoping — so "can see" and "can delete"
   * are the same set, and the count is the honest blast radius.
   */
  async listReachableResources(): Promise<ReachableResource[]> {
    const servers = await this.client.listServers()
    return servers.map((server) => ({ name: server.name, labels: server.labels }))
  }

  async runRemoteDeploy(options: RunRemoteDeployOptions): Promise<RemoteDeployResult> {
    if (options.targets.length === 0) {
      return { success: false, instanceCount: 0, perInstance: [], error: 'No targets provided' }
    }

    const script = options.commands.join('\n')
    const perInstance = []

    for (const target of options.targets) {
      if (!target.publicIp) {
        perInstance.push({
          instanceId: target.id,
          status: 'Failed',
          error: 'Missing public IP',
        })
        continue
      }

      try {
        const output = await this.sshExecOwned(target.publicIp, script, options.timeoutSeconds)
        surfaceRemoteNotices(output)
        perInstance.push({
          instanceId: target.id,
          status: 'Success',
          output,
        })
      } catch (err: any) {
        perInstance.push({
          instanceId: target.id,
          status: 'Failed',
          error: err.message,
        })
      }
    }

    const success = perInstance.every((r) => r.status === 'Success')
    return {
      success,
      instanceCount: options.targets.length,
      perInstance,
      // Carry the failing host's remote output into the error itself. Callers
      // report `result.error` and nothing else, so a bare summary here is the
      // difference between "the database ensure failed" and "the database
      // ensure failed because there is no psql on this box".
      error: success ? undefined : summarizeRemoteFailures(perInstance, 'One or more SSH deploy commands failed'),
    }
  }

  /**
   * Ensure the local SSH public key is registered in the Hetzner project and
   * return its id, so the freshly created server authorizes the same key the
   * deploy step (SCP/SSH) uses. Without this, deploys fail with "Permission
   * denied (publickey)" because the server has no authorized keys.
   */
  private async ensureSshKey(
    slug: string,
    environment: string,
    labels: Record<string, string>,
  ): Promise<number | undefined> {
    if (!existsSync(this.sshPublicKeyPath)) {
      throw new Error(
        `SSH public key not found at ${this.sshPublicKeyPath}. ts-cloud deploys to Hetzner over SSH and needs a public key to authorize on the server. ` +
          `Generate one (\`ssh-keygen -t ed25519\`) or set hetzner.sshPrivateKeyPath / HCLOUD_SSH_PUBLIC_KEY.`,
      )
    }

    const publicKey = readFileSync(this.sshPublicKeyPath, 'utf8').trim()
    const registered = await registerSshKey(this.client, {
      name: `${slug}-${environment}-deploy`,
      publicKey,
      labels,
    })
    return registered.id
  }

  /** getServer that returns null instead of throwing when the server is gone. */
  private async tryGetServer(id: number): Promise<HetznerServer | null> {
    try {
      return await this.client.getServer(id)
    } catch {
      // Stale state pointing at a deleted server — fall through to recreate.
      return null
    }
  }

  /**
   * Rewrite a bun-fleet LB box's rpx route fragment (`sites.d/<slug>.json`)
   * from the CURRENT sites model and the CURRENT app-box upstreams, then
   * restart the gateway so the assembler re-merges. The LB box long outlives
   * any single provision — without this refresh, the routes frozen at its
   * first boot never learn about sites added/removed later or a changed
   * app-fleet upstream set.
   *
   * App boxes without a routable address are dropped from the upstream list;
   * when NO app box is routable the refresh is skipped entirely — rewriting
   * the fragment with zero real upstreams would turn every route into a
   * guaranteed 502, strictly worse than leaving the stale fragment in place.
   * An SSH failure propagates: a deploy that cannot reach its LB to update
   * routes must fail loudly, not silently serve stale ones.
   */
  private refreshLbRoutes(
    lb: HetznerServer,
    sites: Record<string, SiteConfig | undefined>,
    appBoxes: RpxLbAppBox[],
    proxy: ComputeProxyConfig,
    slug: string,
    holdPublicTls?: boolean,
  ): void {
    const ip = lb.public_net.ipv4?.ip
    if (!ip) {
      // eslint-disable-next-line no-console
      console.warn(
        `[ts-cloud] LB server '${lb.name}' has no public IP — skipping the rpx route refresh; its routes may be stale.`,
      )
      return
    }
    const routable = appBoxes.filter((box) => box.privateIp || box.publicIp)
    if (routable.length === 0) {
      // eslint-disable-next-line no-console
      console.warn(
        `[ts-cloud] No routable app boxes found for LB '${lb.name}' — leaving its current rpx routes untouched.`,
      )
      return
    }
    const config = buildRpxLbConfig(sites, routable, { proxy, slug, holdPublicTls })
    this.sshExec(ip, buildRpxFragmentRefreshScript({ config, slug }).join('\n'))
  }

  /**
   * Look up an existing ts-cloud server for this project/environment by labels
   * (falling back to name match). Used for idempotency when local state is
   * missing, so re-running deploy doesn't spin up a duplicate server.
   */
  private async findExistingServer(
    slug: string,
    environment: string,
    serverName: string,
  ): Promise<HetznerServer | undefined> {
    const servers = await this.client.listServers()

    // 1) Exact match: this project's labels, or the derived server name.
    const exact = servers.find(
      (server) => matchesTsCloudLabels(server.labels, slug, environment, 'app') || server.name === serverName,
    )
    if (exact) return exact

    // 2) Adopt-on-rename: a project's slug can change (e.g. `stacks` → `reveal`)
    //    while the same box keeps serving it. Rather than provision a duplicate,
    //    reuse an existing ts-cloud-managed *app* server for the SAME environment,
    //    regardless of its `project` label — but only when it is unambiguous
    //    (exactly one live candidate), so we never adopt another project's server.
    const candidates = servers.filter(
      (server) =>
        server.status !== 'off' &&
        server.labels?.[`${TS_CLOUD_LABEL_PREFIX}/managed-by`] === 'ts-cloud' &&
        server.labels?.[`${TS_CLOUD_LABEL_PREFIX}/environment`] === environment &&
        server.labels?.[`${TS_CLOUD_LABEL_PREFIX}/role`] === 'app',
    )
    if (candidates.length === 1) {
      const adopted = candidates[0]
      const adoptedProject = adopted.labels?.[`${TS_CLOUD_LABEL_PREFIX}/project`] ?? 'unknown'
      // eslint-disable-next-line no-console
      console.warn(
        `[ts-cloud] No server named '${serverName}' found; adopting existing ts-cloud app server ` +
          `'${adopted.name}' (project label '${adoptedProject}') for project '${slug}' — ` +
          `updating it in place instead of provisioning a new server.`,
      )
      return adopted
    }

    return undefined
  }

  /**
   * Idempotent firewall: reuse an existing firewall with the same name rather
   * than creating a duplicate on every deploy. When found, its rules are
   * updated to the desired set so config changes (new ports) still apply.
   */
  private async ensureFirewall(
    name: string,
    labels: Record<string, string>,
    rules: HetznerFirewallRule[],
  ): Promise<{ firewall: HetznerFirewall }> {
    const existing = await this.client.listFirewalls()
    const match = existing.find((fw) => fw.name === name)
    if (match) {
      await this.client.setFirewallRules(match.id, rules)
      return { firewall: match }
    }
    const { firewall } = await this.client.createFirewall({ name, labels, rules })
    return { firewall }
  }

  /**
   * Collect the upstream app ports that must be reachable on the box. ts-cloud
   * does not front traffic with its own proxy, so each site's app port is
   * opened directly. Drops 80/443 (always handled by the firewall base rules).
   */
  private collectUpstreamPorts(sites: Record<string, { port?: number }>): number[] {
    const ports = new Set<number>()
    for (const site of Object.values(sites)) {
      if (typeof site.port === 'number') ports.add(site.port)
    }
    return [...ports].filter((port) => ![80, 443].includes(port))
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms))
  }

  /**
   * Probe SSH (a trivial `true` over the connection) with backoff until the box
   * accepts connections. A freshly booted server refuses SSH for a few seconds
   * while sshd starts; without this, the very next deploy command races it and
   * fails with "Connection refused".
   */
  private async waitForSshReady(host: string): Promise<void> {
    const { sshIntervalMs, sshTimeoutMs } = this.bootWait
    const start = Date.now()
    let lastErr: unknown
    while (Date.now() - start < sshTimeoutMs) {
      try {
        execSync(
          `ssh ${this.sshBaseArgs(host, ['-o', 'ConnectTimeout=5']).map(shellQuote).join(' ')} true`,
          {
            stdio: 'pipe',
            maxBuffer: SSH_MAX_BUFFER,
          },
        )
        return
      } catch (err) {
        lastErr = err
        await this.sleep(sshIntervalMs)
      }
    }
    throw new Error(
      `Timed out waiting for SSH on ${host} after ${sshTimeoutMs}ms: ${(lastErr as Error)?.message ?? 'unknown error'}`,
    )
  }

  /**
   * Block until cloud-init finishes (`cloud-init status --wait`). cloud-init is
   * what installs the runtime; deploying before it completes leaves the
   * release pointing at a half-provisioned box (missing `bun`).
   */
  private async waitForCloudInit(host: string): Promise<void> {
    const { cloudInitIntervalMs, cloudInitTimeoutMs } = this.bootWait
    const start = Date.now()
    while (Date.now() - start < cloudInitTimeoutMs) {
      try {
        // `cloud-init status` exits non-zero on error/degraded, so an `|| echo`
        // fallback would print "done" right after the real status and mask a
        // FAILED bootstrap as success. Probe once, tolerate the exit code, and
        // only treat a missing cloud-init binary (baked image) as done.
        const out = this.sshExec(
          host,
          `if command -v cloud-init >/dev/null 2>&1; then cloud-init status --long 2>/dev/null || true; else echo 'status: done'; fi`,
        )
        if (/status:\s*error/.test(out)) throw new Error(`cloud-init reported an error on ${host}:\n${out}`)
        if (/status:\s*(?:done|degraded)/.test(out)) return
      } catch (err) {
        // SSH hiccup mid-boot — keep polling until the overall timeout.
        if (err instanceof Error && /cloud-init reported an error/.test(err.message)) throw err
      }
      await this.sleep(cloudInitIntervalMs)
    }
    throw new Error(`Timed out waiting for cloud-init to finish on ${host} after ${cloudInitTimeoutMs}ms`)
  }

  private outputsFromState(
    state: HetznerDriverState,
    server?: { public_net: { ipv4?: { ip: string }; ipv6?: { ip: string } } },
  ): ComputeStackOutputs {
    return {
      deployStoragePath: state.deployStoragePath || '/var/ts-cloud/staging',
      appInstanceId: state.serverId ? String(state.serverId) : undefined,
      // With replace deploys, DNS points at the Floating IPs, which follow the serving box.
      appPublicIp: state.floatingIpv4 || server?.public_net.ipv4?.ip || state.publicIp,
      appPublicIpv6: state.floatingIpv6 || normalizePublicIpv6(server?.public_net.ipv6?.ip) || state.publicIpv6,
      sshUser: state.sshUser || this.sshUser,
      // Fleet: surface the services box private IP so the deploy wires the
      // app .env at it (DB/Redis/Meilisearch).
      servicesPrivateIp: state.servicesPrivateIp,
    }
  }

  /**
   * SSH options for connecting to freshly-created cloud servers. Host-key
   * pinning is disabled (`StrictHostKeyChecking=no` + `UserKnownHostsFile`
   * `/dev/null`): the box is identified + trusted via the Hetzner API, and
   * providers recycle public IPs, so a stale `known_hosts` entry from a prior
   * (now-deleted) server would otherwise abort the deploy with
   * `REMOTE HOST IDENTIFICATION HAS CHANGED`.
   */
  private static readonly SSH_HOST_KEY_OPTS = [
    '-o',
    'StrictHostKeyChecking=no',
    '-o',
    'UserKnownHostsFile=/dev/null',
    '-o',
    'LogLevel=ERROR',
  ]

  /**
   * Keepalive + connect timeout for every ssh/scp. Without these a connection
   * that stalls mid-transfer (a flaky network, an sshd hiccup) hangs the deploy
   * FOREVER — execSync has no timeout, so a dead socket blocks the whole run.
   * ServerAlive probes abort a silent connection after ~60s (15s × 4) so the
   * transfer fails loudly (and, for scp, is retried) instead of wedging.
   */
  private static readonly SSH_KEEPALIVE_OPTS = [
    '-o',
    'ConnectTimeout=30',
    '-o',
    'ServerAliveInterval=15',
    '-o',
    'ServerAliveCountMax=4',
  ]

  private sshBaseArgs(host: string, extra: string[] = []): string[] {
    return [
      '-i',
      this.sshPrivateKeyPath,
      ...HetznerDriver.SSH_HOST_KEY_OPTS,
      ...HetznerDriver.SSH_KEEPALIVE_OPTS,
      '-o',
      'BatchMode=yes',
      ...extra,
      `${this.sshUser}@${host}`,
    ]
  }

  private scpToHost(host: string, localPath: string, remotePath: string): void {
    const cmd = [
      'scp',
      ...SCP_SSH_TRANSPORT_ARGS,
      '-i',
      this.sshPrivateKeyPath,
      ...HetznerDriver.SSH_HOST_KEY_OPTS,
      ...HetznerDriver.SSH_KEEPALIVE_OPTS,
      '-o',
      'BatchMode=yes',
      localPath,
      `${this.sshUser}@${host}:${remotePath}`,
    ]
      .map((arg) => `"${arg.replace(/"/g, '\\"')}"`)
      .join(' ')
    // Retry the transfer: scp overwrites its destination, so a re-upload is
    // idempotent, and a single dropped connection shouldn't fail a whole deploy.
    const attempts = 3
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        execSync(cmd, { stdio: 'pipe', maxBuffer: SSH_MAX_BUFFER })
        return
      } catch (error) {
        if (attempt === attempts) throw new Error(formatSshFailure(error))
      }
    }
  }

  private reconcileOwnedServices(options: ProvisionComputeOptions, server: HetznerServer): void {
    const scripts = buildOwnedServicesReconcileScript(options.config, options.environment)
    if (!scripts.length) return
    const ip = server.public_net.ipv4?.ip
    if (!ip) throw new Error('The owned server needs a reachable address to reconcile operational services')
    this.sshExec(ip, ['set -e', ...scripts].join('\n'))
  }

  private async reconcileReverseDns(options: ProvisionComputeOptions, server: HetznerServer): Promise<void> {
    if (options.config.cloud?.attachTo) return
    for (const change of planServerReverseDns(server, options.config.infrastructure?.compute?.reverseDns)) {
      const action = await this.client.changeServerReverseDns(server.id, change.ip, change.hostname)
      await this.client.waitForAction(action.id)
    }
  }

  private async sshExecOwned(host: string, script: string, timeoutSeconds?: number): Promise<string> {
    const result = await runLeasedCommand(['ssh', ...this.sshBaseArgs(host), ownedScriptRunner({ timeoutSeconds })], script)
    if (result.code !== 0) {
      const failure = { status: result.code, signal: result.signal, stdout: result.stdout, stderr: result.stderr }
      throw new Error(`${formatSshFailure(failure)}${describeScriptSyntaxError(failure, script)}`)
    }
    return result.stdout
  }

  private sshExec(host: string, script: string, timeoutSeconds?: number): string {
    const runner = remoteScriptRunner({ timeoutSeconds })
    // A release deploy extracts the full app tarball (often tens of thousands
    // of files), and `tar` happily emits a warning line per oddity. With the
    // default 1MB maxBuffer, the child process dies mid-deploy with
    // ENOBUFS, so give the remote command plenty of headroom. Feed scripts over
    // stdin so runtime environment and database credentials never appear in
    // the local process table as SSH command-line arguments.
    try {
      return execFileSync('ssh', [...this.sshBaseArgs(host), runner], {
        encoding: 'utf8',
        input: script,
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: SSH_MAX_BUFFER,
      })
    } catch (error) {
      // Node's child-process error message embeds the complete command. The
      // command includes the runtime environment here-document, so forwarding
      // error.message would publish every deployment secret to CI logs.
      throw new Error(`${formatSshFailure(error)}${describeScriptSyntaxError(error, script)}`)
    }
  }
}

export function resolveHetznerDeployBucketName(slug: string, environment: string): string {
  return resolveDeployBucketName(slug, environment as 'production' | 'staging' | 'development')
}
