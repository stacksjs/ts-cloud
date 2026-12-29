import type { IAMPolicyStatement } from '@ts-cloud/aws-types'

/**
 * Top-level cloud provider selection
 */
export interface CloudProviderConfig {
  /**
   * Infrastructure provider for compute and related resources.
   *
   * `'ssh'` deploys to Linux hosts you already own and reach over SSH (a
   * Raspberry Pi on the LAN, a colocated box, a VM from a provider ts-cloud
   * has no API driver for). Nothing is created or destroyed on your behalf;
   * see {@link SshConfig}.
   *
   * `'fly'` runs the app as a container image on Fly.io Machines; there is no
   * box to provision or reach over SSH. See {@link FlyConfig}.
   * @default 'aws'
   */
  provider?: 'aws' | 'hetzner' | 'ssh' | 'fly'

  /**
   * Attach this project's sites to a box owned by ANOTHER project instead of
   * provisioning one. Set to the owner project's `project.slug` (e.g. `'stacks'`);
   * the deploy targets the owner's `<slug>-<environment>-app` server, ships only
   * this project's sites, and adds its own additive rpx `sites.d/<slug>.json`
   * fragment + DNS — never touching the owner's box lifecycle, firewall, or other
   * tenants. The owner provisions and manages the shared box; attachers only
   * deploy onto it.
   *
   * ## This widens what your CI credential can reach
   *
   * Attaching resolves the host by listing the provider's servers with THIS
   * project's own token, so the owner's box has to be visible to it, which means
   * both projects live in the same provider project. On Hetzner that is the whole
   * story: Cloud API tokens are scoped to a project with Read or Read & Write and
   * offer no per-resource scoping, and a deploy needs write. So the moment this is
   * set, this project's CI token can modify and delete EVERY server in that
   * provider project, not just the box it deploys to.
   *
   * Concretely, three apps that each owned one box become three pipelines that
   * each reach all three, plus anything else in the project. That is a real change
   * in blast radius: a compromised CI run or a mistargeted teardown now reaches
   * production systems belonging to unrelated apps.
   *
   * **Per-project isolation and attaching are mutually exclusive.** An app kept in
   * its own provider project cannot be attached at all, because its token cannot
   * see the owner's box. Choosing to co-host is choosing to trade credential
   * isolation for a shared box; the reverse trade is equally available, and neither
   * is a default worth stumbling into.
   *
   * `describeCredentialReach()` reports what a given token can actually reach, so
   * the radius can be shown before an attach is approved rather than discovered
   * afterwards.
   *
   * @see https://github.com/stacksjs/ts-cloud/issues/169
   */
  attachTo?: string
  /** Require fresh provider evidence for the attached Hetzner host before deploying data-bearing services. */
  residency?: { countries: string[], locations?: string[] }

  /**
   * Preview deployments: a pull request deployed as its own tenant on this
   * project's box at `<name>.<domain>` (Stacks' `buddy deploy:preview`).
   */
  previews?: {
    /** The domain previews live under; its DNS must be at a provider the deploy has keys for. Env: `PREVIEW_DOMAIN`. */
    domain?: string
    /** The site a preview deploys. Defaults to the first site that runs a server. */
    site?: string
  }

  /**
   * Hosts this project used to serve on the shared gateway and deliberately
   * does not any more.
   *
   * The deploy refuses to replace `/etc/rpx/sites.d/<slug>.json` when the copy
   * on the box serves a domain the config no longer declares, because that is
   * how one tenant silently deletes another's routes. The guard is right, and
   * without this it has no false branch: declaring a domain keeps serving it
   * and not declaring it is refused, so RETIRING a hostname cannot be
   * expressed. The ways around it are worse - hand-editing the fragment, or
   * renaming the slug and stranding the old fragment on a dead release.
   *
   * Listed rather than merely absent, because "I removed a line" and "I forgot
   * a line" look identical to a guard reading a config file. Keeping it in
   * config also leaves the decision in git, beside the sites it used to sit
   * among.
   */
  retiredDomains?: string[]
}

/**
 * Object storage provider selection.
 *
 * AWS S3, Backblaze B2 and Hetzner Object Storage are all S3-compatible, so the
 * same client drives any of them — only the endpoint, addressing style and
 * credentials differ. Choose a provider to move object storage (static assets,
 * release artifacts, registry tarballs/binaries) off AWS S3 for cost without
 * touching the rest of the deployment.
 */
export interface ObjectStorageConfig {
  /**
   * Object storage provider.
   * @default 'aws'
   */
  provider?: 'aws' | 'backblaze' | 'hetzner'
  /**
   * Region / location slug. Provider-specific default when omitted
   * (aws: us-east-1, backblaze: us-west-004, hetzner: fsn1).
   */
  region?: string
  /**
   * Endpoint host override (no scheme), e.g. `s3.us-west-004.backblazeb2.com`.
   * Defaults to the provider's standard endpoint for the region.
   */
  endpoint?: string
  /**
   * Force path-style addressing (bucket in the path) instead of virtual-hosted.
   * @default false
   */
  forcePathStyle?: boolean
}

/**
 * Hetzner Cloud configuration.
 *
 * Every field is optional and falls back to an environment variable, then to a
 * documented default. What is written here always wins over the environment: a
 * stray shell export must not silently redirect a deploy to another datacenter
 * or another account.
 *
 * Resolution lives in one place: `resolveHetznerSettings` in
 * `@stacksjs/ts-cloud` (`drivers/hetzner/config.ts`).
 */
export interface HetznerConfig {
  /**
   * Hetzner Cloud API token. Normally left unset here and supplied via
   * `HCLOUD_TOKEN` (or `HETZNER_API_TOKEN`), since it is a secret and this file
   * is checked in. Never defaulted: a missing token fails loudly.
   */
  apiToken?: string
  /** Location slug, e.g. fsn1, nbg1, hel1. Env: `HCLOUD_LOCATION`. @default 'fsn1' */
  location?: string
  /**
   * Server image slug. `infrastructure.compute.image` overrides this when set
   * (it is the provider-agnostic way to pin an image). Env: `HCLOUD_IMAGE`.
   * @default 'ubuntu-24.04'
   */
  image?: string
  /** Path to SSH private key used for deploy commands. Env: `HCLOUD_SSH_KEY`. @default '~/.ssh/id_ed25519' */
  sshPrivateKeyPath?: string
  /**
   * Path to the SSH public key uploaded to Hetzner. Env: `HCLOUD_SSH_PUBLIC_KEY`.
   * @default `${sshPrivateKeyPath}.pub`
   */
  sshPublicKeyPath?: string
  /** SSH user for deploy commands. Env: `HCLOUD_SSH_USER`. @default 'root' */
  sshUser?: string
}

/**
 * One bring-your-own host the ssh provider deploys to.
 */
export interface SshHostConfig {
  /** Hostname or IP address ts-cloud connects to, e.g. `pi-app.local` or `203.0.113.7`. */
  host: string
  /** SSH user. Env: `TS_CLOUD_SSH_USER`. @default 'root' */
  user?: string
  /** SSH port. Env: `TS_CLOUD_SSH_PORT`. @default 22 */
  port?: number
  /** Path to the SSH private key used for deploy commands. Env: `TS_CLOUD_SSH_KEY`. @default '~/.ssh/id_ed25519' */
  privateKeyPath?: string
  /**
   * What the host does. Only `app` exists today: one host runs the gateway,
   * the sites and the managed services. Declared so a future services or
   * load-balancer role does not have to change the shape of the list.
   * @default 'app'
   */
  role?: 'app'
}

/**
 * Bring-your-own hosts, deployed to over SSH (when `cloud.provider` is `'ssh'`).
 *
 * The ssh provider ADOPTS a machine rather than provisioning one: you install
 * the OS, ts-cloud checks the host (`cloud ssh:preflight`), bootstraps the
 * same stack the Hetzner driver installs at first boot, and from then on
 * deploys exactly as it would to a cloud box. Teardown clears local state
 * only and never touches the host.
 *
 * Every value here can also come from the environment (`TS_CLOUD_SSH_*`),
 * and what is written here always wins over the environment, for the same
 * reason as {@link HetznerConfig}: a stray shell export must not silently
 * redirect a deploy to another machine. Resolution lives in one place:
 * `resolveSshSettings` in `@stacksjs/ts-cloud` (`drivers/ssh/config.ts`).
 */
/**
 * A Fly.io app, run as Machines from a container image.
 *
 * The API token comes from `FLY_API_TOKEN`, never config: it can create and
 * destroy every Machine in the organization.
 */
export interface FlyConfig {
  /** The Fly app name, unique across Fly.io. Defaults to `<project.slug>-<environment>`. */
  app?: string
  /** The organization the app is created in. @default 'personal' */
  org?: string
  /** Regions to run in, one Machine per region per `count`. @default ['iad'] */
  regions?: string[]
  /** Machines per region. @default 1 */
  count?: number
  /** The port the app listens on inside the Machine. @default 3000 */
  internalPort?: number
  /** A path answering 200 when the app is up, checked before traffic arrives. @default '/' */
  healthPath?: string
  /** @default { cpuKind: 'shared', cpus: 1, memoryMb: 512 } */
  vm?: { cpuKind?: 'shared' | 'performance', cpus?: number, memoryMb?: number }
  /**
   * A persistent volume per Machine, for SQLite or uploads. A Fly volume
   * attaches to one Machine, so each Machine gets its own.
   */
  volume?: { name?: string, sizeGb: number, path: string }
  /** Stop idle Machines and start them on the next request. @default false */
  autoStop?: boolean
  /** Custom hostnames to request certificates for, beside `<app>.fly.dev`. */
  hostnames?: string[]
}

export interface SshConfig {
  /** The hosts to deploy to. Exactly one host is supported today. Env: `TS_CLOUD_SSH_HOST`. */
  hosts: SshHostConfig[]
  /**
   * How the host's SSH key is trusted. `pin` records the key on first contact
   * (in `<stateDir>/ssh/known_hosts`) and refuses a different one afterwards;
   * `accept-new` lets ssh record it on first contact; `insecure` never
   * checks, which is what the cloud drivers do because their provider API is
   * what identifies the box. A bring-your-own host has no such API, so the
   * default pins. Env: `TS_CLOUD_SSH_HOST_KEY`.
   * @default 'pin'
   */
  hostKey?: 'pin' | 'accept-new' | 'insecure'
  /**
   * Run the remote scripts through `sudo -n`. Defaults to true for any user
   * other than root, which is the only sensible reading: a deploy user that
   * cannot become root cannot install packages, write systemd units or bind
   * :80 and :443. Set to false to insist on a root-capable user.
   */
  sudo?: boolean
  /**
   * Host profile. `raspberry-pi` tunes the bootstrap for an SD-card ARM
   * board: a smaller swapfile, a bounded journal, a wait for time sync before
   * apt runs (a Pi 5 has no battery-backed clock), and an early refusal of
   * services that only ship x86_64 builds. Env: `TS_CLOUD_SSH_PROFILE`.
   * @default 'generic'
   */
  profile?: 'raspberry-pi' | 'generic'
  /**
   * The public IP DNS should point at. `auto` asks the host for its own
   * address; a literal address is used as-is (a home connection behind NAT
   * whose router forwards :80/:443 to the host, for instance).
   * @default 'auto'
   */
  publicIp?: 'auto' | string
  /**
   * LAN access, for a host that is not reachable from the internet at all.
   * `hostname` is the mDNS name the gateway also answers on (`pi-app.local`);
   * `tls` chooses between a locally issued CA for that name and plain HTTP.
   */
  lan?: {
    hostname?: string
    tls?: 'local-ca' | 'off'
  }
}

/**
 * AWS-specific configuration
 */
export interface AwsConfig {
  /**
   * AWS region for deployment
   */
  region?: string

  /**
   * AWS CLI profile to use
   */
  profile?: string

  /**
   * AWS account ID
   */
  accountId?: string
}

// Core configuration types
export interface CloudConfig {
  project: ProjectConfig
  mode?: DeploymentMode // Optional - auto-detected from infrastructure config
  environments: Record<string, EnvironmentConfig>
  infrastructure?: InfrastructureConfig
  sites?: Record<string, SiteConfig>

  /**
   * Notification channels for deploy, SSL, health-check, and backup events
   * (Slack, Discord, Telegram, email, generic webhook). Project-wide default;
   * a site may override via {@link SiteConfig.notifications}.
   */
  notifications?: NotificationsConfig

  /**
   * One-off job machines: rent a machine, run a script, upload an artifact,
   * and remove the machine. For periodic heavy builds (a planet map, a search
   * index), not long-lived capacity (worker groups cover that). Keyed by job
   * name. See {@link JobMachineConfig}.
   */
  jobMachines?: Record<string, JobMachineConfig>

  /**
   * AWS-specific configuration
   */
  aws?: AwsConfig

  /**
   * Cloud provider selection (AWS, Hetzner, …)
   */
  cloud?: CloudProviderConfig

  /**
   * Hetzner Cloud configuration (when cloud.provider is 'hetzner')
   */
  hetzner?: HetznerConfig

  /**
   * Bring-your-own hosts reached over SSH (when cloud.provider is 'ssh').
   * Listing hosts here without setting `cloud.provider` selects the ssh
   * provider.
   */
  ssh?: SshConfig

  /**
   * Fly.io Machines (when cloud.provider is 'fly'): the app runs as a
   * container image, deployed through the Machines API.
   */
  fly?: FlyConfig

  /**
   * Object storage provider selection (AWS S3, Backblaze B2, Hetzner Object Storage).
   * Independent of `cloud.provider` — you can run compute on AWS while keeping
   * object storage on Backblaze, for example.
   */
  objectStorage?: ObjectStorageConfig

  /**
   * Feature flags to enable/disable resources conditionally
   * Example: { enableCache: true, enableMonitoring: false }
   */
  features?: Record<string, boolean>

  /**
   * Deployment hooks for custom logic
   */
  hooks?: {
    beforeDeploy?: string | ((_config: CloudConfig) => Promise<void>)
    afterDeploy?: string | ((_config: CloudConfig) => Promise<void>)
    beforeBuild?: string | ((_config: CloudConfig) => Promise<void>)
    afterBuild?: string | ((_config: CloudConfig) => Promise<void>)
  }

  /**
   * Cost optimization preset
   * Automatically adjusts resource sizes based on budget
   */
  costPreset?: 'minimal' | 'balanced' | 'performance' | 'custom'

  /**
   * Tags applied to all resources
   */
  tags?: Record<string, string>

  /**
   * Where ts-cloud keeps its machine-local state: dashboard credentials and
   * session secret, the auth encryption key, the control-plane database, the
   * staged dashboard release, cached templates, restore scratch space.
   *
   * Defaults to `.ts-cloud` in the project root. Point it at an existing home
   * for runtime state to keep the root clean - a Stacks application sets
   * `storage/cloud`. Relative paths resolve against the project root; absolute
   * paths are used as-is. `TS_CLOUD_STATE_DIR` overrides this.
   *
   * Not to be confused with `storage/cloud/state/`, where the drivers record
   * the provisioned box per stack - that one is meant to be committed so CI can
   * find an existing server instead of provisioning a duplicate.
   */
  stateDir?: string
}

export type CloudOptions = Partial<CloudConfig>

export interface ProjectConfig {
  name: string
  slug: string
  region: string
  /**
   * Extra tags on every AWS resource ts-cloud creates for this project:
   * instances and their root volumes, data volumes, snapshots, Elastic IPs,
   * security groups, key pairs, IAM roles and instance profiles, DLM policies,
   * alarms, SNS topics and the staging bucket. For cost allocation, or to find
   * everything a project made. Keys ts-cloud uses itself (`Project`,
   * `Environment`, `Role`, `ManagedBy`, `Name`, `ts-cloud:*`) and `aws:*` are
   * reserved.
   */
  tags?: Record<string, string>
  /**
   * Override the main CloudFormation stack name.
   * Default: `{slug}-{environment}` (e.g. `pantry-production`).
   */
  stackName?: string
}

/**
 * Deployment mode (optional)
 * A project deploys as EITHER a server (`infrastructure.compute` - an EC2/Fargate
 * box, Forge-style) OR serverless (`environments.<env>.app` - Lambda functions,
 * Vapor-style). The two are mutually exclusive and cannot coexist in one project;
 * ts-cloud auto-detects the mode from your config. Setting `mode` explicitly is
 * optional and only pins the auto-detection.
 */
export type DeploymentMode = 'server' | 'serverless'

export type EnvironmentType = 'production' | 'staging' | 'development'

export interface EnvironmentConfig {
  type: EnvironmentType
  /** Git branch deployed when this environment is targeted. */
  deployBranch?: string
  /** Optional subdomain prefix used for non-production environments. */
  domainPrefix?: string
  region?: string
  variables?: Record<string, string>
  /**
   * Custom domain for this environment
   * Example: 'example.com' for production, 'staging.example.com' for staging
   */
  domain?: string
  /**
   * Environment-specific infrastructure overrides
   * Allows different infrastructure per environment
   * Example: smaller instances in dev, larger in production
   */
  infrastructure?: Partial<InfrastructureConfig>
  /**
   * Serverless application manifest (Laravel-Vapor-equivalent). Defining this opts
   * the environment into the serverless app deploy pipeline: one codebase deployed
   * as http/queue/cli Lambda functions with assets, hooks, and atomic activation.
   * @see ServerlessAppConfig
   */
  app?: ServerlessAppConfig
  /**
   * Per-environment changes to a site's processes, by site name. A second
   * environment of the same app often must not run everything the first
   * does: a regional replica reading the primary's database must not run
   * its migrations (`preStart`), its scheduler, or workers on its queues.
   * `env` is merged over the site's; every other field replaces the site's.
   *
   * @example
   * ```ts
   * environments: {
   *   'eu-replica': {
   *     type: 'production',
   *     region: 'eu-central-1',
   *     sites: { api: { preStart: ['bun install --frozen-lockfile'], scheduler: false, queues: [{ queue: 'eu-releases' }] } },
   *   },
   * }
   * ```
   * @see sitesForEnvironment
   */
  sites?: Record<string, EnvironmentSiteOverride>
  /**
   * Reach another environment's box over a private, encrypted link: a
   * WireGuard tunnel between the two boxes, through which this environment's
   * apps use the other box's PostgreSQL and Redis (`DB_HOST` and `REDIS_HOST`
   * point at it). For a regional replica that reads and writes the primary's
   * accounts. @see EnvironmentLinkConfig
   */
  link?: EnvironmentLinkConfig
}

/** A link from one environment's box to another's. @see EnvironmentConfig.link */
export interface EnvironmentLinkConfig {
  /** The environment whose box is reached. It must be another environment of this config, and must not link onward. */
  to: string
  /** The services of that box used through the link. Each must run on the box itself (`managedServices`). */
  services: Array<'postgres' | 'redis'>
  /** UDP port the tunnel listens on, on the box reached. @default 51820 */
  port?: number
}

/** The parts of a site an environment may change: its processes and its environment variables. */
export type EnvironmentSiteOverride = Pick<SiteConfig, 'preStart' | 'queues' | 'scheduler' | 'daemons' | 'env'>

export interface VpcFlowLogsConfig {
  /** Enable VPC Flow Logs on the generated VPC. Default `true` when an object is provided. */
  enabled?: boolean
  /** Traffic to capture. Default `'ALL'` (CIS 3.9 / Security Hub EC2.6 accepts `'REJECT'` or `'ALL'`). */
  trafficType?: 'ALL' | 'ACCEPT' | 'REJECT'
  /** CloudWatch Logs log group name. Defaults to `/aws/vpc/flow-logs/<slug>-<environment>`. */
  logGroupName?: string
  /** CloudWatch Logs retention in days (valid AWS Logs retention value). Default `365`. */
  logRetentionDays?: number
  /** Existing customer-managed KMS key ARN encrypting the flow log group; omit to reuse the stack's security key or create a rotating key. */
  kmsKeyArn?: string
  /** Retain the flow log group and any generated KMS key on stack delete or replacement. Default `true`. */
  retain?: boolean
  /** Maximum aggregation interval in seconds (`60` or `600`). Default `600`. */
  maxAggregationInterval?: 60 | 600
}

/**
 * Network/VPC configuration
 */
export interface NetworkConfig {
  cidr?: string
  vpc?: VpcConfig
  subnets?: {
    public?: number
    private?: number
  }
  natGateway?: boolean | 'single' | 'perAz'
  /**
   * VPC Flow Logs delivering to KMS-encrypted CloudWatch Logs (stacksjs/stacks#3621).
   * Off by default; pass `true` or a config object to enable.
   */
  flowLogs?: boolean | VpcFlowLogsConfig
  /**
   * Create private subnets (with NAT egress by default) and place the app tier
   * (ECS Fargate services, realtime, cache, search) and databases in them with
   * `AssignPublicIp: 'DISABLED'` (stacksjs/stacks#3621).
   */
  privateSubnets?: boolean
}

/**
 * API Gateway configuration
 */
export interface ApiGatewayConfig {
  type?: 'REST' | 'HTTP' | 'websocket'
  name?: string
  description?: string
  stageName?: string
  cors?:
    | boolean
    | {
        allowOrigins?: string[]
        allowMethods?: string[]
        allowHeaders?: string[]
        maxAge?: number
      }
  authorization?: 'NONE' | 'IAM' | 'COGNITO' | 'LAMBDA'
  throttling?: {
    rateLimit?: number
    burstLimit?: number
  }
  customDomain?: {
    domain?: string
    certificateArn?: string
    dnsProvider?: 'route53' | 'external'
  }
  authorizer?: {
    type?: string
    identitySource?: string
    audience?: string[]
  }
  routes?:
    | Array<{
        path?: string
        method?: string
        integration?: string | { type?: string; service?: string }
        authorizer?: string
      }>
    | Record<
        string,
        {
          path?: string
          method?: string
          integration?: string | { type?: string; service?: string }
        }
      >
}

/**
 * Messaging (SNS) configuration
 */
export interface MessagingConfig {
  topics?: Record<
    string,
    {
      name?: string
      displayName?: string
      subscriptions?: Array<{
        protocol: 'email' | 'sqs' | 'lambda' | 'http' | 'https'
        endpoint: string
        filterPolicy?: Record<string, string[]>
      }>
    }
  >
}

export interface InfrastructureConfig {
  /**
   * When false, `cloud deploy` skips the main CloudFormation stack and only runs
   * site deploys, compute sync, and hooks. Use when infrastructure is managed
   * elsewhere (e.g. registry EC2 via SSH) but site CDN/S3 still uses ts-cloud.
   */
  deployStack?: boolean

  vpc?: VpcConfig

  /**
   * Network/VPC configuration
   * Defines the network infrastructure including VPC, subnets, and NAT gateways
   */
  network?: NetworkConfig

  /**
   * Compute/EC2 configuration
   * Defines the EC2 instances running your Stacks/Bun application
   *
   * @example
   * // Single instance (no load balancer needed)
   * compute: {
   *   instances: 1,
   *   instanceType: 't3.micro',
   * }
   *
   * @example
   * // Multiple instances (load balancer auto-enabled)
   * compute: {
   *   instances: 3,
   *   instanceType: 't3.small',
   *   autoScaling: {
   *     min: 2,
   *     max: 10,
   *     scaleUpThreshold: 70,
   *   },
   * }
   */
  compute?: ComputeConfig

  /**
   * Dedicated machines that are not app servers - a CI runner, a build box.
   *
   * Each is a named server ts-cloud finds or creates (an existing server with
   * the same name is adopted, never recreated), with the packages it needs
   * installed through pantry and its long-running processes as systemd user
   * units of an unprivileged account. Re-applying a declaration converges the
   * box: missing packages are installed, changed units are rewritten, and a
   * running service is left running unless it asked to be restarted.
   *
   * @example
   * boxes: {
   *   runner: {
   *     name: 'ci-runner-1',
   *     size: 'cx23',
   *     location: 'fsn1',
   *     packages: ['google.com/chrome@155.0.8059.84'],
   *     user: { name: 'runner' },
   *     services: {
   *       'ci-runner': { exec: '%h/ci-runner', environmentFile: '%h/.config/ci-runner.env' },
   *     },
   *   },
   * }
   */
  boxes?: Record<string, BoxConfig>

  /**
   * Container configuration (ECS Fargate)
   * Defines containerized services for serverless deployment mode
   *
   * @example
   * containers: {
   *   api: {
   *     cpu: 512,
   *     memory: 1024,
   *     port: 3000,
   *     healthCheck: '/health',
   *     desiredCount: 2,
   *     autoScaling: { min: 1, max: 10, targetCpuUtilization: 70 },
   *   }
   * }
   */
  containers?: Record<string, ContainerItemConfig>

  storage?: Record<string, StorageItemConfig & ResourceConditions>
  functions?: Record<string, FunctionConfig & ResourceConditions>
  /** @deprecated Use `compute` instead for EC2 configuration */
  servers?: Record<string, ServerItemConfig & ResourceConditions>
  databases?: Record<string, DatabaseItemConfig & ResourceConditions>
  /**
   * Single-database shorthand (Forge-style). Use this for the common case
   * of "I have one app and one database." For multiple named databases,
   * use `databases` (plural) instead.
   *
   * - `'sqlite'`   → installed on the EC2 box, file lives at /var/www/app/data.db
   * - `'mysql'`    → RDS MySQL with sane defaults, DATABASE_URL injected into env
   * - `'postgres'` → RDS Postgres with sane defaults, DATABASE_URL injected into env
   */
  database?: 'sqlite' | 'mysql' | 'postgres'
  /**
   * Application database connection (object form) for the Forge-style on-box /
   * managed database path. Provides the name/user/password that
   * `compute.managedServices` creates on the box, and the `DB_*` values
   * auto-wired into PHP sites' `.env`. Distinct from the {@link database}
   * string shorthand.
   */
  appDatabase?: DatabaseConfig
  cache?: CacheConfig
  cdn?: Record<string, CdnItemConfig & ResourceConditions> | CdnItemConfig
  /** AWS Transfer Family SFTP server backed by S3. */
  sftp?: SftpConfig
  /**
   * Elastic File System (EFS) configuration
   * For shared file storage across multiple instances
   */
  fileSystem?: Record<string, FileSystemItemConfig>

  /**
   * API Gateway configuration
   * Defines the API Gateway for routing HTTP requests to Lambda functions
   */
  apiGateway?: ApiGatewayConfig

  /**
   * Messaging (SNS) configuration
   * Defines SNS topics for pub/sub messaging patterns
   */
  messaging?: MessagingConfig

  /**
   * Queue (SQS) configuration
   * Defines message queues for async processing, background jobs, and event-driven architectures
   *
   * @example
   * queues: {
   *   // Standard queue for background jobs
   *   jobs: {
   *     visibilityTimeout: 120,
   *     deadLetterQueue: true,
   *   },
   *   // FIFO queue for ordered processing
   *   orders: {
   *     fifo: true,
   *     contentBasedDeduplication: true,
   *   },
   *   // High-throughput events queue
   *   events: {
   *     receiveMessageWaitTime: 20,
   *   },
   * }
   */
  queues?: Record<string, QueueItemConfig & ResourceConditions>

  /**
   * Realtime (WebSocket) configuration
   * Laravel Echo / Pusher-compatible broadcasting for Stacks.js
   *
   * @example
   * realtime: {
   *   enabled: true,
   *   channels: { public: true, private: true, presence: true },
   *   auth: { functionName: 'authorizeChannel' },
   * }
   *
   * @example Using presets
   * realtime: RealtimePresets.production
   */
  realtime?: RealtimeConfig

  dns?: DnsConfig

  /**
   * Cloudflare R2 buckets, reconciled through Cloudflare's account API on
   * `cloud deploy` (see `reconcileR2Buckets`).
   *
   * R2 sits outside AWS entirely, so nothing here touches CloudFormation; the
   * deploy needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the env.
   *
   * @example
   * r2: {
   *   buckets: {
   *     tiles: {
   *       name: 'my-app-tiles',
   *       locationHint: 'wnam',
   *       customDomains: ['tiles.example.com'],
   *       cors: [{ allowed: { origins: ['https://example.com'], methods: ['GET', 'HEAD'] }, maxAgeSeconds: 3600 }],
   *       lifecycle: [{ id: 'expire-tmp', prefix: 'tmp/', expireAfterDays: 7 }],
   *       cache: { edgeTtl: 86400, browserTtl: 3600 },
   *     },
   *   },
   * }
   */
  r2?: R2Config

  /**
   * Cloudflare Workers, bundled with `Bun.build` and uploaded through
   * Cloudflare's account API on `cloud deploy` (see `reconcileCloudflareWorkers`).
   *
   * Keyed by a logical name; `name` is the script name in Cloudflare. Like
   * `r2`, nothing here touches AWS, and the deploy needs `CLOUDFLARE_API_TOKEN`
   * and `CLOUDFLARE_ACCOUNT_ID` in the env.
   *
   * @example
   * workers: {
   *   tiles: {
   *     name: 'my-app-tiles',
   *     entry: 'workers/tiles.ts',
   *     bindings: {
   *       r2Buckets: { TILES: 'my-app-tiles' },
   *       vars: { CACHE_SECONDS: '86400' },
   *     },
   *     customDomains: ['tiles.example.com'],
   *   },
   * }
   */
  workers?: Record<string, WorkerConfig>
  security?: SecurityConfig
  monitoring?: MonitoringConfig

  /**
   * An AWS Budget for the project: a provider-side alert on actual and
   * forecast monthly spend, reconciled with the rest of the infrastructure
   * (changing the amount updates it in place; removing this removes it).
   *
   * Scoped to resources tagged `Project=<slug>` when that cost-allocation tag
   * is active in the account's Billing console; otherwise ts-cloud falls back
   * to an account-wide budget and warns. It complements the spend engine
   * (`docs/features/spend-management.md`) rather than replacing it: the
   * engine meters and can enforce caps on ts-cloud's own usage, while this
   * budget watches the AWS bill itself, including anything the engine does
   * not meter.
   */
  budget?: BudgetConfig

  /**
   * More AWS Budgets beside {@link budget}, by name: `ts-cloud-<slug>.<name>`.
   * Each is reconciled the same way (created, updated in place, deleted with
   * its declaration) and can be narrowed to regions, such as a low daily-ish
   * cap on the region a build machine runs in, so a machine left running is
   * caught within a day instead of at the end of the month.
   *
   * @example
   * budgets: {
   *   'build-region': { monthly: 40, regions: ['us-west-2'], thresholds: [{ percent: 100, forecast: true }], notify: { alarmTopic: true } },
   * }
   */
  budgets?: Record<string, BudgetConfig>

  /**
   * Least-privilege IAM identities for the project, by name: an IAM user
   * `<slug>-<name>` per entry, tagged for the project, whose only permissions
   * are the statements given here (one inline policy, replaced on every
   * apply). Used where the project does not own an instance role, such as an
   * app that is a tenant on a shared box, or the credentials a CI deploy
   * holds.
   *
   * Identities are created and their policies converged only by
   * `cloud account:apply --identities`, run with credentials that may manage
   * IAM; a deploy never touches them, so a deploy identity cannot widen its
   * own rights. A new access key is written only where `--credentials-out`
   * says, never logged.
   *
   * @example
   * identities: {
   *   box: { statements: [{ Effect: 'Allow', Action: ['s3:GetObject'], Resource: 'arn:aws:s3:::acme-artifacts/*' }] },
   * }
   */
  identities?: Record<string, IdentityConfig>
  api?: ApiConfig
  loadBalancer?: LoadBalancerConfig
  ssl?: SslConfig

  /**
   * Domain and path redirect configuration
   *
   * Domain redirects create S3 buckets that redirect all traffic to a target domain.
   * Path redirects create CloudFront Functions for URL-level rewrites.
   *
   * @example
   * // Simple domain redirects (redirect these domains to your primary domain)
   * redirects: {
   *   domains: ['www.stacksjs.com', 'stacks.dev'],
   *   target: 'stacksjs.com',
   * }
   *
   * @example
   * // Domain + path redirects
   * redirects: {
   *   domains: ['old-domain.com'],
   *   target: 'new-domain.com',
   *   paths: {
   *     '/old-blog': '/blog',
   *     '/legacy/api': '/api/v2',
   *   },
   * }
   */
  redirects?: RedirectsConfig
  streaming?: Record<
    string,
    {
      name?: string
      shardCount?: number
      retentionPeriod?: number
      encryption?: boolean | string
    }
  >
  machineLearning?: {
    sagemakerEndpoint?: string
    modelBucket?: string
    sagemaker?: {
      endpointName?: string
      instanceType?: string
      endpoints?: Array<{
        name?: string
        modelName?: string
        modelS3Path?: string
        instanceType?: string
        instanceCount?: number
        initialInstanceCount?: number
        autoScaling?: {
          minInstances?: number
          maxInstances?: number
          targetInvocationsPerInstance?: number
        }
      }>
      trainingJobs?: Array<{
        name?: string
        algorithmSpecification?: {
          trainingImage?: string
          trainingInputMode?: string
        }
        instanceType?: string
        instanceCount?: number
        volumeSizeInGB?: number
        maxRuntimeInSeconds?: number
      }>
    }
  }
  analytics?: {
    enabled?: boolean
    firehose?: Record<
      string,
      {
        name?: string
        destination?: string
        bufferSize?: number
        bufferInterval?: number
      }
    >
    athena?: {
      database?: string
      workgroup?: string
      outputLocation?: string
      outputBucket?: string
      tables?: Array<{
        name?: string
        location?: string
        format?: string
        partitionKeys?: string[]
      }>
    }
    glue?: {
      crawlers?: Array<{
        name?: string
        databaseName?: string
        s3Targets?: string[]
        schedule?: string
      }>
      jobs?: Array<{
        name?: string
        scriptLocation?: string
        role?: string
        maxCapacity?: number
        timeout?: number
      }>
    }
  }
  workflow?: {
    pipelines?: Array<{
      name?: string
      type?: 'stepFunctions' | string
      definition?: Record<string, unknown>
      schedule?: string
    }>
  }

  /**
   * Jump Box / Bastion Host configuration
   * Provides SSH access to private resources in your VPC
   *
   * Set to `true` for a default jump box, or provide a config object.
   *
   * @example
   * // Simple — default t3.micro jump box
   * jumpBox: true
   *
   * @example
   * // With EFS mount for file access
   * jumpBox: {
   *   enabled: true,
   *   size: 'micro',
   *   mountEfs: true,
   * }
   *
   * @example
   * // Restrict SSH to a specific IP
   * jumpBox: {
   *   enabled: true,
   *   allowedCidrs: ['203.0.113.0/32'],
   * }
   */
  jumpBox?: boolean | JumpBoxConfig

