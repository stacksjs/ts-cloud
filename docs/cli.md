# CLI reference

ts-cloud ships one binary — `cloud`. Every command accepts `--help` for its full
option set (`cloud <command> --help`), and most accept `--env <environment>`.
This page groups the surface by area; the deep dives live in the feature pages.

## Project

| Command | Description |
|---|---|
| `cloud init [--name <n>]` | Scaffold a `cloud.config.ts` (interactive). |
| `cloud init:serverless` / `init:server` / `init:hybrid` | Scaffold a serverless, server, or hybrid project. |
| `cloud config` | Show the resolved configuration. |
| `cloud config:validate` | Validate `cloud.config.ts`. |
| `cloud config:env` / `config:secrets` | Inspect resolved env vars / secret bindings. |
| `cloud generate` / `generate:preview` | Generate CloudFormation templates. |
| `cloud diff` | Diff config against deployed infrastructure. |
| `cloud doctor` | Check the local toolchain + AWS access. |

## Deploy

| Command | Description |
|---|---|
| `cloud deploy --env <env>` | Deploy the environment (server or serverless, auto-detected) + secret scan. |
| `cloud deploy --env <env> --site <name>` | Deploy a single configured site. |
| `cloud deploy:serverless --env <env> [--redeploy]` | Deploy the Lambda app (http/queue/cli). |
| `cloud deploy:server --env <env>` | Provision + deploy the EC2/Forge-style box. |
| `cloud deploy:static --source <dir> --bucket <b>` | Deploy a static site to S3 + CloudFront. |
| `cloud deploy:container` | Build + deploy a container to ECS. |
| `cloud deploy:rollback --env <env>` | Roll back the last deploy. |
| `cloud deploy:history` / `deploy:status` | Deployment history / current status. |
| `cloud gateway:upgrade [version] [--shared]` | Upgrade the rpx gateway and its route loader; undone if any site answers worse. |
| `cloud deploy:security-scan [--source <dir>] [--fail-on <sev>]` | Secret scan only. |
| `cloud diff` · `cloud destroy` · `cloud stack:delete <name>` | Preview · tear down a single server · delete a CFN stack. |

## Serverless operations (Vapor-style)

| Command | Description |
|---|---|
| `cloud serverless:info --env <env>` | Operational summary (URL, versions, PC, queues, scheduler). |
| `cloud serverless:rollback --env <env>` | Flip back to the previous build. |
| `cloud command "<cmd>" --env <env>` | Run a command on the CLI function (recorded). |
| `cloud command:history` / `command:again [id]` | List / re-run past commands. |
| `cloud down --env <env> [--secret <s>]` / `up --env <env>` | Maintenance mode on/off. |
| `cloud logs --env <env> [--function http\|queue\|cli\|all] [--tail]` | Tail CloudWatch logs. |
| `cloud metrics --env <env> [--since 1h]` / `metrics:dashboard` | Function metrics / console URL. |
| `cloud alarms` / `alarms:create` | List / create CloudWatch alarms. |
| `cloud env:pull` / `env:push` / `env:list` / `env:compare` | Function env file pull/push; list/diff environments. |
| `cloud secrets:set/get/list/delete` | Per-env secrets (Secrets Manager). |
| `cloud serverless:db-shell "<sql>"` / `db-scale <min> <max>` / `db-restore` | Aurora SQL / rescale / point-in-time restore. |
| `cloud serverless:build-php-layer` / `build-node-layer` / `build-bun-layer` | Build runtime layers. |
| `cloud function:list` / `function:invoke` / `function:logs` | Raw Lambda inspection. |
| `cloud dashboard:build [--env]` | Build the management dashboard with live data. |

See [Serverless](/features/serverless) for the full `app` config.

## Application onboarding

