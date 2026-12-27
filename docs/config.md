# Configuration

ts-cloud is configured with a single `cloud.config.ts` in your project root. The
top-level shape is `CloudConfig`:

```typescript
import type { CloudConfig } from '@stacksjs/ts-cloud'

export default {
  project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
  environments: {
    production: { type: 'production' },
  },
} satisfies Partial<CloudConfig>
```

Everything beyond `project` + `environments` is opt-in, and what you add decides
what gets deployed:

| Key | Type | Purpose |
|-----|------|---------|
| `project` | `{ name, slug, region }` | **Required.** `slug` is the prefix for all resource names. |
| `environments` | `Record<string, EnvironmentConfig>` | **Required.** One entry per environment (`production`, `staging`, …). |
| `mode` | `'serverless' \| …` | Optional — auto-detected from the config; rarely set by hand. |
| `infrastructure` | `InfrastructureConfig` | EC2 compute, databases, caches, SES, search, and other managed AWS resources (see [AWS Resources](/features/aws)). |
| `sites` | `Record<string, SiteConfig>` | Static sites + server-served app sites ([Site Deployment Targets](#site-deployment-targets)). |
| `notifications` | `NotificationsConfig` | Slack/Discord/Telegram/email/webhook for deploy, SSL, health-check, backup events. |
| `cloud` | `{ provider: 'aws' \| 'hetzner' }` | Compute provider. Defaults to AWS. |
| `hetzner` | `HetznerConfig` | Hetzner Cloud settings when `cloud.provider` is `hetzner` ([below](#hetzner)). |
| `objectStorage` | `ObjectStorageConfig` | Object-storage provider (AWS S3, Backblaze B2, Hetzner) — independent of `cloud.provider`. |
| `aws` | `AwsConfig` | AWS account/credential overrides. |
| `stateDir` | `string` | Where machine-local state is kept. Defaults to `.ts-cloud` ([below](#state-directory)). |

See [Persistent compute storage](/features/compute-storage) for typed server resizing,
block volumes, deployment placement and filesystem alerts.

## State directory

Everything ts-cloud persists on the machine running a deploy lives under one
directory: the dashboard credentials and session key, the auth encryption key,
the control-plane database, the staged dashboard release, cached templates, and
restore scratch space. It defaults to a hidden `.ts-cloud/` in the project root.

Projects that already have a home for machine-local state can point it there
instead of collecting a second state directory in their root:

```typescript
export default {
  project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
  // A Stacks application keeps every runtime-owned directory under storage/.
  stateDir: 'storage/cloud',
  environments: { production: { type: 'production' } },
} satisfies Partial<CloudConfig>
```

Relative paths resolve against the project root; absolute paths are used as-is.
`TS_CLOUD_STATE_DIR` overrides the config, which is the way to keep a CLI and
the processes it spawns in agreement.

Two things deliberately do NOT follow this setting:

- **`storage/cloud/state/<stack>.json`**, where the drivers record the
  provisioned box. That one is meant to be committed, so CI can find the
  existing server instead of provisioning a duplicate.
- **The dashboard's state on the box.** `stateDir` describes your machine; the
  box keeps users and the session key in its release's own `.ts-cloud/`, which
  the deploy carries across releases.

Never commit the state directory - it holds credentials. Deploy packaging skips
it wherever it is configured to live.

## Hetzner

Set `cloud.provider` to `hetzner` and configure the box under `hetzner`:

```ts
const config: CloudConfig = {
  cloud: { provider: 'hetzner' },
  hetzner: {
    location: 'fsn1',            // fsn1 | nbg1 | hel1 | ash | hil
    image: 'ubuntu-24.04',
    sshUser: 'root',
    sshPrivateKeyPath: '~/.ssh/id_ed25519',
    // apiToken is a secret — leave it out and use HCLOUD_TOKEN
  },
}
```

### Where each setting comes from

Every field is optional, and each resolves through the same chain:

1. an explicit argument (a driver option)
2. `cloud.config.ts` → `hetzner.*`
3. the environment: `HCLOUD_*`, or the `HETZNER_*` alias
4. the documented default

**Config always wins over the environment**, for every field including the token. A stray shell export must not silently redirect a deploy to another datacenter or another Hetzner account. In practice the token is simply left out of `cloud.config.ts` — it is a secret and the file is checked in — so it comes from `HCLOUD_TOKEN`. That is a convention, not a different rule.

| Field | Environment | Default |
|---|---|---|
| `apiToken` | `HCLOUD_TOKEN` / `HETZNER_API_TOKEN` | none — a missing token fails loudly |
| `location` | `HCLOUD_LOCATION` | `fsn1` |
| `image` | `HCLOUD_IMAGE` | `ubuntu-24.04` |
| `sshUser` | `HCLOUD_SSH_USER` | `root` |
| `sshPrivateKeyPath` | `HCLOUD_SSH_KEY` | `~/.ssh/id_ed25519` |
| `sshPublicKeyPath` | `HCLOUD_SSH_PUBLIC_KEY` | `<sshPrivateKeyPath>.pub` |

`infrastructure.compute.image` overrides `hetzner.image` when set: it is the provider-agnostic way to pin an image, and it is what a golden-image bake sets.

## Attaching to another project's server

Set `cloud.attachTo` to an owner project's `project.slug` to deploy this project's
sites onto a box that project already runs, instead of provisioning one:

```typescript
export default {
  project: { name: 'LogHQ', slug: 'loghq', region: 'us-east-1' },
  cloud: { provider: 'hetzner', attachTo: 'statushq' },
  sites: { app: { root: 'dist', start: 'bun run server.ts', port: 3022 } },
} satisfies Partial<CloudConfig>
```

The deploy targets the owner's `<slug>-<environment>-app` server, ships only this
project's sites, and adds its own additive rpx `sites.d/<slug>.json` fragment plus
DNS. It never touches the owner's box lifecycle, firewall, or other tenants: the
owner provisions and manages the shared box, attachers only deploy onto it.
The box owner also controls `compute.hostCleanup`, including its deploy-time
run and timer. On a box where no owner has installed or turned off the cleanup,
an attached deploy installs the default one and runs it, until the owner deploys.

### It widens what your CI credential can reach

Attaching finds the owner's box by **listing** the provider's servers with this
project's own token. That is the whole mechanism, and it has a consequence worth
stating plainly before you adopt it: the owner's box must be visible to the
attacher's credential, so both projects have to live in the same provider project.

On Hetzner there is no narrower option. A Cloud API token is scoped to a project
with Read or Read & Write, with no per-resource scoping, and a deploy needs write.
So once `attachTo` is set, this project's CI token can modify and delete every
server in that provider project:

| Before | After |
|---|---|
| `loghq` CI reaches the `loghq` box | `loghq` CI reaches `statushq`, `bughq`, `stacks`, `localtunnels` |
| `bughq` CI reaches the `bughq` box | `bughq` CI reaches all of the above |

Three pipelines that each had blast radius over one box now each have it over the
whole fleet. A compromised CI run or a mistargeted teardown reaches production
systems belonging to unrelated apps.

**Per-project isolation and attaching are mutually exclusive.** An app kept in its
own provider project cannot be attached at all, because its token cannot see the
owner's box. Co-hosting trades credential isolation for a shared box; that trade
is often worth making, but it should be a decision rather than a surprise.

Every attach deploy states this radius before it acts on it, splitting the
owner's boxes from the ones nobody asked for:

```
Attaching to 'statushq' shares one provider project, so this deploy's credential
can write to all 4 server(s) it can see.
3 of them belong to neither project:
  bughq: bughq-production-app
  stacks: stacks-production-app
  not managed by ts-cloud: some-legacy-box
A compromised CI run or a mistargeted teardown in this project now reaches those.
Keep the app in its own provider project instead if that is not acceptable, which
rules out attaching.
```

It is reported, never enforced — the trade is frequently worth making, and a
deploy that started failing on upgrade would teach operators to silence it
rather than read it. When the reach is exactly the two projects being joined it
is one quiet line, because a warning that fires every time is a warning nobody
reads.

The radius comes from the driver (`CloudDriver.listReachableResources()`), not
from a global assumption about tokens: a provider whose credential can be
scoped per-resource simply enumerates less, and the same report comes out
correct without a special case. `describeCredentialReach()` and
`formatCredentialReach()` are exported for building your own plan output.

### It cannot install services on the owner's box

Attach mode provisions nothing — installing engines on someone else's server is
not a tenant's business. So `infrastructure.compute.managedServices` in an
attached config is a statement about what the HOST already runs, not a request
to install anything:

```typescript
cloud: { provider: 'hetzner', attachTo: 'statushq' },
infrastructure: {
  appDatabase: { engine: 'postgres', name: 'loghq', username: 'loghq', password: '…' },
  compute: { managedServices: { postgres: true } },  // statushq must ALREADY run postgres
}
```

If the owner's box runs SQLite, there is no Postgres for the tenant's role and
database to be created in, and nothing will ever install one. The deploy checks
this before it ships anything and stops with the incompatibility named:

```
This project declares managedServices.postgres, but 'statushq' has no postgres
on 203.0.113.10. Attach mode does not provision services on the owner's box, so
nothing will install it. Point the app at an external service, or ask the owner
of 'statushq' to add it to their own config and re-provision.
```

A service counts as present when its binary is on `PATH` or something is
listening on its port. If the check itself cannot get an answer, the deploy
proceeds — it is a preflight, not a gate.

## Two app models

ts-cloud deploys apps two ways; pick per environment:

- **Serverless** (Laravel Vapor replacement) — set `environments.<env>.app`
  (`ServerlessAppConfig`). One codebase → http/queue/cli Lambda functions. See
  [Serverless](/features/serverless).
- **Server** (Laravel Forge replacement) — set `infrastructure.compute` + `sites`.
  A provisioned EC2/Hetzner box running nginx + php-fpm. See
  [Laravel / Forge-style](/features/laravel).

```typescript
// Serverless (Vapor-style)
export default {
  project: { name: 'My API', slug: 'my-api', region: 'us-east-1' },
  environments: {
    production: {
      type: 'production',
      app: { kind: 'node', entry: 'src/server.ts', queues: true, scheduler: 'on' },
    },
  },
} satisfies Partial<CloudConfig>
```

### Environment configuration

Each `environments.<env>` entry is an `EnvironmentConfig`:

| Field | Type | Purpose |
|-------|------|---------|
| `type` | `'production' \| 'staging' \| 'development'` | **Required.** Environment class. |
| `region` | `string` | Override the project region for this environment. |
| `variables` | `Record<string, string>` | Plain (non-secret) env vars. |
| `domain` | `string` | Custom domain for this environment. |
| `infrastructure` | `Partial<InfrastructureConfig>` | Per-environment infra overrides (e.g. smaller instances in dev). |
| `app` | `ServerlessAppConfig` | Serverless app manifest (opts into the Lambda pipeline). |

```typescript
environments: {
  staging: { type: 'staging', variables: { LOG_LEVEL: 'debug' } },
  production: { type: 'production', domain: 'my-app.com', variables: { LOG_LEVEL: 'warn' } },
}
```

> Secrets are **not** plain `variables`. For serverless apps they live under
> `environments.<env>.app.secrets` (resolved from AWS Secrets Manager); manage
> them with `cloud secrets:set/get/list/delete`.

## Site Deployment Targets

Each entry in `sites` deploys to one of two **targets**, set explicitly with
`deploy` (or inferred for backward compatibility):

| `deploy` | `start` | Resolved kind | What happens |
|----------|---------|---------------|--------------|
| `'bucket'` (or unset, no `start`) | — | **bucket** | Built `root` is uploaded to object storage (S3 / Hetzner OS) and served via a CDN (CloudFront on AWS). |
| `'server'` (or unset, `start` set) | set | **server-app** | Dynamic app run as a `systemd` service. |
| `'server'` | unset | **server-static** | Static site **built and shipped to the compute box** (to `/var/www/<site>`), optionally fronted by a CDN. |

Two further kinds are **gateway-only**: they ship nothing and are decided by a
single field rather than by `deploy`/`start` — `redirect` (the gateway answers
the domain with a `Location`) and `proxyTo` (the gateway forwards the domain to
an upstream ts-cloud does not manage). See
[Proxy-only sites](#proxy-only-sites) below.

> Proxying and TLS on compute (`server`) targets are handled by
> [rpx](https://github.com/stacksjs/rpx) (proxy + TLS). By default ts-cloud
> provisions the box, runs the systemd app, and ships static assets but leaves
> the proxy to the operator. Opt in to having `buddy deploy` **provision and
> wire rpx for you** from the `sites` model with
> `infrastructure.compute.proxy: { engine: 'rpx' }` — see
> [Reverse proxy: rpx](#reverse-proxy-rpx) below.

Inference rules (when `deploy` is omitted): explicit `deploy` always wins; else
`start` present ⇒ `'server'`; else ⇒ `'bucket'`. This keeps every existing
config working unchanged — a legacy `start` site still deploys to compute, and a
legacy static site still deploys to a bucket.

```typescript
const config: CloudConfig = {
  project: { name: 'Example', slug: 'example', region: 'us-east-1' },
  environments: { production: { type: 'production' } },

  // The server-targeted sites need a compute box to land on.
  infrastructure: {
    compute: { mode: 'server' },
  },

  sites: {
    // Dynamic SSR app → systemd service (proxied by the operator's own rpx)
    app: {
      root: '.output',
      domain: 'example.com',
      start: 'bun run server.ts',
      port: 3000,
    },

    // Docs built AND shipped to the same box (served by the operator's proxy)
    docs: {
      root: 'docs/.bunpress/dist',
      domain: 'example.com/docs',
      deploy: 'server',
      build: 'bun run docs:build',
      cache: { enabled: true, maxAge: 3600 },
    },

    // Blog, also served on the box
    blog: {
      root: 'blog/dist',
      domain: 'example.com/blog',
      deploy: 'server',
    },

    // Classic static site → object storage + CDN
    marketing: {
      root: 'marketing/dist',
      domain: 'www.example.com',
      // deploy omitted ⇒ inferred 'bucket'
    },
  },
}
```

### Proxy-only sites

Set `proxyTo` when a service is already running on the box and must stay under
whatever provisions it. ts-cloud builds, ships and supervises **nothing** for the
site — no release directory, no systemd unit — but the domain still joins the
gateway's TLS set, so it gets `certsDirServerNames`,
`onDemandTls.allowedSuffixes` and the project's `rpx-cert-renew-<slug>` units
like any other site.

```typescript
sites: {
  // Routed here, run and renewed elsewhere.
  registry: { domain: 'registry.example.com', proxyTo: 'localhost:3001' },

  // Several upstreams are load-balanced with infrastructure.compute.proxy.loadBalancer.
  api: { domain: 'api.example.com', proxyTo: ['10.0.0.1:8080', '10.0.0.2:8080'] },
}
```

Reach for it when the service needs something ts-cloud's generated unit cannot
express. The case it was built for is a package registry whose unit carries
`Requires=ts-cloud-zavd.service` (or `clamav-daemon.service` on boxes not yet
migrated to Guardian) and hard memory and task caps: routing it with
`start` + `port` would have handed ts-cloud the unit and silently dropped that
hardening, while leaving it out of `sites` entirely meant the host never made it
into the gateway's certificate set.

`domain` is required. `root`, `start`, `port`, `build` and `preStart` are
ignored, and `cloud deploy` warns if they are set, so a leftover `root` can never
turn the site back into a release that would overwrite the running service. A
`redirect` on the same site wins over `proxyTo`.

### Certificate coverage check

The gateway serves every hostname in every `/etc/rpx/sites.d/<slug>.json`. A
certificate is renewed only for the hostnames some project's
`/etc/rpx/renew-certs-<slug>.sh` names. Each renewal run, on every deploy and
every night, ends by comparing the two and fails its
`rpx-cert-renew-<slug>.service` unit with one line per finding when

- the gateway serves a hostname no renewal script covers, for example one
  routed by a site file a renamed project left behind,
- a certificate the project renews is within 14 days of expiry or already
  expired (renewal starts 30 days out, so it has been failing), or
- a hostname the project renews has no certificate on disk.

```text
[ts-cloud] rpx-cert-coverage: example.org is served by the gateway (old-name.json) but no
renewal script covers it. Its certificate expires in 41 days and will not renew.
```

A deploy prints the findings in its own log. For the nightly run, read them
with `journalctl -u rpx-cert-renew-<slug>.service`. An
uncovered hostname is reported by every project on the box, because it has no
owner left to report it. Fix it by declaring the hostname in the project that
owns it, as a site `domain` or one of its `aliases`, and deploying, or by
removing the stale site file.

### Scoping the pre-deployment secret scan

The scan walks the project directory before every deploy and blocks on what it
finds. For a tree you neither own nor ship — a vendored git submodule is the
usual case — name it in `infrastructure.security.scan.exclude`. Entries match a
directory **name** at any depth, on top of the built-in list (`.git`,
`node_modules`, `dist`, `build`, `vendor`, `pantry`, `coverage`, …):

```typescript
infrastructure: {
  security: { scan: { exclude: ['_submodules'] } },
}
```

Third-party test fixtures are a rich source of strings that look like
credentials, and no amount of remediation in your own code makes them go away:
the TypeScript compiler's baselines trip the AWS-key heuristic on the identifier
`publicVarWithPrivateModulePropertyTypes`. Anything inside an excluded directory
stops being checked, so only list trees you are confident never reach a server.

When **every** site in scope is a route — each one a `redirect` or a `proxyTo` —
the deploy puts no file from the working tree anywhere, so the pre-deployment
secret scan has no artifact to examine and runs against an empty one. The scan
still runs and is still recorded: the security policy evaluates recorded scanner
runs, so a missing one counts as degraded and `scannerFailMode: 'closed'` blocks
the deploy, which is what `--skip-security-scan` runs into. One shipping site of
any kind — including a `bucket` site, whose built `root` does leave the machine —
puts the full scan back.

### Server-optional contract

A project with only `bucket` sites needs **no** compute server and validates
clean. If a site targets a server (`deploy: 'server'`, or `start` set) but no
`infrastructure.compute` is configured, `cloud deploy` aborts up front with an
actionable error instead of failing silently at runtime — set `deploy: 'bucket'`
or add a server.

### State that must survive a deploy

Each deploy unpacks into a NEW `releases/<id>` directory and flips `current` at
it; old releases are pruned. Anything the app writes and must keep therefore has
to live in the site's `shared/` directory and be symlinked in, which is what
`site.sharedPaths` declares. `.env` is always shared.

```typescript
sites: {
  app: {
    start: 'bun run server.ts',
    sharedPaths: ['storage', 'public/uploads'],
  },
}
```

A **SQLite database is shared automatically**. The deploy already knows the
connection and the file path from the environment it writes to the box, so when
`DB_CONNECTION` is `sqlite` and `DB_DATABASE` names a path inside the release,
that file is added to `sharedPaths` for you and the deploy log says so. Without
it the database sits inside a release directory and the next deploy starts the
app on an empty one — silently, with the data still in a release that is about
to be pruned.

Two cases it does not cover:

- **`DB_DATABASE` unset.** An app can default its own path internally, which the
  deploy never sees. Guessing the filename would report the data as safe while
  sharing a path the app may not use, so the deploy warns instead — set
  `DB_DATABASE`, or list the file in `sharedPaths` yourself.
- **An absolute path.** A database outside the release tree already survives; a
  deploy replaces the release, not the filesystem around it.

Turning existing on-box state into shared state does not throw it away: the
first deploy to share a path copies the live release's copy into `shared/`
(SQLite's `-wal`/`-shm` sidecars included), and a site's first deploy seeds a
still-empty shared file from the copy the artifact shipped.

Several sites of one project can share ONE file — an app and its API on one
SQLite database — with the object form, which names an absolute `target`:

```typescript
sharedPaths: [{ path: 'database/app.sqlite', target: '/var/www/acme-app/shared/database/app.sqlite', seed: false }]
```

Each site installs under its own base, so a plain string would give each of them
a database of its own. `seed: false` marks the sites that do not own the file.

### Background services and release-local Bun

Stacks server sites can select a Bun executable shipped inside each release for
their scheduler and queue workers:

```typescript
sites: {
  main: {
    root: '.',
    start: 'bun server.ts',
    port: 3000,
    backgroundBun: 'pantry/bun.com/v1.4.4/bin/bun',
    scheduler: true,
    queues: [{ queue: 'reports,emails', tries: 3, stopWaitSecs: 120 }],
  },
}
```

Install the selected executable into the release during your normal artifact
build or `preStart` commands. This option does not install Bun, infer a runtime
from `start`, or change the main service's start command. Omission retains the
host Bun for background services. Laravel commands and arbitrary daemon commands
retain their existing runtime behavior.

The native deploy supplies its release ID. Selected scheduler and queue units
use that physical `releases/<id>` directory for WorkingDirectory, ExecStart and
child PATH from process launch. Switching `current` cannot redirect a running
worker's later Bun children. Bun's default child environment is
[captured at worker launch](https://bun.com/reference/bun/Spawn/BaseOptions).

The selected path must be relative, contain only ASCII letters, digits, `_`,
`.`, `/` and `-`, and end in `bun`. Empty, `.` and `..` segments are refused. Release-directory paths use the
same ASCII characters.
A symlink may resolve inside the same physical release, including a Pantry
`.bin/bun` alias. Before loading application work, the native entry verifies the
selected executable, its release containment, the running executable and the
leading PATH entry. A missing or mismatched selection fails that process;
there is no global-runtime retry.

Selected Stacks queue names accept ASCII letters, digits and `_ . : , { } / @ + -`
without spaces. Tuning values must be finite numbers. Whitespace, directives,
systemd expansion characters and command fragments are refused before unit
creation.

For non-PHP server sites, background services reconcile after the new release's
activation and any health gate, before old releases are pruned. Removing the
last declared service still reconciles the empty desired set and stops its old managed units. When a deploy
replaces an existing release ID, managed background work stops before that
directory is reset. Stopped background services restart only after activation;
a failed replacement can leave them stopped until a recovery deploy. Systemd's
configured stop timeout bounds worker draining. The configured release
retention count still applies after reconciliation. A refused stop or disable stops the deploy
before unit-file removal and this pruning step.

### Memory ceilings for background units

Every scheduler, queue worker and daemon unit gets a soft memory ceiling,
`MemoryHigh=2G`, unless it declares its own. The default is sized for a process
nobody has measured. Once you know what one needs, declare it, so a shared host
is not committed many times over by ceilings far above what runs under them:

```typescript
sites: {
  main: {
    scheduler: { memoryHigh: '512M', memoryMax: '1G' },
    queues: [{ queue: 'emails,default', memoryHigh: '384M', memoryMax: '768M' }],
    daemons: [{ name: 'ingest', command: 'bun ingest.ts', memoryHigh: '256M' }],
  },
}
```

A queue worker's `memory` is a different limit, in megabytes: the worker
finishes its job and restarts once it uses more than that. Set it below
`memoryHigh`, so a worker that grows slowly is replaced before the kernel
slows it down. A Stacks app needs Stacks 0.75.891 or later for it.

Each queue process and each daemon process gets the declared values in its own
unit. A declared value also clears a hand-set `systemctl set-property` override
for that limit, which would otherwise outrank the unit file.

Every deploy prints what the box has been promised, and names the units
holding the most:

```text
[ts-cloud] memory commitment: 62730M declared against 31486M RAM (199%). Largest: ts-cloud-typesense 7500M, reviewos-runner 4096M, reportshq-api 3935M, reportshq-main 3935M, analyticshq-main-queue-0 2048M.
```

Past 100% is normal for soft ceilings. Past 300% the line becomes a warning.

### Liveness probe

Every server-app site with a `port` gets a systemd timer,
`<slug>-<site>-liveness.timer`, that asks the service for an HTTP response on
`127.0.0.1:<port>` and restarts it when it has stopped answering.
`Restart=always` only covers a process that exits. This covers one that is
still running and no longer serving, which systemd reports as healthy.

Any HTTP status counts as an answer: a 404 on `/` means the process is up. A
refused connection or no response within `timeoutSeconds` counts as a failure,
and a restart takes `failuresBeforeRestart` failures in a row.

Two rules stop a slow start from turning into a restart loop:

- **Startup grace.** A unit younger than `startupGraceSeconds` is never
  restarted, and failed checks inside the grace are not counted. The age is
  measured from the unit's last start, so a restart gets a new grace. This is
  what Kubernetes calls a startup probe. It matters for a server that binds its
  port and then spends minutes warming up: without it, the probe restarted such
  a release three minutes into each boot, and every restart threw the warm-up
  away.
- **Back-off.** The second restart in a row waits at least 5 minutes after the
  first, and each later one waits twice as long as the one before, up to
  `maxBackoffSeconds`. A release that never comes back is restarted a few
  times and then about once an hour. The count resets when the service answers
  and the probe has not restarted it for `maxBackoffSeconds`. Every deploy also
  resets it.

The probe logs under the `<slug>-<site>-liveness` journal tag, including when it
is in the grace and when it is holding off. Run
`journalctl -t <slug>-<site>-liveness` to see those entries.

```typescript
sites: {
  app: {
    start: 'bun run server.ts',
    port: 3000,
    liveness: {
      path: '/health',           // default: healthCheck.path, else '/'
      intervalSeconds: 60,       // default 60
      timeoutSeconds: 10,        // default 10; a slower answer is still an answer
      failuresBeforeRestart: 3,  // default 3
      startupGraceSeconds: 900,  // default 600; set above your slowest boot
      maxBackoffSeconds: 3600,   // default 3600; 0 turns the back-off off
    },
  },
}
```

Set `liveness: false` for a service that answers nothing on its port, or one
where a restart is more dangerous than an outage. The settings take effect on
the next deploy, which rewrites the timer and its script.

### CDN / caching

The `cache` hint applies to either origin:

- **bucket** — front the origin with a CDN (CloudFront on AWS).
- **server-static** — `cache.enabled` / `cache.maxAge` express the intended
  edge caching; the actual `Cache-Control` headers are configured in the
  operator's own proxy (rpx + tlsx), not by ts-cloud.

On **AWS**, a server origin can sit behind CloudFront via the existing
compute-origin routing. On **Hetzner** there is no native CDN, so a CDN is placed
in front of the box:

- **Cloudflare** is managed end-to-end — proxied records, zone settings, cache
  rules, origin lockdown and purge-on-deploy. Set
  `infrastructure.compute.proxy.cdn.provider: 'cloudflare'`; see
  [Cloudflare](./features/cloudflare.md).
- **CloudFront** in front of a Hetzner box is the `provider: 'cloudfront'`
  default; see [CDN in front of a Hetzner origin](./features/cdn-hetzner-origin.md).

ts-cloud does not provision a Hetzner-native CDN.

A CloudFront distribution can fail over to a second origin when the first
errors: set `failover: { region }` on a website bucket in
`infrastructure.storage` for a replicated bucket in another region, or
`failoverOrigin` (and optionally `failoverStatusCodes`) on an
`infrastructure.cdn` entry for any second origin. See
[CloudFront origin failover](./features/cdn-origin-failover.md).

### Declaring DNS records

`infrastructure.dns.records` publishes the records a deploy cannot infer — mail
(MX, SPF, DMARC, autodiscover), verification tokens, third-party CNAMEs — on
every deploy. Upsert-only, with per-type matching rules (a second SPF record is a
permerror, so policy TXT records replace rather than accumulate). See
[Cloudflare → Declaring records](./features/cloudflare.md#declaring-records-mail-verification-third-party).

### Reverse proxy: rpx

The reverse-proxy gateway on a compute box is [rpx](https://github.com/stacksjs/rpx)
(its own tooling — this replaces the older Caddy generation). Set
`infrastructure.compute.proxy` and `buddy deploy` will **generate rpx's routes
from the `sites` model** and provision rpx as the gateway on `:80`/`:443`:

```typescript
const config: CloudConfig = {
  // …
  infrastructure: {
    compute: {
      mode: 'server',
      // Opt in: provision rpx and wire it from `sites`. Off by default.
      proxy: {
        engine: 'rpx',
        // version: 'latest',           // npm version/range of @stacksjs/rpx
        // certsDir: '/etc/rpx/certs',  // real per-domain PEMs (SNI)
        // onDemandTls: true,           // lazily issue Let's Encrypt certs
        // onDemandTlsEmail: 'ops@example.com',
        // http2: true,                 // opt in to TLS HTTP/2 with HTTP/1.1 fallback
      },
    },
  },
  sites: {
    // App + docs + public site sharing ONE domain via path-based routing:
    main:   { domain: 'stacksjs.com', path: '/api', start: 'bun run server.ts', port: 3000, root: '.output' },
    docs:   { domain: 'stacksjs.com', path: '/docs', deploy: 'server', root: 'docs/dist' },
    public: { domain: 'stacksjs.com', deploy: 'server', root: 'public' },
  },
}
```

How it maps:

- each non-bucket site with a `domain` becomes an rpx route, grouped by
  `domain` so several sites can share a host on different `path`s;
- **server-app** → `{ to: domain, path, from: 'localhost:<port>' }`;
- **server-static** → `{ to: domain, path, static: '/var/www/<name>' }`
  (with `cleanUrls` from `pathRewriteStyle`, `spa` from the site's `spa`);
- TLS is served from `certsDir` per SNI server name; `onDemandTls` lazily
  issues real certs for the configured domains.

The box owner can set `proxy.http2: true` to offer HTTP/2 over ALPN alongside
HTTP/1.1 on the existing TLS listener. This uses RPX's `RPX_HTTP2` option and
keeps TLS termination on the same host; it does not enable a CDN or change
residency. It defaults to off while Bun marks HTTP/2 serving experimental.
Setting `false` or removing the option disables it on the next normal owner
deployment. An attached tenant cannot change this shared gateway policy.
Owner provisioning checks systemd's effective setting before restarting the
gateway. A conflicting unmanaged drop-in stops provisioning with an actionable
error, so an old protocol override cannot silently defeat the source config.

The example above produces three routes under `stacksjs.com`: `/api/*` proxied
to the app on `:3000`, `/docs*` served from `/var/www/docs`, and `/` served
from `/var/www/public` (longest path prefix wins).

What provisioning does on the box (idempotent, re-runnable):

1. `bun add -g @stacksjs/rpx` (at first boot via cloud-init);
2. writes the generated launcher to `/etc/rpx/gateway.ts`;
3. installs + enables a `rpx-gateway.service` systemd unit that runs the
   gateway on `:80`/`:443`.

On every subsequent `buddy deploy`, after shipping the sites, ts-cloud
regenerates the route config and has the running gateway take it, so new
server-app/server-static sites appear automatically. The gateway swaps its
routes without closing its listeners, so other sites on the box are not
interrupted. It restarts only for what a running process cannot change: a new
or renewed certificate, a different gateway runtime or service setting, or an
installed rpx that predates live reloads. If the gateway refuses the new routes,
the deploy fails, the previous routes are put back, and every site keeps
serving. Leaving `proxy` unset
keeps the prior behavior (no gateway installed; you run your own).

### Ports on a shared box

Each project's deploy writes only its own route fragment,
`/etc/rpx/sites.d/<slug>.json`, and the gateway merges them at startup. That is
what lets several independent projects share one box: routes are keyed by host, so
they compose.

Ports do not compose. Every `server-app` route resolves to `from:
'localhost:<port>'` on one shared loopback namespace, and apps generated from the
same template declare the same ports. `validateDeploymentConfig` only ever sees
one project's `sites`, so a second project attaching to an occupied box passes
validation.

What happens next is worse than a failure. ts-cloud's units do not set exclusive
binding, so both listeners bind and the kernel load-balances between them: nothing
errors, both services look healthy, and each domain answers with the other
project's site for roughly half its requests. `buddy deploy` catches this late via
`assertPortsAreFree`, which compares wanted ports against the box's live listeners
and stops the deploy, but its only remedy is to tell you to pick free ports by
hand.

The fragments already answer this, since every one of them records its upstream
port. `site-ports.ts` reads them:

```typescript
import { allocateSitePorts, buildHostSitePortsScript, occupiedHostPorts, parseHostSiteFragments } from './deploy/site-ports'
import { validateDeploymentConfig } from './deploy/site-target'

// `stdout` is the output of buildHostSitePortsScript() run on the box.
const occupiedPorts = occupiedHostPorts(parseHostSiteFragments(stdout), { ignoreSlug: config.project.slug })

// Reports a collision at plan time, naming the project that holds the port.
const { errors } = validateDeploymentConfig(config, { occupiedPorts })

// Or allocate around it, so no app has to hand-pick a globally unique port.
const { allocations } = allocateSitePorts(config, occupiedPorts)
```

Two details matter:

- **`ignoreSlug` is required.** This project's own fragment is already on the box
  from its last deploy, so counting it makes every redeploy conflict with itself.
- **A declared port is kept whenever it is free.** A box with no co-tenants
  allocates nothing and ports stay stable across deploys; only a site that
  actually collides moves, and it moves to the next free port rather than
  somewhere arbitrary.

Omitting `occupiedPorts` validates exactly as before, so this is additive for any
single-project box.

## Keeping deployed tools up to date

`compute.autoUpdates` covers the operating system. `compute.appUpdates` covers
the tools *you* deploy — anything that ships as a GitHub release and can replace
itself:

```typescript
infrastructure: {
  compute: {
    appUpdates: [
      { service: 'mail', binary: '/opt/mail/mail-server' },
    ],
  },
}
```

That is the whole configuration. ts-cloud renders `mail-upgrade.service`,
`mail-upgrade.timer` and a pause switch at `/etc/ts-cloud/mail-upgrade.env`, and
enables the timer during provisioning. Projects used to hand-write those units
into `userData`; they no longer should.

| Field | Default | Notes |
| --- | --- | --- |
| `service` | — | The systemd unit the tool runs as. Names the generated units and is passed to the tool so it restarts the right one. |
| `binary` | — | Absolute path of the installed binary to replace. |
| `command` | `upgrade` | Subcommand that performs the self-update. |
| `channel` | `stable` | `canary` follows prereleases instead. |
| `schedule` | `daily` | Any systemd `OnCalendar` expression. |
| `randomizedDelay` | `4h` | Spread, so a fleet does not stampede the release API at once. |
| `args` | — | Extra flags, e.g. `['--repo owner/fork']`. |
| `enabled` | `true` | `false` renders nothing for this target. |

The invocation is `<binary> <command> --path <binary> --service <service>`, so
the tool knows both what to replace and what to restart.

### ts-cloud schedules; the tool decides

This is a scheduler, not an installer. Three properties belong to the tool's own
`upgrade` command, and a tool without them should not be listed here:

- **No-op when already current.** Otherwise a daily tick restarts a live service
  every day for nothing.
- **Never downgrade.** A yanked release, or a release list that briefly omits the
  newest tag, must not walk a server backwards.
- **Roll back a binary that will not start.** Verify the unit is still up a few
  seconds after the restart — `systemctl restart` returns once a unit is
  *started*, not once it has survived — and restore the backup if it is not.

### Pausing updates on one box

`ENABLED=false` in `/etc/ts-cloud/<service>-upgrade.env` stops the checks without
disabling the unit, and survives reprovisioning: the env file is only written
when absent, so a redeploy will not silently switch updates back on for a box
someone deliberately pinned.

## Restarts after library updates

Ubuntu's images install security updates by themselves, and its `needrestart`
then restarts every service that uses an updated library, all in the same
second. On a box with many apps, a libc update takes all of them down together,
the database and the search engine included.

Every deploy to a box that has `needrestart` replaces that. Updates still go in,
but `needrestart` only lists the services, and
`ts-cloud-staggered-restart.timer` restarts them one at a time at 07:30 (the
box's time zone), each once the one before it is up and the load has settled.
This does not depend on `compute.autoUpdates`. A project attached to another
project's box installs it only where there is none, and never over a
`$nrconf{restart}` someone set by hand.

A service on the list is still restarted, once a day at most. One that takes
minutes to load its data, such as a large Typesense, is away for that long, so
the app needs an answer without it. To keep a service from being restarted, add
an override to `/etc/needrestart/conf.d/`; it then runs with the old library,
security fixes included, until someone restarts it:

```perl
$nrconf{override_rc}{qr(^ts-cloud-typesense)} = 0;
```

See what the next run would do with
`/usr/local/sbin/ts-cloud-staggered-restart --dry-run`.

## Host disk cleanup

Box hosts (the Hetzner and ssh providers, and EC2 boxes deployed over SSM)
accumulate deploy leftovers: abandoned upload staging, the content-addressed
release artifact cache in `/var/ts-cloud/artifacts`, Bun's download cache,
journald, unused container images and the apt cache. ts-cloud prunes all of them
with one script, `/usr/local/bin/ts-cloud-host-cleanup.sh`, which runs:

- at the end of every deploy,
- after a **failed** deploy, as a separate best-effort run (a deploy that died
  partway is the one most likely to have left something behind), and
- on the `ts-cloud-host-cleanup.timer` systemd timer, so a box that stops
  deploying still cleans.

Deploys install and update the script and timer idempotently: an unchanged
config rewrites nothing and skips `daemon-reload`. A box picks the timer up on
its next deploy. Current and rollback releases are never touched; `keepReleases`
owns those.

Nothing is required. To tune it:

```typescript
infrastructure: {
  compute: {
    hostCleanup: {
      schedule: 'daily',
      retention: { artifactMaxAgeDays: 1, bunCacheMaxAgeDays: 3 },
      pressure: { lowWaterPercent: 50, highWaterPercent: 80 },
      paths: [
        { path: '/root/rpx-backups', pattern: 'rpx-rollback-*', maxAgeDays: 14, type: 'directory' },
      ],
    },
  },
}
```

### Retention windows

| Field | Default | What it prunes |
| --- | --- | --- |
| `stagingMaxAgeMinutes` | `60` | `/var/ts-cloud/staging` uploads and `/tmp/*-release.tar.gz`. Minimum 15, since it is also the bound that protects a concurrent deploy's upload. |
| `artifactMaxAgeDays` | `2` | Completed `*.tar.gz` in the artifact cache. The cache pays off within one deploy (one upload, every other site copies it), so a short window keeps nearly all of its value. |
| `artifactUploadMaxAgeMinutes` | `60` | `.tmp` uploads to the cache stranded by a dropped transfer. Minimum 15, so an upload in flight is never deleted. |
| `bunCacheMaxAgeDays` | `7` | `/root/.bun/install/cache`. |
| `journalMaxAgeDays` | `14` | `journalctl --vacuum-time`. |
| `journalMaxSizeMb` | `512` | `journalctl --vacuum-size`. |
| `containerImageMaxAgeHours` | `168` | Unused docker/podman images. |

### Disk pressure

The script reads root-filesystem usage before it starts and picks a tier:

| Usage | Tier | Behaviour |
| --- | --- | --- |
| below `lowWaterPercent` (`50`) | `light` | Only the cheap rules: staging, the artifact cache, registered paths, journald. The Bun cache walk, image prunes and `apt-get clean` are skipped. |
| in between, or unreadable | `normal` | Every rule, normal windows. |
| at or above `highWaterPercent` (`85`) | `pressure` | Every rule with the `escalated` windows, plus a warning. |

`escalated` defaults to `{ artifactMaxAgeDays: 0, bunCacheMaxAgeDays: 1,
journalMaxAgeDays: 3, journalMaxSizeMb: 256, containerImageMaxAgeHours: 24 }`.
Each escalated window is the smaller of it and the normal one, so escalation
never loosens anything, and the two in-flight bounds are not shortened.
`pressure: false` runs every rule on every pass, as ts-cloud did before the
tiers existed.

Every run ends with one machine-readable line, which deploys print and the
timer sends to the journal (`journalctl -u ts-cloud-host-cleanup`):

```text
[ts-cloud] host-cleanup {"event":"host-cleanup","tier":"pressure","diskBeforePercent":91,"diskAfterPercent":78,"lowWaterPercent":50,"highWaterPercent":85}
```

If usage is still at or above the high-water mark after cleaning, something
outside these rules is filling the disk. The script prints a warning and, when
the on-box notifier is configured (`notifications`), sends one alert per
transition and one on recovery.

### Other paths

`paths` lets other tooling's timestamped output be pruned by the same run.
Only direct children of `path` whose name matches `pattern` are candidates, on
the same filesystem, older than `maxAgeDays`. `type: 'directory'` removes
matching directories with their contents. A `path` must be absolute, cannot be
`/` or under `/var/www`, and `pattern` cannot be a bare wildcard.

### Turning it off

`timer: false` removes the timer (if an earlier deploy installed it) and keeps
the deploy-time run. `hostCleanup: false` turns the whole mechanism off and
removes the script and timer from the box on the next deploy.

## Preset Configuration

### Static Site Preset

```typescript
import { createStaticSitePreset } from 'ts-cloud/presets'

export default createStaticSitePreset({
  name: 'My Website',
  slug: 'my-website',
  domain: 'example.com',

  // Optional overrides
  cdn: {
    priceClass: 'PriceClass_100', // US & Europe only
  },
})
```

### Full-Stack Preset

```typescript
import { createFullStackAppPreset } from 'ts-cloud/presets'

export default createFullStackAppPreset({
  name: 'My App',
  slug: 'my-app',
  domain: 'app.example.com',
  apiSubdomain: 'api.example.com',

  // Compute configuration
  compute: {
    cpu: 512,
    memory: 1024,
    desiredCount: 2,
  },

  // Database configuration
  database: {
    engine: 'postgres',
    instanceClass: 'db.t3.medium',
    allocatedStorage: 20,
    multiAz: true,
  },

  // Cache configuration
  cache: {
    engine: 'redis',
    nodeType: 'cache.t3.micro',
    numNodes: 1,
  },
})
```

### API Backend Preset

```typescript
import { createApiBackendPreset } from 'ts-cloud/presets'

export default createApiBackendPreset({
  name: 'My API',
  slug: 'my-api',
  domain: 'api.example.com',

  // Lambda configuration
  lambda: {
    runtime: 'nodejs20.x',
    memorySize: 256,
    timeout: 30,
  },

  // DynamoDB configuration
  dynamodb: {
    billingMode: 'PAY_PER_REQUEST',
    tables: [
      { name: 'users', partitionKey: 'id' },
      { name: 'orders', partitionKey: 'userId', sortKey: 'createdAt' },
    ],
  },
})
```

## Environment Variables

ts-cloud reads credentials from environment variables:

| Variable | Description |
|----------|-------------|
| `AWS_ACCESS_KEY_ID` | AWS access key |
| `AWS_SECRET_ACCESS_KEY` | AWS secret key |
| `AWS_DEFAULT_REGION` | Default region |
| `AWS_PROFILE` | Named profile from `~/.aws/credentials` |
| `AWS_SESSION_TOKEN` | Session token for temporary credentials |
| `TS_CLOUD_STATE_DIR` | Overrides `stateDir` ([above](#state-directory)) |

## TypeScript Configuration

For best type checking, add ts-cloud to your `tsconfig.json`:

```json
{
  "compilerOptions": {
    "types": ["@stacksjs/ts-cloud"]
  }
}
```

## Next Steps

- [Getting Started](/guide/getting-started) - Create your first stack
- [Providers](/guide/providers) - AWS resource builders
- [Deployment](/guide/deployment) - Deploy your infrastructure