  /**
   * Email (SES) configuration
   * Configures Amazon SES for sending/receiving email
   *
   * @example
   * email: {
   *   domain: 'stacksjs.com',
   *   configurationSet: true,
   * }
   */
  email?: EmailInfraConfig

  /**
   * Search (OpenSearch) configuration
   * Configures an OpenSearch domain for full-text search
   *
   * @example
   * search: {
   *   instanceType: 't3.small.search',
   *   volumeSize: 10,
   * }
   */
  search?: SearchInfraConfig

  /**
   * AI (Bedrock) configuration
   * Configures IAM roles and policies for Amazon Bedrock model access
   *
   * @example
   * ai: {
   *   models: ['anthropic.claude-3-5-sonnet-20241022-v2:0'],
   *   allowStreaming: true,
   * }
   */
  ai?: AIInfraConfig
}

/**
 * Jump Box (Bastion Host) configuration
 */
export interface JumpBoxConfig {
  /**
   * Enable the jump box
   * @default true
   */
  enabled?: boolean

  /**
   * Instance size or direct instance type
   * @default 'micro'
   */
  size?: InstanceSize

  /**
   * SSH key pair name
   */
  keyName?: string

  /**
   * CIDR blocks allowed to SSH into the jump box
   * @default ['0.0.0.0/0']
   */
  allowedCidrs?: string[]

  /**
   * Mount an EFS file system on the jump box
   * Set to `true` to auto-detect from infrastructure.fileSystem, or provide an EFS ID
   */
  mountEfs?: boolean | string

  /**
   * EFS mount path
   * @default '/mnt/efs'
   */
  mountPath?: string

  /**
   * Install database CLI tools (psql, mysql, redis-cli)
   * @default false
   */
  databaseTools?: boolean
}

/**
 * Redirect configuration for domain and path-level redirects
 */
export interface RedirectsConfig {
  /**
   * Source domains to redirect (e.g. 'www.stacksjs.com', 'old-domain.com')
   * Each domain gets an S3 redirect bucket pointing to the target
   */
  domains?: string[]

  /**
   * Target domain all redirects point to
   * @example 'stacksjs.com'
   */
  target?: string

  /**
   * Protocol for the redirect target
   * @default 'https'
   */
  protocol?: 'http' | 'https'

  /**
   * Path-level redirects (CloudFront Function)
   * Keys are source paths, values are target paths
   * @example { '/old-page': '/new-page', '/blog/old-post': '/blog/new-post' }
   */
  paths?: Record<string, string>

  /**
   * Status code for path redirects
   * @default 301
   */
  statusCode?: 301 | 302 | 307 | 308
}

/**
 * Email (SES) infrastructure configuration
 */
export interface EmailInfraConfig {
  /** Domain to verify for sending email */
  domain?: string
  /** Create a SES configuration set for tracking */
  configurationSet?: boolean
  /** Hosted zone ID for DNS records (DKIM, SPF, DMARC) */
  hostedZoneId?: string
  /** DMARC reporting email */
  dmarcReportingEmail?: string
  /** Enable DKIM signing */
  enableDkim?: boolean
  /** DKIM key length */
  dkimKeyLength?: 'RSA_1024_BIT' | 'RSA_2048_BIT'
  /** Inbound email server configuration */
  server?: {
    enabled?: boolean
    /**
     * Run SES spam and virus scanning on inbound mail. On unless explicitly `false`.
     * SES records its verdicts on each message (`receipt.spamVerdict`, `receipt.virusVerdict`);
     * scanning does not drop infected mail by itself, the inbound pipeline acts on the verdict.
     */
    scan?: boolean
  }
}

/**
 * Search (OpenSearch) infrastructure configuration
 */
export interface SearchInfraConfig {
  /** OpenSearch engine version */
  engineVersion?: string
  /** Instance type for data nodes */
  instanceType?: string
  /** Number of data node instances */
  instanceCount?: number
  /** EBS volume size in GB */
  volumeSize?: number
  /** EBS volume type */
  volumeType?: 'gp2' | 'gp3' | 'io1'
  /** Enable dedicated master nodes */
  dedicatedMaster?: boolean
  /** Instance type for dedicated master nodes */
  dedicatedMasterType?: string
  /** Number of dedicated master nodes */
  dedicatedMasterCount?: number
  /** Enable multi-AZ deployment */
  multiAz?: boolean
  /** Encryption configuration */
  encryption?: {
    atRest?: boolean
    nodeToNode?: boolean
    kmsKeyId?: string
  }
  /** Fine-grained access control */
  advancedSecurity?: {
    enabled: boolean
    internalUserDatabase?: boolean
    masterUserName?: string
    masterUserPassword?: string
  }
  /** Auto-tune for performance optimization */
  autoTune?: boolean
  /** Deploy inside VPC */
  vpc?: boolean
}

/**
 * AI (Bedrock) infrastructure configuration
 */
export interface AIInfraConfig {
  /** Bedrock model IDs to allow access to (default: ['*'] for all models) */
  models?: string[]
  /** Allow streaming responses */
  allowStreaming?: boolean
  /** Allow async invocation */
  allowAsync?: boolean
  /** Service to grant access: 'ecs', 'ec2', 'lambda', or custom principal */
  service?: 'ecs' | 'ec2' | 'lambda' | string
}

/**
 * Conditions that determine if a resource should be deployed
 */
export interface ResourceConditions {
  /**
   * Only deploy in these environments
   * Example: ['production', 'staging']
   */
  environments?: EnvironmentType[]

  /**
   * Only deploy if these features are enabled
   * Example: ['enableDatabase', 'enableCache']
   */
  requiresFeatures?: string[]

  /**
   * Only deploy in these regions
   */
  regions?: string[]

  /**
   * Custom condition function
   */
  condition?: (config: CloudConfig, env: EnvironmentType) => boolean
}

/**
 * Where a {@link SiteConfig} is deployed.
 *
 * - `'bucket'` — the built `root` is uploaded to object storage (AWS S3 /
 *   Hetzner Object Storage) and served via a CDN (CloudFront on AWS). This is
 *   the classic static-site path.
 * - `'server'` — the site lives on the environment's compute server (EC2 /
 *   Hetzner VM). Proxying/TLS for these targets is handled by the operator's
 *   own tooling (e.g. rpx + tlsx), not ts-cloud. A `'server'` site resolves to
 *   one of two kinds depending on whether it declares a `start` command:
 *   - `start` present → a **dynamic app** run as a systemd service.
 *   - no `start` (but a static `root`) → a **static site built and shipped to
 *     the server** (to `/var/www/<site>`), optionally fronted by a CDN.
 *
 * @see resolveSiteDeployTarget for the default inference rules.
 */
export type SiteDeployTarget = 'bucket' | 'server'

/**
 * Per-site caching hint, applicable to either origin (bucket or server).
 *
 * `cdn` expresses the intent to place a CDN in front of the origin — on AWS
 * this reuses the existing CloudFront machinery; on Hetzner (no native CDN)
 * it's advisory only (put CloudFront / Cloudflare / bunny in front of the box
 * yourself). For a `server`-served static site, caching/TLS at the edge is
 * configured by the operator's own proxy (e.g. rpx + tlsx).
 */
export interface SiteCacheConfig {
  /** Emit cache-control headers / enable CDN caching for this site. */
  enabled?: boolean
  /** `max-age` (seconds) used in the emitted `Cache-Control` header. */
  maxAge?: number
  /** Front this origin with a CDN (CloudFront on AWS; advisory on Hetzner). */
  cdn?: boolean
}

/**
 * A redirect-only site target: the gateway answers the site's `domain` with an
 * HTTP redirect to `to`, appending the request path + query by default so deep
 * links survive.
 */
export interface SiteRedirectConfig {
  /** Target base URL, e.g. `https://verygoodadblock.org` (a path prefix is allowed). */
  to: string
  /** HTTP status. Default `301` (permanent). */
  status?: 301 | 302 | 307 | 308
  /** Append the request path + query to `to`. Default `true`. */
  preservePath?: boolean
}

/**
 * A shared path pointed at an explicit location instead of the site's own
 * `shared/` directory.
 *
 * Every site installs under its own base (`/var/www/<slug>-<site>`), so two
 * sites of one project that both list `database/app.sqlite` get two separate
 * databases — each surviving its own deploys, and drifting apart forever.
 * Naming one absolute `target` makes them the same file.
 */
export interface SharedPathSpec {
  /** Release-relative path that receives the symlink, e.g. `database/app.sqlite`. */
  path: string
  /**
   * Absolute path the symlink points at. Defaults to `<base>/shared/<path>`,
   * which is what a plain string entry means.
   */
  target?: string
  /**
   * May this site CREATE the target — placehold it, and seed it from this
   * site's own live release? Default `true`.
   *
   * Set `false` on every site but one when several share a target. Otherwise
   * whichever site happens to deploy first creates the file, and the site that
   * actually holds the data finds the target already there and never seeds it.
   */
  seed?: boolean
}

/** A shared path: a release-relative path, or {@link SharedPathSpec}. */
export type SharedPathEntry = string | SharedPathSpec

/**
 * The recurring liveness probe for a ported server-app site: a systemd timer
 * that asks the service for an HTTP response on `127.0.0.1:<port>` and
 * restarts it when it has stopped answering. Every field is optional.
 */
export interface SiteLivenessConfig {
  /** Path to request. @default the health check path, else '/' */
  path?: string
  /** Seconds between checks. @default 60 */
  intervalSeconds?: number
  /** Consecutive failed checks, after the startup grace, before a restart. @default 3 */
  failuresBeforeRestart?: number
  /**
   * Seconds one check waits for an HTTP response. A slow answer inside this
   * budget is an answer, and counts as alive. @default 10
   */
  timeoutSeconds?: number
  /**
   * Seconds after a unit (re)starts during which a failed check is not held
   * against it - the equivalent of a Kubernetes startupProbe. Must be longer
   * than the slowest honest boot: a server that binds its port and then warms
   * up for minutes is starting, not wedged. `0` disables the grace.
   * @default 600
   */
  startupGraceSeconds?: number
  /**
   * Ceiling on the back-off between consecutive liveness restarts. The second
   * restart in a row waits at least 5 minutes after the first, and each one
   * after that doubles, up to this. `0` disables the back-off.
   * @default 3600
   */
  maxBackoffSeconds?: number
}

export interface SiteConfig {
  /**
   * Directory to deploy.
   *  - For static sites: the built static files to upload to S3 (e.g., 'dist').
   *  - For SSR sites: the build output to tar+ship to EC2 (e.g., '.output').
   *
   * Optional: a redirect-only site (see {@link redirect}) ships nothing and so
   * needs no `root`.
   */
  root?: string
  /** Path prefix for deployment (usually '/') */
  path?: string
  /** Custom domain for the site (e.g., 'stage.easyotc.com') */
  domain?: string
  /**
   * Make this a **redirect-only site**: the reverse-proxy gateway answers this
   * site's `domain` with an HTTP redirect to the target instead of deploying any
   * app or static files. Use it to point an alternate/parked domain at its
   * canonical host (e.g. `very-good-adblock.org` → `https://verygoodadblock.org`),
   * just like a Forge "Redirect" site. Requires `domain`; `root`/`start` are not
   * needed and are ignored. A bare string is shorthand for a permanent (301),
   * path-preserving redirect.
   */
  redirect?: string | SiteRedirectConfig
  /**
   * Make this a **proxy-only site**: the gateway routes this site's `domain` to
   * an upstream that ts-cloud does **not** manage. Nothing is built, packaged,
   * shipped or supervised — no release directory, no systemd unit — but the
   * domain still joins the gateway's TLS set, so it gets `certsDirServerNames`,
   * `onDemandTls.allowedSuffixes` and the project's `rpx-cert-renew-<slug>`
   * units like any other site.
   *
   * This is for a service that is provisioned by something else and must stay
   * that way. The motivating case is a package registry whose systemd unit
   * carries `Requires=ts-cloud-zavd.service` (or `clamav-daemon.service` on
   * boxes not yet migrated to Guardian) and hard memory/task caps that
   * ts-cloud's generated unit template cannot express: before this existed the
   * only way to route it was `start` + `port`, which forces ts-cloud to own the
   * unit and would have silently dropped that hardening.
   *
   * Give it a `host:port` (or an array of them, load-balanced with
   * `proxy.loadBalancer`). `domain` is required; `root`, `start`, `port`,
   * `build` and `preStart` are not used and are ignored.
   *
   * ```ts
   * sites: {
   *   registry: { domain: 'registry.example.com', proxyTo: 'localhost:3001' },
   * }
   * ```
   *
   * A {@link redirect} on the same site wins — that answers the domain itself
   * rather than forwarding it.
   */
  proxyTo?: string | string[]
  /**
   * S3 bucket name. Default: `{slug}-{environment}-site` for `main`,
   * else `{slug}-{environment}-{siteKey}`.
   */
  bucket?: string
  /**
   * CloudFormation stack for this site's S3 + CloudFront infrastructure.
   * Default: `{slug}-{environment}-{siteKey}-site` (e.g. `pantry-production-main-site`).
   */
  stackName?: string
  /** SSL certificate ARN (auto-created if not provided) */
  certificateArn?: string
  /** Build command to run before deployment (e.g., 'bun run generate', 'npm run build') */
  build?: string
  /**
   * Path to a shell script to serve at the root URL.
   * Enables `curl -fsSL https://your-domain.com | bash` installs.
   * When set, the script is served as the default document with `text/plain`
   * content type and the URL rewrite function is disabled.
   */
  installScript?: string

  /**
   * Explicit deployment target for this site.
   *
   * When omitted, the target is **inferred** for backward compatibility:
   *  - if `start` is present → `'server'`;
   *  - otherwise → `'bucket'`.
   *
   * An explicit value always wins over the inference. Combined with `start`,
   * this resolves to one of three kinds (see {@link SiteDeployTarget}):
   *  - `'bucket'` → upload built `root` to object storage + CDN;
   *  - `'server'` + `start` → dynamic app as a systemd service;
   *  - `'server'` + no `start` (static `root`) → static site built and shipped
   *    **to the server** (`/var/www/<site>`), with optional CDN caching.
   *
   * Set `deploy: 'server'` (without `start`) to build/serve docs or a blog on an
   * existing compute box instead of a bucket. Set `deploy: 'bucket'` on a site
   * that also declares `start` to force the classic static path.
   */
  deploy?: SiteDeployTarget

  /**
   * Per-site caching hint, used for both bucket and server origins.
   * `cdn` expresses "front this origin with a CDN". For a server-served static
   * site, edge caching/TLS is configured by the operator's own proxy (rpx +
   * tlsx), not ts-cloud.
   */
  cache?: SiteCacheConfig

  /**
   * Whether this site serves a single-page application (client-side routing).
   * Mirrors {@link StorageItemConfig.spa} for the bucket path. For a
   * `server`-served static site, SPA fallback is configured in the operator's
   * own proxy.
   */
  spa?: boolean

  /**
   * URL rewrite style for a static site's extensionless URLs, mirroring
   * {@link StorageItemConfig.pathRewriteStyle}:
   *  - `'directory'` (default): `/guide/get-started` → `/guide/get-started/index.html`
   *  - `'flat'`: `/guide/get-started` → `/guide/get-started.html`
   */
  pathRewriteStyle?: 'directory' | 'flat'

  // ──────────────────────────────────────────────────────────────────────────
  // SSR app deploy — when `start` is set, this site deploys to the
  // environment's `infrastructure.compute` EC2 instance as a systemd service
  // instead of S3+CloudFront. Multiple SSR sites can share the same EC2 box.
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Command the systemd service runs (becomes ExecStart).
   * Presence of this field, in the absence of an explicit `deploy`, is the
   * discriminator: set => `server` (deploy to compute as a systemd service),
   * unset => `bucket` (deploy to object storage + CDN). See {@link deploy}.
   *
   * Example: 'bun run server.ts'
   */
  start?: string

  /**
   * Stacks scheduler and queue Bun executable, relative to the active release.
   * Example: pantry/bun.sh/v1.4.4/bin/bun. No global fallback when selected.
   * Omit to retain the host runtime. This does not change the main start command.
   */
  backgroundBun?: string

  /**
   * Port the SSR app listens on. Required when `start` is set.
   * Two SSR sites on the same EC2 instance must use different ports.
   */
  port?: number

  /**
   * Environment variables written to the per-site systemd EnvironmentFile
   * (`/var/www/<site>/.env`). Available as process.env.* inside the running app.
   */
  env?: Record<string, string>
  /** False ships only this site's explicit env; deployment/provider credentials stay on the deployer. */
  inheritEnv?: boolean

  /**
   * SSR only. Commands run on the server inside the app directory after the
   * release tarball is extracted and the `.env` is written, but before the
   * systemd service (re)starts. Use this to install runtime dependencies and/or
   * produce build artifacts on the machine itself — so the release tarball can
   * ship source only (no `node_modules`) and stays small.
   *
   * Example: ['bun install --frozen-lockfile', 'bun run build']
   */
  preStart?: string[]

  /**
   * systemd `MemoryHigh` for this site's app unit — the soft limit at which
   * the kernel starts reclaiming the service's own memory, throttling it
   * rather than letting pressure build box-wide.
   *
   * This is the same containment the rpx gateway has carried for a while, and
   * app units are where it was missing. On a shared box a single tenant that
   * leaks takes down every other tenant: memory fills, swap fills, and the
   * kernel's OOM killer starts picking arbitrary victims. Squeezing the
   * offender's own cgroup first keeps the blast radius on the service that
   * actually grew.
   *
   * Accepts systemd size values (`512M`, `2G`, …), or `'infinity'` to opt a
   * site out. Applies to the app unit only; queue workers have their own
   * `--memory` restart threshold. @default '2G'
   */
  memoryHigh?: string

  /**
   * systemd `MemoryMax` for this site's app unit — the hard limit. Crossing it
   * invokes the OOM killer INSIDE this service's cgroup, so the unit's
   * `Restart=always` brings it straight back rather than the kernel killing a
   * co-tenant.
   *
   * Unset by default, deliberately: a hard cap turns a slow leak into a
   * restart loop for an app that legitimately needs the memory, and the
   * default has to be safe for workloads nobody has measured. Set it once you
   * know a site's real ceiling. Should be higher than {@link memoryHigh}.
   */
  memoryMax?: string

  /**
   * systemd `MemorySwapMax` for this site's units. `MemoryHigh` and `MemoryMax`
   * bound RAM only: with swap unbounded a unit that reaches `MemoryHigh` pages
   * out instead of being held back, so neither ceiling ever binds and a leak
   * fills the shared host's swap until the global OOM killer picks a
   * co-tenant. A bounded allowance keeps the cgroup's own limits in charge.
   * `'infinity'` opts out; `'0'` forbids swap. @default '512M'
   */
  memorySwapMax?: string

  /**
   * systemd `CPUWeight` for this site's unit — its relative share of the CPU
   * when the box is contended. Default weight is 100; higher wins.
   *
   * Worth setting on a shared box, where not everything deserves an equal
   * slice: the gateway serving every tenant should outrank a nightly batch
   * job, and a monitoring dashboard should outrank neither. Without it a
   * background job that saturates the cores slows the serving path exactly as
   * much as it slows itself.
   *
   * Unset by default — a box running one workload has nothing to rank.
   */
  cpuWeight?: number

  /**
   * systemd `IOWeight` for this site's unit — the same relative share, for
   * disk bandwidth. Unset by default.
   */
  ioWeight?: number

  /**
   * systemd `TasksMax` for this site's unit — a ceiling on threads and
   * processes. Catches a runaway spawn loop before it exhausts the box's PID
   * space, which is a failure that takes down every tenant, not just the one
   * that caused it. Unset by default.
   */
  tasksMax?: number

  /**
   * systemd `TimeoutStopSec` for this site's unit — how long it may take to
   * shut down before SIGTERM is escalated to SIGKILL.
   *
   * Raise it for a worker that drains on SIGTERM. The default of 90s suits a
   * server that can stop at once, and kills a long job mid-write: an ingest
   * worker that finishes its current shard before exiting was SIGKILLed doing
   * exactly that. Leave unset for anything that stops immediately.
   */
  stopTimeout?: string

  /**
   * Recurring liveness probe for a ported server-app site. `Restart=always`
   * only covers a process that exits; this covers one that is alive and no
   * longer answering. A unit is never restarted inside its startup grace, and
   * consecutive restarts back off, so a slow boot cannot turn into a restart
   * loop.
   *
   * Set `false` to opt out, for a service that answers nothing on its port or
   * one where a restart is more dangerous than an outage.
   * @default enabled: `healthCheck.path` or '/', every 60s, 10s timeout,
   * restart after 3 consecutive failures once the unit is 10 minutes old
   */
  liveness?: false | SiteLivenessConfig

  /**
   * SSR only. tar `--exclude` patterns applied when packaging the release
   * tarball. Keep host-specific / heavy paths out of the artifact — most
   * importantly `node_modules` (host-built native binaries won't run on the
   * target OS; install fresh via `preStart` instead), plus `.git`, dev caches,
   * and the built frontend.
   *
   * Example: ['node_modules', '.git', 'dist']
   */
  exclude?: string[]

  // ──────────────────────────────────────────────────────────────────────────
  // Laravel / PHP sites (Forge-style). When `type` is a PHP framework, the site
  // is deployed to the environment's compute box via git clone into atomic
  // release directories, served by nginx + php-fpm (or rpx when
  // `compute.webServer === 'rpx'`). See drivers/shared/* for the generators.
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Application type. Drives the default deploy script and the nginx vhost
   * template:
   *  - `'laravel'` — `public/` web root, Laravel deploy script (composer,
   *    artisan caches, migrate, storage:link, queue:restart).
   *  - `'php'` — generic PHP app behind php-fpm (vanilla PHP, custom framework).
   *  - `'statamic'` / `'wordpress'` — PHP apps with framework-specific defaults.
   *  - `'static'` — plain static files served by nginx.
   *  - `'spa'` — single-page app with a `try_files … /index.html` fallback.
   *
   * When omitted the legacy inference applies (`start` ⇒ a systemd runtime app,
   * otherwise a bucket static site) — so existing bun/node sites are unaffected.
   */
  type?: 'laravel' | 'php' | 'statamic' | 'wordpress' | 'static' | 'spa'

  /**
   * PHP version for this site (e.g. `'8.3'`). Selects the php-fpm pool/socket
   * the nginx vhost points at. Must be one of `compute.php.versions`. Defaults
   * to `compute.php.default`.
   */
  phpVersion?: PhpVersion

  /**
   * Web root relative to the release directory. Defaults to `'public'` for
   * `laravel`/`statamic`/`wordpress`, and `''` (the release root) for `php`,
   * `static`, and `spa`.
   */
  webDirectory?: string

  /**
   * Git repository the server clones/pulls on deploy (Forge-style). When set,
   * the deploy clones `branch` into `releases/<sha>` rather than shipping a
   * tarball over SCP.
   */
  repository?: SiteRepositoryConfig

  /**
   * Override the deploy script run inside the new release directory. When
   * omitted, a sensible default for `type` is used (e.g. the Laravel script).
   * The special tokens `$CREATE_RELEASE`, `$ACTIVATE_RELEASE`, and
   * `$RESTART_QUEUES` expand to the zero-downtime release macros.
   */
  deployScript?: string[]

  /**
   * Paths symlinked from the site's `shared/` directory into every release so
   * they persist across deploys (e.g. `storage`, uploaded files, a SQLite db).
   * `.env` is always shared and need not be listed.
   *
   * A release is a fresh directory, so anything the app WRITES and must keep
   * has to be listed here or the next deploy silently starts it from empty.
   *
   * A SQLite database is the one exception, added for you: when the site's
   * resolved env says `DB_CONNECTION=sqlite` and `DB_DATABASE` names a path
   * inside the release, the deploy shares that file without being asked. An
   * env that says SQLite but not WHERE is warned about rather than guessed at.
   *
   * An entry may instead be a {@link SharedPathSpec} naming an absolute
   * `target`, which is how SEVERAL sites of one project point at ONE file —
   * an app and its API sharing a single SQLite database, say. Each site
   * installs under its own base, so a plain string can only ever give each of
   * them a database of its own.
   *
   * Honored by both PHP/Laravel sites and server-app sites (`start`).
   * @default ['storage', '.env'] for PHP sites; `['.env']` for server-app sites
   */
  sharedPaths?: SharedPathEntry[]

  /**
   * Number of releases to retain on the box, the live one included. The release
   * a rollback goes to is always kept.
   * @default 2
   */
  keepReleases?: number

  /**
   * Use zero-downtime atomic releases (Envoyer-style: clone → build → flip the
   * `current` symlink only after every step succeeds, with the previous release
   * kept for instant rollback). On by default for git-deployed PHP sites — set
   * `false` only to deploy in place.
   * @default true
   */
  zeroDowntime?: boolean

  /**
   * App framework for this site's background work (scheduler + queue workers),
   * selecting how they're invoked (driver-based). Stacks-first: defaults to
   * `'stacks'` (Bun — `buddy schedule:run` / `buddy queue:work`). Set
   * `'laravel'` for PHP/Artisan (`php artisan schedule:run` / `queue:work` /
   * Horizon).
   * @default 'stacks'
   */
  framework?: 'stacks' | 'laravel'

  /** Queue workers to run for this site (systemd-managed; invoked per {@link SiteConfig.framework}). */
  queues?: QueueWorkerConfig[]

  /**
   * Run the app scheduler for this site every minute (cron → `schedule:run`,
   * invoked per {@link SiteConfig.framework}). `true` enables it with defaults;
   * pass a {@link SchedulerConfig} to attach heartbeat monitoring.
   */
  scheduler?: boolean | SchedulerConfig

  /** Arbitrary long-running processes to keep alive (systemd-managed). */
  daemons?: DaemonConfig[]

  /** TLS configuration for this site's nginx vhost. */
  ssl?: SiteSslConfig

  /**
   * More hostnames this site answers on, routed to it exactly like `domain`.
   *
   * ```ts
   * main: { domain: 'example.com', aliases: ['*.example.com'], start: '…', port: 3000 }
   * ```
   *
   * Each alias gets a gateway route, an address record and a certificate.
   * A literal alias (`app.example.com`) joins the site's normal http-01
   * certificates. A wildcard (`*.example.com`) is one Let's Encrypt
   * wildcard certificate, which only the dns-01 challenge can issue, so the
   * zone must be served by Porkbun or Cloudflare. Say which with
   * `infrastructure.dns.provider`: a registrar's keys do nothing for a zone
   * whose nameservers have moved. The deploy takes `PORKBUN_API_KEY` /
   * `PORKBUN_SECRET_KEY`, or `CLOUDFLARE_API_TOKEN` (`Zone / DNS / Edit`, plus
   * `CLOUDFLARE_ZONE_ID` if it cannot look the zone up), from its own
   * environment (the keys it already reconciles DNS with) and writes them to a root-only file on the box,
   * `/etc/ts-cloud/dns-credentials/<slug>.env`, which the renewal unit
   * reads. They do not belong in the site's `env`: the running app has no
   * use for keys that can rewrite its DNS zone. A box last deployed by an
   * older client has no such file, and there the unit still reads the two
   * Porkbun keys (and only those) from the site's shared `.env`. Wildcards are never
   * issued on demand.
   *
   * Under nginx they are extra `server_name`s on the same vhost.
   *
   * What the app does with the extra hosts is the app's: in Stacks,
   * `config/server.ts#domains` routes `{username}.example.com` to a page.
   */
  aliases?: string[]

  /** `from` path/host → `to` URL redirects emitted into the nginx vhost. */
  redirects?: Record<string, string>

  /**
   * Give PHP a dedicated php-fpm pool. Runtime server apps use a project-scoped
   * unprivileged Unix identity for the app, scheduler, queue workers and daemons.
   */
  isolation?: boolean

  /** Per-site nginx access control (IP allow/deny — Forge "Security Rules"). */
  security?: SiteSecurityConfig

  /** Post-deploy health check (Forge-style) pinged after `current` is flipped. */
  healthCheck?: { path?: string }

  /**
   * Per-site notification channels, overriding the project-wide
   * {@link CloudConfig.notifications} for this site's events.
   */
  notifications?: NotificationsConfig

  /**
   * HTTP Basic auth (htpasswd) protecting the whole site at the nginx layer.
   * Typically driven from an env value, e.g. `{ username: 'admin', password:
   * process.env.UI_PASSWORD }`. The htpasswd file is generated on the box.
   */
  auth?: SiteAuthConfig

  /**
   * Package-registry credentials written into the release before
   * `composer install` / `npm install` so private packages resolve (Forge's
   * Composer/npm credentials feature).
   */
  credentials?: SiteCredentialsConfig

  /**
   * Custom nginx for this site's vhost (Forge's "Edit Nginx Configuration").
   * Directives are injected into the generated `server { … }` block, so the
   * managed root/locations/SSL still apply.
   */
  nginx?: SiteNginxConfig
}

/** Per-site nginx customization injected into the generated server block. */
export interface SiteNginxConfig {
  /**
   * Name of a reusable template defined in
   * {@link ComputeConfig.nginxTemplates}. Its directive lines are injected into
   * this site's server block.
   */
  template?: string
  /**
   * Raw nginx directive lines added to this site's server block (after the
   * managed directives), e.g. `['gzip on;', 'location /metrics { deny all; }']`.
   * Applied on top of {@link template} when both are set.
   */
  serverSnippet?: string[]
  /** `client_max_body_size` for this vhost (e.g. `'256M'`) for large uploads. */
  clientMaxBodySize?: string
}

/** Private package-registry credentials for a site's build. */
export interface SiteCredentialsConfig {
  /**
   * Composer `auth.json` contents — an object (serialized to JSON) or a
   * ready-made JSON string. Written to the release root before `composer
   * install` (e.g. `{ 'github-oauth': { 'github.com': '<token>' } }`).
   */
  composerAuth?: Record<string, unknown> | string
  /** `.npmrc` contents written to the release root before `npm install`. */
  npmrc?: string
}

/** HTTP Basic auth for a site's nginx vhost. See {@link SiteConfig.auth}. */
export interface SiteAuthConfig {
  /** Enable basic auth. @default true when this object is present */
  enabled?: boolean
  /** Username. @default 'admin' */
  username?: string
  /** Plaintext password (hashed on the box). Usually `process.env.X`. */
  password?: string
  /** Realm shown in the browser auth prompt. @default 'Restricted' */
  realm?: string
}

/**
 * Git source for a Forge-style git-clone deploy. See {@link SiteConfig.repository}.
 */
export interface SiteRepositoryConfig {
  /** Clone URL (https or git@). */
  url: string
  /** Branch to deploy. @default 'main' */
  branch?: string
  /** Hosting provider — drives push-to-deploy hook wiring. @default 'github' */
  provider?: 'github' | 'gitlab' | 'bitbucket' | 'custom'
  /**
   * Deploy strategy:
   *  - `'push'` (default) — deploy the tip of `branch` (push-to-deploy).
   *  - `'tag'` — deploy a git version tag: a specific {@link tag}, or the latest
   *    tag matching {@link tagPattern} (e.g. release `v*` tags). Useful for
   *    promoting tagged releases rather than every push.
   */
  strategy?: 'push' | 'tag'
  /** Exact tag to deploy when `strategy: 'tag'`. Overrides {@link tagPattern}. */
  tag?: string
  /**
   * Glob matching the tags to consider when `strategy: 'tag'` and no explicit
   * {@link tag} is set; the highest version (`-sort=-v:refname`) is deployed.
   * @default 'v*'
   */
  tagPattern?: string
}

/**
 * TLS for a PHP/static site's nginx vhost. See {@link SiteConfig.ssl}.
 */
export interface SiteSslConfig {
  /**
   * Certificate source:
   *  - `'letsencrypt'` — issue + auto-renew via certbot (default for sites with
   *    a `domain`).
   *  - `'custom'` — install operator-provided `certPath`/`keyPath`.
   *  - `'none'` — serve plain HTTP only.
   */
  provider?: 'letsencrypt' | 'custom' | 'none'
  /** Contact email for Let's Encrypt registration/expiry notices. */
  email?: string
  /** Path to the certificate (PEM) when `provider: 'custom'`. */
  certPath?: string
  /** Path to the private key (PEM) when `provider: 'custom'`. */
  keyPath?: string
  /**
   * Issue a **wildcard** certificate (`*.<domain>` + `<domain>`). Requires
   * DNS-01 validation, so {@link dns} must be set. The nginx plugin can't do
   * wildcards (that needs HTTP-01 per host).
   */
  wildcard?: boolean
  /**
   * Use DNS-01 validation via a certbot DNS plugin instead of the nginx
   * (HTTP-01) challenge. Needed for wildcard certs and for issuing before the
   * domain resolves to the box. The plugin + credentials are wired on the box.
   */
  dns?: SslDnsConfig
  /**
   * Emit an HSTS (`Strict-Transport-Security`) header so browsers force HTTPS.
   * `true` uses a 1-year max-age with `includeSubDomains`; an object customizes
   * it. Only meaningful when the site serves TLS.
   */
  hsts?: boolean | { maxAge?: number; includeSubDomains?: boolean; preload?: boolean }
  /**
   * `ssl_protocols` for the vhost (e.g. `['TLSv1.2', 'TLSv1.3']`). Applied to
   * the `custom`-cert :443 block; for Let's Encrypt the protocols are managed by
   * certbot's options file.
   */
  tlsProtocols?: string[]
}

/**
 * Per-site access control at the nginx layer (Forge's "Security Rules"). IPs/
 * CIDRs in {@link allow} are permitted and everything else denied; {@link deny}
 * blocks specific IPs/CIDRs. `allow` takes precedence (allow-list mode).
 */
export interface SiteSecurityConfig {
  /** Allow only these IPs/CIDRs (everything else gets 403). */
  allow?: string[]
  /** Block these IPs/CIDRs. */
  deny?: string[]
}

/** certbot DNS-01 plugin configuration for DNS-validated / wildcard certs. */
export interface SslDnsConfig {
  /** DNS provider whose certbot plugin handles the `_acme-challenge` records. */
  provider: 'cloudflare' | 'route53' | 'digitalocean' | 'google'
  /**
   * Provider credentials written to a root-only INI certbot reads
   * (`--dns-<provider>-credentials`). For route53, AWS env/instance-role creds
   * are used instead, so this may be omitted. Keys are provider-specific, e.g.
   * `{ dns_cloudflare_api_token: '…' }`.
   */
  credentials?: Record<string, string>
  /** Seconds to wait for DNS propagation before certbot asks the CA to verify. */
  propagationSeconds?: number
}