| Command | Description |
|---|---|
| `cloud app:detect [root]` | Detect frameworks and build strategies without executing project code. |
| `cloud app:plan <draft> [--secrets <names>]` | Validate and normalize a secret-free application draft. |
| `cloud app:draft:save <draft>` / `app:drafts` | Save, resume, and list versioned wizard drafts. |
| `cloud app:import <site> [--connection <id>]` | Convert an existing configured site into an application draft. |
| `cloud app:export <draft>` | Export a deterministic `ts-cloud.dev/v1` manifest. |
| `cloud app:deploy <draft> --confirm <environment>` | Confirm the exact target and queue the application operation. |
| `cloud app:artifact:add <file>` | Inspect and store a bounded ZIP or TAR source artifact. |
| `cloud app:registry:add/test/rotate/disconnect` | Manage encrypted, write-only private-registry credentials. |

See [Application onboarding](/features/application-onboarding) for draft JSON, build strategy, registry, and API examples.

## Compose applications and templates

| Command | Description |
|---|---|
| `cloud compose:preview <file>` / `compose:import <file>` | Diagnose without mutation, then persist a normalized multi-service manifest. |
| `cloud compose:list` / `compose:export <id>` / `compose:diff <id> <file>` | Inspect applications, round-trip an editable file, or review field changes. |
| `cloud compose:deploy\|redeploy\|start\|stop <id>` | Queue a durable stack lifecycle operation. |
| `cloud compose:scale <id> <service> <replicas>` | Scale one service within provider and policy limits. |
| `cloud compose:logs <id> <service>` / `compose:shell <id> <service> [command...]` | Read service logs or run an authorized command. |
| `cloud compose:delete <id> [--remove-volumes] --confirm <text>` | Preserve named volumes by default; require a stronger confirmation to delete data. |
| `cloud compose:templates` / `compose:template <id>` / `compose:catalog <file>` | Use pinned built-ins or validate a checksum-pinned local/custom catalog. |

See [Compose applications and templates](/features/compose-applications) for supported fields, diagnostics, topology UX, catalogs, and safety boundaries.

## Unified releases

| Command | Description |
|---|---|
| `cloud release:artifact <uri> --digest <sha256> --kind <kind>` | Register a verified content-addressed artifact identity. |
| `cloud release:create <resource> <artifact> ...` | Bind an existing artifact to an immutable target/config/strategy release. |
| `cloud release:list` / `release:show <id>` / `release:compare <left> <right>` | Inspect provenance, approvals, traffic/health history, and exact changes. |
| `cloud release:capabilities <kind> [--health] [--replicas <n>]` | Explain strategy availability, capacity, cost, and rollback behavior. |
| `cloud release:promote <id> <resource> --env <env>` | Reuse the tested artifact in another environment without rebuilding. |
| `cloud release:approve <id> --actor <actor-id>` | Approve or reject a gated target with an auditable actor/comment. |
| `cloud release:activate <id>` / `release:health <id>` | Queue provider activation or report an external health result. |
| `cloud release:rollback <id> [--to <prior-id>]` | Restore an exact preserved release through the durable worker. |
| `cloud release:pin <id> [--remove]` | Protect or unprotect a release from retention cleanup. |

See [Releases, promotion, and rollback](/features/releases) for immutable identity, strategy support, provider driver contracts, health gates, and safety boundaries.

## Existing static site API

| Command | Purpose |
|---|---|
| `cloud cdn:api:deploy <distribution> <alias>` | Plan a private Lambda URL origin and an isolated `/api/*` behavior. |
| `cloud cdn:api:deploy … --apply --confirm '<distribution>:/api/*'` | Provision the API and submit the guarded CloudFront patch. |
| `cloud cdn:api:verify <alias> --frontend-sha256 <digest>` | Prove frontend integrity and collect API health, latency, and cold-start evidence. |
| `cloud cdn:api:cost <monthly-requests>` | Compare the low-volume Lambda estimate with one always-on Fargate task and ALB. |
| `cloud cdn:origin:remove <distribution> <origin-host> …` | Roll back one exact path behavior without touching the static default. |

See [Add a private API to an existing static site](/features/static-site-api-origin) for the architecture, permissions, confirmation boundary, payload constraint, verification procedure, and rollback order.

## Existing static site with a full-stack backend