/**
 * Laravel scheduler options for a site (Forge's scheduler + heartbeat
 * monitoring). The scheduler runs `php artisan schedule:run` every minute.
 */
export interface SchedulerConfig {
  /**
   * Heartbeat monitor URL pinged after each successful `schedule:run`
   * (healthchecks.io, Oh Dear, Better Uptime, …). If the scheduler stops, the
   * monitor stops receiving pings and alerts you.
   */
  heartbeatUrl?: string
  /**
   * HTTP method for the heartbeat ping. @default 'GET'
   */
  heartbeatMethod?: 'GET' | 'POST' | 'HEAD'
  /**
   * systemd `MemoryHigh` for the scheduler unit (Stacks, where the scheduler
   * is an always-on daemon). @default '2G'
   *
   * Declaring it also clears a hand-set `systemctl set-property MemoryHigh`
   * on the unit, which would otherwise outrank the unit file forever: that is
   * how a scheduler ended up pinned at 3G/4G for a nightly job that had long
   * since stopped needing it, with nothing in the repo saying so.
   */
  memoryHigh?: string
  /**
   * systemd `MemoryMax` for the scheduler unit. Unset by default. Should be
   * higher than {@link memoryHigh}; declaring it clears a hand-set override.
   */
  memoryMax?: string
  /** systemd `MemorySwapMax` for the scheduler unit. See {@link SiteConfig.memorySwapMax}. @default '512M' */
  memorySwapMax?: string
}

/**
 * A Laravel queue worker (or Horizon supervisor) run as a systemd service.
 * Mirrors Forge's queue configuration. See {@link SiteConfig.queues}.
 */
export interface QueueWorkerConfig {
  /**
   * Use `php artisan horizon` instead of `queue:work`. When true, connection /
   * queue / worker tuning is taken from the app's `config/horizon.php`.
   * @default false
   */
  horizon?: boolean
  /** Queue connection (`php artisan queue:work <connection>`). @default 'default' */
  connection?: string
  /** Comma-separated queues to consume, highest priority first. @default 'default' */
  queue?: string
  /** Number of worker processes to run in parallel. @default 1 */
  processes?: number
  /** `--timeout`: seconds a child job may run before being killed. @default 60 */
  timeout?: number
  /** `--sleep`: seconds to wait when no job is available. @default 3 */
  sleep?: number
  /** `--tries`: attempts before a job is marked failed. @default 3 */
  tries?: number
  /** `--max-jobs`: restart the worker after N jobs (0 = unlimited). */
  maxJobs?: number
  /** `--max-time`: restart the worker after N seconds (0 = unlimited). */
  maxTime?: number
  /**
   * `--memory`: restart the worker, between jobs, once it uses more than N MB.
   * It bounds nothing while a job runs: that is {@link memoryHigh} and
   * {@link memoryMax}, which should be higher.
   *
   * Laravel defaults to 128. A Stacks worker has no default, and needs
   * Stacks 0.75.891 or later; earlier versions ignore it.
   */
  memory?: number
  /** Seconds to wait for in-flight jobs to finish on stop/restart. @default 90 */
  stopWaitSecs?: number
  /**
   * systemd `MemoryHigh` for each of this worker's processes. @default '2G'
   *
   * The default is set for a worker nobody has measured. A worker that sits
   * at 200M declaring 2G is most of what makes a shared box read as several
   * times committed, so declare what it needs once you know. Declaring it
   * also clears a hand-set `systemctl set-property MemoryHigh` on the unit.
   */
  memoryHigh?: string
  /**
   * systemd `MemoryMax` for each process: the hard limit. Unset by default.
   * Should be higher than {@link memoryHigh}; declaring it clears a hand-set
   * override.
   */
  memoryMax?: string
  /** systemd `MemorySwapMax` for each process. See {@link SiteConfig.memorySwapMax}. @default '512M' */
  memorySwapMax?: string
}

/**
 * A generic long-running process kept alive by systemd. Mirrors Forge daemons.
 * See {@link SiteConfig.daemons}.
 */
export interface DaemonConfig {
  /** Command to run (systemd `ExecStart`), with this site's resolved environment loaded first. */
  command: string
  /** Working directory. Defaults to the site's `current` release directory. */
  directory?: string
  /** User to run as. Defaults to the deploy user. */
  user?: string
  /** Number of identical processes to run. @default 1 */
  processes?: number
  /** Restart policy. @default 'always' */
  restart?: 'always' | 'on-failure' | 'no'
  /** Optional explicit unit name; defaults to a slug of the command. */
  name?: string
  /** systemd `MemoryHigh` for each process. See {@link QueueWorkerConfig.memoryHigh}. @default '2G' */
  memoryHigh?: string
  /** systemd `MemoryMax` for each process. Unset by default. */
  memoryMax?: string
  /** systemd `MemorySwapMax` for each process. @default '512M' */
  memorySwapMax?: string
}

/** A lifecycle event that can trigger a notification. */
export type NotifyEvent = 'deploy' | 'deploy-failed' | 'ssl' | 'health' | 'backup' | 'job' | 'job-failed'

/** A literal URL, or a value read on the server without evaluating its env file. */
export type NotificationEndpoint = string | { envFile: string, variable: string }

/**
 * Notification channels (Forge-style). Configure any subset; each configured
 * channel receives the events listed in {@link events} (all events by default).
 */
export interface NotificationsConfig {
  /** Slack incoming-webhook URL. */
  slack?: { webhookUrl: NotificationEndpoint }
  /** Discord webhook URL. */
  discord?: { webhookUrl: NotificationEndpoint }
  /** Telegram bot token + chat id. */
  telegram?: { botToken: string; chatId: string }
  /** Email recipients (sent via ts-cloud's email/SES client). */
  email?: { to: string | string[]; from?: string }
  /** Generic webhook — receives `{ event, message }` as JSON. */
  webhook?: { url: string; method?: 'POST' | 'GET' }
  /**
   * Which events to notify on. @default all events
   */
  events?: NotifyEvent[]
}

export interface VpcConfig {
  cidr?: string
  zones?: number
  availabilityZones?: number // Alias for zones
  natGateway?: boolean
  natGateways?: number | boolean
}

export interface StorageConfig {
  buckets?: BucketConfig[]
}

export interface BucketConfig {
  name: string
  public?: boolean
  versioning?: boolean
  website?: boolean
  encryption?: boolean
}

export interface DatabaseConfig {
  type?: 'rds' | 'dynamodb'
  // SingleStore is external. Vitess may be external or an on-box cluster
  // provisioned through `compute.managedServices.vitess`; applications always
  // reach it through vtgate on port 15306. Its `name` is a keyspace rather
  // than a MySQL database.
  engine?: 'postgres' | 'mysql' | 'mariadb' | 'singlestore' | 'vitess'
  instanceType?: string

  // ──────────────────────────────────────────────────────────────────────────
  // On-box / app database wiring (Forge single-server model). When the box
  // installs a database engine (`compute.services`), these create the app's
  // database + user at provision time. `host`/`port` point a PHP app at a
  // managed database instead.
  // ──────────────────────────────────────────────────────────────────────────

  /** Database/schema name to create (e.g. `forge`). */
  name?: string
  /** Application database user to create. */
  username?: string
  /** Password for {@link username}. */
  password?: string
  /** Owned local PostgreSQL: require SCRAM passwords on loopback TCP, including replication. */
  requireLocalPasswordAuth?: boolean
  /**
   * Local PostgreSQL: let {@link username} create databases (`CREATEDB`), which
   * a restore test needs for the scratch copy it restores into and drops
   * (Stacks `db:restore-test`). Also applied to a tenant on a shared box,
   * where the role is otherwise created without it. Setting it `false` takes
   * the right away again; leaving it unset changes nothing.
   */
  createDatabases?: boolean
  /** Hostname for a managed/external database (default `127.0.0.1` on-box). */
  host?: string
  /** Port (defaults: mysql/mariadb/singlestore 3306, vitess 15306, postgres 5432). */
  port?: number
  /**
   * Require TLS to the database. Defaults on for managed SingleStore (Helios),
   * off for on-box engines. Set explicitly to override.
   */
  ssl?: boolean
  /**
   * Additional database users to create beyond the app {@link username}
   * (the Forge Database Users feature). Each can be granted full or read-only
   * access to one or more databases. Created at provision time on the on-box
   * engine.
   */
  users?: DatabaseUserConfig[]

  /** Control-plane settings, only meaningful when `engine` is `vitess`. */
  vitess?: VitessControlPlaneConfig
}

/**
 * How to reach a Vitess cluster's control plane.
 *
 * The application talks to vtgate over the MySQL protocol, which is enough
 * for queries and for most observability (`SHOW VITESS_SHARDS`,
 * `SHOW VITESS_MIGRATIONS`). It is NOT enough to create a keyspace or apply
 * a VSchema: those are vtctld gRPC operations, so managing them needs the
 * separate address below plus the `vtctldclient` binary on the box.
 *
 * Leaving this unset keeps everything read-only. The dashboard still shows
 * topology and migrations through vtgate; it just cannot change anything,
 * which is the right default for a cluster ts-cloud did not build.
 */
export interface VitessControlPlaneConfig {
  /**
   * vtctld's gRPC address, e.g. `vtctld.internal:15999`.
   *
   * Distinct from the vtgate address in {@link DatabaseConfig.host}: vtgate
   * routes queries, vtctld administers the cluster. Pointing this at vtgate
   * fails with a protocol error rather than doing anything useful.
   */
  vtctldAddr?: string
  /**
   * Default cell (failure domain) for operations that need one, e.g.
   * `zone1`. Vitess clusters always have at least one.
   */
  cell?: string
  /**
   * `vtctldclient` release to install, e.g. `21.0.0`.
   *
   * Pinned rather than tracking latest: vtctldclient talks gRPC to vtctld
   * and Vitess only supports a bounded version skew between them, so an
   * unpinned client can start failing the day the cluster is upgraded.
   */
  clientVersion?: string
  /**
   * DDL strategy for schema changes applied through the dashboard.
   *
   * `vitess` (the default) runs Vitess's own online DDL, which applies
   * shard by shard without locking the keyspace and is revertible.
   * `direct` runs the DDL synchronously and WILL lock; it exists for
   * unsharded keyspaces where that is acceptable and faster.
   */
  ddlStrategy?: 'vitess' | 'direct'
}

/**
 * An extra database user provisioned on the on-box engine (per-user grants).
 * Beyond the application user, you can create reporting/read-only accounts or
 * service-specific logins with their own access scope.
 */
export interface DatabaseUserConfig {
  /** User name to create. */
  username: string
  /** Password for the user. */
  password: string
  /**
   * Databases this user may access. Defaults to the app database
   * ({@link DatabaseConfig.name}) when omitted.
   */
  databases?: string[]
  /**
   * Access level granted on {@link databases}. `all` (default) is full
   * read/write; `readonly` grants SELECT only (plus connect on Postgres).
   */
  access?: 'all' | 'readonly'
}

export interface CacheConfig {
  type?: 'redis' | 'memcached'
  nodeType?: string
  /**
   * Redis-specific configuration
   */
  redis?: {
    nodeType?: string
    numCacheNodes?: number
    engine?: string
    engineVersion?: string
    port?: number
    parameterGroup?: Record<string, string>
    snapshotRetentionLimit?: number
    snapshotWindow?: string
    automaticFailoverEnabled?: boolean
  }
  /**
   * ElastiCache configuration
   */
  elasticache?: {
    nodeType?: string
    numCacheNodes?: number
    engine?: string
    engineVersion?: string
  }
}

export interface CdnConfig {
  enabled?: boolean
  customDomain?: string
  certificateArn?: string
}

/**
 * POSIX identity a user is mapped to on an EFS-backed server.
 * Files the user writes are owned by this uid/gid.
 */
export interface SftpPosixProfile {
  uid: number
  gid: number
  secondaryGids?: number[]
}

/** Files live in an S3 bucket. */
export interface SftpS3Storage {
  type: 's3'
  /** Physical bucket name of an existing bucket. */
  bucket?: string
  /**
   * Key from `infrastructure.storage`. ts-cloud points the server at the
   * bucket it generates for that entry, so the bucket is created with the stack.
   */
  storageBucket?: string
}

/**
 * Files live on an EFS file system attached to the server, so users get a real
 * POSIX filesystem (directories, renames, symlinks) instead of object storage.
 */
export interface SftpEfsStorage {
  type: 'efs'
  /**
   * Directory served on box providers (Hetzner, local), where storage on the
   * server is a directory rather than an EFS file system.
   * Defaults to `/var/sftp/<slug>`.
   */
  path?: string
  /** File system ID (`fs-…`) of an existing EFS file system. */
  fileSystemId?: string
  /**
   * Key from `infrastructure.fileSystem`. ts-cloud points the server at the
   * file system it generates for that entry, so storage is created with the stack.
   */
  fileSystem?: string
  /** Default POSIX identity for users that do not set their own. */
  posixProfile?: SftpPosixProfile
}

export type SftpStorageConfig = SftpS3Storage | SftpEfsStorage

export interface SftpUserConfig {
  sshPublicKeys: string[]
  homeDirectory?: string
  roleArn?: string
  /** POSIX identity for this user. Required on EFS-backed servers. */
  posixProfile?: SftpPosixProfile
}

export interface SftpConfig {
  /**
   * Where uploaded files are stored: an EFS file system on the server
   * (`{ type: 'efs' }`) or an S3 bucket (`{ type: 's3' }`).
   */
  storage?: SftpStorageConfig
  /** Shorthand for `storage: { type: 's3', bucket }`. */
  bucket?: string
  users: Record<string, SftpUserConfig>
  endpointType?: 'PUBLIC' | 'VPC'
  endpointDetails?: {
    vpcId: string
    subnetIds: string[]
    securityGroupIds?: string[]
    addressAllocationIds?: string[]
  }
  securityPolicyName?: string
  logging?: boolean
  /**
   * Port the server listens on. Box providers only — AWS Transfer Family is
   * always reached on port 22. Defaults to 2222, since sshd owns 22 on a box.
   */
  port?: number
  /** Reject every write. Box providers only. */
  readOnly?: boolean
  /** ts-sftp version installed on the box. Defaults to the latest release. */
  version?: string
  /** System account the box server runs as. Defaults to `ts-sftp`. */
  serviceUser?: string
}

/**
 * Zone settings reconciled on every deploy, where the provider has them.
 *
 * Cloudflare's defaults are not the right ones for an origin ts-cloud built.
 * A new zone lands on `ssl: 'full'`, which encrypts to the origin but does not
 * VALIDATE it — so anything that can get between the edge and the box can
 * present its own certificate and be believed. The origin here terminates a
 * real Let's Encrypt certificate, so `'strict'` costs nothing and closes that.
 *
 * Declared rather than defaulted. Turning `strict` on implicitly would be the
 * right call for a ts-cloud origin and the wrong one for a zone pointed at
 * something else — a self-signed appliance, a third-party host — where it
 * takes the site down on the next deploy. Saying it in config is cheap; having
 * a deploy silently change how TLS is verified is not.
 *
 * Only settings named here are touched. Anything else in the zone is left
 * alone, including things somebody set by hand.
 */
export interface DnsZoneConfig {
  /**
   * TLS between the edge and the origin.
   *
   *  - `strict` — encrypt AND validate the origin certificate. Correct for any
   *    origin with a real certificate, which is every ts-cloud server deploy.
   *  - `full` — encrypt without validating. Cloudflare's default for a new zone.
   *  - `flexible` — plaintext to the origin. With an origin that redirects to
   *    HTTPS this produces an infinite redirect loop, which is the single most
   *    common way a Cloudflare migration appears to break the site.
   *  - `off` — no TLS at the edge at all.
   */
  ssl?: 'off' | 'flexible' | 'full' | 'strict'
  /** Redirect http:// to https:// at the edge. */
  alwaysUseHttps?: boolean
  /**
   * Send the visitor's city, region and coordinates to the origin.
   *
   * A Cloudflare zone sends `CF-IPCountry` and nothing else by default, so an
   * origin that reads `cf-ipcity` or `cf-iplatitude` — anything doing
   * "near you" — receives no value and silently falls back, with a request
   * that otherwise looks completely normal. Cloudflare models this as a
   * managed header transform rather than a zone setting, which is why it is
   * not reachable through the settings API and is easy to miss entirely.
   *
   * Off unless declared: these headers carry a visitor's approximate location
   * to the application, and that is a decision a project should make out loud.
   */
  visitorLocationHeaders?: boolean
  /**
   * Oldest TLS version the edge will negotiate. `1.2` is the usual floor;
   * some plans reject anything above `1.0`, and a rejected setting is
   * reported rather than failing the deploy.
   */
  minTlsVersion?: '1.0' | '1.1' | '1.2' | '1.3'
  /**
   * Tiered cache: a data center that misses asks an upper-tier data center
   * before the origin, so the origin answers once per region rather than once
   * per city. `smart` lets Cloudflare choose the upper tier by latency to the
   * origin; `generic` uses a fixed set; `off` turns it off. Free on every plan.
   * It applies to everything Cloudflare caches through the CDN, including a
   * Worker's `fetch()` subrequests, but not to a Worker's Cache API, which is
   * local to one data center.
   */
  tieredCache?: 'smart' | 'generic' | 'off'
  /**
   * Servers of your own whose requests skip Cloudflare's bot and security
   * checks: CI runners, workers and other machines that call this zone. Bot
   * Fight Mode challenges them like any other script, and on the free plan it
   * cannot be skipped by a path rule, only by address.
   *
   * Each entry is an IPv4 or IPv6 address, or a range Cloudflare accepts
   * (IPv4 /16 or /24, IPv6 /32, /48 or /64). List only fixed addresses you
   * control: everything sent from them is trusted.
   *
   * The list is kept true on every deploy. An address dropped from it loses its
   * rule, `[]` removes them all, and leaving it out changes nothing. Rules made
   * by hand in the dashboard are never changed or removed.
   */
  allowedServers?: Array<string | { address: string, note?: string }>
}

/**
 * The registrar half of {@link DnsConfig}.
 */
export interface DnsRegistrarConfig {
  /** Who the domain is registered with. Must be able to set nameservers. */
  provider: 'porkbun' | 'godaddy'
  /**
   * Hostnames to serve through the DNS provider's edge proxy, where it has one
   * (Cloudflare's "orange cloud").
   *
   * Opt-in per host, never "every address record". Proxying a mail host is the
   * classic way to break a domain quietly: Cloudflare does not proxy SMTP, and
   * the proxy replaces the origin address that the domain's own SPF record
   * authorises — so delivery degrades hours later with nothing visibly wrong.
   * Listing only the web hosts is what keeps that from being the default.
   */
  proxied?: string[]
  /**
   * Report what the delegation would do and change nothing.
   *
   * Worth leaving on for a deploy or two before the real move: the report
   * names every record that would be copied, so a missing DKIM key is
   * something you read rather than something you discover.
   */
  dryRun?: boolean
  /**
   * Skip the delegation entirely.
   *
   * For a zone that is deliberately delegated somewhere ts-cloud does not
   * manage, where the check would otherwise try to correct it on every deploy.
   */
  delegate?: boolean
}

export interface DnsConfig {
  domain?: string
  hostedZoneId?: string
  /**
   * External DNS provider configuration
   * When set, DNS records will be managed via the external provider API
   * instead of Route53
   */
  provider?: 'route53' | 'cloudflare' | 'porkbun' | 'godaddy'
  /**
   * Where the domain is REGISTERED, when that is not where its DNS is served.
   *
   * A domain has two homes people conflate: the registrar it was bought from,
   * and the provider whose nameservers answer for it. Setting this says "the
   * zone belongs on `provider`, and `registrar` is what has to be pointed at
   * it" — and lets a deploy perform that move instead of an operator doing it
   * by hand at two dashboards and hoping the record sets match.
   *
   * `provider` may be `cloudflare` or `route53`: the two that host a zone for
   * a domain registered elsewhere. On Route 53 the hosted zone is created, or
   * the public one of that exact name reused, and `registrar.proxied` means
   * nothing, as there is no edge.
   *
   * On deploy, when the registrar's nameservers do not already point at
   * `provider`, ts-cloud creates the zone, copies the registrar's records
   * across, verifies record for record that they arrived, and only then
   * updates the nameservers. A verification failure leaves the delegation
   * alone: pointing a live domain at a half-populated zone is the one outcome
   * an operator cannot quickly undo, because the old zone keeps answering only
   * until caches expire.
   *
   * Once delegated it is a no-op. The zone's new host is authoritative from
   * that point, so the registrar's copy of the records is stale and
   * re-importing it would resurrect anything deleted since.
   *
   * @example
   * dns: {
   *   provider: 'cloudflare',   // serves the zone
   *   domain: 'example.com',
   *   registrar: {
   *     provider: 'porkbun',    // owns the delegation
   *     proxied: ['example.com', 'www.example.com'],
   *   },
   * }
   */
  registrar?: DnsRegistrarConfig
  /**
   * Zone settings to reconcile on every deploy — see {@link DnsZoneConfig}.
   *
   * Chiefly `ssl: 'strict'`, which a Cloudflare zone does not get by default
   * and which is the correct setting for an origin holding a real certificate.
   */
  zone?: DnsZoneConfig
  /**
   * Clear the DNS provider's edge cache at the end of a deploy.
   *
   * For hosts proxied by hand in the Cloudflare dashboard, where nothing else
   * in this config says there is an edge to clear. A cache rule there can keep
   * HTML whatever the origin's `Cache-Control` says, and visitors then get the
   * previous release until it expires. `false` never purges. Left out, the
   * deploy decides from `registrar.proxied` and `zone`.
   *
   * Cloudflare only, and read by Stacks' `buddy deploy`; `cloud deploy` purges
   * through {@link CloudflareCdnConfig.purgeOnDeploy}. The token needs
   * `Zone > Cache Purge > Purge`.
   */
  purgeOnDeploy?: boolean
  /**
   * Records to publish on every deploy, alongside the address records ts-cloud
   * derives from `sites`.
   *
   * This is for the half of a zone a deploy cannot infer — mail (MX, SPF,
   * DMARC, autodiscover), domain-verification TXT records, third-party CNAMEs.
   * Those are exactly the records that go missing in a nameserver migration and
   * are not noticed until someone reports that mail stopped, because nothing in
   * a normal deploy touches or checks them. Declaring them here makes the zone
   * reproducible from the repo instead of from someone's memory of a dashboard.
   *
   * Reconciliation is **upsert-only**: ts-cloud never deletes a record it was
   * not asked to manage, because a zone routinely holds records owned by other
   * tools and people. The one exception is a policy TXT record (SPF, DMARC),
   * where a *second* record is not additive but a hard failure — see
   * {@link DnsRecordConfig}.
   */
  records?: DnsRecordConfig[]
}

/**
 * One record published by {@link DnsConfig.records}.
 *
 * How a record is matched against what already exists depends on its type,
 * because "the same record" means different things:
 *
 *  - **A, AAAA, CNAME** — one value per name in practice, so an existing record
 *    with this name and type is UPDATED.
 *  - **MX, SRV, CAA, NS** — legitimately multi-valued, so a record is matched on
 *    its content and only created when that exact value is absent. Undeclared
 *    values at the same name are reported, never removed: a stray MX means split
 *    mail delivery, which the operator must see, but deleting someone else's
 *    record on a shared zone is worse.
 *  - **TXT** — multi-valued in general (verification tokens sit beside each
 *    other), EXCEPT for policy records. Two `v=spf1` records are not two
 *    policies; they are a permerror, and receivers treat the domain as having no
 *    usable SPF at all. Two `v=DMARC1` records are likewise ignored wholesale.
 *    So a TXT whose value opens with a policy tag REPLACES the existing record
 *    carrying that same tag, and any other TXT at that name is left untouched.
 */
export interface DnsRecordConfig {
  type: 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'SRV' | 'CAA' | 'NS'
  /**
   * Record name: `'@'` (or omitted) for the zone apex, a bare label such as
   * `'autodiscover'`, or a fully-qualified name. Bare labels are qualified with
   * the zone.
   */
  name?: string
  /** Record value. */
  content: string
  /** TTL in seconds. @default 3600 */
  ttl?: number
  /** Priority — required for MX, used by SRV. */
  priority?: number
  /**
   * Cloudflare only: serve through the proxy. @default false
   *
   * Declared records default to DNS-only deliberately. Mail records cannot be
   * proxied at all, and a proxied `autodiscover` CNAME resolves to Cloudflare
   * rather than Microsoft and quietly breaks client auto-configuration.
   */
  proxied?: boolean
  /** Free-text note stored with the record where the provider supports it. */
  comment?: string
}

export interface CloudTrailStackConfig {
  /** Turn the trail and its resources on or off. Default `true` when an object is provided. */
  enabled?: boolean
  /** Trail name. Defaults to `<slug>-<environment>-trail`. */
  name?: string
  /** Bucket name for CloudTrail logs. Defaults to `<slug>-<environment>-cloudtrail-logs`. */
  bucketName?: string
  /** Bucket name for S3 server access logs of the trail bucket. Defaults to `<slug>-<environment>-cloudtrail-access-logs`. */
  accessLogsBucketName?: string
  /** CloudWatch Logs log group name. Defaults to `/aws/cloudtrail/<slug>-<environment>`. */
  logGroupName?: string
  /** CloudWatch Logs retention in days (must be a valid AWS CloudWatch Logs retention value). Default `365`. */
  logRetentionDays?: number
  /** Deliver trail events to CloudWatch Logs. Default `true`. */
  cloudWatchLogs?: boolean
  /** Multi-region trail covering all AWS Regions. Default `true`. */
  multiRegion?: boolean
  /** Include global service events (IAM, STS, CloudFront). Default `true`. */
  includeGlobalServiceEvents?: boolean
  /** Enable CloudTrail log file integrity validation. Default `true`. */
  logFileValidation?: boolean
  /** Existing customer-managed KMS key ARN to encrypt trail logs; omit to create a dedicated rotating key. */
  kmsKeyArn?: string
  /** Retain trail bucket, access logs bucket, log group, and KMS key on stack delete or replacement. Default `true`. */
  retain?: boolean
  /** Create the 14 CIS AWS Foundations CloudWatch metric filters and alarms. Default `true`. */
  cisAlarms?: boolean
  /** Existing SNS topic ARN for CIS alarm notifications; omit to create a KMS-encrypted topic. */
  alarmTopicArn?: string
  /** Email addresses subscribed to the created CIS alarm SNS topic. */
  alarmEmails?: string[]
  /** CloudWatch metric namespace for CIS metric filters. Default `'LogMetrics'`. */
  metricNamespace?: string
}

export interface GuardDutyDetectorFeaturesConfig {
  /** Monitor S3 data events for suspicious access. Default `true`. */
  s3DataEvents?: boolean
  /** Scan EBS volumes attached to EC2 instances with findings. Default `true`. */
  ebsMalwareProtection?: boolean
  /** Monitor RDS login events for anomalous database access. Default `true`. */
  rdsLoginEvents?: boolean
  /** Monitor Lambda VPC network activity logs. Default `true`. */
  lambdaNetworkLogs?: boolean
  /** Monitor EKS audit logs. Default `false` (opt-in for clusters). */
  eksAuditLogs?: boolean
}

export interface GuardDutyStackConfig {
  /** Turn the GuardDuty detector and finding alert rule on or off. Default `true` when an object is provided. */
  enabled?: boolean
  /** How often updated findings are published to EventBridge. Default `'FIFTEEN_MINUTES'`. */
  findingPublishingFrequency?: 'FIFTEEN_MINUTES' | 'ONE_HOUR' | 'SIX_HOURS'
  /** GuardDuty protection features enabled on the detector. */
  features?: GuardDutyDetectorFeaturesConfig
  /** Minimum finding severity (0 to 10) routed to alerts via EventBridge. Default `4` (Medium and above). */
  minSeverity?: number
  /** Existing customer-managed KMS key ARN for a generated SNS alert topic; omit to reuse the stack's security key or create a rotating key. */
  kmsKeyArn?: string
  /** Retain any generated KMS key on stack delete or replacement. Default `true`. */
  retain?: boolean
  /** Existing SNS topic ARN for GuardDuty finding alerts; omit to reuse the stack's security alert topic or create a KMS-encrypted topic. */
  alarmTopicArn?: string
  /** Email addresses subscribed to the created alert SNS topic. */
  alarmEmails?: string[]
}

export interface AwsConfigStackConfig {
  /** Turn the AWS Config recorder, delivery channel, and alert rule on or off. Default `true` when an object is provided. */
  enabled?: boolean
  /** Configuration recorder name. Defaults to `<slug>-<environment>-config-recorder`. */
  recorderName?: string
  /** Delivery channel name. Defaults to `<slug>-<environment>-config-delivery`. */
  deliveryChannelName?: string
  /** S3 bucket name for AWS Config snapshots and history. Defaults to `<slug>-<environment>-aws-config-logs`. */
  bucketName?: string
  /** S3 bucket name for server access logs of the Config bucket (SSE-S3). Defaults to `<slug>-<environment>-aws-config-access-logs`. */
  accessLogsBucketName?: string
  /** Optional S3 key prefix for delivered AWS Config files. */
  s3KeyPrefix?: string
  /** Record all supported resource types. Default `true`. */
  allSupported?: boolean
  /** Include global resource types such as IAM. Default `true`. */
  includeGlobalResourceTypes?: boolean
  /** Recording frequency for configuration changes. Default `'CONTINUOUS'`. */
  recordingFrequency?: 'CONTINUOUS' | 'DAILY'
  /** Snapshot delivery frequency. Default `'TwentyFour_Hours'`. */
  deliveryFrequency?: 'One_Hour' | 'Three_Hours' | 'Six_Hours' | 'Twelve_Hours' | 'TwentyFour_Hours'
  /** Existing customer-managed KMS key ARN to encrypt Config S3 delivery and alert SNS topic; omit to reuse the stack's security key or create a rotating key. */
  kmsKeyArn?: string
  /** Retain the Config bucket, access logs bucket, and generated KMS key on stack delete or replacement. Default `true`. */
  retain?: boolean
  /** Optional SNS topic ARN for raw AWS Config delivery stream notifications (`DeliveryChannel.SnsTopicARN`). */
  deliverySnsTopicArn?: string
  /** Existing SNS topic ARN for non-compliant Config finding alerts routed via EventBridge; omit to reuse the stack's security alert topic or create a KMS-encrypted topic. */
  alarmTopicArn?: string
  /** Email addresses subscribed to the created alert SNS topic. */
  alarmEmails?: string[]
}

export interface SecurityConfig {
  waf?: WafConfig
  kms?: boolean
  /**
   * AWS CloudTrail trail to CloudWatch Logs with CIS AWS Foundations alarms
   * (stacksjs/stacks#3619). Off by default; pass `true` or a config object to
   * enable.
   */
  cloudtrail?: boolean | CloudTrailStackConfig
  /**
   * AWS GuardDuty detector with finding alerts routed via EventBridge to SNS
   * (stacksjs/stacks#3620). Off by default; pass `true` or a config object to
   * enable.
   */
  guardDuty?: boolean | GuardDutyStackConfig
  /**
   * AWS Config recorder with hardened delivery channel and non-compliant
   * finding alerts (stacksjs/stacks#3620). Off by default; pass `true` or a
   * config object to enable.
   */
  awsConfig?: boolean | AwsConfigStackConfig
  /**
   * Pre-deployment secret scan.
   *
   * The scan walks the project directory before a deploy and blocks on secrets
   * it finds. `scan.exclude` names directories to leave out of that walk, on
   * top of the built-in list (`.git`, `node_modules`, `dist`, `build`,
   * `vendor`, `pantry`, `coverage`, ...). Entries are matched on the directory
   * NAME at any depth, not as globs or paths.
   *
   * Use it for trees this project does not own and does not ship — a vendored
   * git submodule is the usual case. Third-party test fixtures are a rich
   * source of strings that look like credentials (the TypeScript compiler's
   * baselines trip the AWS-key heuristic on an identifier), and no amount of
   * remediation in your own code makes them go away.
   *
   * Excluding a directory here means secrets inside it will NOT be caught, so
   * only list trees you are confident never reach a server.
   *
   * @example
   * security: { scan: { exclude: ['_submodules'] } }
   */
  scan?: {
    exclude?: string[]
  }
  /**
   * SSL/TLS Certificate configuration
   */
  certificate?: {
    domain: string
    subdomains?: string[]
    validationMethod?: 'DNS' | 'EMAIL'
  }
  /**
   * Security groups configuration
   */
  securityGroups?: Record<
    string,
    {
      ingress?: Array<{
        port: number
        protocol: string
        cidr?: string
        source?: string
      }>
      egress?: Array<{
        port: number
        protocol: string
        cidr?: string
        destination?: string
      }>
    }
  >
}

export interface WafConfig {
  enabled?: boolean
  blockCountries?: string[]
  blockIps?: string[]
  rateLimit?: number
  /**
   * WAF rules to enable
   * @example ['common', 'knownBadInputs', 'sqlInjection', 'rateLimit']
   */
  rules?: string[]
  /**
   * Rule action mode for managed rule groups: `'block'` enforces each group's
   * default action (`OverrideAction: { None: {} }`); `'count'` logs matches
   * without blocking (`OverrideAction: { Count: {} }`).
   * @default 'block'
   */
  mode?: 'block' | 'count'
  /**
   * Sub-rules to exclude from `AWSManagedRulesCommonRuleSet`.
   */
  excludedRules?: string[]
}

export interface MonitoringConfig {
  alarms?: Record<string, AlarmItemConfig> | AlarmItemConfig[]
  dashboards?: boolean
  /**
   * Dashboard configuration
   */
  dashboard?: {
    name?: string
    widgets?: Array<{
      type?: string
      metrics?:
        | string[]
        | Array<{
            service?: string
            metric?: string
          }>
    }>
  }
  /**
   * Log configuration
   */
  logs?: {
    retention?: number
    groups?: string[]
  }
}

export interface AlarmConfig {
  name: string
  metric: string
  threshold: number
}

export interface AlarmItemConfig {
  /**
   * Name of the alarm (optional, auto-generated if not provided)
   */
  name?: string
  /**
   * Metric name (short form)
   */
  metric?: string
  metricName?: string
  namespace?: string
  threshold: number
  comparisonOperator?: string
  /**
   * Period in seconds for metric aggregation
   */
  period?: number
  /**
   * Number of periods to evaluate
   */
  evaluationPeriods?: number
  /**
   * Service name for service-specific alarms
   */
  service?: string
}

/** Cloudflare R2 location hints. A hint, not a guarantee: R2 may place the bucket elsewhere. */
export type R2LocationHint = 'wnam' | 'enam' | 'weur' | 'eeur' | 'apac' | 'oc'

/**
 * Cloudflare R2 jurisdictions. A bucket created in one is only reachable with
 * the matching `cf-r2-jurisdiction` header, so this must stay set for the
 * bucket's whole life.
 */
export type R2Jurisdiction = 'default' | 'eu' | 'us' | 'fedramp' | 'fedramp-high'

/** Minimum TLS version Cloudflare accepts on an R2 custom domain. */
export type R2MinTls = '1.0' | '1.1' | '1.2' | '1.3'

/**
 * One CORS rule, in exactly the shape Cloudflare's R2 API takes, so a rule can
 * be copied straight from Cloudflare's docs or the dashboard's JSON view.
 */
export interface R2CorsRule {
  /** Optional identifier, echoed back by the API. */
  id?: string
  allowed: {
    /** Origins allowed to make cross-origin requests, e.g. `https://example.com` or `*`. */
    origins: string[]
    methods: Array<'GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD'>
    /** Request headers a preflight may ask for. */
    headers?: string[]
  }
  /** Response headers a browser script may read. */
  exposeHeaders?: string[]
  /** How long a browser may cache the preflight answer, in seconds. */
  maxAgeSeconds?: number
}

/**
 * One object lifecycle rule. Flattened from Cloudflare's nested transition
 * shape: each field below becomes the matching `*Transition` with an `Age`
 * (or `Date`) condition.
 */
export interface R2LifecycleRule {
  /** Unique id within the bucket. */
  id: string
  /** Only objects under this key prefix. @default '' (the whole bucket) */
  prefix?: string
  /** @default true */
  enabled?: boolean
  /** Delete objects this many days after upload. */
  expireAfterDays?: number
  /** Delete objects on this date instead (ISO 8601). */
  expireOn?: string
  /** Abort incomplete multipart uploads this many days after they start. */
  abortMultipartUploadsAfterDays?: number
  /** Move objects to Infrequent Access this many days after upload. */
  infrequentAccessAfterDays?: number
}

export interface R2CustomDomainConfig {
  /** Hostname served from the bucket, e.g. `tiles.example.com`. Its zone must be on the same Cloudflare account. */
  domain: string
  /** @default '1.2' */
  minTLS?: R2MinTls
}

export interface R2BucketConfig {
  /** Bucket name (3-63 chars, lowercase letters, digits and hyphens). */
  name: string
  /** Where R2 should try to place the bucket. Only honoured at creation. */
  locationHint?: R2LocationHint
  /** Data-residency jurisdiction. Only honoured at creation. @default 'default' */
  jurisdiction?: R2Jurisdiction
  /**
   * Hostnames that serve the bucket publicly. Cloudflare creates the proxied
   * DNS record itself; a hostname that already has a record must have it
   * removed first. Declared domains are attached, never detached: removing one
   * from config leaves it attached until removed in the dashboard.
   */
  customDomains?: Array<string | R2CustomDomainConfig>
  /** Bucket CORS policy. Omit to leave whatever is set alone; `[]` removes it. */
  cors?: R2CorsRule[]
  /**
   * Object lifecycle rules. Omit to leave whatever is set alone. When set, the
   * list REPLACES the bucket's rules, including the multipart-abort rule R2
   * adds to new buckets; re-declare it if you want to keep it.
   */
  lifecycle?: R2LifecycleRule[]
  /** Serve the bucket on its public `*.r2.dev` URL. Rate-limited; meant for development. @default false */
  publicDevUrl?: boolean
  /**
   * Cache the custom domains at Cloudflare's edge. Written as one managed cache
   * rule (tagged `[ts-cloud]`) scoped to the bucket's custom domains, merged
   * into the zone's existing rules rather than replacing them.
   */
  cache?: {
    /** Edge TTL in seconds (overrides the origin's Cache-Control). */
    edgeTtl?: number
    /** Browser TTL in seconds (overrides the origin's Cache-Control). */
    browserTtl?: number
  }
}

export interface R2Config {
  /** Buckets keyed by a logical name (the key is not the bucket name; `name` is). */
  buckets: Record<string, R2BucketConfig>
}

/** Bindings a Worker is uploaded with. Secrets are not declared here; see {@link WorkerConfig}. */
export interface WorkerBindingsConfig {
  /** R2 buckets, keyed by the binding name the Worker reads (`env.TILES`) with the bucket name as the value. */
  r2Buckets?: Record<string, string>
  /** Plain-text environment variables, keyed by binding name. Visible in the dashboard; not for secrets. */
  vars?: Record<string, string>
  /**
   * Workers KV namespaces, keyed by the binding name the Worker reads
   * (`env.KEYS`) with the namespace title as the value. The deploy creates a
   * namespace that does not exist yet and binds it by id, so the same title
   * names the same data on every deploy. Dropping a binding leaves the
   * namespace and its data in place. The token needs `Workers KV Storage: Edit`.
   */
  kvNamespaces?: Record<string, string>
  /**
   * Workers Analytics Engine datasets, keyed by binding name (`env.USAGE`)
   * with the dataset name as the value. Cloudflare creates a dataset on its
   * first write, so nothing is created at deploy.
   */
  analyticsEngineDatasets?: Record<string, string>
}

/**
 * One Cloudflare Worker (an ES module Worker), deployed from a TypeScript or
 * JavaScript entry that is bundled into a single module.
 *
 * Secrets set out of band (`wrangler secret put`, the dashboard) survive a
 * deploy: the upload keeps existing `secret_text` bindings rather than
 * replacing them.
 */
export interface WorkerConfig {
  /** Script name in Cloudflare (lowercase letters, digits, `-` and `_`, up to 63 chars). */
  name: string
  /** Entry module, relative to the project root, e.g. `workers/tiles.ts`. */
  entry: string
  /** Workers runtime compatibility date. @default '2025-09-01' */
  compatibilityDate?: string
  /** Workers runtime compatibility flags, e.g. `['nodejs_compat']`. */
  compatibilityFlags?: string[]
  bindings?: WorkerBindingsConfig
  /**
   * Hostnames the Worker serves as Workers Custom Domains. Cloudflare creates
   * the DNS record and certificate itself, so a hostname must not already have
   * a DNS record or be attached to an R2 bucket or another Worker: the deploy
   * warns and leaves it alone rather than detaching anything. ts-cloud
   * records the hostnames it attached; one later removed from this list is
   * reported on every deploy and stays attached unless
   * {@link pruneCustomDomains} is set.
   */
  customDomains?: string[]
  /**
   * Detach hostnames ts-cloud attached to this Worker that are no longer in
   * {@link customDomains}, so the list is the full description of what the
   * Worker serves. Cloudflare removes the DNS record a Worker custom domain
   * created when it is detached. A hostname attached outside ts-cloud is never
   * detached. A dry run lists the pending detaches.
   * @default false
   */
  pruneCustomDomains?: boolean
  /**
   * Route patterns the Worker runs on, in front of the hostname's own origin,
   * e.g. `api.example.com/v1/search*`. Unlike a custom domain, a route leaves
   * the hostname, its DNS record and every other path where they are: the
   * Worker sees only matching requests, and a `fetch()` of the same URL from
   * it goes on to the origin. A pattern without a scheme matches both `http`
   * and `https`. The zone is looked up from the pattern's hostname.
   *
   * A pattern another Worker already runs on is never moved: the deploy warns
   * and leaves it. ts-cloud records the patterns it added; one later removed
   * from this list is reported on every deploy and stays unless
   * {@link pruneRoutes} is set. The token needs `Workers Routes: Edit` on the
   * zone.
   */
  routes?: string[]
  /**
   * Delete routes ts-cloud added for this Worker that are no longer in
   * {@link routes}. A route added outside ts-cloud, or one that now runs
   * another Worker, is never deleted. A dry run lists the pending deletes.
   * @default false
   */
  pruneRoutes?: boolean
}

export interface StorageItemConfig {
  /**
   * Physical S3 bucket name. When omitted, defaults to `{slug}-{environment}-{key}`.
   */
  bucket?: string
  /**
   * Make bucket publicly accessible
   */
  public?: boolean
  versioning?: boolean
  /**
   * How objects are encrypted at rest.
   *
   * - `true` (the default): SSE-S3, with keys S3 owns.
   * - `'kms'`: SSE-KMS, under the account's AWS managed key `aws/s3`, or
   *   under the customer managed key `kmsKeyArn` names.
   *
   * A KMS-encrypted bucket cannot be public, cannot be served through
   * CloudFront under the AWS managed key, and cannot receive S3 server access
   * logs or load balancer access logs: AWS delivers those to SSE-S3 buckets
   * only.
   */
  encryption?: boolean | 'kms'
  encrypted?: boolean // Alias for encryption (for EFS compatibility)
  /**
   * ARN of the customer managed KMS key that encrypts this bucket, with
   * `encryption: 'kms'`. An ARN, not a key id or an alias: the roles that
   * use the bucket are granted the key by it. The key's policy has to let
   * IAM policies in the account grant its use, as the default key policy
   * does; for a bucket served through CloudFront it also has to let
   * `cloudfront.amazonaws.com` decrypt.
   *
   * @example 'arn:aws:kms:us-east-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab'
   */
  kmsKeyArn?: string
  /**
   * Keep the bucket, what it holds and its policy when the stack is deleted
   * or an update would replace the bucket. For buckets of logs and backups,
   * which have to outlive the app that wrote them.
   */
  retain?: boolean
  /**
   * Statements added to this bucket's policy, beside the ones the stack
   * writes. The stack owns the policy of every bucket it creates: S3 keeps
   * one policy per bucket, it always carries the deny on requests made
   * without TLS, and CloudFormation will not create a policy for a bucket
   * that already has one. So a grant you would otherwise put on the bucket
   * by hand goes here.
   *
   * @example
   * ```ts
   * storage: {
   *   exports: {
   *     policy: [{
   *       Sid: 'VendorRead',
   *       Effect: 'Allow',
   *       Principal: { AWS: 'arn:aws:iam::111122223333:root' },
   *       Action: 's3:GetObject',
   *       Resource: 'arn:aws:s3:::my-app-production-exports/*',
   *     }],
   *   },
   * }
   * ```
   */
  policy?: Array<Record<string, unknown>>
  website?:
    | boolean
    | {
        indexDocument?: string
        errorDocument?: string
      }
  /**
   * Explicit CloudFront distribution aliases for this bucket.
   * Overrides the default alias logic based on bucket name.
   * Example: ['example.com', 'www.example.com']
   */
  aliases?: string[]
  /**
   * Mount this website bucket under the main site CloudFront distribution instead
   * of provisioning a dedicated distribution/subdomain.
   * Example: '/docs' serves this bucket at https://example.com/docs.
   */
  path?: string
  mountPath?: string
  /**
   * URL rewrite style for path-mounted website buckets.
   *
   * - directory: /docs/guide/get-started -> /guide/get-started/index.html
   * - flat: /docs/guide/get-started -> /guide/get-started.html
   *
   * Defaults to directory, which matches most blog/static-export outputs.
   */
  pathRewriteStyle?: 'directory' | 'flat'
  /**
   * CloudFront origin failover to a replica of this bucket in another region.
   * Only applies to a website bucket served through CloudFront. Off unless set.
   *
   * @example
   * ```ts
   * storage: {
   *   public: { website: true, failover: { region: 'us-west-2' } },
   * }
   * ```
   */
  failover?: StorageFailoverConfig
  /**
   * Whether this bucket serves a single-page application (SPA).
   * When true: 403/404 errors return index.html with status 200 (for client-side routing).
   * When false (default): A CloudFront Function rewrites extensionless URLs to .html files,
   * and 403/404 errors return a proper 404 page. This is correct for multi-page SSG sites.
   */
  spa?: boolean
  /**
   * Route dynamic app paths to the compute server (EC2) via CloudFront cache behaviors.
   * The `public` bucket enables this automatically; set explicitly for other bucket names.
   */
  routeCompute?: boolean
  /**
   * CloudFront path patterns forwarded to compute (POST/PUT/PATCH/DELETE allowed).
   * Used when `routeCompute` is true. Defaults to a registry-style path set when omitted.
   */
  computeRoutes?: string[]
  /**
   * Root directory containing the built static files to upload (e.g., 'dist', '.output/public').
   * When set, `cloud deploy` will auto-upload files from this directory to the S3 bucket
   * after the CloudFormation stack reaches a COMPLETE status, and invalidate CloudFront cache.
   */
  root?: string
  /**
   * Storage type (for special storage like EFS)
   */
  type?: 'efs' | 's3'
  /**
   * Enable Intelligent Tiering for cost optimization
   */
  intelligentTiering?: boolean
  /**
   * CORS configuration
   */
  cors?: Array<{
    allowedOrigins?: string[]
    allowedMethods?: string[]
    allowedHeaders?: string[]
    maxAge?: number
  }>
  /**
   * Lifecycle rules for automatic transitions/deletions
   */
  lifecycleRules?: Array<{
    id?: string
    enabled?: boolean
    /** Only objects under this key prefix. @default the whole bucket */
    prefix?: string
    expirationDays?: number
    /** Remove versions this many days after a newer one replaced them (versioned buckets). */
    noncurrentVersionExpirationDays?: number
    /** Abort multipart uploads left unfinished this many days. */
    abortIncompleteMultipartUploadDays?: number
    transitions?: Array<{
      days?: number
      storageClass?: string
    }>
  }>
  /**
   * Region the bucket lives in, for buckets reconciled outside a
   * CloudFormation stack (server mode, `cloud account:apply`).
   * @default the project's region
   */
  region?: string
  /**
   * Performance mode (for EFS)
   */
  performanceMode?: string
  /**
   * Throughput mode (for EFS)
   */
  throughputMode?: string
  /**
   * Lifecycle policy (for EFS)
   */
  lifecyclePolicy?: {
    transitionToIA?: number
  }
}

export interface FunctionConfig {
  handler?: string
  runtime?: string
  code?: string
  timeout?: number
  memorySize?: number
  memory?: number // Alias for memorySize
  events?: Array<{
    type?: string
    path?: string
    method?: string
    queueName?: string
    streamName?: string
    tableName?: string
    expression?: string
    batchSize?: number
    startingPosition?: string
    parallelizationFactor?: number
    bucket?: string
    prefix?: string
    suffix?: string
  }>
  environment?: Record<string, string>
}

/**
 * Serverless application configuration — the Laravel-Vapor-equivalent manifest.
 *
 * One application codebase is deployed as three Lambda functions sharing a single
 * code artifact:
 *   - **http**     fronted by API Gateway v2 (or v1) + an optional custom domain
 *   - **queue**    triggered by an SQS event source mapping (one job per invocation)
 *   - **cli**      invoked by an EventBridge schedule (`schedule:run`) and on demand
 *                  (deploy hooks, migrations, `command`)
 *
 * Declared per-environment via {@link EnvironmentConfig.app}. Defining it opts a
 * project into the serverless application deploy pipeline (`cloud deploy:serverless`).
 *
 * @example
 * environments: {
 *   production: {
 *     type: 'production',
 *     domain: 'app.example.com',
 *     app: {
 *       runtime: 'nodejs20.x',
 *       entry: 'src/server.ts',
 *       memory: 1024,
 *       build: ['bun install', 'bun run build'],
 *       deploy: ['migrate'],
 *       queues: true,
 *       scheduler: 'on',
 *     },
 *   },
 * }
 */
export interface ServerlessAppConfig {
  /**
   * Explicit Lambda runtime override. Usually you don't set this — it's derived
   * from {@link kind} + {@link runtimeVersion}:
   * - `node` on a managed version → `nodejs{18,20,22}.x`
   * - `node` on a non-managed version (e.g. 24), `bun`, or `php` →
   *   `provided.al2023` with a ts-cloud-built custom runtime layer
   *
   * Set this to force a specific value (e.g. `provided.al2023` to run Node on a
   * custom layer even for a managed version).
   * @default derived from kind/runtimeVersion
   */
  runtime?: 'nodejs18.x' | 'nodejs20.x' | 'nodejs22.x' | 'provided.al2023' | (string & {})

  /**
   * Runtime version for `node`/`bun` apps (PHP uses {@link phpVersion}).
   * - node: '18' | '20' | '22' (managed) or '24'+ (custom provided.al2023 layer)
   * - bun:  a Bun release, e.g. '1.3.13' (always a custom provided.al2023 layer)
   * @default node '22', bun the layer's pinned default
   */
  runtimeVersion?: string

  /**
   * Application kind. Drives packaging + runtime selection.
   * - `node` / `bun`: bundle a JS/TS handler artifact
   * - `php`: build/attach the PHP runtime layer and FPM bridge (Laravel)
   * @default 'node'
   */
  kind?: 'node' | 'bun' | 'php'

  /**
   * Entry file (relative to project root) that exports the request handler.
   * Used when `handlers` is not provided; a single shim re-exports http/queue/cli.
   * @example 'src/server.ts'
   */
  entry?: string

  /**
   * Explicit per-function handlers, overriding the single-`entry` shim.
   * Values are Lambda handler strings (e.g. `dist/index.http`).
   */
  handlers?: {
    http?: string
    queue?: string
    cli?: string
  }

  // ── HTTP function ────────────────────────────────────────────────────────
  /** HTTP function memory in MB. @default 1024 */
  memory?: number
  /** HTTP request timeout in seconds (API Gateway caps at 29s for v2). @default 28 */
  timeout?: number
  /** Reserved concurrency for the HTTP function. */
  concurrency?: number
  /**
   * API Gateway version. Only `2` (HTTP API — cheaper, faster) is supported;
   * `1` (REST API) throws at compose time. @default 2
   */
  gatewayVersion?: 1 | 2
  /**
   * Cheap keep-warm count. Drives a scheduled EventBridge warmer rule that pings
   * the function(_s) every few minutes (the runtime short-circuits warmer pings).
   * Reduces (does not eliminate) cold starts. For zero cold starts use
   * {@link provisionedConcurrency}. 0/undefined disables ping-warming.
   */
  warm?: number
  /**
   * Which functions the warmer keeps warm. @default ['http']
   * (queue/cli are async + latency-tolerant, so HTTP-only is the sensible default).
   */
  warmFunctions?: Array<'http' | 'queue' | 'cli'>
  /**
   * Real provisioned concurrency (zero cold starts for N environments). Opts the
   * app into the alias/version model: each function gets a `live` alias that
   * traffic routes through, and every deploy publishes a version + flips the
   * alias. Costs more than `warm` (you pay for the reserved capacity) but
   * eliminates cold starts. 0/undefined keeps the default $LATEST model.
   */
  provisionedConcurrency?: number
  /** CloudWatch log retention (days) for all function log groups. @default 14 */
  logRetention?: number
  /**
   * Enable CloudWatch Lambda Insights for every function in the app.
   *
   * AWS publishes architecture- and region-specific extension layers, so the
   * layer ARN stays explicit instead of ts-cloud pinning a version that can go
   * stale. Zip deployments attach the layer and the required AWS managed role
   * policy. Container-image deployments must bake the extension into the image.
   */
  lambdaInsights?: {
    layerArn: string
  }

  // ── CLI function (scheduler + on-demand command/deploy hooks) ─────────────
  /** CLI function memory in MB. @default 1024 */
  cliMemory?: number
  /** CLI command timeout in seconds (allow room for migrations). @default 900 */
  cliTimeout?: number

  // ── Queue worker function ─────────────────────────────────────────────────
  /**
   * Queue names to process. `true` provisions a single `default` queue; `false`
   * disables the queue function entirely. Entries may carry a per-queue
   * concurrency, e.g. `[{ emails: 10 }]`.
   */
  queues?: boolean | Array<string | Record<string, number>>
  /** Max concurrent queue job executions (SQS event source mapping). @default 1000 */
  queueConcurrency?: number
  /** Queue visibility timeout in seconds. @default 120 */
  queueTimeout?: number
  /** Queue function memory in MB. @default 1024 */
  queueMemory?: number
  /** Max receive count before a message is sent to the DLQ. @default 3 */
  queueTries?: number

  // ── Scheduler ─────────────────────────────────────────────────────────────
  /**
   * Task scheduler mode:
   * - `on`         EventBridge rule invokes the CLI fn (`schedule:run`) every minute
   * - `sub-minute` adds a self-rescheduling runner for sub-minute tasks
   * - `off`        no scheduler
   * @default 'on'
   */
  scheduler?: 'off' | 'on' | 'sub-minute'

  // ── Build / deploy hooks (Vapor parity) ───────────────────────────────────
  /** Commands run locally before packaging (e.g. `composer install`, `bun run build`). */
  build?: string[]
  /**
   * Commands run remotely after the new code is live, by invoking the CLI function
   * (e.g. `migrate --force`). A failing hook aborts the deploy and rolls back.
   */
  deploy?: string[]

  /**
   * Persistent application mode (Laravel Octane / long-lived server) instead of
   * per-request FPM/handler boot. Lower latency; requires an Octane-safe app.
   * @default false
   */
  octane?: boolean

  /**
   * Deployment package format:
   * - `zip`   ship a ZIP artifact (250 MB unzipped layer+code limit)
   * - `image` ship a container image to ECR (up to 10 GB) for large apps
   * @default 'zip'
   */
  packaging?: 'zip' | 'image'

  // ── Networking / data attachment ──────────────────────────────────────────
  /** Attach the functions to a VPC (required for ElastiCache / private RDS / EFS). */
  vpc?: {
    /** VPC id — required when ts-cloud provisions a managed security group for data services. */
    id?: string
    subnets?: string[]
    securityGroups?: string[]
  }
  /** Front the database with an RDS Proxy for Lambda connection pooling. */
  rdsProxy?: boolean | { name?: string }
  /** Ephemeral storage in MB (512 to 10240) for the HTTP function. @default 512 */
  tmpStorage?: number
  /** Ephemeral storage in MB for the CLI function. @default tmpStorage */
  cliTmpStorage?: number
  /** Ephemeral storage in MB for the queue function. @default tmpStorage */
  queueTmpStorage?: number
  /** Database attachment. */
  database?: {
    connection?: 'rds-proxy' | 'aurora-serverless' | 'rds'
    cluster?: string
    /** Aurora Serverless v2 minimum capacity (ACUs). @default 0.5 */
    minCapacity?: number
    /** Aurora Serverless v2 maximum capacity (ACUs). @default 4 */
    maxCapacity?: number
  }
  /** Cache attachment. DynamoDB cache table is the zero-NAT default. */
  cache?: {
    driver?: 'dynamodb' | 'elasticache'
    cluster?: string
  }
  /** Application object-storage bucket (Vapor `storage:`). */
  storage?: {
    bucket?: string
  }
  /**
   * Mount a shared Elastic File System on the functions (Vapor's `/mnt/local`).
   * Requires a VPC. `true` provisions an EFS file system + access point;
   * otherwise attach an existing access point by ARN. The mount path defaults
   * to `/mnt/local`.
   */
  efs?:
    | boolean
    | {
        /** Existing EFS Access Point ARN to attach (skips provisioning). */
        accessPointArn?: string
        /** Mount path inside the functions. @default '/mnt/local' */
        mountPath?: string
      }

  /** Managed WAF in front of the HTTP API / CloudFront. */
  firewall?: WafConfig

  // ── Domain & assets ────────────────────────────────────────────────────────
  /** Custom domain(s) for the app's HTTP API (overrides {@link EnvironmentConfig.domain}). */
  domain?: string | string[]
  /** Pre-issued ACM certificate ARN for the custom domain (regional, same region). */
  certificateArn?: string
  /**
   * Route53 hosted zone ID for the custom domain. When set (and no
   * `certificateArn`), ts-cloud issues + DNS-validates an ACM cert and creates
   * the alias record automatically. Without it, supply `certificateArn` and
   * point your DNS at the API's regional domain (emitted as a stack output).
   */
  hostedZoneId?: string
  /** Local directory whose contents are uploaded to S3/CloudFront as versioned assets. */
  assets?: string
  /**
   * Serve assets from a custom CDN host instead of the default CloudFront domain
   * (Vapor `asset-domain`). CloudFront needs a us-east-1 ACM cert: supply one via
   * {@link assetCertificateArn}, or give {@link hostedZoneId} and (for a us-east-1
   * app) ts-cloud auto-issues + DNS-validates one.
   */
  assetDomain?: string
  /**
   * us-east-1 ACM certificate ARN for {@link assetDomain} (CloudFront requirement).
   * Optional when {@link hostedZoneId} is set and the app is in us-east-1 — the
   * cert is then auto-issued and DNS-validated.
   */
  assetCertificateArn?: string
  /** Include dotfiles when uploading assets (Vapor `dot-files-as-assets`). @default false */
  dotFilesAsAssets?: boolean
  /** Serve assets from the app/root domain too (Vapor `serve_assets`). Injected as env. */
  serveAssets?: boolean
  /** Redirect robots.txt to the asset CDN (Vapor `redirect_robots_txt`). Injected as env. @default true */
  redirectRobotsTxt?: boolean

  // ── PHP-specific (kind: 'php') ───────────────────────────────────────────
  /** PHP version for the runtime layer. @default '8.3' */
  phpVersion?: PhpVersion
  /** CPU architecture. @default 'x86_64' */
  architecture?: 'x86_64' | 'arm64'
  /**
   * Lambda layer version ARNs attached to all functions. For PHP apps this is
   * the ts-cloud PHP runtime layer; if omitted, the deployer falls back to the
   * `TSCLOUD_PHP_LAYER_ARN` environment variable.
   */
  layers?: string[]

  // ── Env + secrets ──────────────────────────────────────────────────────────
  /** Plaintext environment variables injected into all functions. */
  env?: Record<string, string>
  /**
   * Secret names resolved from Secrets Manager / SSM at deploy time and injected
   * as environment variables. Array of names, or name→source map.
   */
  secrets?: string[] | Record<string, string>
}

/**
 * Elastic File System (EFS) configuration
 */
export interface FileSystemItemConfig {
  /**
   * Performance mode
   */
  performanceMode?: 'generalPurpose' | 'maxIO'
  /**
   * Throughput mode
   */
  throughputMode?: 'bursting' | 'provisioned' | 'elastic'
  /**
   * Enable encryption
   */
  encrypted?: boolean
  /**
   * Lifecycle policy
   */
  lifecyclePolicy?: {
    transitionToIA?: number
  }
  /**
   * Mount path
   */
  mountPath?: string
}

/**
 * Instance size presets
 * Provider-agnostic sizing that maps to appropriate instance types
 */
export type InstanceSize =
  | 'nano' // ~0.5 vCPU, 0.5GB RAM
  | 'micro' // ~1 vCPU, 1GB RAM
  | 'small' // ~1 vCPU, 2GB RAM
  | 'medium' // ~2 vCPU, 4GB RAM
  | 'large' // ~2 vCPU, 8GB RAM
  | 'xlarge' // ~4 vCPU, 16GB RAM
  | '2xlarge' // ~8 vCPU, 32GB RAM
  | (string & {}) // Allow provider-specific types like 't3.micro'

/**
 * Server/VM Instance Configuration
 */
export interface ServerItemConfig {
  /**
   * Instance size or provider-specific type
   * @example 'small', 'medium', 'large' or 't3.micro'
   * @default 'micro'
   */
  size?: InstanceSize

  /**
   * Custom machine image (optional)
   * If not specified, uses the provider's default Linux image
   */
  image?: string

  /**
   * Custom startup script
   */
  startupScript?: string

  /**
   * Human-readable server name
   * @example 'app-server-1'
   */
  name?: string

  /**
   * Domain associated with this server
   * @example 'stacksjs.com'
   */
  domain?: string

  /**
   * AWS region for this server
   * @example 'us-east-1'
   */
  region?: string
  /** Open port 22 (SSH) to 0.0.0.0/0. Default `false` (use SSM Session Manager or `sshCidrs`). */
  allowSsh?: boolean
  /** CIDR ranges allowed to reach SSH (port 22) on this server (stacksjs/stacks#3621). */
  sshCidrs?: string[]

  /**
   * Server role type
   * @example 'app', 'web', 'worker', 'cache', 'search'
   */
  type?: 'app' | 'web' | 'worker' | 'cache' | 'search' | (string & {})

  /**
   * Disk size in GB
   * @default 20
   */
  diskSize?: number

  /**
   * Existing VPC ID or 'create' to provision a new one
   * @example 'vpc-123456789' or 'create'
   */
  privateNetwork?: string

  /**
   * Existing subnet ID
   * @example 'subnet-123456789'
   */
  subnet?: string

  /**
   * Server OS image identifier
   * @example 'ubuntu-20-lts-x86_64'
   */
  serverOS?: string

  /**
   * Bun runtime version to install
   * @example '1.1.26'
   */
  bunVersion?: string

  /**
   * Database engine to install clients for
   * @example 'sqlite', 'postgres'
   */
  database?: string

  /**
   * Database name to create
   * @example 'stacks'
   */
  databaseName?: string

  /**
   * Post-provision script (alias for startupScript)
   */
  userData?: string

  /**
   * What this server's role may reach in AWS: by default the app's own
   * buckets, mail domain and parameters, and nothing on `*`.
   */
  permissions?: ServerPermissionsConfig

  /**
   * Direct AWS instance type override
   * @example 't3.micro', 'm6i.large'
   */
  instanceType?: string

  /**
   * SSH key pair name for instance access
   */
  keyName?: string
}

/**
 * Instance configuration for mixed instance fleets
 */
export interface InstanceConfig {
  /**
   * Instance size or provider-specific type
   * @example 'small', 'medium', 'large' or 't3.micro'
   */
  size: InstanceSize

  /**
   * Weight for this instance type in auto scaling
   * Higher weight = more capacity per instance
   * @default 1
   */
  weight?: number

  /**
   * Use spot/preemptible instances for cost savings
   * @default false
   */
  spot?: boolean

  /**
   * Maximum price for spot instances (per hour)
   * Only used when spot: true
   */
  maxPrice?: string
}

/**
 * Compute Configuration
 * Defines the virtual machines/instances for your application
 *
 * @example Single instance
 * compute: {
 *   instances: 1,
 *   size: 'small',
 * }
 *
 * @example Multiple instances (auto-enables load balancer)
 * compute: {
 *   instances: 3,
 *   size: 'medium',
 *   autoScaling: { min: 2, max: 10 },
 * }
 *
 * @example Mixed instance fleet for cost optimization
 * compute: {
 *   instances: 3,
 *   fleet: [
 *     { size: 'small', weight: 1 },
 *     { size: 'medium', weight: 2 },
 *     { size: 'small', weight: 1, spot: true },
 *   ],
 * }
 */
export interface ContainerItemConfig {
  /**
   * The image the container runs, as `docker pull` takes it. A deploy that
   * pushes a tag of its own names it here, so the stack update rolls the
   * service to exactly that image.
   * @default the `latest` tag of the ECR repository named after the project's slug
   */
  image?: string
  cpu?: number
  memory?: number
  port?: number
  healthCheck?: string
  desiredCount?: number
  /**
   * What the app in this container may reach in AWS: by default the app's
   * own buckets, mail domain and parameters, and nothing on `*`.
   */
  permissions?: ServerPermissionsConfig
  autoScaling?: {
    min?: number
    max?: number
    targetCpuUtilization?: number
    targetMemoryUtilization?: number
  }
}

/** A long-running process on a {@link BoxConfig}, run as a systemd unit. */
export interface BoxServiceConfig {
  description?: string
  /** `ExecStart`. `%h` is the service user's home. */
  exec: string
  /** @default '%h' */
  workingDirectory?: string
  /** Non-secret variables, written to an env file only the service user can read. */
  environment?: Record<string, string>
  /**
   * An env file on the box that ts-cloud references but never writes - for
   * credentials minted on the machine (a runner's registration token).
   */
  environmentFile?: string
  /** Directories prepended to the service's PATH, ahead of the pantry packages. */
  path?: string[]
  /** @default 'always' */
  restart?: 'always' | 'on-failure' | 'no'
  /** @default 10 */
  restartSec?: number
  /**
   * Restart a running service when its unit or environment changed.
   * Off by default: a converge must never kill the job a runner is in the
   * middle of. Restart it yourself, gracefully, when it is idle.
   * @default false
   */
  restartOnChange?: boolean
  /**
   * The signal that asks this service to finish its work and exit, such as
   * a CI runner's `SIGUSR2` (finish the current job, claim no other).
   * Before a {@link BoxConfig.resize} powers the box off, each such service
   * gets it and the resize waits for the process to exit, then stops the
   * unit so `Restart=` cannot start it again and claim more work. Services
   * without one are stopped by the shutdown itself.
   */
  drainSignal?: string
  /**
   * How long a drain may take before the resize gives up, with the box
   * left running as it was.
   * @default 3600
   */
  drainTimeoutSec?: number
}

/** A dedicated machine declared under `infrastructure.boxes`. */
export interface BoxConfig {
  /** Server name; an existing server with this name is adopted. */
  name: string
  /** Provider server type (Hetzner `cx23`, ...). */
  size: string
  location?: string
  /** @default 'ubuntu-24.04' */
  image?: string
  /** Ingress besides SSH. */
  ports?: Array<{ protocol: 'tcp' | 'udp' | 'icmp', port?: number }>
  /** Pin the pantry CLI. @default latest release */
  pantryVersion?: string
  /** Pantry package specs (`domain` or `domain@version`), installed into /opt/pantry. */
  packages?: string[]
  /**
   * Additional managed Pantry project directories whose declared Chrome may
   * create its normal user-namespace sandbox. Opt-in, for isolated CI jobs
   * such as `/tmp/reviewos-job-*`; the global package path remains allowed.
   * Only absolute literal paths or a final named-prefix wildcard are accepted.
   * These trusted administrator paths are not a binary-integrity boundary:
   * anyone able to replace their executable also receives this permission.
   */
  sandboxedPackageProjects?: string[]
  /**
   * Free space the root filesystem must have before packages are installed.
   * Below it the converge installs nothing and says so: a package tree that
   * fills the disk takes down whatever else the box is doing (on a CI runner,
   * every job). Pantry's Chrome alone unpacks to about 5 GB on Linux.
   * @default 10
   */
  minFreeDiskGb?: number
  /** The unprivileged account services run as. Without it, services are system units run as root. */
  user?: {
    name: string
    /** Supplementary groups (e.g. `docker`), added if they exist. */
    groups?: string[]
  }
  services?: Record<string, BoxServiceConfig>
  labels?: Record<string, string>
  /**
   * Change an existing server to {@link BoxConfig.size}. Without it a
   * declared size only applies when the box is created: resizing powers the
   * box off, so it never happens by accident. Services with a
   * {@link BoxServiceConfig.drainSignal} are drained first.
   */
  resize?: {
    /** Enlarge the disk with the type. It cannot be shrunk again. @default true */
    upgradeDisk?: boolean
    /**
     * When the provider reports no stock of the type: `'fail'`, or
     * `'keep-current'` to leave the box as it is and converge it anyway.
     * @default 'fail'
     */
    whenUnavailable?: 'keep-current' | 'fail'
    /**
     * Ask for the type even when the provider's stock flag says none is
     * left. The flag is best effort; if placement does fail, the box is
     * powered on again as it was.
     * @default false
     */
    attemptUnavailable?: boolean
  }
}