| Command | Purpose |
|---|---|
| `cloud container:artifact <repository>` | Build and publish a context-hashed, scan-on-push ECR image and return its immutable digest URI. |
| `cloud deploy:fullstack <distribution> <alias> …` | Read-only account, stack, artifact, managed-service, DNS, cost-driver, and routing plan. |
| `cloud deploy:fullstack … --apply --confirm '<distribution>:/api/*:<stack>'` | Provision ECS/ALB/RDS/Redis/SQS and route the isolated path only after origin health passes. |
| `cloud deploy:fullstack:cost` | Estimate each always-on backend component with explicit exclusions. |

See [Full-stack container backend for an existing static site](/features/existing-static-fullstack) for the application contract, immutable artifact flow, network and secret boundaries, external DNS, deployment rollback, data retention, and cost baseline.

## Durable operations

| Command | Description |
|---|---|
| `cloud ops:list [--state <state>] [--all-projects]` | List authorized durable jobs, attempts, checkpoints, blocking reasons, and timing. |
| `cloud ops:show <id> [--after <cursor>]` | Inspect one job and ordered sanitized logs after a sequence cursor. |
| `cloud ops:cancel <id> [--yes]` | Cancel queued work or request cooperative cancellation of running work. |
| `cloud ops:retry <id> --class <error> [--delay <ms>]` | Retry a terminal job only within its allow-list and attempt limit. |
| `cloud ops:concurrency` | Show persisted project, environment, provider, and build limits. |
| `cloud ops:concurrency:set ... --confirm "update queue limits"` | Audit and update concurrency limits. |
| `cloud ops:history:clear [--before <date>] [--yes]` | Clear only terminal history whose retention deadline has elapsed. |

See [Durable deployment queue](/features/deployment-queue) for worker recovery, locking, cancellation, SSE cursor resume, and retention behavior.

## Preview environments

| Command | Description |
|---|---|
| `cloud env:preview <branch> --sha <commit> [--pr <n>]` | Create or update an isolated preview at an exact immutable commit. |
| `cloud env:preview <branch> --get-url\|--extend <hours>\|--rebuild` | Inspect or operate on the persistent preview identity. |
| `cloud env:preview <branch> --destroy` | Confirm and queue teardown of only tagged preview resources. |
| `cloud env:previews [--site <name>]` | List status, source, URL, expiry, and cost. |
| `cloud env:cleanup --dry-run [--max-age <hours>] [--keep <n>]` | Preview TTL/retention cleanup candidates. Omit `--dry-run` to queue teardown. |

See [Preview environments](/features/preview-environments) for policy, source lifecycle, fork safety, API, and cleanup behavior.

## Server management (Forge-style)

| Command | Description |
|---|---|
| `cloud server:list` / `server:create <name>` / `server:destroy <name>` | Manage servers. |
| `cloud server:ssh <name>` / `server:logs <name>` / `server:monitoring <name>` | Connect / logs / metrics. |
| `cloud server:deploy <name>` / `server:reboot` / `server:resize <name> <type>` | Deploy / reboot / resize. |
| `cloud server:rename <name> <new-name> [--apply]` | Rename a server in place. Prints the plan; `--apply` performs it. |
| `cloud site:move <name> --to <server> [--apply]` | Move a deployed site to another server, DNS cutover included. |
| `cloud server:recipe <name> <recipe>` | Run a reusable script across servers. |
| `cloud server:worker:add/list/restart/remove` | Queue workers (Supervisor). |
| `cloud server:cron:add/list/remove` | Scheduled jobs / cron. |
| `cloud server:firewall:add/list/remove` | UFW rules. |
| `cloud server:ssl:install <domain>` / `server:ssl:renew` | Certificates. |
| `cloud server:snapshot <name>` / `server:snapshot:restore` | Snapshots / restore. |
| `cloud server:update <name>` / `server:secure <name>` | OS updates / hardening. |

See [Laravel / Forge-style](/features/laravel) for the `infrastructure.compute` + `sites` config.

### Moving a site to another server

Consolidation's second operation: three boxes with one app each becoming one box
with three sites.