export interface ComputeConfig {
  /**
   * How many sites a deploy ships at once.
   *
   * Sites deploy one after another by default. A project of several
   * long-lived roles on one box (web, API, scheduler, workers) spends most
   * of its deploy waiting on each in turn, though only one of them usually
   * does anything the others depend on.
   *
   * Above 1, the FIRST site in `sites` still deploys on its own, so the one
   * that migrates the schema finishes before any other role starts on the
   * new code. The rest then deploy up to this many at a time. A failure in
   * any of them fails the deploy, after the others in flight have finished.
   * @default 1
   */
  deployConcurrency?: number

  /**
   * How a server-mode deploy reaches the box.
   *
   * - `'in-place'` (default): the release is deployed onto the running box.
   * - `{ type: 'replace' }`: a second box is launched from the same config,
   *   provisioned, given the release and warmed up without public traffic;
   *   only once it passes its health check does the public address move to
   *   it. The old box is kept for `retainOldForMinutes` so a rollback is an
   *   address switch alone, then terminated. A failed warm-up removes the new
   *   box and leaves the old one serving. For services that cannot restart
   *   without an outage, such as an in-memory index that rebuilds for minutes.
   */
  deployStrategy?: 'in-place' | ComputeReplaceStrategy

  /** Desired PTR hostname on a single owned Hetzner server's public IPs. */
  reverseDns?: string
  /** Explicitly reconcile an existing Hetzner server's size. Never resize by default. */
  resize?: {
    /** Keep serving on the current type when the requested type has no capacity. */
    whenUnavailable?: 'keep-current' | 'fail'
    /** Enlarge the primary disk with the server. Cannot be undone. @default true */
    upgradeDisk?: boolean
  }

  /**
   * Named persistent block volumes, kept apart from the root disk so they can
   * be grown and snapshotted on their own. Reconciled only by the server
   * owner; the host requires Bun.
   *
   * - Hetzner: a Hetzner Cloud volume per entry.
   * - AWS (lightweight EC2): an EBS volume per entry, created in the
   *   instance's availability zone (see the EBS fields on
   *   {@link ComputeVolumeConfig}).
   * - ssh: a disk already attached to the host, named by `device`.
   *
   * A volume is formatted only when it is blank, mounted by filesystem UUID
   * (persisted in fstab), grown online when its size goes up, and never shrunk.
   */
  volumes?: Record<string, ComputeVolumeConfig>

  /** Place releases and optional deployment backups on a named volume. */
  deploymentStorage?: {
    volume: string
    /** Copy existing release trees online, then verify under deployment locks. */
    migrateExisting?: boolean
    /** Include project-level pre-migration backup directories. @default true */
    includeBackups?: boolean
    /** Other on-host writers to serialize with, in acquisition order. Paths under /run/lock. */
    locks?: string[]
    /** Additional systemd consumers that must wait for the storage mounts. */
    dependentUnits?: string[]
  }

  /** Move declared mutable data to a volume, preserving the application's paths. */
  persistentStorage?: {
    volume: string
    migrateExisting?: boolean
    /** Serialize cutover with backup and other maintenance writers. */
    locks?: string[]
    /** Per-site deploy locks held from writer quiescence through activation. */
    deploymentLocks?: string[]
    paths: Array<{
      path: string
      /** Exact units, instance templates (@*.service), or dash-prefix patterns. */
      units: string[]
      /** Public, unauthenticated health endpoints checked after restarting writers. */
      healthChecks?: string[]
    }>
  }

  /**
   * Compute mode: 'server' for EC2, 'serverless' for Fargate/Lambda
   */
  mode?: 'server' | 'serverless'

  /**
   * Number of instances to run
   * When > 1, load balancer is automatically enabled
   * @default 1
   */
  instances?: number

  /**
   * Instance size (simple configuration)
   * Use this OR fleet, not both.
   *
   * On AWS the instance type resolves in this order: `server.instanceType`,
   * then `size` (a shorthand such as `'large'` maps to `t3.large`, or to
   * `t4g.large` with `architecture: 'arm64'`; anything else, such as
   * `'m7g.xlarge'`, is a raw instance type and is used as written), then
   * the provider default.
   * @default 'micro'
   */
  size?: InstanceSize

  /**
   * CPU architecture that `size` shorthands map to on AWS: `'x86_64'` (t3) or
   * `'arm64'` (Graviton, t4g). A raw instance type carries its own
   * architecture and ignores this. The machine image always follows the
   * instance type.
   * @default 'x86_64'
   */
  architecture?: 'x86_64' | 'arm64'

  /**
   * Number of application servers (Forge load-balanced fleet). When > 1, a load
   * balancer is provisioned in front and a private network connects the fleet;
   * the app is deployed to every app server. Pair with {@link servicesServer}
   * so the database/cache/search live on one shared box. @default 1
   */
  appServers?: number

  /**
   * Provision a **dedicated services server** (its own box) running the
   * configured {@link managedServices} (MySQL/Redis/Meilisearch), instead of
   * co-locating them on the app server(s). App servers then point their `.env`
   * at this box over the private network. Required for a multi-app fleet so all
   * app servers share one database/cache. `true` uses the default size.
   */
  servicesServer?: boolean | { size?: InstanceSize }

  /**
   * Provision a **dedicated load-balancer box** (its own, typically
   * smaller/cheaper instance) running only the rpx gateway in load-balancing
   * mode, fronting the app server(s). Used by providers (e.g. Hetzner) whose
   * fleet path load-balances via a real box running rpx rather than the
   * provider's own native load-balancer product. `true` uses a small default
   * size (e.g. `micro`); an object lets you pick the size explicitly. Only
   * relevant when the fleet has more than one app server (see
   * {@link appServers}/{@link instances}) — a single-app-server deploy never
   * provisions this box.
   */
  loadBalancer?: boolean | { size?: InstanceSize }

  /**
   * Mixed instance fleet for cost optimization
   * Allows combining different sizes and spot instances
   *
   * @example
   * fleet: [
   *   { size: 'small', weight: 1 },
   *   { size: 'medium', weight: 2 },
   *   { size: 'small', weight: 1, spot: true },
   * ]
   */
  fleet?: InstanceConfig[]

  /**
   * Custom machine image (optional). For the Forge path this is a ts-cloud
   * **golden image** (a Hetzner snapshot / AWS AMI baked with the full stack —
   * nginx, php-fpm, Composer, services). If not specified, the provider's
   * default Ubuntu image is used and the stack is installed at first boot.
   * @see bakedImage
   */
  image?: string

  /**
   * The configured {@link image} is a pre-provisioned golden image that already
   * has the runtime + PHP + services + base packages installed. Boot skips the
   * install-heavy provisioning for a near-instant start. Build + publish the
   * image with the bake recipe (see scripts/build-image.ts). @default false
   */
  bakedImage?: boolean

  /**
   * CloudFront custom origin for the registry/app server (when the site stack
   * fronts EC2 instead of S3-only). Use the EC2 public DNS name, not a raw IP.
   */
  cloudFrontOriginDomain?: string
  /** HTTP port on the compute origin. @default 3008 */
  cloudFrontOriginPort?: number
  /** Stable CloudFront origin Id (preserve across stack updates). @default `{slug}-compute` */
  cloudFrontOriginId?: string

  /**
   * Server mode (EC2) configuration
   */
  server?: {
    instanceType?: string
    ami?: string
    keyPair?: string
    /**
     * IAM instance profile name attached at launch, used unchanged.
     *
     * Leave it unset on the lightweight EC2 boot path and ts-cloud creates a
     * least-privilege role and profile named `<slug>-<environment>-box`
     * (and removes it on teardown). A profile you name here must grant at
     * least:
     * - the AWS-managed `AmazonSSMManagedEC2InstanceDefaultPolicy`, so
     *   deploys (SSM Run Command) reach the box. `AmazonSSMManagedInstanceCore`
     *   does that too, and also lets the box read every parameter in the
     *   account;
     * - `s3:GetObject` on `arn:aws:s3:::<slug>-<environment>-deploy/releases/*`
     *   and `.../bootstrap/*`, so the box can pull the releases it is sent
     *   and a first-boot script too large for user data;
     * - when `compute.backups` writes to AWS S3 without explicit credentials,
     *   `s3:ListBucket` on the backup bucket (limited to its prefix) and
     *   `s3:GetObject`/`s3:PutObject`/`s3:DeleteObject` on `<bucket>/<prefix>/*`.
     */
    iamInstanceProfile?: string
    autoScaling?: {
      min?: number
      max?: number
      desired?: number
      targetCPU?: number
      scaleUpCooldown?: number
      scaleDownCooldown?: number
    }
    loadBalancer?: {
      type?: string
      healthCheck?: {
        path?: string
        interval?: number
        timeout?: number
        healthyThreshold?: number
        unhealthyThreshold?: number
      }
      stickySession?: {
        enabled?: boolean
        duration?: number
      }
    }
    userData?:
      | string
      | {
          packages?: string[]
          commands?: string[]
        }
  }

  /**
   * Serverless configuration (ECS/Lambda)
   */
  serverless?: {
    cpu?: number
    memory?: number
    desiredCount?: number
  }

  /**
   * Fargate configuration
   */
  fargate?: {
    taskDefinition?: {
      cpu?: string
      memory?: string
      containerDefinitions?: Array<{
        name?: string
        image?: string
        portMappings?: Array<{
          containerPort?: number
        }>
        environment?: unknown[]
        secrets?: unknown[]
      }>
    }
    service?: {
      desiredCount?: number
      healthCheck?: {
        path?: string
        interval?: number
        timeout?: number
        healthyThreshold?: number
        unhealthyThreshold?: number
      }
      serviceDiscovery?: {
        enabled?: boolean
        namespace?: string
      }
      autoScaling?: {
        min?: number
        max?: number
        targetCPU?: number
        targetMemory?: number
      }
    }
    loadBalancer?: {
      type?: string
      customDomain?: {
        domain?: string
        certificateArn?: string
      }
      originVerifyHeader?: {
        name?: string
        value?: string
      }
      deletionProtection?: boolean
    }
  }

  /**
   * Microservices configuration
   */
  services?: Array<{
    name: string
    type?: string
    taskDefinition?: {
      cpu?: string
      memory?: string
      containerDefinitions?: Array<{
        name?: string
        image?: string
        portMappings?: Array<{
          containerPort?: number
        }>
        healthCheck?: {
          command?: string[]
          interval?: number
          timeout?: number
          retries?: number
        }
      }>
    }
    service?: {
      desiredCount?: number
      serviceDiscovery?: {
        enabled?: boolean
        namespace?: string
      }
      autoScaling?: {
        min?: number
        max?: number
        targetCPU?: number
      }
    }
  }>

  /**
   * Auto Scaling configuration
   */
  autoScaling?: {
    /** Minimum number of instances @default 1 */
    min?: number
    /** Maximum number of instances @default instances value */
    max?: number
    /** Desired number of instances @default instances value */
    desired?: number
    /** CPU threshold to scale up (%) @default 70 */
    scaleUpThreshold?: number
    /** CPU threshold to scale down (%) @default 30 */
    scaleDownThreshold?: number
    /** Cooldown in seconds @default 300 */
    cooldown?: number
  }

  /**
   * Root disk configuration
   */
  disk?: {
    /** Size in GB. Must be at least the image's own root snapshot. @default 20 */
    size?: number
    /**
     * Disk type. The generic names map on AWS to `ssd` → gp3, `premium` →
     * io2, `standard` → magnetic; an EBS volume type (`gp3`, `gp2`, `io1`,
     * `io2`, `st1`, `sc1`) is used as written.
     * @default 'ssd'
     */
    type?: 'standard' | 'ssd' | 'premium' | 'gp3' | 'gp2' | 'io1' | 'io2' | 'st1' | 'sc1'
    /** Provisioned IOPS (gp3, io1, io2). io1/io2 default to 3000. */
    iops?: number
    /** Throughput in MiB/s (gp3 only). */
    throughput?: number
    /** Enable encryption @default true */
    encrypted?: boolean
  }

  /**
   * Swapfile size in GB, provisioned at first boot (cloud-init / UserData).
   * Small shared boxes run several tenants + services with no swap at all, so
   * a memory spike (deploy, `bun install`, on-box builds) leaves the kernel
   * OOM killer picking victims box-wide. A modest swapfile — with a low
   * `vm.swappiness` of 10 persisted via `/etc/sysctl.d` — gives the kernel
   * headroom without trading responsiveness. The setup is idempotent and
   * skipped when the box already has `/swapfile` active. Set `0` to disable
   * (no swap provisioned). @default 2
   */
  swapGb?: number

  /**
   * SSH key name for instance access
   */
  sshKey?: string

  /**
   * On-box server monitoring (Forge-style). `true`/`false` toggles the metrics
   * collector; pass a {@link ComputeMonitoringConfig} to also set resource
   * alert thresholds that notify the configured channels on breach.
   * @default true for PHP boxes
   */
  monitoring?: boolean | ComputeMonitoringConfig

  /**
   * Spot/preemptible instance settings (when using fleet)
   */
  spotConfig?: {
    /** Base capacity that must be on-demand @default 1 */
    baseCapacity?: number
    /** % of instances above base that are on-demand @default 100 */
    onDemandPercentage?: number
    /** Allocation strategy @default 'capacity-optimized' */
    strategy?: 'lowest-price' | 'capacity-optimized'
  }

  // ──────────────────────────────────────────────────────────────────────────
  // App runtime — installed at instance bootstrap via User Data.
  // Machine-level: shared across all sites running on this compute.
  // Per-site app config (build, start, port, env) lives on `SiteConfig`.
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Application runtime to install on the instance.
   * Shared by every site that gets deployed to this compute. `'php'` provisions
   * nginx + php-fpm + Composer (see {@link php}) for Laravel/PHP sites.
   */
  runtime?: 'bun' | 'node' | 'deno' | 'php'

  /**
   * Pinned runtime version (e.g. '1.3.13'). Defaults to 'latest'.
   */
  runtimeVersion?: string

  /**
   * Extra OS packages to install at bootstrap (dnf/apt names).
   * Latest available version is always installed — no pinning.
   * Example: ['sqlite', 'imagemagick']
   */
  systemPackages?: string[]

  /**
   * Open port 22 (SSH) to 0.0.0.0/0 in the instance security group.
   * Default is `false` — deploys use SSM Run Command (no SSH needed) and
   * shell access can be obtained via SSM Session Manager
   * (`aws ssm start-session --target <instance-id>`), so SSH is only
   * useful for legacy tooling.
   *
   * Set to `true` only if you need traditional SSH access.
   */
  allowSsh?: boolean

  /**
   * CIDR ranges allowed to reach SSH (port 22) (stacksjs/stacks#3621).
   *
   * - On AWS, SSH stays closed by default (SSM is used). When `sshCidrs` is
   *   set, port 22 opens strictly to these CIDRs instead of `0.0.0.0/0`.
   * - On Hetzner, SSH rules on app, load balancer, and services firewalls
   *   restrict port 22 strictly to these CIDRs instead of `0.0.0.0/0` and `::/0`.
   */
  sshCidrs?: string[]

  /**
   * What the server's role may reach in AWS: by default the app's own
   * buckets, mail domain and parameters, and nothing on `*`. Applies to the
   * server of a generated CloudFormation stack. A box launched by the
   * lightweight EC2 path runs as the role described at
   * `server.iamInstanceProfile`, which this does not change.
   */
  permissions?: ServerPermissionsConfig

  /**
   * Source ranges for inbound ports on the AWS security group (lightweight
   * EC2 path). Each entry replaces the default sources of its port, or opens
   * a port that is otherwise closed. Removing an entry revokes its rules on
   * the next provision.
   *
   * By default 80 and 443 are open to the world, SSH (22) is closed (deploys
   * run over SSM; `allowSsh: true` opens it to the world), and site ports are
   * only published when no rpx gateway fronts them.
   *
   * @example
   * ingress: [{ port: 22, cidrs: ['198.51.100.7/32'] }]
   */
  ingress?: ComputeIngressRule[]

  /**
   * Reverse-proxy gateway to provision on the box. When set to an engine,
   * `buddy deploy` generates the gateway's route config from the `sites` model
   * (mapping each non-bucket site to a route by `domain`/`path`) and installs +
   * starts the gateway on :80/:443.
   *
   * Opt-in and **off by default** (`undefined` → no gateway provisioned, the
   * operator runs their own), so existing deploys are unaffected.
   *
   * Currently the only engine is `rpx` (`@stacksjs/rpx`), which natively
   * supports path-based routing within a host, on-demand TLS, and serving
   * static dirs — so an app, docs, and a public site can share one domain.
   */
  proxy?: ComputeProxyConfig

  // ──────────────────────────────────────────────────────────────────────────
  // Laravel / PHP machine provisioning (Forge-style). Machine-level: shared by
  // every PHP site on this box. Per-site PHP version lives on `SiteConfig`.
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * PHP-FPM provisioning. When set (or `runtime: 'php'`), the box installs the
   * requested PHP versions (via `ppa:ondrej/php`), Composer, and the common
   * Laravel extension set. Each site picks its version with `SiteConfig.phpVersion`.
   */
  php?: ComputePhpConfig

  /**
   * Web server that fronts the box.
   *  - `'nginx'` (default) — per-site nginx vhost + php-fpm, Let's Encrypt via certbot.
   *  - `'rpx'` — the existing `@stacksjs/rpx` gateway with on-demand TLS.
   * Independent of {@link proxy}, which only configures the rpx engine details.
   * @default 'nginx'
   */
  webServer?: 'nginx' | 'rpx'

  /**
   * Reusable nginx config templates, keyed by name. A site references one via
   * `site.nginx.template`, and its directive lines are injected into that
   * site's server block — define a hardening/caching/proxy snippet once and
   * share it across sites (Forge's nginx templates).
   */
  nginxTemplates?: Record<string, string[]>

  /**
   * On-box managed services to install (Forge's single-server model): the
   * database engine, cache, and search. Each may be `true` for defaults or an
   * object for pinning a version. Omit to install nothing (e.g. when pointing
   * the app at a managed/RDS database instead).
   *
   * Named `managedServices` to avoid colliding with the ECS microservices
   * `services` array above.
   */
  managedServices?: ComputeServicesConfig

  /**
   * Application database created on the box's {@link managedServices} engine
   * (role + schema, Forge-style).
   *
   * @deprecated Use the canonical {@link InfrastructureConfig.appDatabase}
   * instead — same shape, one obvious home next to the other infrastructure
   * declarations. This alias is still honored everywhere `appDatabase` is read
   * (see `resolveAppDatabase`) so existing configs keep working; `appDatabase`
   * wins when both are set.
   */
  database?: DatabaseConfig

  /**
   * Host firewall (UFW). When enabled, only SSH + the listed ports are open.
   * On Hetzner this complements the cloud firewall; on a bare box it's the
   * primary firewall. @default { enabled: true } for PHP boxes
   */
  firewall?: ComputeFirewallConfig
  /**
   * Kernel-level flood mitigation (nftables + sysctl). On by default; `false`
   * disables it. UFW decides which ports are open, this decides what happens to
   * the traffic arriving on them.
   */
  ddos?: boolean | ComputeDdosConfig
  /**
   * Web application firewall (zig-waf). On by default in detection-only mode,
   * so it scores and logs without refusing anything until you promote it.
   */
  waf?: boolean | ComputeWafConfig

  /**
   * Automatic unattended security/system updates (Forge's "maintenance"). When
   * enabled, installs `unattended-upgrades` and enables daily auto-updates.
   * Off leaves the image's own setting, and Ubuntu's images have them on. Either
   * way services are restarted one at a time after an update, not all at once.
   * @default true for PHP boxes
   */
  autoUpdates?: boolean

  /**
   * Self-updating binaries to keep current on the box.
   *
   * `autoUpdates` above covers the *operating system*. This covers the tools
   * you deploy: anything that ships as a GitHub release and can replace itself
   * (`<binary> upgrade`). ts-cloud renders the systemd service, timer and pause
   * switch for each one, so a project never hand-writes that into `userData`:
   *
   * ```ts
   * appUpdates: [{ service: 'mail', binary: '/opt/mail/mail-server' }]
   * ```
   *
   * ts-cloud only schedules the check. Skipping when already current, refusing
   * to downgrade, and rolling back a binary that will not start are the tool's
   * own responsibility — list a tool here only if its `upgrade` does those.
   */
  appUpdates?: ComputeAppUpdateTarget[]

  /**
   * Scheduled database backups (powered by `ts-backups`), synced to object
   * storage. Off unless configured.
   */
  backups?: ComputeBackupConfig

  /**
   * Operator SSH keys authorized on the box, in addition to the deploy key.
   * Managed declaratively: keys are written to `authorized_keys` inside a
   * ts-cloud-managed block on every provision/deploy, so adding one is as
   * simple as adding an entry here and redeploying.
   */
  sshKeys?: SshKeyConfig[]

  /**
   * Bounded disk retention on box hosts (Hetzner and ssh providers, and AWS
   * EC2 boxes deployed over SSM).
   *
   * ts-cloud prunes what it leaves behind on a box: abandoned upload staging,
   * the release artifact cache, the Bun download cache, journald, unused
   * container images and the apt cache. Current and rollback releases are never
   * touched; `keepReleases` governs those. The cleanup runs after every deploy,
   * after a failed one, and on a systemd timer, so a box that stops deploying
   * still cleans. It reads root-filesystem usage first: below
   * `pressure.lowWaterPercent` it skips the expensive rules, and at or above
   * `pressure.highWaterPercent` it prunes on shorter windows and warns.
   *
   * The box owner configures this setting. Attached projects leave the
   * owner's cleanup script and timer in place, and install the default one on
   * a box that has none, as when no owner ever deploys. On the owner, `false` turns
   * the whole mechanism off, including a timer an earlier deploy installed.
   * Omit for the defaults.
   */
  hostCleanup?: boolean | ComputeHostCleanupConfig
}

/**
 * What the role of a server in a generated stack may reach in AWS, beyond
 * running the Systems Manager and CloudWatch agents and pulling its
 * releases. Every statement names its resources; none is on `*`.
 *
 * Left alone, the role reaches what the stack itself declares for the app:
 * the buckets under `infrastructure.storage` (with the KMS key of each that
 * names one), the mail domain of `infrastructure.email` with the stack's
 * configuration set, the parameters under `/<slug>/<environment>`, and the
 * backup prefix of `compute.backups` when backups use the server's own
 * credentials. A list given here replaces the default it has.
 *
 * @example
 * ```ts
 * compute: {
 *   permissions: {
 *     storage: ['uploads'],
 *     emailIdentities: ['example.com', 'billing@other.example'],
 *     parameterPaths: ['/my-app/production', '/shared'],
 *     statements: [{
 *       Sid: 'Jobs',
 *       Effect: 'Allow',
 *       Action: ['sqs:SendMessage', 'sqs:ReceiveMessage', 'sqs:DeleteMessage'],
 *       Resource: 'arn:aws:sqs:us-east-1:111122223333:my-app-production-jobs',
 *     }],
 *   },
 * }
 * ```
 */
export interface ServerPermissionsConfig {
  /**
   * Entries of `infrastructure.storage` whose buckets the server lists,
   * reads and writes (`s3:ListBucket`, `s3:GetObject`, `s3:PutObject`).
   * An empty list grants none of them.
   * @default every entry
   */
  storage?: string[]
  /** Buckets this stack does not declare that it lists, reads and writes, by bucket name. */
  buckets?: string[]
  /**
   * ARNs of the customer managed KMS keys the buckets named in `buckets` are
   * encrypted under. The key of a `storage` entry is granted with the entry.
   */
  bucketKeyArns?: string[]
  /**
   * SES identities it sends mail from: a domain, which covers every address
   * at it, or one address.
   * @default the domain of `infrastructure.email`
   */
  emailIdentities?: string[]
  /**
   * Names of the SES configuration sets it may send with.
   * @default the stack's own, when `infrastructure.email` creates one
   */
  emailConfigurationSets?: string[]
  /**
   * Parameter Store paths it reads: each path, and every parameter under it.
   * @default `/<slug>/<environment>`
   */
  parameterPaths?: string[]
  /**
   * Statements added as they are written, for anything the lists above do
   * not cover: deleting objects, a queue, a table, a DNS zone.
   */
  statements?: IAMPolicyStatement[]
}

/** Inbound access to one port. See {@link ComputeConfig.ingress}. */
export interface ComputeIngressRule {
  port: number
  /** Source CIDRs, IPv4 (`203.0.113.0/24`) or IPv6 (`2001:db8::/32`). */
  cidrs: string[]
  /** @default 'tcp' */
  protocol?: 'tcp' | 'udp'
}

/** Persistent Linux block storage managed by the compute owner. */
export interface ComputeVolumeConfig {
  /** Provider resource name; defaults to <project>-<environment>-<key>. */
  name?: string
  /** Capacity in GB. Existing volumes may grow but never shrink. */
  size: number
  /** Absolute Linux mount path, persisted by filesystem UUID. */
  mountPath: string
  /**
   * Refuse provider-side deletion. On AWS, a volume is deleted with its
   * instance's teardown only when this is `false`; otherwise it is kept.
   * @default true
   */
  deleteProtection?: boolean
  /** EBS volume type (AWS). Same names as `compute.disk.type`. @default 'gp3' */
  type?: 'standard' | 'ssd' | 'premium' | 'gp3' | 'gp2' | 'io1' | 'io2' | 'st1' | 'sc1'
  /** Provisioned IOPS (AWS gp3, io1, io2). */
  iops?: number
  /** Throughput in MiB/s (AWS gp3). */
  throughput?: number
  /** Encrypt the EBS volume (AWS). @default true */
  encrypted?: boolean
  /**
   * ssh provider: the already-attached disk, as an absolute path under
   * `/dev` (prefer a stable one: `/dev/disk/by-id/...`, or
   * `/dev/disk/by-label/<label>`). It is formatted only when it carries no
   * filesystem and no partition table.
   */
  device?: string
  /**
   * Take provider snapshots of this volume on a schedule and prune them.
   *
   * AWS: an EBS Data Lifecycle Manager policy targets the volume by its `Name`
   * tag and is reconciled on every deploy that applies compute changes;
   * removing `snapshots` deletes the policy and keeps the snapshots it made.
   * Snapshots carry the volume's tags (project, environment, volume) and
   * `ts-cloud:snapshot-of`.
   *
   * Hetzner Cloud has no volume snapshot API, so declaring this on Hetzner
   * stops the deploy rather than leaving the volume silently unprotected.
   */
  snapshots?: ComputeVolumeSnapshotConfig
}

/** See {@link CloudConfig.jobMachines}. AWS only for now. */
export interface JobMachineConfig {
  /** Local path of the bash script the machine runs, relative to the project root. */
  script: string
  /** Instance types in preference order; the next is tried when one has no capacity. */
  instanceTypes: string[]
  /** Spot is cheaper and can be taken back; a reclaimed run is reported failed. @default 'on-demand' */
  market?: 'spot' | 'on-demand'
  /** @default the project's region */
  region?: string
  /** Root disk in GB. @default 40 */
  diskGb?: number
  /** Stripe the instance's NVMe instance-store drives into one filesystem at `/mnt/work`. @default true */
  instanceStore?: boolean
  /** Where the artifact, the status record and the log tail go. */
  artifact: {
    /** S3 bucket (or S3-compatible, with `endpoint`). Checked writable before anything is rented. */
    bucket: string
    /** Key prefix for this job's artifacts and run records. */
    prefix: string
    /** S3-compatible endpoint, e.g. an R2 account endpoint. @default AWS S3 in `region` */
    endpoint?: string
    /** Bucket region for signing. @default the job's region (`auto` for R2) */
    region?: string
    /** Names of the launcher's environment variables holding the writer's key pair. Delivered over SSH, never in user data. */
    accessKeyIdEnv: string
    secretAccessKeyEnv: string
  }
  /** Terminated by the reaper past this age, whatever it reports; the machine also shuts itself down at this age. @default 12 */
  maxAgeHours?: number
  /** A run whose heartbeat has not moved in this long is terminated and reported failed. @default 60 */
  silenceMinutes?: number
  /** Extra environment for the script. Values are delivered like credentials. */
  env?: Record<string, string>
}

/** See {@link ComputeConfig.deployStrategy}. */
export interface ComputeReplaceStrategy {
  type: 'replace'
  /** Readiness of the new box before it takes the address. */
  warmUp?: {
    /** Run on the new box after the release is deployed; a non-zero exit fails the deploy. */
    command?: string
    /** Polled on the new box itself (from loopback, over SSM on AWS and SSH on Hetzner) until it answers 2xx/3xx. */
    healthCheck?: {
      path: string
      /** @default 80 (the rpx gateway); without rpx, the checked site's own `port` */
      port?: number
      /** Host header to send. @default the first site's domain */
      host?: string
    }
  }
  /** Longest the warm-up may take before the new box is abandoned. @default 1800 */
  timeoutSeconds?: number
  /** Keep the old box this long after the switch, for rollback by address. @default 60 */
  retainOldForMinutes?: number
  /**
   * Per declared volume (`compute.volumes` key), how the new box gets it:
   * - `'move'` (default): detached from the old box and attached to the new
   *   one after warm-up, just before the address switch; its writers on the
   *   old box stop for that moment.
   * - `'from-snapshot'`: a new volume is created from the volume's latest
   *   snapshot before the release is deployed, so the new box warms up on
   *   its own copy and the old one keeps serving from the original. AWS
   *   only: Hetzner has no volume snapshots.
   */
  volumes?: Record<string, 'move' | 'from-snapshot'>
}

/** See {@link ComputeVolumeConfig.snapshots}. */
export interface ComputeVolumeSnapshotConfig {
  /**
   * When to snapshot, in UTC:
   * - `'hourly'`, `'daily'` (at `at`), `'weekly'` (Sundays at `at`);
   * - `{ everyHours }`: every 1, 2, 3, 4, 6, 8, 12 or 24 hours from `at`;
   * - `{ cron }`: an AWS six-field cron body, e.g. `'0 3 ? * MON-FRI *'`.
   */
  schedule: 'hourly' | 'daily' | 'weekly' | { everyHours: 1 | 2 | 3 | 4 | 6 | 8 | 12 | 24 } | { cron: string }
  /** UTC `HH:MM` the schedule starts from. @default '03:00' */
  at?: string
  /** Keep the newest `count` snapshots, or those younger than `days`; exactly one. */
  retention: { count: number, days?: never } | { days: number, count?: never }
}

/**
 * Retention windows for {@link ComputeConfig.hostCleanup}. Each field is an age
 * past which the matching files are deleted; omit one to keep its default.
 */
export interface HostCleanupRetention {
  /**
   * Abandoned upload staging (`/var/ts-cloud/staging`, `/tmp/*-release.tar.gz`).
   * Doubles as the in-flight bound for a concurrent deploy, so it cannot go
   * below 15. @default 60
   */
  stagingMaxAgeMinutes?: number
  /** Completed `*.tar.gz` in the release artifact cache, `-mtime` days. @default 2 */
  artifactMaxAgeDays?: number
  /**
   * `.tmp` uploads to the artifact cache stranded by a dropped transfer. An
   * upload in flight is younger than this, so it cannot go below 15. @default 60
   */
  artifactUploadMaxAgeMinutes?: number
  /** Bun's install (download) cache, `-mtime` days. @default 7 */
  bunCacheMaxAgeDays?: number
  /** journald retention by age. @default 14 */
  journalMaxAgeDays?: number
  /** journald retention by size. @default 512 */
  journalMaxSizeMb?: number
  /** Unused docker/podman images, by age. @default 168 */
  containerImageMaxAgeHours?: number
}

/** How host cleanup reacts to a filling disk. See {@link ComputeHostCleanupConfig.pressure}. */
export interface HostCleanupPressureConfig {
  /**
   * Below this root-filesystem usage the cleanup runs only the cheap rules
   * (staging, artifacts, journald, registered paths) and skips the Bun cache
   * walk, image prunes and `apt-get clean`. `0` always runs everything.
   * @default 50
   */
  lowWaterPercent?: number
  /**
   * At or above this usage the cleanup prunes with {@link escalated} windows,
   * prints a warning, and notifies the on-box notifier if it is still above
   * after cleaning. @default 85
   */
  highWaterPercent?: number
  /**
   * Windows used at or above the high-water mark. Never looser than the normal
   * ones: each field is the smaller of the two.
   * @default { artifactMaxAgeDays: 0, bunCacheMaxAgeDays: 1, journalMaxAgeDays: 3, journalMaxSizeMb: 256, containerImageMaxAgeHours: 24 }
   */
  escalated?: HostCleanupRetention
}

/**
 * A directory another component writes timestamped files into, pruned by the
 * same cleanup on the same schedule. Only direct children of `path` whose name
 * matches `pattern` are candidates, and only on the same filesystem.
 */
export interface HostCleanupPathRule {
  /** Absolute directory, e.g. `/root/rpx-backups`. Not `/`, and not under `/var/www`. */
  path: string
  /** `find -name` glob for the entries to prune, e.g. `cert-backup-*`. */
  pattern: string
  /** Delete entries older than this many days (`-mtime`). */
  maxAgeDays: number
  /** Prune matching files, or matching directories with their contents. @default 'file' */
  type?: 'file' | 'directory'
}

/** Host cleanup settings. See {@link ComputeConfig.hostCleanup}. */
export interface ComputeHostCleanupConfig {
  /**
   * Install the `ts-cloud-host-cleanup.timer` systemd timer, so cleanup runs on
   * a schedule rather than only when something deploys. `false` removes a timer
   * an earlier deploy installed and keeps the deploy-time run. @default true
   */
  timer?: boolean
  /** systemd `OnCalendar=` expression for the timer. @default 'daily' */
  schedule?: string
  /** Retention windows; omit a field to keep its default. */
  retention?: HostCleanupRetention
  /**
   * Disk-pressure thresholds. `false` runs every rule with the normal windows
   * regardless of usage, as ts-cloud did before the thresholds existed.
   */
  pressure?: boolean | HostCleanupPressureConfig
  /** Extra directories to prune, e.g. a proxy's own backups. */
  paths?: HostCleanupPathRule[]
  /**
   * How a deploy runs the cleanup. `'background'` starts it at idle priority
   * and moves on, so retention never lengthens a deploy; `'wait'` runs it
   * inline. Either way a root filesystem at or above the high-water mark runs
   * it inline, since the release may need the room. @default 'background'
   */
  deploy?: 'background' | 'wait'
  /**
   * A deploy skips the cleanup when a run completed within this many minutes,
   * unless the disk is at or above the high-water mark. The timer always runs.
   * `0` runs on every deploy. @default 30
   */
  minIntervalMinutes?: number
}

/** An operator SSH key authorized on the box. See {@link ComputeConfig.sshKeys}. */
export interface SshKeyConfig {
  /** Human label for the key (comment). */
  name: string
  /** The public key line (e.g. `ssh-ed25519 AAAA… user@host`). */
  publicKey: string
}

/**
 * On-box monitoring + resource alerts. See {@link ComputeConfig.monitoring}.
 * The collector writes a metrics snapshot every minute; when a threshold is
 * breached it calls the on-box notifier (Slack/Discord/Telegram/webhook) once
 * per OK→alert transition (and again on recovery), so channels aren't spammed.
 */
export interface ComputeMonitoringConfig {
  /** Enable the metrics collector. @default true */
  enabled?: boolean
  /** Filesystems to report and alert on. A required mount must be a mount point. */
  filesystems?: Array<string | { path: string, requiredMount?: boolean }>
  /** Alert thresholds; omit a field to keep its default. */
  alerts?: {
    /** Alert when 1-min load average per CPU exceeds this. @default 2 */
    cpuLoadPerCore?: number
    /** Alert when used memory percentage is ≥ this. @default 90 */
    memPercent?: number
    /** Alert when root-filesystem usage percentage is ≥ this. @default 90 */
    diskPercent?: number
    /**
     * Monthly bandwidth allowance in TB (decimal, as providers quote it).
     *
     * Set it and the collector accumulates month-to-date rx+tx and warns once
     * {@link bandwidthPercent} of the allowance is used — before the provider's
     * overage mail. Omit (or 0) to skip bandwidth alerting entirely; the
     * accounting is still collected either way.
     */
    bandwidthTb?: number
    /** Alert when month-to-date bandwidth is ≥ this share of the allowance. @default 80 */
    bandwidthPercent?: number
  }
  /**
   * Endpoints reporting object-storage egress.
   *
   * Host network counters cannot see this. When an application redirects
   * downloads to object storage (or to a CDN in front of it), the bytes never
   * cross the host's NIC — the box can look idle while the bucket serves
   * terabytes, and the first sign of an overrun is the provider's invoice. The
   * only component that knows is the application doing the redirecting, so this
   * polls it and records what it reports.
   *
   * Each endpoint must return an {@link EgressReport}.
   */
  egressEndpoints?: EgressEndpointConfig[]

  /**
   * Alarms raised from outside the box, by the provider (AWS CloudWatch on
   * the lightweight EC2 path). The on-box collector cannot report that the
   * instance itself is down or impaired; these can. Reconciled on every
   * provision: an alarm removed here is deleted, and alarms follow a
   * replacement instance.
   *
   * On the `ssh` provider, when the host is an EC2 instance in the
   * project's region (found by its address), `cloud account:apply` and a
   * Stacks deploy put the same alarms on that instance. A box the project
   * does not own (a tenant on a shared host) never gets the recover action:
   * moving the instance is its owner's call.
   */
  alarms?: ServerAlarmsConfig
}

/** An alarm on a box metric. `false` turns it off. */
export interface ServerAlarmThreshold {
  /** Seconds per evaluation period. @default 60 (status checks), 300 (CPU), 3600 (network out) */
  periodSeconds?: number
  /** Consecutive breaching periods before the alarm fires. @default 2 (status checks), 3 (CPU), 1 (network out) */
  evaluationPeriods?: number
}

/** An AWS Budget declaration. See {@link InfrastructureConfig.budget}. */
export interface BudgetConfig {
  /** Monthly limit, in `currency`. */
  monthly: number
  /** ISO currency code AWS bills in. @default 'USD' */
  currency?: string
  /**
   * Percentages of `monthly` that notify. A number is on actual spend; an
   * object can ask for the forecast instead, which catches a runaway before
   * the money is spent.
   * @default [80, 100, { percent: 100, forecast: true }]
   */
  thresholds?: Array<number | { percent: number, forecast?: boolean }>
  /**
   * Who hears about it: email addresses, and/or an SNS topic (such as the
   * `<slug>-<environment>-alarms` topic of `compute.monitoring.alarms`). A
   * topic's access policy must allow `budgets.amazonaws.com` to publish.
   */
  notify: {
    emails?: string[]
    topicArn?: string
    /**
     * Notify the environment's `<slug>-<environment>-alarms` topic of
     * `compute.monitoring.alarms`, so budgets and alarms reach the same
     * subscribers. ts-cloud lets `budgets.amazonaws.com` publish to it.
     */
    alarmTopic?: boolean
  }
  /**
   * Only spend in these AWS regions counts, such as the region a build
   * machine runs in. @default every region
   */
  regions?: string[]
  /**
   * Count credits and refunds against the budget. Off by default: an account
   * running on credits nets to zero, so a budget that counted them would
   * never fire however much was used. @default false
   */
  includeCredits?: boolean
}

/** One IAM policy statement, as AWS writes it. */
export interface IamPolicyStatement {
  Sid?: string
  Effect: 'Allow' | 'Deny'
  Action: string | string[]
  Resource: string | string[]
  Condition?: Record<string, Record<string, string | string[] | boolean>>
}

/** A least-privilege IAM identity. See {@link InfrastructureConfig.identities}. */
export interface IdentityConfig {
  /** What it is for, kept on the IAM user's `ts-cloud:purpose` tag. */
  description?: string
  /** Everything it may do; nothing else is allowed. */
  statements: IamPolicyStatement[]
}

/** Box-level alarms. See {@link ComputeMonitoringConfig.alarms}. */
export interface ServerAlarmsConfig {
  /** `StatusCheckFailed_Instance`: the OS is unreachable. @default true */
  instanceStatusCheck?: boolean | ServerAlarmThreshold
  /**
   * `StatusCheckFailed_System`: the host underneath is impaired. With
   * `recover` (the default) EC2 moves the instance to healthy hardware,
   * keeping its id, Elastic IP and EBS volumes.
   * @default true
   */
  systemStatusCheck?: boolean | (ServerAlarmThreshold & { recover?: boolean })
  /** Sustained CPU utilization. Off unless set. */
  cpu?: false | (ServerAlarmThreshold & { /** Percent. @default 80 */ threshold?: number })
  /**
   * Bytes the instance sends, summed per period: a leak, a scrape or a runaway
   * sync shows here before it shows on the bill, and it is the one bandwidth
   * figure seen from outside the box. Off unless set.
   */
  networkOut?: false | (ServerAlarmThreshold & { /** Gigabytes (10^9 bytes) sent per period. */ gigabytes: number })
  /**
   * Where alarms notify: an existing SNS topic, and/or email addresses (ts-cloud
   * creates `<slug>-<environment>-alarms` and subscribes them; each address
   * confirms once by email). Without either, alarms still fire and recover.
   */
  notify?: {
    topicArn?: string
    emails?: string[]
    /**
     * HTTPS endpoints subscribed to the `<slug>-<environment>-alarms` topic,
     * such as an app route that verifies each message (`verifySnsMessage`)
     * and passes it on to mail and error tracking. The endpoint confirms the
     * subscription itself, by fetching the `SubscribeURL` SNS sends it.
     */
    endpoints?: string[]
  }
}

/** An application endpoint reporting its own object-storage egress. */
export interface EgressEndpointConfig {
  /** Short slug identifying this source in metrics (e.g. "registry"). */
  name: string
  /** Absolute URL returning an {@link EgressReport} as JSON. */
  url: string
  /**
   * Name of an environment variable holding a bearer token for the request.
   *
   * The variable name, never the token itself — config is committed, tokens are
   * not. Omit for a public endpoint.
   */
  tokenEnv?: string
}

/**
 * What an {@link EgressEndpointConfig} URL is expected to return.
 *
 * Every field is optional and validated on arrival: a partial or malformed
 * report degrades to fewer recorded series rather than failing the whole
 * telemetry collection, because losing host metrics to a bad egress endpoint
 * would be a bad trade.
 *
 * `days` is the valuable part. Reporting a per-day history rather than a single
 * running counter means the collector can replay it — any day missed while the
 * collector was down still lands, and re-collecting the same day is idempotent
 * rather than double-counted.
 */
export interface EgressReport {
  /** UTC day key (YYYY-MM-DD) the `today` figures describe. */
  today?: string
  todayBytes?: number
  /** UTC month key (YYYY-MM) the month-to-date figures describe. */
  month?: string
  monthBytes?: number
  /** Monthly allowance in bytes; 0 or absent when none is configured. */
  budgetBytes?: number
  /** Share of the allowance consumed, or null when there is no allowance. */
  budgetUsedPercent?: number | null
  /** Straight-line month-end projection in bytes. */
  projectedMonthBytes?: number
  /** Per-day totals, oldest first. */
  days?: Array<{ date: string, bytes: number, downloads?: number }>
}

/** Host firewall (UFW) configuration. See {@link ComputeConfig.firewall}. */
export interface ComputeFirewallConfig {
  /** Enable UFW. @default true */
  enabled?: boolean
  /** TCP ports to allow in addition to SSH/80/443 (always allowed). */
  allowedPorts?: number[]
}

/**
 * Kernel-level flood mitigation (nftables + sysctl).
 *
 * On by default. UFW decides which ports are open; this decides what happens to
 * the traffic arriving on them - SYN floods, connection exhaustion, slow-loris,
 * and single-source hammering. Set `false` to skip it entirely.
 */
export interface ComputeDdosConfig {
  enabled?: boolean
  /** Ports the ruleset protects. @default [80, 443] */
  ports?: number[]
  /** CIDRs that bypass every limit: monitoring, office IPs, a load balancer. */
  allowlist?: string[]
  /** CIDRs dropped outright. */
  blocklist?: string[]
  /** Count what would be dropped without dropping it. */
  monitorOnly?: boolean
  thresholds?: {
    newConnectionsPerSecond?: number
    concurrentPerSource?: number
    synPerSecond?: number
    burst?: number
    icmpPerSecond?: number
    banSeconds?: number
  }
}

/**
 * Web application firewall (zig-waf), configured at provision time.
 *
 * Defaults to `detection`: rules evaluate and matches are logged and scored,
 * nothing is blocked. Promote to `blocking` once you have read your own
 * detection log - a ruleset nobody has checked against real traffic will refuse
 * some of it.
 */
export interface ComputeWafConfig {
  mode?: 'off' | 'detection' | 'blocking'
  /** OWASP CRS paranoia level. 1 is the only level safe unattended. */
  paranoiaLevel?: 1 | 2 | 3 | 4
  /** Inbound anomaly score at which a request is blocked in `blocking` mode. */
  inboundThreshold?: number
  /** Outbound anomaly score threshold, guarding against data leaking back out. */
  outboundThreshold?: number
  /** Largest request body inspected, in bytes. */
  maxBodyBytes?: number
  /** Reject a body too large to inspect instead of passing it uninspected. @default true */
  rejectOversizedBody?: boolean
  /** Paths never inspected. Each one is an unguarded route. */
  bypassPaths?: string[]
  /**
   * CRS rules switched off, globally or for a path pattern, each with the reason it was reviewed.
   * Guardian's exclusion wizard writes these as config changes; ts-cloud only renders them.
   */
  exclusions?: ComputeWafRuleExclusion[]
  /** Extra SecLang appended verbatim, for rules there is no model for. */
  customRules?: string[]
  /** Audit record format. Forwarding switches it to OCSF unless set. */
  auditFormat?: 'Native' | 'JSON' | 'LegacyJSON' | 'OCSF'
  /**
   * Ship audit events to a Guardian ingest endpoint with a per-host token. The token is written to
   * a root-only file on the box, never into the WAF config; the local audit log stays as fallback.
   */
  forward?: { url: string, token: string, intervalSeconds?: number }
  /**
   * HTTP methods CRS rule 911100 lets through. Unset keeps the CRS default, `GET HEAD POST OPTIONS`,
   * which refuses an API's PUT, PATCH and DELETE once the mode is `blocking`.
   */
  allowedMethods?: string[]
}

/** One reviewed WAF rule exclusion. See {@link ComputeWafConfig.exclusions}. */
export interface ComputeWafRuleExclusion {
  /** CRS rule id to disable. */
  ruleId: number
  /** Only for request paths matching this regex. Omit to disable the rule everywhere. */
  pathPattern?: string
  /** Why, so the exclusion can be reviewed rather than inherited forever. */
  reason: string
}

/** Scheduled database backup configuration. See {@link ComputeConfig.backups}. */
/**
 * One self-updating binary that ts-cloud should keep current. See
 * `ComputeConfig.appUpdates`.
 */
export interface ComputeAppUpdateTarget {
  /**
   * systemd service the tool runs as. Also names the generated units
   * (`<service>-upgrade.service` / `.timer`) and is passed to the tool so it
   * restarts the right unit after installing.
   */
  service: string

  /** Absolute path of the installed binary to replace. */
  binary: string

  /** Subcommand that performs the self-update. @default 'upgrade' */
  command?: string

  /** Release channel to follow. @default 'stable' */
  channel?: 'stable' | 'canary'

  /** systemd `OnCalendar` expression for the check. @default 'daily' */
  schedule?: string

  /**
   * Randomized spread applied to the scheduled time, so a fleet does not
   * stampede the release API at once. @default '4h'
   */
  randomizedDelay?: string

  /** Extra flags appended to the update command (e.g. `--repo owner/name`). */
  args?: string[]

  /** Set false to render nothing for this target. @default true */
  enabled?: boolean
}

export interface ComputeBackupConfig {
  /** Pin the first-party backup tool used by the scheduled runner. */
  version?: string
  /** Optional published package archive; verify its SHA-256 before installation. */
  archive?: { url: string; sha256: string }
  /** Enable scheduled backups. @default false */
  enabled?: boolean
  /** Cron schedule for the backup run. @default '0 2 * * *' (daily 02:00) */
  schedule?: string
  /** Keep the newest N backups locally. @default 5 */
  retentionCount?: number
  /** Delete local backups older than N days. @default 30 */
  retentionDays?: number
  /** Object-storage bucket (S3 or Hetzner) the backups are synced to. */
  bucket?: string
  /** S3-compatible endpoint (e.g. Hetzner object storage). Omit for AWS S3. */
  endpoint?: string
  /** Explicit destination region, independent of any application AWS region. */
  region?: string
  prefix?: string
  credentials?: { accessKeyId: string; secretAccessKey: string }
  /** Separate recovery secret; provisioned root-only and never sent to app sites. */
  encryptionKey?: string
  /** Additional project-owned files included in the encrypted recovery copies. */
  files?: Array<{ name: string; path: string; optional?: boolean; include?: string[]; exclude?: string[] }>
}

/**
 * A PHP version selector. Known versions provide editor autocomplete; the
 * `(string & {})` arm keeps it open for versions released after this type was
 * written (e.g. a future `'8.5'`) without a type error.
 */
export type PhpVersion = '8.1' | '8.2' | '8.3' | '8.4' | (string & {})

/**
 * PHP-FPM provisioning for a compute box. See {@link ComputeConfig.php}.
 */
export interface ComputePhpConfig {
  /**
   * PHP versions to install (e.g. `['8.3', '8.2']`). Each gets its own php-fpm
   * pool/socket so sites can pin different versions. @default ['8.3']
   */
  versions?: PhpVersion[]
  /** Default PHP version for sites that don't set `phpVersion`. @default first of `versions` */
  default?: PhpVersion
  /**
   * Extra PHP extensions to install beyond the Laravel baseline (mbstring, xml,
   * curl, mysql, pgsql, redis, gd, bcmath, zip, intl). apt package suffixes,
   * e.g. `['imagick', 'swoole']`.
   */
  extensions?: string[]
  /**
   * Apply the production OPcache + php.ini tuning (Forge's "Optimize for
   * Production"): OPcache on with timestamp validation off, larger file/string
   * buffers, and a bigger realpath cache. Deploys restart php-fpm, so disabled
   * timestamp validation is safe. @default true
   */
  optimizeForProduction?: boolean
  /**
   * Extra `php.ini` directives merged on top of the production tuning (and
   * applied even when {@link optimizeForProduction} is false), e.g.
   * `{ memory_limit: '512M', upload_max_filesize: '128M' }`.
   */
  ini?: Record<string, string>
}

/**
 * On-box managed services (database / cache / search) for a compute box.
 * Each entry is `true` (install with defaults) or an object pinning a version.
 * See {@link ComputeConfig.services}.
 */
export interface VitessKeyspaceConfig {
  /** Keyspace name. */
  name: string
  /**
   * Whether the keyspace is sharded. An unsharded keyspace has one shard
   * (`0`) and needs no VSchema to be routable, which makes it the right
   * starting point for an application that has not yet decided how to shard.
   */
  sharded?: boolean
}

export interface VitessServiceConfig {
  /**
   * `combo` for a single-process development stack, `cluster` for real
   * daemons. Defaults to `cluster`, because a config that provisions
   * infrastructure should not quietly give you a non-durable one.
   */
  mode?: 'combo' | 'cluster'
  /**
   * Pantry version spec for `vitess.io`. Omit for the registry's latest.
   *
   * **Requires Vitess 20 or newer.** Vitess renamed every daemon flag from
   * `snake_case` to `kebab-case` in v20 and removed the old spellings in a
   * later release; the generated systemd units use the current names, so
   * pinning an older version produces daemons that refuse to start.
   */
  version?: string
  /** Cell (failure domain) name. Vitess requires at least one. */
  cell?: string
  /** Keyspaces to create at provision time. */
  keyspaces?: VitessKeyspaceConfig[]
  /** Override vtgate's MySQL port. Applications connect here. */
  vtgatePort?: number
  /**
   * Username applications authenticate to vtgate with. Defaults to `vitess`.
   *
   * vtgate requires an auth server; there is no unauthenticated cluster mode
   * worth offering, since its port would otherwise be an open database.
   */
  username?: string
  /** Password for {@link username}. */
  password?: string
  /**
   * Address vtgate binds its MySQL port to. Defaults to `127.0.0.1`.
   *
   * The single-box model puts the application on this same host, so the
   * default keeps the database off the network entirely. Set `0.0.0.0` only
   * when something off-box genuinely needs to connect, and pair it with a
   * firewall rule.
   */
  bindAddress?: string
  /**
   * External topology store, e.g. `http://etcd-a.internal:2379`. When set,
   * etcd is not installed on the box and the daemons point here instead.
   */
  etcdEndpoint?: string
  /**
   * MySQL port for the tablet's managed mysqld. Not something applications
   * should connect to: writing directly to a tablet's mysqld bypasses Vitess.
   */
  mysqlPort?: number
}

/**
 * The box's own PostgreSQL engine.
 *
 * `settings` are server parameters, written with `ALTER SYSTEM` and reloaded
 * on every deploy that sets up the app database, so the engine converges on
 * what the config says rather than on whatever someone last typed into psql.
 *
 * `idle_session_timeout` is the one most boxes want. Every co-located process
 * holds a pool, pools idle rather than close, and a release that never shut
 * its connections fills `max_connections` until the next deploy cannot get a
 * slot to migrate. Setting it also ends sessions that have already idled past
 * it, so the deploy that sets it is not itself the one left without a slot.
 *
 * Parameters that only take effect on a restart (`max_connections`,
 * `shared_buffers`, ...) are written but not applied: the deploy says which are
 * pending rather than restarting the database under the running release.
 */
export interface PostgresServiceConfig {
  /**
   * Exact Pantry release of `postgresql.org` to install (e.g. `'19.0'`).
   * Defaults to the release ts-cloud is tested against, so a box provisioned
   * later gets the same major as the ones before it. A deploy refuses to move
   * an existing box to another major in place and explains the
   * dump-and-restore path instead.
   */
  version?: string
  settings?: Record<string, string | number | boolean>
}

export interface TypesenseServiceConfig {
  /** Official Pantry package release. Defaults to 30.2. */
  version?: string
  /** Stable private administrator key: 32-256 URL-safe characters. */
  apiKey: string
  /** Loopback by default; a services fleet must explicitly name its private address. */
  bindAddress?: string
  /** HTTP port; the adjacent lower port is reserved for peering. Defaults to 8108. */
  port?: number
  /**
   * Absolute directory Typesense keeps its data in. Defaults to
   * `/var/lib/ts-cloud-typesense`. Put it on a declared `compute.volumes`
   * mount to keep the index off the root disk; the service then refuses to
   * start while that volume is not mounted. Changing it on a box that already
   * has data stops the deploy with migration instructions instead of starting
   * on an empty index (see the Typesense guide).
   */
  dataDir?: string
  /** systemd `MemoryMax`, a hard ceiling (e.g. `'9G'`, `'60%'`). */
  memoryMax?: string
  /** systemd `MemoryHigh`, where the kernel starts reclaiming (e.g. `'8G'`). */
  memoryHigh?: string
  /** systemd `CPUQuota` (e.g. `'200%'` for two cores). */
  cpuQuota?: string
  /** `--thread-pool-size`: request-handling threads. */
  threadPoolSize?: number
  /** `--cache-num-entries`: search result cache entries. */
  cacheNumEntries?: number
  /** `--enable-cors`. */
  enableCors?: boolean
  /**
   * Other Typesense server flags, by name without the leading dashes
   * (e.g. `{ 'snapshot-interval-seconds': 3600 }`). Only known flags are
   * accepted, and the ones ts-cloud sets itself (key, addresses, ports,
   * data directory) cannot be overridden here.
   */
  flags?: Record<string, string | number | boolean>
  /**
   * Seconds a deploy waits for Typesense to answer healthy after a restart.
   * A restart reloads the whole index from disk, which takes minutes for
   * millions of documents. Defaults to 60.
   */
  readyTimeoutSeconds?: number
  /**
   * On a host this project attaches to (`cloud.attachTo`): this project alone
   * uses this Typesense, so its deploy installs it and keeps it current, as an
   * owned box's deploy does. The host records the project as its owner, and
   * the deploy refuses when the host's owner or another project already runs
   * Typesense there. Has no effect on a box this project owns.
   */
  tenantOwned?: boolean
}

export interface ZigSearchBackupConfig {
  /** S3 / GCS / Spaces / R2 bucket name holding content-addressed segment snapshots. */
  bucket: string
  /** Key prefix inside the bucket (e.g. `clusters/prod-eu`). */
  prefix?: string
  /** Optional custom S3-compatible endpoint (Hetzner Object Storage, R2, DO Spaces). */
  endpoint?: string
  /** Cloud region for the snapshot bucket. */
  region?: string
  /** systemd OnCalendar schedule (e.g. `'*-*-* 03:00:00'` or `'hourly'`). Defaults to `'hourly'`. */
  schedule?: string
  /** Days to retain daily snapshots. Defaults to 14. */
  retentionDays?: number
}

export interface ZigSearchFirewallConfig {
  /** Private VPC / WireGuard CIDR allowed to reach replication (8108) and metrics. Defaults to `'10.0.0.0/8'`. */
  privateCidr?: string
  /** Restrict SSH (22/tcp) to a bastion/control-plane CIDR; omit or `'none'` to disable public SSH (e.g. AWS SSM). */
  sshCidr?: string
  /** Open 80/tcp + 443/tcp+udp publicly for TLS search traffic. Defaults to true. */
  allowPublicHttp?: boolean
}

export interface ZigSearchRaftPeerConfig {
  /** Stable positive Raft voter ID (1..65535). */
  id: number
  /** Private VPC/WireGuard HTTP origin of the peer (e.g. `http://10.42.0.11:8108`). */
  url: string
}

export interface ZigSearchRaftConfig {
  /** This node's Raft voter ID (`--raft-node-id`). Must be >= 1. */
  nodeId: number
  /** Full private-network Raft peer mesh (`--raft-peers id=url,...`). */
  peers: ZigSearchRaftPeerConfig[]
}

export interface ZigSearchServiceConfig {
  /** Pinned zig-search release installed via Pantry. Defaults to '1.0.0'. */
  version?: string
  /** Private admin key: 32-256 URL-safe characters. Kept in root-only EnvironmentFile (`ZIG_SEARCH_ADMIN_KEY`). */
  apiKey: string
  /** Loopback by default; a dedicated or services node binds to its private/cluster IP. */
  bindAddress?: string
  /** HTTP port. Defaults to 8108. */
  port?: number
  /** Absolute data directory. Defaults to `/var/lib/ts-cloud-zig-search`. */
  dataDir?: string
  /** Worker threads (`--threads`). */
  threads?: number
  /** Result cache size in MiB (`--cache-mb`). Defaults to 64. */
  cacheMb?: number
  /** Default search timeout in ms (`--timeout-ms`). Defaults to 1000. */
  timeoutMs?: number
  /** Disable fsync on writes (`--no-sync`). Default false (durable). */
  noSync?: boolean
  /** systemd `MemoryMax` ceiling (e.g. `'4G'`). */
  memoryMax?: string
  /** systemd `MemoryHigh` reclaim threshold (e.g. `'3G'`). */
  memoryHigh?: string
  /** systemd `CPUQuota` (e.g. `'400%'`). */
  cpuQuota?: string
  /** Seconds to wait for authenticated `/health` + `/v1/collections` readiness. Defaults to 30. */
  readyTimeoutSeconds?: number
  /** Optional TLS hostname for dedicated clusters (e.g. `c-abc123.clusters.searchhq.org`). */
  tlsDomain?: string
  /** Reverse proxy terminating TLS on dedicated nodes (`'rpx'` or `'caddy'`). Defaults to `'caddy'`. */
  proxyEngine?: 'rpx' | 'caddy'
  /** Optional primary node URL (over private VPC/WireGuard) when running as a read replica. */
  replicaOf?: string
  /** Segment-shipping poll interval in seconds when `replicaOf` is set. Defaults to 5. */
  replicaSyncIntervalSeconds?: number
  /** Multi-writer Raft consensus configuration (`--raft-node-id`, `--raft-peers`). */
  raft?: ZigSearchRaftConfig
  /** Apply Linux kernel, mmap, THP, NVMe and BBR TCP tuning (`/etc/sysctl.d/99-zig-search.conf`). */
  tuneKernel?: boolean
  /** Optional raw NVMe/EBS block device (e.g. `/dev/nvme1n1`) to format XFS (`noatime`) and mount at `dataDir`. */
  nvmeDevice?: string
  /** Private VPC / WireGuard CIDR allowed to scrape `/metrics` and pull segment manifests. */
  privateCidr?: string
  /** Configure default-deny host firewall rules (UFW/nftables). */
  firewall?: boolean | ZigSearchFirewallConfig
  /** Automated zero-copy hard-link snapshots uploaded at idle I/O priority to object storage. */
  backup?: ZigSearchBackupConfig
  /** Attached tenant ownership flag (mirrors Typesense `tenantOwned`). */
  tenantOwned?: boolean
}

/**
 * On-box Guardian anti-malware daemon (`zavd`). See {@link ComputeServicesConfig.guardian}.
 */
export interface GuardianServiceConfig {
  /** Pinned `zig-utils/zig-anti-virus` release version (e.g. `'0.5.0'`). @default '0.5.0' */
  version?: string
  /** Shared Unix socket path reachable by tenant units. @default '/run/zav/zavd.sock' */
  socketPath?: string
  /** Shared POSIX group owning the Unix socket. @default 'zav' */
  socketGroup?: string
  /** Optional loopback TCP port for clients that only speak TCP (disabled by default). */
  tcpPort?: number
  /** Loopback bind address when `tcpPort` is enabled (`'127.0.0.1'` or `'::1'`). @default '127.0.0.1' */
  tcpAddr?: string
  /** Worker threads for `zavd` (1..64). @default 8 */
  maxThreads?: number
  /** Hard systemd `MemoryMax` ceiling sized to `zavd`'s measured footprint. @default '128M' */
  memoryMax?: string
  /** Soft systemd `MemoryHigh` ceiling. @default '96M' */
  memoryHigh?: string
  /** systemd `OnCalendar` schedule for out-of-process signature updates. @default 'hourly' */
  updateSchedule?: string
  /** Allow unsigned local or development `.zavdb` databases. @default false */
  allowUnsigned?: boolean
  /** Tenant POSIX usernames added to `socketGroup` so their units can connect to `socketPath`. */
  tenantUsers?: string[]
}

export interface ComputeServicesConfig {
  /**
   * Provision Vitess on this box.
   *
   * `true` provisions a single-box cluster (etcd, vtctld, vttablet beside a
   * managed mysqld, vtgate) with default ports. Pass an object for keyspaces,
   * an external topology store, or `mode: 'combo'` - a single-process
   * development stack that is NOT durable.
   *
   * Single-box by design: spreading tablets across machines needs per-shard
   * placement and reparent policy, which are operator decisions rather than
   * provisioner defaults. A sharded keyspace here gets Vitess's routing and
   * online DDL, not fault tolerance.
   */
  vitess?: boolean | VitessServiceConfig
  mysql?: boolean | { version?: string }
  mariadb?: boolean | { version?: string }
  postgres?: boolean | PostgresServiceConfig
  /** `version`: exact Pantry release of `redis.io`; defaults to the tested one. */
  redis?: boolean | { version?: string }
  /** `version`: exact Pantry release of `valkey.io` (BSD Redis-compatible fork); defaults to the tested one. */
  valkey?: boolean | { version?: string }
  /** `version`: exact Pantry release of `dragonflydb.io` (multi-threaded Redis/Memcached-compatible store); defaults to the tested one. */
  dragonfly?: boolean | { version?: string }
  memcached?: boolean | { version?: string }
  meilisearch?: boolean | { version?: string }
  /** Persistent authenticated search, with no development/default administrator key. */
  typesense?: false | TypesenseServiceConfig
  /** Persistent on-disk full-text & vector search engine (`zig-search`). */
  zigSearch?: false | ZigSearchServiceConfig
  /**
   * Provision the **Guardian** anti-malware daemon (`zavd`) on this box with a
   * small `MemoryMax` ceiling, an out-of-process signature update timer, and a
   * shared Unix socket reachable by tenant units.
   */
  guardian?: boolean | GuardianServiceConfig

  /**
   * Provision the **mail server** on this box - `mail`, the Zig SMTP/IMAP
   * server (`github.com/mail-os/mail`), with its own webmail UI.
   *
   * `true` picks a mode from the environment rather than making you say it:
   * a production environment gets `'server'` (a real MTA that sends and
   * receives), anything else gets `'catcher'` (accepts everything, delivers
   * nowhere, shows it in the webmail UI). See {@link MailServiceConfig.mode}.
   *
   * ## Why this exists rather than a mailpit container
   *
   * Development mail traps and production mail servers are conventionally two
   * different programs, and that difference is where mail breaks. A message
   * that renders in mailpit has been through a parser nothing in production
   * will ever run; a `From` that mailpit accepts is one no MTA would. The bugs
   * that costs are the ones nobody can reproduce locally, which is the worst
   * kind.
   *
   * The two modes here are one binary with one parser, one authentication
   * path, one Maildir, and one UI. What development sees is what production
   * does, minus the delivery.
   */
  mail?: boolean | MailServiceConfig
}

/**
 * What the on-box mail server is for. See {@link MailServiceConfig.mode}.
 *
 * - `'server'` - a real MTA. Receives on 25, submits on 587/465, serves IMAP,
 *   signs with DKIM, and delivers outbound mail (directly or through a relay).
 * - `'catcher'` - accepts every message addressed to anywhere, delivers none
 *   of them onward, and shows them in the webmail UI. The replacement for
 *   mailpit/Mailhog, on the ports those tools use so nothing has to be
 *   reconfigured to adopt it.
 */
export type MailServiceMode = 'server' | 'catcher'

/**
 * On-box mail server (`mail`). See {@link ComputeServicesConfig.mail}.
 *
 * Every field is optional; the defaults are a working server for the
 * environment's mode. What has no safe default - the hostname the server
 * announces, and therefore what its MX record must point at - is derived from
 * the project's own domain and can be overridden here.
 */