```bash
cloud site:move bughq --to statushq-box            # plan only
cloud site:move bughq --to statushq-box --apply    # perform it
```

It moves the site's on-box footprint wholesale — the whole
`/var/www/<slug>-<site>` tree (every release, `shared/`, the `current` symlink)
plus the systemd units that run it. Those units are not regenerated, they are
moved: rebuilding from the repo on the target would not be a move but a fresh
deploy that happens to be preceded by a data copy, picking up whatever the repo
says today rather than what is actually running.

The order is chosen so that **every prefix of the plan is a working system**,
on the old box or the new one:

| Step | Why there |
|---|---|
| Stop background work on the source | A queue worker writing mid-`tar` produces a torn snapshot. The web service keeps serving — the source is still live. |
| Archive, carry, unpack, start | The target comes up but nothing routes to it yet. |
| Health gate on the target's loopback | The public name still points at the source, so asking it would wave a broken target through. |
| Route the site on the target | Same gateway builder the deploy uses, so a moved site is routed byte-identically to a deployed one. |
| Cut DNS over | Only after the target has proved itself. A provider warning stops the run here rather than continuing to the drain. |
| Drain the source | Units stopped and disabled, gateway fragment removed. **Files left in place.** |

Nothing in the operation deletes anything, so a bad cutover is undone by starting
the source's units again and pointing DNS back. That reversibility lasts until
the source *server* is destroyed, which is a separate and deliberately separate
command. Background units are enabled but not started on the target until the
source is drained, so the two boxes can never both run a scheduler against one
dataset.

#### The database

A **SQLite** database rides along in the tree: it lives under `shared/`, which is
the whole point of `sharedPaths`. An **external** database (RDS, a managed host)
needs nothing either — the target reaches the same endpoint the source did.

An **on-box Postgres or MySQL** database is different. It lives in the engine's
own data directory, which belongs to the box rather than to the site, so the move
carries it explicitly: dump on the source while background work is stopped, carry
the file, then create the role and database on the target and load it — using the
same dump, setup, and restore scripts `cloud db:backup`/`db:restore` and
provisioning use, so a moved database is built exactly like a provisioned one.

The dump is loaded **before** the app starts on the target, so its first request
finds its data.

Two rules keep this safe:

- If the project has an on-box database and the move has no way to carry it, the
  move **refuses to run**. Moving the tree alone would pass every check in the
  plan — the app starts, answers its health gate, takes the DNS cutover — and
  then serve production an empty database.
- If the target already has a database of that name **with tables in it**, the
  move refuses. Loading a dump over someone else's data is the one genuinely
  destructive thing this operation could do, so it is a precondition the operator
  resolves rather than a step behind a confirmation flag.

Like the tree snapshot, the dump is re-taken on a resume rather than skipped: one
from an earlier attempt predates whatever the source has committed since, and
shipping stale rows is worse than dumping twice.

#### TLS

Certificates live in the gateway's cert directory (`/etc/rpx/certs` by default),
which belongs to the box rather than to the site — the same shape as an on-box
database, and the same failure if left behind. The move carries the certificate
and private key for the site's domain and every alias, **before** it routes the
site and well before DNS: a hostname that resolves to a box holding no
certificate for it is refused by every browser, which is a worse outcome than the
site simply still being on the old box. Private keys are restored `0600`.

Whether the target already has them is decided by checksum, not by whether a file
exists — an older certificate for the same hostname, expired or issued while the
domain pointed somewhere else, is not the one being moved. A hostname the source
has no certificate for is skipped rather than blocking: a site behind on-demand
TLS may legitimately have none yet, and the target re-issues on first request.

Renewal is not carried. The per-project renewal timer is written by the normal
provisioning path, so the next `cloud deploy` against the target establishes it;
until then the carried certificates stand on their own remaining validity.

The archive travels through the machine running the command rather than directly
between the boxes: a direct hop would need the target to hold a credential for
the source, which is the same credential-radius problem consolidation already
has. Both boxes must be enrolled with pinned host keys (`cloud server:validate`).