export interface MailServiceConfig {
  /**
   * Real MTA or local trap. Defaults to `'server'` in a production
   * environment and `'catcher'` everywhere else.
   */
  mode?: MailServiceMode
  /** Pin the mail server version. @default latest release */
  version?: string
  /**
   * The FQDN this server announces in HELO/EHLO and signs mail as, e.g.
   * `mail.example.com`. It is also what an MX record has to resolve to, so it
   * must be a name you control and that resolves to this box.
   *
   * @default `mail.<the project's primary site domain>`, or `localhost` for a
   * catcher, which announces a name nobody has to resolve.
   */
  hostname?: string
  /**
   * Additional domains delivered to mailboxes on this server, beyond
   * {@link hostname} and its parent (`mail.example.com` already covers
   * `example.com`). One server, several domains' mailboxes.
   */
  domains?: string[]
  /** Listening ports. Every one has a default; see {@link MailPortsConfig}. */
  ports?: MailPortsConfig
  /**
   * TLS for SMTP/IMAP. Defaults to ACME (Let's Encrypt) for a `'server'` on a
   * real hostname, and off for a `'catcher'`, which is loopback-only.
   */
  tls?: MailTlsConfig
  /**
   * DKIM signing. `true` generates a key per {@link domains} entry on first
   * provision and prints the DNS record to publish; the private key stays on
   * the box and is never rewritten once it exists.
   *
   * On by default for a `'server'`, off for a `'catcher'` - a trap signing
   * mail is signing mail nobody will ever verify.
   */
  dkim?: boolean | MailDkimConfig
  /**
   * The webmail UI - the browser client the mail server serves itself, and
   * the thing you look at instead of mailpit's inbox.
   *
   * On by default. A catcher serves it on 8025 (mailpit's port, so a bookmark
   * or a `docker-compose` port mapping carries over); a server serves it on
   * 8080 behind the gateway.
   */
  webmail?: boolean | MailWebmailConfig
  /**
   * Mailboxes to create on first provision. Idempotent: an account that
   * already exists keeps its password, so users can change it through webmail
   * without a deploy undoing the change. Opt into `passwordPolicy: 'managed'`
   * per account when the deployment must enforce its declared password.
   *
   * Passwords belong in the environment, not in a committed config - write
   * `password: process.env.MAIL_ADMIN_PASSWORD!` rather than a literal.
   */
  accounts?: MailAccountConfig[]
  /**
   * How outbound mail leaves the box.
   *
   * - `'direct'` - talk to the recipient's MX on port 25. The right answer for
   *   a box whose provider does not block outbound 25 and whose IP has
   *   reverse DNS. Note that most providers block outbound 25 on new accounts
   *   and unblock it on request; check before choosing this.
   * - `'ses'` - relay through AWS SES in {@link sesRegion}, which is what to
   *   use while port 25 is blocked.
   * - `'none'` - accept and deliver locally, never send. What a catcher does.
   *
   * There is deliberately no generic smarthost option: the mail server has no
   * authenticated-relay path yet, so a `relay: { host, username, password }`
   * here would be a credential written to a box and then ignored, and mail
   * that appears to be configured and silently goes nowhere is worse than mail
   * that was never configured.
   *
   * @default `'direct'` for a server, `'none'` for a catcher.
   */
  delivery?: 'direct' | 'ses' | 'none'
  /** SES region for `delivery: 'ses'`. @default 'us-east-1' */
  sesRegion?: string
  /** Where mailboxes, the database and DKIM keys live. @default '/var/lib/mail' */
  storagePath?: string
  /** Largest message accepted, in bytes. @default 26214400 (25 MB) */
  maxMessageSize?: number
  /** Inbound spam handling. Advisory by default; see {@link MailSpamConfig}. */
  spam?: MailSpamConfig
  /** POST every received message to this URL. Off unless set. */
  webhookUrl?: string
  /**
   * Open the mail ports to the internet.
   *
   * A `'server'` has to be reachable to receive mail, so this defaults to
   * true for it and the ports join the host firewall's allow list. A
   * `'catcher'` defaults to false and binds loopback only - a machine that
   * accepts every message for every recipient and shows them in a UI with no
   * password is an open relay and an open inbox, and it must never be
   * reachable from anywhere but the box itself.
   */
  expose?: boolean
}

/**
 * Which ports the mail server listens on. The defaults are the standard ones
 * for a server, and mailpit's for a catcher, so adopting a catcher needs no
 * change to anything that was pointed at mailpit.
 */
export interface MailPortsConfig {
  /** Inbound SMTP from other servers. @default 25 (server) / 1025 (catcher) */
  smtp?: number
  /** Message submission (STARTTLS). @default 587; off for a catcher. */
  submission?: number
  /** Implicit-TLS submission. @default 465; off for a catcher. */
  submissions?: number
  /** IMAP. @default 143; off for a catcher. */
  imap?: number
  /** IMAP over TLS. @default 993; off for a catcher. */
  imaps?: number
  /** The webmail UI. @default 8080 (server) / 8025 (catcher) */
  webmail?: number
  /** ManageSieve, when {@link MailServiceConfig} enables filtering. @default 4190 */
  managesieve?: number
}

/** TLS for the mail server's SMTP/IMAP listeners. */
export interface MailTlsConfig {
  /** Root-owned gateway certificate sources delivered through systemd credentials. */
  systemCredentials?: { certPath: string; keyPath: string }
  /** Serve TLS at all. @default true for a server, false for a catcher. */
  enabled?: boolean
  /**
   * Obtain and renew the certificate over ACME (Let's Encrypt) for
   * {@link MailServiceConfig.hostname}. @default true when TLS is enabled and
   * no explicit paths are given.
   */
  acme?: boolean
  /** Contact address ACME registers. @default the first configured account. */
  acmeEmail?: string
  /** Certificate path, when you supply the certificate yourself. */
  certPath?: string
  /** Private key path, when you supply the certificate yourself. */
  keyPath?: string
  /**
   * Refuse AUTH until the connection is encrypted. On by default for a
   * server: an SMTP AUTH over cleartext is a password on the wire.
   */
  requireForAuth?: boolean
}

/** DKIM signing. See {@link MailServiceConfig.dkim}. */
export interface MailDkimConfig {
  /** Selector published as `<selector>._domainkey.<domain>`. @default 'default' */
  selector?: string
  /** Rotate the key on a schedule. Off by default. */
  rotate?: boolean
  /** Days between rotations when {@link rotate} is on. @default 90 */
  rotateIntervalDays?: number
}

/** The webmail UI. See {@link MailServiceConfig.webmail}. */
export interface MailWebmailConfig {
  /** Serve it. @default true */
  enabled?: boolean
  /** Port. @default 8080 (server) / 8025 (catcher) */
  port?: number
  /**
   * Hostname to route to the UI through the box's gateway, e.g.
   * `mail.example.com`. Defaults to the mail hostname for a real server;
   * a catcher remains on its loopback port. Set `false` to disable routing.
   */
  domain?: string | false
  /** Additional HTTPS hostnames serving the same accounts. */
  aliases?: string[]
  /** Listener TLS. Off behind the HTTPS gateway; otherwise follows mail TLS. */
  tls?: boolean
  /** Secure session cookies. On behind HTTPS or a TLS listener. */
  secureCookies?: boolean
  /** Browser attachment limits in bytes; the server also applies MIME and account limits. */
  attachments?: {
    /** @default 20971520 */
    maxFileBytes?: number
    /** @default 20971520 */
    maxTotalBytes?: number
    /** Set zero to disable uploads. @default 20 */
    maxCount?: number
  }
  /** Initial per-account Undo Send preference, from 0 to 30 seconds. @default 10 */
  undoSendSeconds?: number
}

/** A mailbox created on first provision. See {@link MailServiceConfig.accounts}. */
export interface MailAccountConfig {
  /** Full address, e.g. `postmaster@example.com`. */
  address: string
  /** The password. Read it from the environment; never commit one. */
  password: string
  /**
   * `initial` creates a missing account and preserves user password changes.
   * `managed` reapplies the configured password on every deployment.
   * @default 'initial'
   */
  passwordPolicy?: 'initial' | 'managed'
}

/** Inbound spam handling. See {@link MailServiceConfig.spam}. */
export interface MailSpamConfig {
  /** Score inbound mail and file it into Junk. @default true for a server. */
  enabled?: boolean
  /**
   * Reject mail that fails DMARC outright rather than recording the verdict
   * in `Authentication-Results` and delivering it. Off by default: a policy
   * that bounces mail is one somebody has to be ready to hear about.
   */
  enforce?: boolean
  /** Score at which mail is filed into Junk. @default 5 */
  junkScore?: number
  /** Score at which mail is refused at SMTP time. @default 12 */
  rejectScore?: number
  /** Consult DNS blocklists. @default true for a server. */
  dnsbl?: boolean
  /** Reject DNSBL-listed peers at SMTP RCPT instead of scoring them. @default false */
  dnsblReject?: boolean
  /** Greylist unknown senders. Off by default - it delays first contact. */
  greylist?: boolean
}

/**
 * Reverse-proxy gateway provisioning for a compute box. The gateway is
 * generated from the `sites` model and installed by the driver's cloud-init /
 * deploy flow. See {@link ComputeConfig.proxy}.
 */
export interface ComputeProxyConfig {
  /**
   * Gateway engine. `rpx` provisions `@stacksjs/rpx` as a systemd service
   * (`rpx-gateway.service`) reading a generated config. This is the only
   * supported engine today.
   */
  engine: 'rpx'
  /**
   * npm version/range of `@stacksjs/rpx` to install on the box.
   *
   * The box OWNER's setting. There is one gateway per machine, and every
   * provisioning deploy reinstalls and recompiles it, so this version is
   * imposed on every project routed through that box - a tenant that pins an
   * old release rolls the whole machine back to it. A project with
   * `cloud.attachTo` set therefore does not provision the gateway at all and
   * this field is ignored for it.
   *
   * @default 'latest'
   */
  version?: string
  /**
   * npm version/range of `@stacksjs/tlsx`, the ACME client the cert-renewal
   * timer runs. Owner-only, for the same reason as {@link version}.
   *
   * Separate from {@link version} because they are separate packages: the
   * renewal step used to install `@stacksjs/tlsx@<the rpx version>`, which
   * resolved to nothing whenever rpx was pinned, failed, and was swallowed by
   * its own `|| true` - leaving the box with no ACME client and renewal
   * failing silently until a cert expired.
   *
   * @default 'latest'
   */
  tlsxVersion?: string
  /**
   * Offer HTTP/2 over ALPN on the gateway's TLS listeners, with HTTP/1.1
   * fallback on the same port. Opt-in while Bun marks HTTP/2 serving
   * experimental; plain HTTP listeners and TLS termination location do not
   * change. The box owner's policy: attached tenants cannot change it.
   * Omission or `false` explicitly sets `RPX_HTTP2=0` on normal provisioning,
   * so redeploying can also turn a previously enabled gateway off.
   * @default false
   */
  http2?: boolean
  /**
   * Directory on the box holding real TLS certs (PEM `<domain>.crt`/`.key`),
   * served per-SNI by rpx. @default '/etc/rpx/certs'
   */
  certsDir?: string
  /**
   * Inactivity timeout (seconds) for rpx's pooled upstream connections, surfaced
   * to the gateway as `RPX_UPSTREAM_TIMEOUT`. rpx leaves this **off by default**
   * because it commonly fronts dev servers doing SSE/HMR/long-poll, but a
   * production gateway fronting real apps must bound it: the pool caps
   * connections per upstream and queues requests for a free slot, so a single
   * stalled upstream socket with no timeout holds its slot forever — enough of
   * them leak the pool and the gateway wedges (TLS handshakes succeed but no
   * request is ever answered). The timer resets on every byte, so a stream that
   * emits data periodically never trips it; only a fully-stalled upstream does.
   * Set `0` to disable (match rpx's dev default for streaming-heavy upstreams).
   * @default 60
   */
  upstreamTimeout?: number
  /**
   * Max open connections rpx keeps per upstream `host:port`, surfaced as
   * `RPX_MAX_UPSTREAM_CONNS`. Requests beyond this queue for a free slot rather
   * than churning sockets into TIME_WAIT. Raise for higher peak parallelism per
   * upstream; omit to use rpx's built-in default (256).
   */
  maxUpstreamConns?: number
  /**
   * systemd `MemoryHigh` for the `rpx-gateway.service` unit — the soft limit at
   * which the kernel starts reclaiming the gateway's memory (throttling it
   * before the hard limit trips). On a shared, swap-light box this matters: the
   * gateway's own cgroup is squeezed first instead of memory pressure building
   * until the box-wide OOM killer picks an arbitrary victim (a tenant app,
   * postgres). Accepts systemd size values (`512M`, `1G`, …). @default '512M'
   */
  memoryHigh?: string
  /**
   * systemd `MemoryMax` for the `rpx-gateway.service` unit — the hard limit.
   * Crossing it invokes the OOM killer INSIDE the gateway's cgroup, so the
   * gateway itself is the deliberate victim and the unit's `Restart=always`
   * brings it right back — a controlled blip instead of the kernel killing a
   * random co-tenant. Pair with {@link memoryHigh} (should be higher).
   * @default '768M'
   */
  memoryMax?: string
  /** systemd `MemorySwapMax` for the `rpx-gateway.service` unit. See {@link SiteConfig.memorySwapMax}. @default '512M' */
  memorySwapMax?: string
  /**
   * Enable rpx on-demand TLS: lazily issue a real (Let's Encrypt) cert for an
   * approved host the first time it's needed. The site domains are used as the
   * allowlist. Off by default.
   */
  onDemandTls?: boolean
  /** Contact email for the ACME account when {@link onDemandTls} is enabled. */
  onDemandTlsEmail?: string
  /**
   * Issue on-demand certs from Let's Encrypt's **staging** directory instead of
   * production. Untrusted by browsers, but effectively un-rate-limited — useful
   * when bringing up many new hostnames at once and only checking wiring.
   *
   * Always emitted into the rpx fragment, including the `false` default, rather
   * than left undefined: `obtainCertificate` selects the production directory
   * only on an explicit `false`, so an absent flag silently yields staging
   * certs that chain to an untrusted root while issuance reports success.
   * Stating the intent here keeps the deploy correct regardless of the
   * defaulting behaviour of whatever rpx version the box has installed.
   *
   * @default false
   */
  onDemandTlsStaging?: boolean
  /**
   * Webroot the gateway serves ACME http-01 challenge tokens from on `:80` (and
   * that the deploy-time issuance + renewal cron write tokens into). Only used
   * when {@link onDemandTls} is enabled, where ts-cloud also installs a daily
   * `tlsx acme:renew` timer so certs for every routed domain are issued on deploy
   * and renewed before expiry — with no downtime (the running gateway answers the
   * challenge). @default '/var/www/acme-challenge'
   */
  acmeWebroot?: string
  /**
   * Put a CDN (CloudFront) in front of this self-hosted gateway. A CDN custom
   * origin can't be a bare IP and can't be one of the public aliases (it would
   * resolve back to the CDN — an infinite loop), so it needs a dedicated origin
   * hostname pointing at this box. Requests then flow
   * `viewer → CDN → originDomain (this box)`.
   *
   * When {@link CdnFrontConfig.secret} is set, the CDN injects it as a header
   * on the origin hop and the gateway rejects any request to the fronted hosts
   * that lacks it — so the publicly-resolvable origin can't be used to bypass
   * the CDN (origin lockdown via rpx `createOriginGuard`). Pair with
   * `buildCloudFrontOriginConfig` for the matching AWS distribution config.
   */
  cdn?: CdnFrontConfig
  /**
   * Load-balancing tuning for a multi-upstream route (a `server-app` site
   * fronted by more than one app box — see {@link ComputeConfig.appServers}/
   * {@link ComputeConfig.instances}). Passed straight through to rpx's own
   * `startProxies({ loadBalancer })` option, so `strategy`/`healthCheck` mirror
   * rpx's `LoadBalancerConfig` shape exactly. Optional — rpx applies its own
   * defaults (round-robin, a basic health check) when omitted. Ignored for a
   * single-upstream route (rpx only load-balances a route with >1 upstream).
   */
  loadBalancer?: RpxLoadBalancerConfig
  /**
   * Auto-add a `www.<domain>` → `https://<domain>` redirect route for every
   * apex domain (a bare `example.com`, not `sub.example.com` or an existing
   * `www.example.com`) routed by this gateway — matching how the AWS/
   * CloudFront path already aliases apex + www (see `migrate-site-stack.ts`'s
   * `isApex`/`wwwDomain` handling). DNS reconciliation already creates both
   * the apex and `www` A records (see `reconcileHetznerDns`), so without
   * this the gateway only ever routes the apex and `www.<domain>` 404s even
   * though DNS resolves it to the same box. Set `false` to opt out (e.g. a
   * multi-tenant custom-domain deploy where `www.<domain>` might belong to
   * someone else). @default true
   */
  autoWww?: boolean
}

/**
 * Mirrors rpx's own `LoadBalancerConfig` (see `@stacksjs/rpx`'s `types.ts`).
 * Kept as a local, structurally-compatible type here so `@ts-cloud/core` does
 * not take a runtime dependency on rpx just to describe this passthrough.
 */
export interface RpxLoadBalancerConfig {
  strategy?: 'round-robin' | 'weighted-round-robin' | 'least-connections'
  healthCheck?: {
    enabled?: boolean
    path?: string
    interval?: number
    timeout?: number
    healthyThreshold?: number
    unhealthyThreshold?: number
  }
}

/**
 * Which connections may name the visitor, and in which header. Mirrors rpx's
 * own `TrustedProxiesConfig`, for the reason {@link RpxLoadBalancerConfig} does.
 */
export interface CdnTrustedProxiesConfig {
  /**
   * Request header holding the visitor's address, as exactly one address. The
   * CDN must overwrite it on every request, which rules out `X-Forwarded-For`
   * on most CDNs: they append to what the visitor sent.
   */
  header: string
  /**
   * IPv4 and IPv6 addresses or CIDR ranges the CDN connects from. List only
   * addresses the CDN controls: whoever connects from one can claim to be
   * any visitor.
   */
  ranges: string[]
}

/** CDN-in-front-of-gateway configuration (see {@link ComputeProxyConfig.cdn}). */
export interface CdnFrontConfig {
  /**
   * Which CDN sits in front of the gateway. @default 'cloudfront'
   *
   * The two work differently enough that it changes what this config means:
   * CloudFront is a distribution you point at an origin hostname, while
   * Cloudflare's proxy *is* the DNS record — see {@link originDomain}.
   */
  provider?: 'cloudfront' | 'cloudflare'
  /**
   * Hostname the CDN connects to (e.g. `origin.example.com`). MUST resolve to
   * this box and MUST NOT be one of {@link frontedHosts} (else the CDN loops).
   *
   * Required for CloudFront. **Not used by Cloudflare**, and supplying one there
   * is a mistake worth understanding: Cloudflare forwards to the address stored
   * in the proxied record itself, so the apex fronts its own origin without
   * looping, and a separate publicly-resolvable origin hostname would only serve
   * as a documented way around the edge.
   */
  originDomain?: string
  /**
   * Public hosts served through the CDN (its aliases) — locked down when
   * {@link secret} is set.
   *
   * Optional: defaults to every hostname the gateway answers for, which is the
   * same set DNS publishes. List them explicitly only when some of the box's
   * names should stay off the edge.
   */
  frontedHosts?: string[]
  /** Shared secret the CDN injects on the origin hop; the gateway enforces it on {@link frontedHosts}. */
  secret?: string
  /** Header name carrying {@link secret}. @default 'X-Origin-Verify' */
  secretHeader?: string
  /**
   * Tell upstreams the visitor's address instead of the CDN's.
   *
   * The gateway forwards the address that connected to it as `X-Forwarded-For`
   * and `X-Real-IP`, and behind a CDN that is the CDN. With this set, a
   * connection from one of the CDN's ranges may name the visitor in a header.
   * It applies to the proxied routes of {@link frontedHosts}. Connections from
   * anywhere else are treated as before, and their copy of the header is
   * dropped.
   *
   * On by default when {@link provider} is `'cloudflare'`: it uses
   * `CF-Connecting-IP` and the ranges Cloudflare publishes, as shipped with
   * this version of ts-cloud. `false` turns it off. For another CDN, give the
   * header and ranges.
   *
   * Needs rpx 0.11.68 or later on the box. A deploy says so when the gateway is
   * older, and `cloud gateway:upgrade` upgrades it. An invalid value stops the
   * deploy. @default true for Cloudflare, false otherwise
   */
  trustedProxies?: boolean | CdnTrustedProxiesConfig
  /** Enable CloudFront Origin Shield for the gateway origin. @default false */
  originShield?: boolean
  /** AWS region used by Origin Shield. Required when {@link originShield} is enabled. */
  originShieldRegion?: string
  /** Cloudflare-specific tuning. Ignored unless {@link provider} is `'cloudflare'`. */
  cloudflare?: CloudflareCdnConfig
}

/**
 * Cloudflare proxy-CDN configuration.
 *
 * Everything here is optional: with `provider: 'cloudflare'` and nothing else,
 * ts-cloud proxies the fronted hosts, applies the static-site zone settings, and
 * writes cache rules — which is the whole point of the integration.
 */
export interface CloudflareCdnConfig {
  /**
   * Zone id. Falls back to `CLOUDFLARE_ZONE_ID`.
   *
   * Supplying it is what allows a single-zone API token: zone lookup by name
   * goes through an account-level listing that a zone-scoped token cannot read.
   */
  zoneId?: string
  /** Account id. Falls back to `CLOUDFLARE_ACCOUNT_ID`. Only needed for account-scoped resources. */
  accountId?: string
  /**
   * Serve the fronted hosts through the proxy (the "orange cloud"). @default true
   *
   * `false` keeps the records DNS-only — Cloudflare answers with the origin
   * address and no edge is involved, which also disables every other option
   * here, since they all configure the edge.
   */
  proxied?: boolean
  /** Zone settings to reconcile. Defaults to ts-cloud's static-site profile. */
  settings?: CloudflareZoneSettingsConfig
  /** Cache-rule tuning for the fronted hosts. */
  cache?: CloudflareCacheRulesConfig
  /** Purge the edge cache at the end of a deploy. @default true */
  purgeOnDeploy?: boolean
  /**
   * Skip the origin TLS probe and proxy the records immediately. @default false
   *
   * The probe exists because a box issues its certificate over ACME HTTP-01,
   * which needs the hostname to reach the box directly — proxying before that
   * happens can strand the name with no certificate. Skip it only when the
   * origin certificate already exists.
   */
  skipOriginProbe?: boolean
  /**
   * How long a deploy waits for the zone's edge certificate before it gives up
   * and publishes DNS-only, in minutes. @default 20
   *
   * A zone that was just delegated is activated and given its Universal SSL
   * certificate by Cloudflare on its own, usually within minutes. Waiting lets
   * the deploy that moved the nameservers also turn the proxy on, so the move
   * is one deploy and not two. `0` does not wait: the next deploy proxies.
   */
  edgeWaitMinutes?: number
}

/** HSTS settings for a Cloudflare zone. */
export interface CloudflareHstsConfig {
  enabled: boolean
  /** Lifetime in seconds. @default 31536000 (1 year) */
  maxAge?: number
  /** Apply to every subdomain. @default false */
  includeSubdomains?: boolean
  /** Submit to browser preload lists — effectively irreversible. @default false */
  preload?: boolean
  /** Send `X-Content-Type-Options: nosniff`. @default true */
  noSniff?: boolean
}

/**
 * Zone-level Cloudflare settings ts-cloud reconciles. Anything left undefined is
 * not touched, so a zone keeps settings this deploy has no opinion about.
 */
export interface CloudflareZoneSettingsConfig {
  /**
   * How Cloudflare reaches the origin. `strict` (Full (strict)) is the only mode
   * that verifies the origin certificate, and the right answer for a ts-cloud
   * box, which holds a real one. `flexible` sends plaintext to the origin and
   * loops against a gateway that redirects HTTP to HTTPS.
   */
  ssl?: 'off' | 'flexible' | 'full' | 'strict'
  /** Redirect HTTP to HTTPS at the edge. */
  alwaysUseHttps?: boolean
  /** Rewrite http:// references in HTML to https://. */
  automaticHttpsRewrites?: boolean
  /** Minimum TLS version accepted from visitors. */
  minTlsVersion?: '1.0' | '1.1' | '1.2' | '1.3'
  /** Offer TLS 1.3. */
  tls13?: boolean
  /** Brotli-compress responses. */
  brotli?: boolean
  /** Offer HTTP/3 (QUIC). */
  http3?: boolean
  /** TLS 1.3 0-RTT resumption. */
  zeroRtt?: boolean
  /** Send 103 Early Hints. */
  earlyHints?: boolean
  /** HSTS. */
  hsts?: CloudflareHstsConfig
  /** Default browser cache TTL in seconds; `0` respects the origin's headers. */
  browserCacheTtl?: number
  /** Serve a cached copy when the origin is unreachable. */
  alwaysOnline?: boolean
  /** Proxy WebSocket upgrades. */
  websockets?: boolean
  /**
   * Cloudflare's email-address obfuscation, which REWRITES the HTML the origin
   * sent: `mailto:` links become spans a script decodes in the browser.
   *
   * Cloudflare enables it on new zones. ts-cloud turns it off by default,
   * because a contact link that needs JavaScript to work is a change to what
   * the page IS, not to how it is delivered — and it fails invisibly, since
   * anything that does not execute scripts still sees a correct-looking page.
   *
   * @default false
   */
  emailObfuscation?: boolean
  /** Raw Cloudflare setting ids, merged last. */
  raw?: Record<string, unknown>
}

/** Cache-rule tuning for a Cloudflare-fronted static site. */
export interface CloudflareCacheRulesConfig {
  /** Generate cache rules at all. @default true */
  enabled?: boolean
  /** Extensions treated as static assets. */
  assetExtensions?: string[]
  /** Edge TTL for those assets, in seconds. @default 2592000 (30 days) */
  assetEdgeTtl?: number
  /**
   * Browser TTL for those assets, in seconds. Unset, the origin's own
   * `Cache-Control` reaches the browser as sent: a year for the fingerprinted
   * urls it knows, far less for names like `/favicon.svg` that never change.
   * Set a number only when every asset url changes with its content.
   */
  assetBrowserTtl?: number
  /** Edge TTL for HTML documents, in seconds. @default 3600 */
  documentEdgeTtl?: number
  /** Browser TTL for HTML documents, in seconds. @default 0 (revalidate) */
  documentBrowserTtl?: number
  /** Path prefixes that must never be cached, matched with `starts_with`. */
  bypassPaths?: string[]
  /**
   * Request headers that select a different body at the same url, and therefore
   * make it uncacheable at the edge.
   *
   * Defaults to stx's SPA-router header. A single-page router fetches the url
   * the browser would navigate to and asks for a fragment of it — no `<head>`,
   * no stylesheet, no nav. Cloudflare keys on the url alone and honours `Vary`
   * for `Accept-Encoding` only, so caching these stores whichever representation
   * arrived first and serves it to everyone: one prefetch is enough to leave
   * every visitor on an unstyled, headless page until the TTL expires.
   *
   * Pass `[]` only for a site with no client-side router at all.
   */
  negotiatedRequestHeaders?: { name: string, value?: string }[]
}

export interface DatabaseItemConfig {
  engine?: 'dynamodb' | 'postgres' | 'mysql'
  partitionKey?: string | { name: string; type: string }
  sortKey?: string | { name: string; type: string }
  /**
   * The Postgres or MySQL master user.
   * @default 'postgres' for Postgres, 'admin' for MySQL
   */
  username?: string
  /**
   * Not accepted. The master password is generated in AWS Secrets Manager and
   * the instance reads it from there, so a password is never written into the
   * template. The stack output `<name>DatabaseSecretArn` names the secret.
   */
  password?: never
  storage?: number
  instanceClass?: string
  /** The engine version. A major version alone takes RDS's current minor. @default '16' for Postgres, '8.4' for MySQL */
  version?: string
  allocatedStorage?: number
  maxAllocatedStorage?: number
  /** A standby in a second availability zone that RDS fails over to. @default false */
  multiAZ?: boolean
  /** Days of automated backups RDS keeps, from 7 to 35. @default 7 */
  backupRetentionDays?: number
  /**
   * The ARN of the KMS key that encrypts the storage, its backups and
   * snapshots. Storage is always encrypted; unset, RDS uses the account's AWS
   * managed key for RDS. Set it before the first deploy: CloudFormation
   * replaces the instance when the key changes.
   */
  kmsKeyId?: string
  preferredBackupWindow?: string
  preferredMaintenanceWindow?: string
  /** @default true */
  deletionProtection?: boolean
  streamEnabled?: boolean
  pointInTimeRecovery?: boolean
  billingMode?: string
  parameters?: Record<string, string | number>
  /** The database created on the instance, and the app's `DB_DATABASE`. @default the database's key in `databases` */
  databaseName?: string
  enablePerformanceInsights?: boolean
  performanceInsightsRetention?: number
  tables?: Record<
    string,
    {
      name?: string
      partitionKey?: string | { name: string; type: string }
      sortKey?: string | { name: string; type: string }
      billing?: string
      billingMode?: string
      streamEnabled?: boolean
      pointInTimeRecovery?: boolean
      globalSecondaryIndexes?: Array<{
        name: string
        partitionKey: { name: string; type: string }
        sortKey?: { name: string; type: string }
        projection: string
      }>
    }
  >
}

/** Object form of {@link CdnItemConfig.failoverOrigin}. */
export interface CdnFailoverOriginConfig {
  /** Domain of the secondary origin. */
  domain: string
  /** Path CloudFront prepends to requests sent to the secondary. */
  originPath?: string
  /** Times CloudFront tries to connect to the secondary, 1-3. */
  connectionAttempts?: number
  /** Seconds CloudFront waits to connect to the secondary, 1-10. */
  connectionTimeout?: number
}

/**
 * CloudFront origin failover for a website bucket: a replica bucket in a
 * second region that CloudFront serves from when the primary bucket fails.
 *
 * ts-cloud creates the replica (versioned, private, encrypted) in
 * {@link region} before the stack deploys, replicates every write to it with
 * S3 replication, copies objects that predate replication across, and lets
 * the distribution read it through the same origin access control as the
 * primary. The replica lives outside the CloudFormation stack, because a stack
 * can only create buckets in its own region, so removing the stack leaves it
 * behind.
 */
export interface StorageFailoverConfig {
  /** Region of the replica bucket. Must differ from the stack's region. */
  region: string
  /** Replica bucket name. @default `<primary bucket>-<region>` */
  bucket?: string
  /**
   * Primary status codes that send a request to the replica. CloudFront
   * accepts 400, 403, 404, 416, 429, 500, 502, 503 and 504.
   * @default [403, 404, 500, 502, 503, 504] - an S3 origin behind origin access
   * control answers a missing object with 403, so 403 and 404 cover an object
   * the primary lost, and the 5xx codes cover the bucket or region failing.
   */
  statusCodes?: number[]
  /** Times CloudFront tries to connect to the primary bucket, 1-3. @default CloudFront's 3 */
  connectionAttempts?: number
  /** Seconds CloudFront waits to connect to the primary bucket, 1-10. @default CloudFront's 10 */
  connectionTimeout?: number
  /**
   * Replicate the primary bucket to the replica with S3 replication (and turn
   * on the versioning that requires). Set false to keep the replica in sync
   * yourself. @default true
   */
  replicate?: boolean
}

export interface CdnItemConfig {
  origin?: string
  customDomain?:
    | string
    | {
        domain: string
        certificateArn?: string
      }
  certificateArn?: string
  /**
   * Custom domain configuration
   */
  domain?: string
  /**
   * Enable CDN
   */
  enabled?: boolean
  /** Enable CloudFront Origin Shield for this origin. @default false */
  originShield?: boolean
  /** AWS region used by Origin Shield. Defaults to the deployment region. */
  originShieldRegion?: string
  /**
   * Times CloudFront tries to connect to {@link origin}, 1-3. CloudFront's
   * default is 3. Lower it, with {@link connectionTimeout}, to fail over
   * faster: an unreachable primary otherwise costs up to 30 seconds before
   * CloudFront asks {@link failoverOrigin}.
   */
  connectionAttempts?: number
  /** Seconds CloudFront waits to connect to {@link origin}, 1-10. CloudFront's default is 10. */
  connectionTimeout?: number
  /**
   * Secondary origin CloudFront fails over to when {@link origin} errors,
   * e.g. a replica bucket in another region. Adds a CloudFront origin group
   * (primary + this origin) and serves the default cache behavior from it.
   * CloudFront only fails over GET, HEAD and OPTIONS requests. An S3 REST
   * endpoint becomes an S3 origin; any other host an HTTPS-only custom origin.
   *
   * A string is the secondary's domain. The object form also tunes the
   * secondary's connection settings and sets its origin path.
   */
  failoverOrigin?: string | CdnFailoverOriginConfig
  /**
   * Status codes from {@link origin} that trigger failover to
   * {@link failoverOrigin}. CloudFront accepts 400, 403, 404, 416, 429, 500,
   * 502, 503 and 504; anything else throws at template generation. Add 403
   * and 404 to fail over on an object the primary does not have (an S3 origin
   * behind origin access control answers a missing object with 403).
   * @default [500, 502, 503, 504]
   */
  failoverStatusCodes?: number[]
  /**
   * Cache policy configuration
   */
  cachePolicy?: {
    minTTL?: number
    defaultTTL?: number
    maxTTL?: number
  }
  /**
   * TTL settings
   */
  minTTL?: number
  defaultTTL?: number
  maxTTL?: number
  /**
   * Enable compression
   */
  compress?: boolean
  /**
   * Enable HTTP/3
   */
  http3?: boolean
  /**
   * Custom error pages
   */
  errorPages?: Record<number | string, string>
  /**
   * Origins configuration
   */
  origins?: Array<{
    type?: string
    pathPattern?: string
    domainName?: string
    originId?: string
  }>
  /**
   * Edge functions for Lambda@Edge
   */
  edgeFunctions?: Array<{
    eventType?: string
    functionArn?: string
    name?: string
  }>
  /**
   * Forward dynamic paths to the compute app (EC2) in addition to the S3 origin.
   */
  routeCompute?: boolean
  /**
   * CloudFront path patterns for compute routing. See `StorageConfig.computeRoutes`.
   */
  computeRoutes?: string[]
}

/**
 * Lambda trigger configuration for SQS queues
 */
export interface QueueLambdaTrigger {
  /**
   * Name of the Lambda function to trigger (references functions config)
   * @example 'processOrders' - references infrastructure.functions.processOrders
   */
  functionName: string

  /**
   * Number of messages to process in each batch
   * @default 10
   */
  batchSize?: number

  /**
   * Maximum time to gather messages before invoking (0-300 seconds)
   * Helps reduce Lambda invocations for low-traffic queues
   * @default 0
   */
  batchWindow?: number

  /**
   * Enable partial batch responses (report individual failures)
   * @default true
   */
  reportBatchItemFailures?: boolean

  /**
   * Maximum concurrency for Lambda invocations (2-1000)
   * Limits how many concurrent Lambda instances process this queue
   */
  maxConcurrency?: number

  /**
   * Filter pattern to selectively process messages
   * @example { body: { type: ['order'] } }
   */
  filterPattern?: Record<string, unknown>
}

/**
 * CloudWatch alarm configuration for SQS queues
 */
export interface QueueAlarms {
  /**
   * Enable all default alarms
   * @default false
   */
  enabled?: boolean

  /**
   * Alarm when queue depth exceeds this threshold
   * @default 1000
   */
  queueDepthThreshold?: number

  /**
   * Alarm when oldest message age exceeds this (in seconds)
   * @default 3600 (1 hour)
   */
  messageAgeThreshold?: number

  /**
   * Alarm when DLQ has any messages
   * @default true when deadLetterQueue is enabled
   */
  dlqAlarm?: boolean

  /**
   * SNS topic ARN for alarm notifications
   */
  notificationTopicArn?: string

  /**
   * Email addresses to notify (creates SNS topic automatically)
   */
  notificationEmails?: string[]
}

/**
 * SNS subscription configuration for SQS queues
 */
export interface QueueSnsSubscription {
  /**
   * SNS topic ARN to subscribe to
   */
  topicArn?: string

  /**
   * SNS topic name (references infrastructure or creates new)
   */
  topicName?: string

  /**
   * Filter policy for selective message delivery
   * @example { eventType: ['order.created', 'order.updated'] }
   */
  filterPolicy?: Record<string, string[]>

  /**
   * Apply filter to message attributes (default) or body
   * @default 'MessageAttributes'
   */
  filterPolicyScope?: 'MessageAttributes' | 'MessageBody'

  /**
   * Enable raw message delivery (no SNS envelope)
   * @default false
   */
  rawMessageDelivery?: boolean
}

/**
 * Queue (SQS) Configuration
 * Defines message queue settings for async processing
 *
 * @example Standard queue with Lambda trigger
 * queues: {
 *   orders: {
 *     visibilityTimeout: 60,
 *     deadLetterQueue: true,
 *     trigger: {
 *       functionName: 'processOrders',
 *       batchSize: 10,
 *     },
 *   }
 * }
 *
 * @example FIFO queue with alarms
 * queues: {
 *   transactions: {
 *     fifo: true,
 *     contentBasedDeduplication: true,
 *     alarms: {
 *       enabled: true,
 *       queueDepthThreshold: 500,
 *       notificationEmails: ['ops@example.com'],
 *     },
 *   }
 * }
 *
 * @example Queue subscribed to SNS topic
 * queues: {
 *   notifications: {
 *     subscribe: {
 *       topicArn: 'arn:aws:sns:us-east-1:123456789:events',
 *       filterPolicy: { eventType: ['user.created'] },
 *     },
 *   }
 * }
 */
export interface QueueItemConfig {
  /**
   * Enable FIFO (First-In-First-Out) queue
   * FIFO queues guarantee message ordering and exactly-once processing
   * @default false
   */
  fifo?: boolean

  /**
   * Time (in seconds) a message is invisible after being received
   * Should be long enough for your consumer to process the message
   * @default 30
   */
  visibilityTimeout?: number

  /**
   * Time (in seconds) messages are retained in the queue
   * Valid range: 60 (1 minute) to 1209600 (14 days)
   * @default 345600 (4 days)
   */
  messageRetentionPeriod?: number

  /**
   * Time (in seconds) to delay message delivery
   * Useful for scheduling or rate limiting
   * Valid range: 0 to 900 (15 minutes)
   * @default 0
   */
  delaySeconds?: number

  /**
   * Maximum message size in bytes
   * Valid range: 1024 (1 KB) to 262144 (256 KB)
   * @default 262144 (256 KB)
   */
  maxMessageSize?: number

  /**
   * Time (in seconds) to wait for messages when polling
   * Use 1-20 for long polling (recommended), 0 for short polling
   * Long polling reduces costs and improves responsiveness
   * @default 0
   */
  receiveMessageWaitTime?: number

  /**
   * Enable dead letter queue for failed messages
   * Messages that fail processing will be moved to a DLQ
   * @default false
   */
  deadLetterQueue?: boolean

  /**
   * Number of times a message can be received before going to DLQ
   * Only used when deadLetterQueue is true
   * @default 3
   */
  maxReceiveCount?: number

  /**
   * Enable content-based deduplication (FIFO queues only)
   * Uses SHA-256 hash of message body as deduplication ID
   * @default false
   */
  contentBasedDeduplication?: boolean

  /**
   * Enable server-side encryption
   * @default true
   */
  encrypted?: boolean

  /**
   * Custom KMS key ID for encryption
   * If not specified, uses AWS managed key
   */
  kmsKeyId?: string

  /**
   * Lambda function trigger configuration
   * Automatically invokes a Lambda when messages arrive
   *
   * @example
   * trigger: {
   *   functionName: 'processOrders',
   *   batchSize: 10,
   *   batchWindow: 30,
   * }
   */
  trigger?: QueueLambdaTrigger

  /**
   * CloudWatch alarms for queue monitoring
   * Creates alarms for queue depth, message age, and DLQ
   *
   * @example
   * alarms: {
   *   enabled: true,
   *   queueDepthThreshold: 500,
   *   notificationEmails: ['ops@example.com'],
   * }
   */
  alarms?: QueueAlarms

  /**
   * Subscribe this queue to an SNS topic
   * Enables fan-out patterns where one message reaches multiple queues
   *
   * @example
   * subscribe: {
   *   topicArn: 'arn:aws:sns:us-east-1:123456789:events',
   *   filterPolicy: { eventType: ['order.created'] },
   * }
   */
  subscribe?: QueueSnsSubscription

  /**
   * Custom tags for the queue
   * Useful for cost allocation and organization
   */
  tags?: Record<string, string>
}

/**
 * Queue configuration presets for common use cases
 * Use these to quickly configure queues with sensible defaults
 *
 * @example Basic usage
 * import { QueuePresets } from '@ts-cloud/core'
 *
 * queues: {
 *   jobs: QueuePresets.backgroundJobs,
 *   orders: QueuePresets.fifo,
 *   events: QueuePresets.highThroughput,
 * }
 *
 * @example With Lambda trigger
 * queues: {
 *   orders: {
 *     ...QueuePresets.backgroundJobs,
 *     trigger: { functionName: 'processOrders' },
 *   },
 * }
 *
 * @example With monitoring
 * queues: {
 *   critical: {
 *     ...QueuePresets.monitored,
 *     alarms: {
 *       ...QueuePresets.monitored.alarms,
 *       notificationEmails: ['ops@example.com'],
 *     },
 *   },
 * }
 */
export const QueuePresets: {
  backgroundJobs: QueueItemConfig
  fifo: QueueItemConfig
  highThroughput: QueueItemConfig
  delayed: QueueItemConfig
  longRunning: QueueItemConfig
  monitored: QueueItemConfig
  lambdaOptimized: QueueItemConfig
  fanOut: QueueItemConfig
} = {
  /**
   * Background job queue with dead letter support
   * Good for: async tasks, email sending, file processing
   */
  backgroundJobs: {
    visibilityTimeout: 120,
    messageRetentionPeriod: 604800, // 7 days
    deadLetterQueue: true,
    maxReceiveCount: 3,
    encrypted: true,
  },

  /**
   * FIFO queue for ordered, exactly-once processing
   * Good for: financial transactions, order processing
   */
  fifo: {
    fifo: true,
    contentBasedDeduplication: true,
    visibilityTimeout: 30,
    encrypted: true,
  },

  /**
   * High-throughput queue with long polling
   * Good for: event streaming, real-time processing
   */
  highThroughput: {
    visibilityTimeout: 30,
    receiveMessageWaitTime: 20,
    encrypted: true,
  },

  /**
   * Delayed queue for scheduled messages
   * Good for: scheduled tasks, rate limiting
   */
  delayed: {
    delaySeconds: 60,
    visibilityTimeout: 60,
    encrypted: true,
  },

  /**
   * Long-running task queue
   * Good for: video processing, ML inference, batch jobs
   */
  longRunning: {
    visibilityTimeout: 900, // 15 minutes
    messageRetentionPeriod: 1209600, // 14 days
    deadLetterQueue: true,
    maxReceiveCount: 2,
    encrypted: true,
  },

  /**
   * Production queue with full monitoring
   * Good for: critical workloads requiring observability
   */
  monitored: {
    visibilityTimeout: 60,
    messageRetentionPeriod: 604800, // 7 days
    deadLetterQueue: true,
    maxReceiveCount: 3,
    encrypted: true,
    alarms: {
      enabled: true,
      queueDepthThreshold: 1000,
      messageAgeThreshold: 3600,
      dlqAlarm: true,
    },
  },

  /**
   * Event-driven queue optimized for Lambda processing
   * Good for: serverless event processing, webhooks
   */
  lambdaOptimized: {
    visibilityTimeout: 360, // 6x default Lambda timeout
    receiveMessageWaitTime: 20,
    deadLetterQueue: true,
    maxReceiveCount: 3,
    encrypted: true,
  },

  /**
   * Fan-out queue for SNS integration
   * Good for: pub/sub patterns, multi-consumer scenarios
   */
  fanOut: {
    visibilityTimeout: 30,
    receiveMessageWaitTime: 20,
    encrypted: true,
  },
}

// ============================================================================
// Realtime (WebSocket) Configuration
// Laravel Echo / Pusher-compatible broadcasting for Stacks.js
// Supports both serverless (API Gateway) and server (ts-broadcasting) modes
// ============================================================================

/**
 * Realtime deployment mode
 * - 'serverless': Uses API Gateway WebSocket + Lambda (auto-scales, pay-per-use)
 * - 'server': Uses ts-broadcasting Bun WebSocket server on EC2/ECS (lowest latency)
 */
export type RealtimeMode = 'serverless' | 'server'

/**
 * Server mode configuration (ts-broadcasting)
 * High-performance Bun WebSocket server for EC2/ECS deployments
 */
export interface RealtimeServerConfig {
  /**
   * Server host binding
   * @default '0.0.0.0'
   */
  host?: string

  /**
   * Server port
   * @default 6001
   */
  port?: number

  /**
   * WebSocket scheme
   * @default 'wss' in production, 'ws' in development
   */
  scheme?: 'ws' | 'wss'

  /**
   * Driver to use
   * @default 'bun'
   */
  driver?: 'bun' | 'reverb' | 'pusher' | 'ably'

  /**
   * Idle connection timeout in seconds
   * @default 120
   */
  idleTimeout?: number

  /**
   * Maximum message payload size in bytes
   * @default 16777216 (16 MB)
   */
  maxPayloadLength?: number

  /**
   * Backpressure limit in bytes
   * @default 1048576 (1 MB)
   */
  backpressureLimit?: number

  /**
   * Close connection when backpressure limit is reached
   * @default false
   */
  closeOnBackpressureLimit?: boolean

  /**
   * Send WebSocket ping frames
   * @default true
   */
  sendPings?: boolean

  /**
   * Enable per-message deflate compression
   * @default true
   */
  perMessageDeflate?: boolean

  /**
   * Redis configuration for horizontal scaling
   * Enables multiple server instances to share state
   */
  redis?: RealtimeRedisConfig

  /**
   * Rate limiting configuration
   */
  rateLimit?: RealtimeRateLimitConfig

  /**
   * Message encryption configuration
   */
  encryption?: RealtimeEncryptionConfig

  /**
   * Webhook notifications configuration
   */
  webhooks?: RealtimeWebhooksConfig

  /**
   * Queue configuration for background jobs
   */
  queue?: RealtimeQueueConfig

  /**
   * Load management configuration
   */
  loadManagement?: RealtimeLoadConfig

  /**
   * Prometheus metrics endpoint
   * @default false
   */
  metrics?:
    | boolean
    | {
        enabled: boolean
        path?: string
      }

  /**
   * Health check endpoint path
   * @default '/health'
   */
  healthCheckPath?: string

  /**
   * Number of server instances to run
   * Used when deploying to EC2/ECS
   * @default 1
   */
  instances?: number

  /**
   * Auto-scaling configuration for EC2/ECS
   */
  autoScaling?: {
    min?: number
    max?: number
    targetCPU?: number
    targetConnections?: number
  }
}

/**
 * Redis configuration for ts-broadcasting horizontal scaling
 */
export interface RealtimeRedisConfig {
  /**
   * Enable Redis adapter
   * @default false
   */
  enabled?: boolean

  /**
   * Redis host
   * @default 'localhost'
   */
  host?: string

  /**
   * Redis port
   * @default 6379
   */
  port?: number

  /**
   * Redis password
   */
  password?: string

  /**
   * Redis database number
   * @default 0
   */
  database?: number

  /**
   * Redis connection URL (overrides host/port)
   * @example 'redis://user:pass@localhost:6379/0'
   */
  url?: string

  /**
   * Key prefix for Redis keys
   * @default 'broadcasting:'
   */
  keyPrefix?: string

  /**
   * Use existing ElastiCache from cache config
   * References infrastructure.cache
   */
  useElastiCache?: boolean
}

/**
 * Rate limiting for WebSocket connections
 */
export interface RealtimeRateLimitConfig {
  /**
   * Enable rate limiting
   * @default true
   */
  enabled?: boolean

  /**
   * Maximum messages per window
   * @default 100
   */
  max?: number

  /**
   * Time window in milliseconds
   * @default 60000 (1 minute)
   */
  window?: number

  /**
   * Apply rate limit per channel
   * @default true
   */
  perChannel?: boolean

  /**
   * Apply rate limit per user
   * @default true
   */
  perUser?: boolean
}

/**
 * Message encryption configuration
 */
export interface RealtimeEncryptionConfig {
  /**
   * Enable message encryption
   * @default false
   */
  enabled?: boolean

  /**
   * Encryption algorithm
   * @default 'aes-256-gcm'
   */
  algorithm?: 'aes-256-gcm' | 'aes-128-gcm'

  /**
   * Key rotation interval in milliseconds
   * @default 86400000 (24 hours)
   */
  keyRotationInterval?: number
}

/**
 * Webhook notifications for realtime events
 */
export interface RealtimeWebhooksConfig {
  /**
   * Enable webhooks
   * @default false
   */
  enabled?: boolean

  /**
   * Webhook endpoints for different events
   */
  endpoints?: {
    /**
     * Called when a client connects
     */
    connection?: string

    /**
     * Called when a client subscribes to a channel
     */
    subscribe?: string

    /**
     * Called when a client unsubscribes
     */
    unsubscribe?: string

    /**
     * Called when a client disconnects
     */
    disconnect?: string

    /**
     * Custom event webhooks
     */
    [event: string]: string | undefined
  }
}

/**
 * Queue configuration for background broadcasting
 */
export interface RealtimeQueueConfig {
  /**
   * Enable queue for broadcast operations
   * @default false
   */
  enabled?: boolean

  /**
   * Default queue name
   * @default 'broadcasts'
   */
  defaultQueue?: string

  /**
   * Retry configuration
   */
  retry?: {
    attempts?: number
    backoff?: {
      type: 'fixed' | 'exponential'
      delay: number
    }
  }

  /**
   * Dead letter queue for failed broadcasts
   */
  deadLetter?: {
    enabled?: boolean
    maxRetries?: number
  }
}

/**
 * Load management for server mode
 */
export interface RealtimeLoadConfig {
  /**
   * Enable load management
   * @default true
   */
  enabled?: boolean

  /**
   * Maximum concurrent connections
   * @default 10000
   */
  maxConnections?: number

  /**
   * Maximum subscriptions per connection
   * @default 100
   */
  maxSubscriptionsPerConnection?: number

  /**
   * CPU threshold to start shedding load (0-1)
   * @default 0.8
   */
  shedLoadThreshold?: number
}

/**
 * Channel authorization configuration
 */
export interface RealtimeChannelAuth {
  /**
   * Lambda function name for channel authorization
   * Called when clients join private/presence channels
   * @example 'authorizeChannel'
   */
  functionName?: string

  /**
   * Authorization endpoint URL (if using external auth)
   * @example 'https://api.example.com/broadcasting/auth'
   */
  endpoint?: string

  /**
   * JWT secret for token validation
   * Can reference Secrets Manager: '{{resolve:secretsmanager:my-secret}}'
   */
  jwtSecret?: string

  /**
   * Token expiration time in seconds
   * @default 3600
   */
  tokenExpiration?: number
}

/**
 * Presence channel configuration
 */
export interface RealtimePresenceConfig {
  /**
   * Enable presence channels (who's online)
   * @default true
   */
  enabled?: boolean

  /**
   * Maximum members per presence channel
   * @default 100
   */
  maxMembers?: number

  /**
   * How often to send presence heartbeats (seconds)
   * @default 30
   */
  heartbeatInterval?: number

  /**
   * Time before considering a member offline (seconds)
   * @default 60
   */
  inactivityTimeout?: number
}

/**
 * Connection storage configuration
 */
export interface RealtimeStorageConfig {
  /**
   * Storage type for connection management
   * - 'dynamodb': DynamoDB tables (recommended, auto-scales)
   * - 'elasticache': Redis cluster (lowest latency)
   * @default 'dynamodb'
   */
  type?: 'dynamodb' | 'elasticache'

  /**
   * DynamoDB table configuration
   */
  dynamodb?: {
    /**
     * Billing mode for DynamoDB
     * @default 'PAY_PER_REQUEST'
     */
    billingMode?: 'PAY_PER_REQUEST' | 'PROVISIONED'

    /**
     * Read capacity units (only for PROVISIONED)
     * @default 5
     */
    readCapacity?: number

    /**
     * Write capacity units (only for PROVISIONED)
     * @default 5
     */
    writeCapacity?: number

    /**
     * Enable point-in-time recovery
     * @default false
     */
    pointInTimeRecovery?: boolean

    /**
     * TTL for connection records (seconds)
     * @default 86400 (24 hours)
     */
    connectionTTL?: number
  }

  /**
   * ElastiCache configuration (if using Redis)
   */
  elasticache?: {
    /**
     * Node type for Redis cluster
     * @default 'cache.t3.micro'
     */
    nodeType?: string

    /**
     * Number of cache nodes
     * @default 1
     */
    numNodes?: number
  }
}

/**
 * WebSocket scaling configuration
 */
export interface RealtimeScalingConfig {
  /**
   * Maximum concurrent connections
   * @default 10000
   */
  maxConnections?: number

  /**
   * Message throughput limit per second
   * @default 1000
   */
  messagesPerSecond?: number

  /**
   * Lambda memory for WebSocket handlers (MB)
   * @default 256
   */
  handlerMemory?: number

  /**
   * Lambda timeout for WebSocket handlers (seconds)
   * @default 30
   */
  handlerTimeout?: number

  /**
   * Enable Lambda provisioned concurrency for low latency
   */
  provisionedConcurrency?: number
}

/**
 * Realtime monitoring and alarms
 */
export interface RealtimeMonitoringConfig {
  /**
   * Enable CloudWatch alarms
   * @default false
   */
  enabled?: boolean

  /**
   * Alert when concurrent connections exceed threshold
   * @default 8000
   */
  connectionThreshold?: number

  /**
   * Alert when message errors exceed threshold per minute
   * @default 100
   */
  errorThreshold?: number

  /**
   * Alert when latency exceeds threshold (ms)
   * @default 1000
   */
  latencyThreshold?: number

  /**
   * SNS topic ARN for alarm notifications
   */
  notificationTopicArn?: string

  /**
   * Email addresses for alarm notifications
   */
  notificationEmails?: string[]
}

/**
 * Realtime event hooks
 */
export interface RealtimeHooksConfig {
  /**
   * Lambda function called on new connections
   * Receives: { connectionId, requestContext }
   */
  onConnect?: string

  /**
   * Lambda function called on disconnections
   * Receives: { connectionId, requestContext }
   */
  onDisconnect?: string

  /**
   * Lambda function called for incoming messages
   * Receives: { connectionId, body, requestContext }
   */
  onMessage?: string

  /**
   * Lambda function called when clients subscribe to channels
   * Receives: { connectionId, channel, auth }
   */
  onSubscribe?: string

  /**
   * Lambda function called when clients unsubscribe
   * Receives: { connectionId, channel }
   */
  onUnsubscribe?: string
}

/**
 * Realtime (WebSocket) Configuration
 * Provides Laravel Echo / Pusher-compatible broadcasting
 *
 * @example Serverless mode (API Gateway WebSocket)
 * realtime: {
 *   enabled: true,
 *   mode: 'serverless',
 *   channels: { public: true, private: true, presence: true },
 * }
 *
 * @example Server mode (ts-broadcasting on EC2/ECS)
 * realtime: {
 *   enabled: true,
 *   mode: 'server',
 *   server: {
 *     port: 6001,
 *     redis: { enabled: true, host: 'redis.example.com' },
 *     rateLimit: { max: 100, window: 60000 },
 *   },
 * }
 *
 * @example Production server mode with clustering
 * realtime: {
 *   enabled: true,
 *   mode: 'server',
 *   server: {
 *     port: 6001,
 *     instances: 3,
 *     redis: { enabled: true, useElastiCache: true },
 *     autoScaling: { min: 2, max: 10, targetCPU: 70 },
 *     metrics: true,
 *   },
 *   channels: { public: true, private: true, presence: true },
 * }
 *
 * @example Integration with Stacks.js
 * // In your Stacks app:
 * import { Broadcast } from '@stacksjs/broadcast'
 *
 * // Broadcast to a channel
 * Broadcast.channel('orders').emit('order.created', { id: 123 })
 *
 * // Client-side (similar to Laravel Echo)
 * Echo.channel('orders').listen('order.created', (e) => {
 *   console.log('New order:', e.id)
 * })
 *
 * // Private channel
 * Echo.private('user.' + userId).listen('notification', (e) => {
 *   console.log('Private notification:', e)
 * })
 *
 * // Presence channel
 * Echo.join('chat-room')
 *   .here((users) => console.log('Online:', users))
 *   .joining((user) => console.log('Joined:', user))
 *   .leaving((user) => console.log('Left:', user))
 */
export interface RealtimeConfig {
  /**
   * Enable realtime/WebSocket support
   * @default false
   */
  enabled?: boolean

  /**
   * Deployment mode
   * - 'serverless': API Gateway WebSocket + Lambda (auto-scales, pay-per-use)
   * - 'server': ts-broadcasting Bun WebSocket on EC2/ECS (lowest latency)
   * @default 'serverless'
   */
  mode?: RealtimeMode

  /**
   * Custom WebSocket API/server name
   */
  name?: string

  /**
   * Server mode configuration (ts-broadcasting)
   * Only used when mode is 'server'
   */
  server?: RealtimeServerConfig

  /**
   * Channel configuration
   */
  channels?: {
    /**
     * Enable public channels (no auth required)
     * @default true
     */
    public?: boolean

    /**
     * Enable private channels (requires auth)
     * @default true
     */
    private?: boolean

    /**
     * Enable presence channels (track online users)
     * @default false
     */
    presence?: boolean | RealtimePresenceConfig
  }

  /**
   * Channel authorization configuration
   */
  auth?: RealtimeChannelAuth

  /**
   * Connection storage configuration
   */
  storage?: RealtimeStorageConfig

  /**
   * Scaling configuration
   */
  scaling?: RealtimeScalingConfig

  /**
   * Monitoring and alarms
   */
  monitoring?: RealtimeMonitoringConfig

  /**
   * Event hooks (Lambda functions)
   */
  hooks?: RealtimeHooksConfig

  /**
   * Custom domain for WebSocket endpoint
   * @example 'ws.example.com'
   */
  customDomain?: string

  /**
   * ACM certificate ARN for custom domain
   */
  certificateArn?: string

  /**
   * Enable connection keep-alive pings
   * @default true
   */
  keepAlive?: boolean

  /**
   * Keep-alive interval in seconds
   * @default 30
   */
  keepAliveInterval?: number

  /**
   * Idle connection timeout in seconds
   * @default 600 (10 minutes)
   */
  idleTimeout?: number

  /**
   * Maximum message size in bytes
   * @default 32768 (32 KB)
   */
  maxMessageSize?: number

  /**
   * Enable message compression
   * @default false
   */
  compression?: boolean

  /**
   * Custom tags for all realtime resources
   */
  tags?: Record<string, string>
}

/**
 * Realtime configuration presets
 *
 * @example Serverless presets
 * import { RealtimePresets } from '@ts-cloud/core'
 * realtime: RealtimePresets.serverless.production
 *
 * @example Server presets (ts-broadcasting)
 * realtime: RealtimePresets.server.production
 */
export const RealtimePresets: {
  serverless: {
    development: RealtimeConfig
    production: RealtimeConfig
    notifications: RealtimeConfig
  }
  server: {
    development: RealtimeConfig
    production: RealtimeConfig
    highPerformance: RealtimeConfig
    chat: RealtimeConfig
    gaming: RealtimeConfig
    single: RealtimeConfig
  }
} = {
  // ============================================
  // SERVERLESS MODE PRESETS (API Gateway WebSocket)
  // ============================================
  serverless: {
    /**
     * Development preset - minimal resources
     */
    development: {
      enabled: true,
      mode: 'serverless',
      channels: {
        public: true,
        private: true,
        presence: true,
      },
      storage: {
        type: 'dynamodb',
        dynamodb: { billingMode: 'PAY_PER_REQUEST' },
      },
      scaling: {
        maxConnections: 1000,
        handlerMemory: 128,
      },
    },

    /**
     * Production preset - scalable with monitoring
     */
    production: {
      enabled: true,
      mode: 'serverless',
      channels: {
        public: true,
        private: true,
        presence: {
          enabled: true,
          maxMembers: 100,
          heartbeatInterval: 30,
          inactivityTimeout: 60,
        },
      },
      storage: {
        type: 'dynamodb',
        dynamodb: {
          billingMode: 'PAY_PER_REQUEST',
          pointInTimeRecovery: true,
          connectionTTL: 86400,
        },
      },
      scaling: {
        maxConnections: 50000,
        messagesPerSecond: 5000,
        handlerMemory: 256,
        handlerTimeout: 30,
      },
      monitoring: {
        enabled: true,
        connectionThreshold: 40000,
        errorThreshold: 100,
        latencyThreshold: 500,
      },
      keepAlive: true,
      keepAliveInterval: 30,
      idleTimeout: 600,
    },

    /**
     * Notifications only preset - no presence
     */
    notifications: {
      enabled: true,
      mode: 'serverless',
      channels: {
        public: false,
        private: true,
        presence: false,
      },
      storage: {
        type: 'dynamodb',
        dynamodb: { billingMode: 'PAY_PER_REQUEST' },
      },
      scaling: {
        maxConnections: 50000,
        messagesPerSecond: 2000,
        handlerMemory: 128,
      },
      keepAlive: true,
      keepAliveInterval: 60,
      idleTimeout: 1800,
    },
  },

  // ============================================
  // SERVER MODE PRESETS (ts-broadcasting / Bun)
  // ============================================
  server: {
    /**
     * Development preset - single server, no clustering
     */
    development: {
      enabled: true,
      mode: 'server',
      channels: {
        public: true,
        private: true,
        presence: true,
      },
      server: {
        host: '0.0.0.0',
        port: 6001,
        scheme: 'ws',
        driver: 'bun',
        idleTimeout: 120,
        perMessageDeflate: false, // Faster in dev
        metrics: false,
      },
    },

    /**
     * Production preset - clustered with Redis
     */
    production: {
      enabled: true,
      mode: 'server',
      channels: {
        public: true,
        private: true,
        presence: true,
      },
      server: {
        host: '0.0.0.0',
        port: 6001,
        scheme: 'wss',
        driver: 'bun',
        idleTimeout: 120,
        maxPayloadLength: 16 * 1024 * 1024, // 16 MB
        backpressureLimit: 1024 * 1024, // 1 MB
        sendPings: true,
        perMessageDeflate: true,
        instances: 2,
        redis: {
          enabled: true,
          keyPrefix: 'broadcasting:',
        },
        rateLimit: {
          enabled: true,
          max: 100,
          window: 60000,
          perChannel: true,
          perUser: true,
        },
        loadManagement: {
          enabled: true,
          maxConnections: 10000,
          maxSubscriptionsPerConnection: 100,
          shedLoadThreshold: 0.8,
        },
        metrics: true,
        autoScaling: {
          min: 2,
          max: 10,
          targetCPU: 70,
        },
      },
      monitoring: {
        enabled: true,
        connectionThreshold: 8000,
        errorThreshold: 100,
      },
    },

    /**
     * High-performance preset - optimized for lowest latency
     */
    highPerformance: {
      enabled: true,
      mode: 'server',
      channels: {
        public: true,
        private: true,
        presence: true,
      },
      server: {
        host: '0.0.0.0',
        port: 6001,
        scheme: 'wss',
        driver: 'bun',
        idleTimeout: 60,
        maxPayloadLength: 8 * 1024 * 1024, // 8 MB
        backpressureLimit: 2 * 1024 * 1024, // 2 MB
        closeOnBackpressureLimit: true,
        sendPings: true,
        perMessageDeflate: true,
        instances: 4,
        redis: {
          enabled: true,
          useElastiCache: true,
          keyPrefix: 'rt:',
        },
        rateLimit: {
          enabled: true,
          max: 200,
          window: 60000,
          perChannel: true,
        },
        loadManagement: {
          enabled: true,
          maxConnections: 25000,
          maxSubscriptionsPerConnection: 50,
          shedLoadThreshold: 0.7,
        },
        metrics: { enabled: true, path: '/metrics' },
        autoScaling: {
          min: 4,
          max: 20,
          targetCPU: 60,
          targetConnections: 20000,
        },
      },
      monitoring: {
        enabled: true,
        connectionThreshold: 80000,
        errorThreshold: 50,
        latencyThreshold: 50,
      },
    },

    /**
     * Chat application preset - optimized for presence and typing indicators
     */
    chat: {
      enabled: true,
      mode: 'server',
      channels: {
        public: true,
        private: true,
        presence: {
          enabled: true,
          maxMembers: 200,
          heartbeatInterval: 20,
          inactivityTimeout: 60,
        },
      },
      server: {
        host: '0.0.0.0',
        port: 6001,
        scheme: 'wss',
        driver: 'bun',
        idleTimeout: 300, // 5 minutes for chat
        maxPayloadLength: 1024 * 1024, // 1 MB (smaller for chat)
        sendPings: true,
        perMessageDeflate: true,
        instances: 2,
        redis: {
          enabled: true,
          keyPrefix: 'chat:',
        },
        rateLimit: {
          enabled: true,
          max: 60, // 1 message per second
          window: 60000,
          perChannel: true,
        },
        loadManagement: {
          enabled: true,
          maxConnections: 15000,
          maxSubscriptionsPerConnection: 20,
        },
        metrics: true,
      },
      keepAlive: true,
      keepAliveInterval: 25,
      idleTimeout: 900,
    },

    /**
     * Gaming/real-time app preset - ultra-low latency
     */
    gaming: {
      enabled: true,
      mode: 'server',
      channels: {
        public: true,
        private: true,
        presence: {
          enabled: true,
          maxMembers: 100,
          heartbeatInterval: 10,
          inactivityTimeout: 30,
        },
      },
      server: {
        host: '0.0.0.0',
        port: 6001,
        scheme: 'wss',
        driver: 'bun',
        idleTimeout: 30,
        maxPayloadLength: 64 * 1024, // 64 KB (small, fast messages)
        backpressureLimit: 512 * 1024, // 512 KB
        closeOnBackpressureLimit: true,
        sendPings: true,
        perMessageDeflate: false, // Disable for lowest latency
        instances: 4,
        redis: {
          enabled: true,
          useElastiCache: true,
        },
        rateLimit: {
          enabled: true,
          max: 120, // 2 messages per second
          window: 60000,
        },
        loadManagement: {
          enabled: true,
          maxConnections: 5000,
          maxSubscriptionsPerConnection: 10,
          shedLoadThreshold: 0.6,
        },
        metrics: true,
        autoScaling: {
          min: 4,
          max: 16,
          targetCPU: 50,
        },
      },
      keepAlive: true,
      keepAliveInterval: 10,
      idleTimeout: 60,
    },

    /**
     * Single server preset - no clustering, simple setup
     */
    single: {
      enabled: true,
      mode: 'server',
      channels: {
        public: true,
        private: true,
        presence: true,
      },
      server: {
        host: '0.0.0.0',
        port: 6001,
        scheme: 'wss',
        driver: 'bun',
        idleTimeout: 120,
        sendPings: true,
        perMessageDeflate: true,
        instances: 1,
        rateLimit: {
          enabled: true,
          max: 100,
          window: 60000,
        },
        loadManagement: {
          enabled: true,
          maxConnections: 10000,
        },
        metrics: true,
      },
    },
  },
}

export interface ApiConfig {
  enabled?: boolean
  name?: string
  /**
   * Origin port for app API traffic routed through the public CDN.
   * Defaults to 3008 so APIs do not contend with HTTP services such as
   * mail or ACME challenge responders on port 80.
   */
  port?: number
}

/**
 * Load Balancer Configuration
 * Controls whether and how traffic is load balanced
 */
export interface LoadBalancerConfig {
  /**
   * Enable Application Load Balancer
   * When false, traffic goes directly to EC2 instances
   * @default true for production with SSL
   */
  enabled?: boolean

  /**
   * Load balancer type
   * - 'application': HTTP/HTTPS traffic (ALB)
   * - 'network': TCP/UDP traffic (NLB)
   * @default 'application'
   */
  type?: 'application' | 'network'

  /**
   * Health check configuration
   */
  healthCheck?: {
    path?: string
    interval?: number
    timeout?: number
    healthyThreshold?: number
    unhealthyThreshold?: number
  }

  /**
   * Idle timeout in seconds
   * @default 60
   */
  idleTimeout?: number

  /**
   * Prevent accidental deletion of the load balancer (`deletion_protection.enabled`).
   * @default false
   */
  deletionProtection?: boolean

  /**
   * Attach a regional AWS WAFv2 Web ACL directly to the Application Load Balancer
   * (with `AWSManagedRulesCommonRuleSet` enabled by default).
   * Pass `true` for the managed core rule set, `false` to opt out, or a config object.
   */
  waf?: boolean | WafConfig

  /**
   * Enable ALB access logs delivered to an S3 bucket (must use SSE-S3, because
   * Elastic Load Balancing delivers access logs to SSE-S3 buckets only).
   * Pass `true` to deliver to the stack's `logs` bucket (or a dedicated retained
   * SSE-S3 bucket if no `storage.logs` bucket is declared), `false` to opt out,
   * or an object to customize `bucket`, `prefix`, or `retain`.
   */
  accessLogs?: boolean | {
    enabled?: boolean
    bucket?: string
    prefix?: string
    retain?: boolean
  }
}

/**
 * SSL/TLS Configuration
 * Supports both AWS ACM certificates and Let's Encrypt
 */
export interface SslConfig {
  /**
   * Enable HTTPS
   * @default true for production
   */
  enabled?: boolean

  /**
   * SSL certificate provider
   * - 'acm': AWS Certificate Manager (requires ALB or CloudFront)
   * - 'letsencrypt': Free certificates from Let's Encrypt (works without ALB)
   * @default 'acm' if loadBalancer.enabled, otherwise 'letsencrypt'
   */
  provider?: 'acm' | 'letsencrypt'

  /**
   * ACM certificate ARN (if using ACM)
   * If not provided, a certificate will be automatically requested
   */
  certificateArn?: string

  /**
   * Domain names for the certificate
   * If not provided, uses the primary domain from dns config
   */
  domains?: string[]

  /**
   * Redirect HTTP to HTTPS
   * @default true when SSL is enabled
   */
  redirectHttp?: boolean

  /**
   * Let's Encrypt specific options
   */
  letsEncrypt?: {
    /**
     * Email for Let's Encrypt notifications
     */
    email?: string

    /**
     * Use staging server for testing
     * @default false
     */
    staging?: boolean

    /**
     * Auto-renew certificates
     * @default true
     */
    autoRenew?: boolean
  }
}