Resuming works the same way as `server:rename` — re-run the identical command and
the finished steps skip themselves. Two steps deliberately never skip: the
snapshot (an archive from an earlier attempt predates whatever the source has
served since) and the health gate (a gate that remembers a previous pass is not a
gate).

### Renaming a server

A name is spelled in four places, and a rename is only done when all four agree:
the provider record, the local driver state pin
(`storage/cloud/state/<stack>.json`), the box's own hostname, and the fleet
inventory record. The state pin is the one that is not cosmetic — a deploy
REFUSES a pinned server whose live name no longer matches the recorded one, a
guard against a stale pin sending a database operation to another project's box
— so renaming at the provider alone quietly invalidates it.

```bash
cloud server:rename bughq hq-production-server            # plan only
cloud server:rename bughq hq-production-server --apply    # perform it
```

Without `--apply` it prints the plan and changes nothing:

```
server:rename bughq
  →   Rename the server at the provider
        bughq → hq-production-server
  →   Update the recorded name in the local driver state
        bughq → hq-production-server
  ok  Set the hostname on the box [already done]
  →   Rename the fleet inventory record
        bughq → hq-production-server
  3 step(s) would run
  Re-run with --apply to perform it.
```

Every step asks reality whether it is already done, so a rename that dies
halfway is resumed by running the same command again — the finished steps skip
themselves rather than being attempted twice — and a completed rename re-runs as
`Nothing to do`. A step whose capability is missing is dropped and reported
under `not covered`: a hand-enrolled server has no provider record, a project
deploying purely from labels has no state pin, and a box whose host key is not
pinned cannot be reached to set a hostname (`cloud server:validate` first).

Renaming is reversible by renaming back, so it needs no typed confirmation. It
is also non-interactive by construction — the plan is data and the authorization
is a flag — so it runs unattended from CI, and `--json` emits both the plan and
the outcome. Each step appends to the operation log as it starts and finishes.

## Databases

`cloud db:create` · `db:list` · `db:connect` · `db:tunnel` · `db:users:add` · `db:users:list` ·
`db:backup` · `db:restore` · `db:snapshot[:list|:restore]` · `db:seed` · `db:slow-queries` ·
`db:migrations:run` · `db:migrations:rollback` · `db:migrations:status`.

## Queues, scheduler & events

`cloud queue:create/list/send/receive/purge/stats/delete` · `scheduler:create/list/enable/disable/describe/groups/delete` ·
`events:create/list/enable/disable/target/buses/describe/delete`.

## Domains, DNS & SSL

`cloud domain:add/list/verify/ssl` · `dns:add/delete/records` · `ssl:list/renew`.

## Networking, storage, CDN & cache

`cloud network:create-vpc/create-subnet/create-sg/sg-rule/list/...` · `storage:create/list/ls/sync/policy/delete` ·
`cdn:create/invalidate/status/disable/list/delete` · `cache:create/list/stats/flush/reboot/delete` ·
`assets:deploy/invalidate`.

## Backups

`cloud backup:create-vault/create/schedule/list/start/jobs/recovery-points/restore/restore-jobs/add-selection/vaults`.

## Email, IAM & audit

`cloud email:verify/identities/send/templates/template:create/stats/delete` ·
`iam:whoami/users/user/roles/role/groups/policies/policy/simulate` ·
`audit:start/stop/trail/trails/events/event/create/delete`.

## Spend & budgets

`cloud usage` · `budget:list/create/update/delete` · `spend:check/status/release/anomalies/work` ·
`anomaly:config/silence` · `protect:status/attack-mode/pause/allow/block/apply`.

See [Spend management](/features/spend-management) for meters, the enforcement
ladder, the spend gate, anomaly detection, and the usage API.

## Cost, status & tunnel

`cloud cost` · `cost:analyze` · `cost:breakdown` · `cost:egress` · `optimize` · `resources` · `resources:unused` ·
`status` · `status:alarms` · `status:costs` ·
`tunnel` · `tunnel:server/deploy/status/info/logs/test/destroy`.

> This is the surface map, not every flag. Run `cloud <command> --help` for the
> authoritative options of any command.
