[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.14...v0.17.15)

## ✨ Features

- **deploy**: keep two releases by default instead of four ([7f3968e](https://github.com/stacksjs/ts-cloud/commit/7f3968e)) _(by Chris)_
- **jobs**: upload a job's log while it runs, not only when it ends ([67cfb63](https://github.com/stacksjs/ts-cloud/commit/67cfb63)) _(by Chris)_

## 🐛 Bug Fixes

- **deploy**: never prune the release a rollback goes to ([1be625b](https://github.com/stacksjs/ts-cloud/commit/1be625b)) _(by Chris)_
- **deploy**: retire stale failed templated systemd instances on prune ([50cc3c2](https://github.com/stacksjs/ts-cloud/commit/50cc3c2)) _(by Chris)_ ([#278](https://github.com/stacksjs/ts-cloud/issues/278), [stacksjs/stacks#3702](https://github.com/stacksjs/stacks/issues/3702))
- **cdn**: never hold an error answer at the edge ([4ed729c](https://github.com/stacksjs/ts-cloud/commit/4ed729c)) _(by Chris)_

## ✅ Tests

- **jobs**: expect the log with the first heartbeat ([c255431](https://github.com/stacksjs/ts-cloud/commit/c255431)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.13...v0.17.14)

## ✨ Features

- **containers**: let a config name the image a container runs ([26f0e2e](https://github.com/stacksjs/ts-cloud/commit/26f0e2e)) _(by Chris <chris@stacksjs.com>)_

## 🐛 Bug Fixes

- **deploy**: record app and static site deploys in the deploy history ([83162c6](https://github.com/stacksjs/ts-cloud/commit/83162c6)) _(by Chris <chris@stacksjs.com>)_
- **deploy**: stop the memory report failing a deploy ([b1eaf9b](https://github.com/stacksjs/ts-cloud/commit/b1eaf9b)) _(by Chris <chris@stacksjs.com>)_
- **s3**: report the objects a batch delete left behind ([8ed9298](https://github.com/stacksjs/ts-cloud/commit/8ed9298)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.12...v0.17.13)

## ✨ Features

- **rpx**: bring the gateway's route loader up to date with gateway:upgrade ([4aa06ff](https://github.com/stacksjs/ts-cloud/commit/4aa06ff)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.17.13 ([fb53623](https://github.com/stacksjs/ts-cloud/commit/fb53623)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.11...v0.17.12)

## ✨ Features

- **cdn**: pass on the visitor's address behind Cloudflare without a setting ([8444d36](https://github.com/stacksjs/ts-cloud/commit/8444d36)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.17.12 ([9da0518](https://github.com/stacksjs/ts-cloud/commit/9da0518)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.10...v0.17.11)

## 🐛 Bug Fixes

- **deploy**: redeploy the live commit beside the running copy ([074064f](https://github.com/stacksjs/ts-cloud/commit/074064f)) _(by Chris <chris@stacksjs.com>)_
- **maintenance**: install the staggered restart on every box with needrestart ([29cc0e0](https://github.com/stacksjs/ts-cloud/commit/29cc0e0)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.9...v0.17.10)

## ✨ Features

- **cdn**: tell upstreams the visitor's address behind a CDN ([968a483](https://github.com/stacksjs/ts-cloud/commit/968a483)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.17.10 ([70e5426](https://github.com/stacksjs/ts-cloud/commit/70e5426)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.8...v0.17.9)

## 🐛 Bug Fixes

- **rpx**: change routes on the shared gateway without restarting it ([9c61b44](https://github.com/stacksjs/ts-cloud/commit/9c61b44)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.17.9 ([e3e0571](https://github.com/stacksjs/ts-cloud/commit/e3e0571)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.7...v0.17.8)

## 🐛 Bug Fixes

- **queue**: hand a Stacks worker its memory limit ([7bae703](https://github.com/stacksjs/ts-cloud/commit/7bae703)) _(by Chris <chris@stacksjs.com>)_
- **host-cleanup**: clean a shared box that no owner deploys to ([bde9b60](https://github.com/stacksjs/ts-cloud/commit/bde9b60)) _(by Chris <chris@stacksjs.com>)_
- **rpx**: keep the shared gateway's restarts short, and to one per certificate ([8fdd450](https://github.com/stacksjs/ts-cloud/commit/8fdd450)) _(by Chris <chris@stacksjs.com>)_ ([#262](https://github.com/stacksjs/ts-cloud/issues/262))
- **jobs**: keep a job machine's status record whole, and its final state last ([337c060](https://github.com/stacksjs/ts-cloud/commit/337c060)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.17.8 ([7092a3f](https://github.com/stacksjs/ts-cloud/commit/7092a3f)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.6...v0.17.7)

## ✨ Features

- **core**: type dns.purgeOnDeploy, which buddy deploy already reads ([345b1f5](https://github.com/stacksjs/ts-cloud/commit/345b1f5)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.17.7 ([a19ffa5](https://github.com/stacksjs/ts-cloud/commit/a19ffa5)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.5...v0.17.6)

## 🐛 Bug Fixes

- **rpx**: renew wildcards at the declared DNS provider ([f928892](https://github.com/stacksjs/ts-cloud/commit/f928892)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.17.6 ([fd4770e](https://github.com/stacksjs/ts-cloud/commit/fd4770e)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.4...v0.17.5)

## ✨ Features

- **cloudflare**: let a project's own servers through with dns.zone.allowedServers ([0c46611](https://github.com/stacksjs/ts-cloud/commit/0c46611)) _(by Chris)_
- **compute**: link one environment's box to another's over WireGuard ([1cb24e9](https://github.com/stacksjs/ts-cloud/commit/1cb24e9)) _(by Chris)_ ([#275](https://github.com/stacksjs/ts-cloud/issues/275))
- **deploy**: let an environment change a site's processes (#276) ([1b0ea61](https://github.com/stacksjs/ts-cloud/commit/1b0ea61)) _(by Chris)_ ([#276](https://github.com/stacksjs/ts-cloud/issues/276), [#276](https://github.com/stacksjs/ts-cloud/issues/276), [#275](https://github.com/stacksjs/ts-cloud/issues/275))

## 🐛 Bug Fixes

- **dns**: remove the old server's AAAA when a site moves to one without IPv6 ([d3ed505](https://github.com/stacksjs/ts-cloud/commit/d3ed505)) _(by Chris)_
- **compute**: require Redis to answer PING through the private link ([cb875e6](https://github.com/stacksjs/ts-cloud/commit/cb875e6)) _(by Chris)_ ([#277](https://github.com/stacksjs/ts-cloud/issues/277), [#275](https://github.com/stacksjs/ts-cloud/issues/275))

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.3...v0.17.4)

## ✨ Features

- **server**: name the units holding the most memory in the commitment report ([c8b2120](https://github.com/stacksjs/ts-cloud/commit/c8b2120)) _(by Chris)_
- **server**: let queue workers and daemons declare their memory ceilings ([d1e1ce3](https://github.com/stacksjs/ts-cloud/commit/d1e1ce3)) _(by Chris)_
- **zig-search**: add multi-writer Raft quorum provisioning and private /v1/raft/* isolation ([330c402](https://github.com/stacksjs/ts-cloud/commit/330c402)) _(by Chris Breuer)_
- **zig-search**: provision caddy and awscli via Pantry and export Pantry PATH in timers ([72b7338](https://github.com/stacksjs/ts-cloud/commit/72b7338)) _(by Chris Breuer)_

## 🐛 Bug Fixes

- **server**: read buildSiteServicesScript's verifyStartup without a destructured default the linter misreads ([e461c7c](https://github.com/stacksjs/ts-cloud/commit/e461c7c)) _(by Chris)_

## 📝 Documentation

- background unit memory ceilings and the commitment report ([6fb2eb9](https://github.com/stacksjs/ts-cloud/commit/6fb2eb9)) _(by Chris)_

## Contributors

- _Chris_
- _Chris Breuer_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.2...v0.17.3)

## 🐛 Bug Fixes

- **pantry**: register zigSearch in PANTRY_PACKAGES as github.com/zig-utils/zig-search ([33cc252](https://github.com/stacksjs/ts-cloud/commit/33cc252)) _(by Chris Breuer)_

## Contributors

- _Chris Breuer_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.1...v0.17.2)

## ✨ Features

- **zig-search**: add kernel/NVMe tuning, multi-cloud BYOC profiles, replica sync, idle-IO snapshots, firewall and IAM generator ([e8062e0](https://github.com/stacksjs/ts-cloud/commit/e8062e0)) _(by Chris Breuer)_

## Contributors

- _Chris Breuer_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.17.0...v0.17.1)

## ✨ Features

- **managed-services**: add zigSearch systemd provisioning and dedicated cluster lifecycle plans ([7c3832a](https://github.com/stacksjs/ts-cloud/commit/7c3832a)) _(by Chris Breuer)_

## Contributors

- _Chris Breuer_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.188...v0.17.0)

## ✨ Features

- **gcp,monitoring,storage,cdn**: add native GCP clients, multi-cloud monitor, unified storage adapter, and CDN purge ([ad2f140](https://github.com/stacksjs/ts-cloud/commit/ad2f140)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.17.0 ([aad505d](https://github.com/stacksjs/ts-cloud/commit/aad505d)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.187...v0.16.188)

## ✨ Features

- **generator**: wire ALB WAFv2, access logs and deletion protection into stacks ([e214637](https://github.com/stacksjs/ts-cloud/commit/e214637)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#3622](https://github.com/stacksjs/ts-cloud/issues/3622))
- **aws**: add ALB hardening module for regional WAFv2 and ELB access logs ([f2dbdbd](https://github.com/stacksjs/ts-cloud/commit/f2dbdbd)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#3622](https://github.com/stacksjs/ts-cloud/issues/3622))

## 🔧 Chores

- release v0.16.188 ([0fe1ba1](https://github.com/stacksjs/ts-cloud/commit/0fe1ba1)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.186...v0.16.187)

## ✨ Features

- **drivers**: restrict Hetzner and AWS SSH firewall rules to configured sshCidrs ([37102f1](https://github.com/stacksjs/ts-cloud/commit/37102f1)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#3621](https://github.com/stacksjs/ts-cloud/issues/3621))
- **generator**: add private app subnets, VPC flow logs, and closed/CIDR SSH ([5612dfe](https://github.com/stacksjs/ts-cloud/commit/5612dfe)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#3621](https://github.com/stacksjs/ts-cloud/issues/3621))
- **aws**: add VPC flow logs module and CIDR-scoped SSH support ([b9e4f6c](https://github.com/stacksjs/ts-cloud/commit/b9e4f6c)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#3621](https://github.com/stacksjs/ts-cloud/issues/3621))

## 🔧 Chores

- release v0.16.187 ([bb207c3](https://github.com/stacksjs/ts-cloud/commit/bb207c3)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.185...v0.16.186)

## ✨ Features

- **generator**: wire infrastructure.security.guardDuty and awsConfig into stacks ([b9c0979](https://github.com/stacksjs/ts-cloud/commit/b9c0979)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#3620](https://github.com/stacksjs/ts-cloud/issues/3620))
- **aws**: add GuardDuty and AWS Config CloudFormation modules with alert routing ([f458006](https://github.com/stacksjs/ts-cloud/commit/f458006)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#3620](https://github.com/stacksjs/ts-cloud/issues/3620))

## 🐛 Bug Fixes

- **jobs**: make job:reap --dry-run change nothing ([10a3d1b](https://github.com/stacksjs/ts-cloud/commit/10a3d1b)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.186 ([9618df0](https://github.com/stacksjs/ts-cloud/commit/9618df0)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.184...v0.16.185)

## 🐛 Bug Fixes

- **typesense**: restart only when Typesense's own settings change ([81a8bf2](https://github.com/stacksjs/ts-cloud/commit/81a8bf2)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.185 ([2b204c0](https://github.com/stacksjs/ts-cloud/commit/2b204c0)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.183...v0.16.184)

## ✨ Features

- **typesense**: let an attached project own and reconcile its Typesense on the shared host ([f3f536f](https://github.com/stacksjs/ts-cloud/commit/f3f536f)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.184 ([e56801a](https://github.com/stacksjs/ts-cloud/commit/e56801a)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.182...v0.16.183)

## 🐛 Bug Fixes

- **provision**: link the client tools on boxes built before they were linked ([6ac3cda](https://github.com/stacksjs/ts-cloud/commit/6ac3cda)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.183 ([7efc817](https://github.com/stacksjs/ts-cloud/commit/7efc817)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.181...v0.16.182)

## 🐛 Bug Fixes

- **provision**: link managed services' client tools onto the system PATH ([38a5e02](https://github.com/stacksjs/ts-cloud/commit/38a5e02)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#95](https://github.com/stacksjs/ts-cloud/issues/95))

## 🔧 Chores

- release v0.16.182 ([f862ccd](https://github.com/stacksjs/ts-cloud/commit/f862ccd)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.180...v0.16.181)

## 🐛 Bug Fixes

- **jobs**: upload a failed job's artifacts before it reports FAILED ([e05222f](https://github.com/stacksjs/ts-cloud/commit/e05222f)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.181 ([8784ae6](https://github.com/stacksjs/ts-cloud/commit/8784ae6)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.179...v0.16.180)

## 🐛 Bug Fixes

- **database**: reach a distribution PostgreSQL as its postgres user, and fail a setup that did not run ([8b89b3e](https://github.com/stacksjs/ts-cloud/commit/8b89b3e)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.180 ([96e731d](https://github.com/stacksjs/ts-cloud/commit/96e731d)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.178...v0.16.179)

## 🐛 Bug Fixes

- **account**: keep keys a failed run made, check identities first, and make descriptions valid tags ([7e68549](https://github.com/stacksjs/ts-cloud/commit/7e68549)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.179 ([03d5753](https://github.com/stacksjs/ts-cloud/commit/03d5753)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.177...v0.16.178)

## 🐛 Bug Fixes

- **alarms**: resend the confirmation to an HTTPS endpoint that missed it ([884366f](https://github.com/stacksjs/ts-cloud/commit/884366f)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.178 ([6ab1ea6](https://github.com/stacksjs/ts-cloud/commit/6ab1ea6)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.176...v0.16.177)

## 🐛 Bug Fixes

- **account**: let the job launcher request spot instances ([8833acb](https://github.com/stacksjs/ts-cloud/commit/8833acb)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.177 ([430c011](https://github.com/stacksjs/ts-cloud/commit/430c011)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.175...v0.16.176)

## ✨ Features

- **account**: derive a deploy identity's rights from the config with accountReconcileStatements ([237a95b](https://github.com/stacksjs/ts-cloud/commit/237a95b)) _(by Chris Breuer <chris@stacksjs.com>)_
- **alarms**: alarm on the bytes a box sends with monitoring.alarms.networkOut ([5a46f12](https://github.com/stacksjs/ts-cloud/commit/5a46f12)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.176 ([be90fec](https://github.com/stacksjs/ts-cloud/commit/be90fec)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.174...v0.16.175)

## ✨ Features

- **database**: let the app role create databases with appDatabase.createDatabases ([7863712](https://github.com/stacksjs/ts-cloud/commit/7863712)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🐛 Bug Fixes

- **account**: give identities a managed policy, since IAM caps inline user policies at 2,048 characters ([7182500](https://github.com/stacksjs/ts-cloud/commit/7182500)) _(by Chris Breuer <chris@stacksjs.com>)_
- **budget**: count usage, not the bill after credits ([23efba6](https://github.com/stacksjs/ts-cloud/commit/23efba6)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.175 ([7a86d4e](https://github.com/stacksjs/ts-cloud/commit/7a86d4e)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.173...v0.16.174)

## ✨ Features

- **account**: converge buckets, identities, budgets and alarms for SSH-deployed projects ([c7a71bc](https://github.com/stacksjs/ts-cloud/commit/c7a71bc)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.174 ([23c0476](https://github.com/stacksjs/ts-cloud/commit/23c0476)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.171...v0.16.172)

## ✨ Features

- **generator**: wire infrastructure.security.cloudtrail into generated stacks ([89289b4](https://github.com/stacksjs/ts-cloud/commit/89289b4)) _(by glennmichael123)_ ([stacksjs/stacks#3619](https://github.com/stacksjs/stacks/issues/3619))
- **aws**: CloudTrail module delivering to CloudWatch Logs with 14 CIS alarms ([63f9b3c](https://github.com/stacksjs/ts-cloud/commit/63f9b3c)) _(by glennmichael123)_ ([stacksjs/stacks#3619](https://github.com/stacksjs/stacks/issues/3619))

## 🐛 Bug Fixes

- **jobs**: name a job env value that is not a string ([071cab9](https://github.com/stacksjs/ts-cloud/commit/071cab9)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.170...v0.16.171)

## ✨ Features

- **jobs**: keep every run's whole log, failed runs included ([226517e](https://github.com/stacksjs/ts-cloud/commit/226517e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **jobs**: make job:run --dry-run's last step read as a sentence ([fcdee89](https://github.com/stacksjs/ts-cloud/commit/fcdee89)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.171 ([a5e5483](https://github.com/stacksjs/ts-cloud/commit/a5e5483)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.169...v0.16.170)

## ✨ Features

- **jobs**: job:setup creates a job's artifact bucket and a writer limited to it ([95776a9](https://github.com/stacksjs/ts-cloud/commit/95776a9)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#38](https://github.com/stacksjs/ts-cloud/issues/38))
- **workers**: run a Worker on route patterns, in front of a hostname's origin ([10bd819](https://github.com/stacksjs/ts-cloud/commit/10bd819)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#62](https://github.com/stacksjs/ts-cloud/issues/62))

## 🔧 Chores

- release v0.16.170 ([c0a5b0a](https://github.com/stacksjs/ts-cloud/commit/c0a5b0a)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.168...v0.16.169)

## 🐛 Bug Fixes

- **aws**: keep a generated database's password in Secrets Manager ([5d2a91a](https://github.com/stacksjs/ts-cloud/commit/5d2a91a)) _(by glennmichael123)_ ([stacksjs/stacks#3623](https://github.com/stacksjs/stacks/issues/3623))

## 📝 Documentation

- **aws**: what a generated database is given ([a54398f](https://github.com/stacksjs/ts-cloud/commit/a54398f)) _(by glennmichael123)_ ([stacksjs/stacks#3623](https://github.com/stacksjs/stacks/issues/3623))

## 🔧 Chores

- release v0.16.169 _(by glennmichael123)_

## Contributors

- _glennmichael123_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.167...v0.16.168)

## 🐛 Bug Fixes

- **cloudflare**: leave an asset's browser lifetime to the origin ([f37b23f](https://github.com/stacksjs/ts-cloud/commit/f37b23f)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.168 ([9e71c07](https://github.com/stacksjs/ts-cloud/commit/9e71c07)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.166...v0.16.167)

## ✨ Features

- **aws**: plan and apply the account's password policy and root-user alarm ([960eaea](https://github.com/stacksjs/ts-cloud/commit/960eaea)) _(by glennmichael123)_ ([stacksjs/stacks#3625](https://github.com/stacksjs/stacks/issues/3625))
- **aws**: a CloudTrail client, metric filters and the alarms on a metric ([f777b31](https://github.com/stacksjs/ts-cloud/commit/f777b31)) _(by glennmichael123)_ ([stacksjs/stacks#3625](https://github.com/stacksjs/stacks/issues/3625))
- **deploy**: add ephemeral staging/dev environment helpers and Buddy command generator ([32292e8](https://github.com/stacksjs/ts-cloud/commit/32292e8)) _(by Chris Breuer <chris@stacksjs.com>)_
- **db**: add managed Dragonfly 2.1 service support via Pantry ([8b43f55](https://github.com/stacksjs/ts-cloud/commit/8b43f55)) _(by Chris Breuer <chris@stacksjs.com>)_
- **db**: add managed Valkey 9.2.1 service support via Pantry ([d52dd4e](https://github.com/stacksjs/ts-cloud/commit/d52dd4e)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🐛 Bug Fixes

- **aws**: a failed read in account hardening keeps AWS's error ([03a80bf](https://github.com/stacksjs/ts-cloud/commit/03a80bf)) _(by glennmichael123)_ ([stacksjs/stacks#3625](https://github.com/stacksjs/stacks/issues/3625))
- **waf**: let compute.waf set the methods CRS rule 911100 allows ([eca3008](https://github.com/stacksjs/ts-cloud/commit/eca3008)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.167 _(by glennmichael123)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Chris Breuer <chris@stacksjs.com>_
- _glennmichael123_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.165...v0.16.166)

## ✨ Features

- **analytics-engine**: read Workers Analytics Engine datasets with SQL ([214d69c](https://github.com/stacksjs/ts-cloud/commit/214d69c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.166 ([a01c8eb](https://github.com/stacksjs/ts-cloud/commit/a01c8eb)) _(by Chris Breuer <chris@stacksjs.com>)_
- **db**: bump DEFAULT_POSTGRES_VERSION from 18.7 to 19.0 ([6c999e3](https://github.com/stacksjs/ts-cloud/commit/6c999e3)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.164...v0.16.165)

## ✨ Features

- **workers**: bind KV namespaces and Analytics Engine datasets, with a KV client ([6bf65b7](https://github.com/stacksjs/ts-cloud/commit/6bf65b7)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **guardian**: use zav v0.5.1, correct zav update --db flag, and disk spill dir ([f64a6b6](https://github.com/stacksjs/ts-cloud/commit/f64a6b6)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.165 ([6cfea5e](https://github.com/stacksjs/ts-cloud/commit/6cfea5e)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.163...v0.16.164)

## Upgrade notes

This release hardens what ts-cloud creates on AWS. [AWS hardening](https://github.com/stacksjs/ts-cloud/blob/main/docs/features/aws-hardening.md) has the details. For a project that is already deployed:

- **The roles of a generated stack narrow on its next deploy.** A server's role allowed S3, SES, Route 53 and Parameter Store actions on every resource in the account, and a container's task role allowed S3 reads and writes on every bucket. They now reach the stack's own buckets, its mail domain, and the parameters under `/<slug>/<environment>`. Route 53, `ses:SendBulkEmail`, the SES verification actions and every resource outside the stack are no longer allowed. Add what an app still needs through `permissions`, on `infrastructure.compute`, on an `infrastructure.servers` entry or on an `infrastructure.containers` entry.
- **The stack owns each bucket's policy.** Every bucket that is not served from the S3 website endpoint gets a statement denying requests made without TLS. A bucket whose policy was written by hand stops the deploy with `The bucket policy already exists on bucket ...`: move its statements into `storage.<name>.policy`, delete the hand-written policy, and deploy again.
- **Instance roles carry `AmazonSSMManagedEC2InstanceDefaultPolicy` in place of `AmazonSSMManagedInstanceCore`**, which also allows `ssm:GetParameter` and `ssm:GetParameters` on every parameter in the account. The role of a lightweight box that is already running is not touched by a deploy: it moves when the box is replaced, or by hand.
- **Instances require IMDSv2.** Code on an instance that calls the metadata service without a session token stops getting an answer.

## ✨ Features

- **drivers**: a box's role moves to the agent policy that reads no parameters ([611619c](https://github.com/stacksjs/ts-cloud/commit/611619c)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **compute**: no instance's role reads every parameter, and a jump box mounts one file system ([855b1e3](https://github.com/stacksjs/ts-cloud/commit/855b1e3)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **generator**: the app's roles in a generated stack reach the app's own, by name ([1fefe07](https://github.com/stacksjs/ts-cloud/commit/1fefe07)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **permissions**: one backup grant for a box and for a stack's server ([150e27e](https://github.com/stacksjs/ts-cloud/commit/150e27e)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **compute**: a server's role names what it may reach, and nothing on `*` ([150310b](https://github.com/stacksjs/ts-cloud/commit/150310b)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **permissions**: the statements of a server's own buckets, mail and parameters ([695fcbf](https://github.com/stacksjs/ts-cloud/commit/695fcbf)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **generator**: storage.<name>.encryption 'kms', kmsKeyArn and retain ([ca3c876](https://github.com/stacksjs/ts-cloud/commit/ca3c876)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **storage**: a bucket can be encrypted under a KMS key, and kept when its stack goes ([993c7b9](https://github.com/stacksjs/ts-cloud/commit/993c7b9)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **deploy**: a static site's bucket refuses plain HTTP ([ebb528f](https://github.com/stacksjs/ts-cloud/commit/ebb528f)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **serverless**: a serverless app's buckets refuse plain HTTP ([f8c1eae](https://github.com/stacksjs/ts-cloud/commit/f8c1eae)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **drivers**: the staging bucket and failover replicas refuse plain HTTP ([a6451f5](https://github.com/stacksjs/ts-cloud/commit/a6451f5)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **aws**: the mail bucket and a new SMS inbox bucket refuse plain HTTP ([3fd9aeb](https://github.com/stacksjs/ts-cloud/commit/3fd9aeb)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **aws**: ensureBucketRequiresTls, for a bucket a deployer creates itself ([a71418a](https://github.com/stacksjs/ts-cloud/commit/a71418a)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **storage**: a bucket's policy is one resource for the life of the stack ([dfc34a2](https://github.com/stacksjs/ts-cloud/commit/dfc34a2)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **generator**: every bucket in a generated stack refuses plain HTTP ([2505950](https://github.com/stacksjs/ts-cloud/commit/2505950)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **storage**: a TLS-only statement for bucket policies ([3bafd23](https://github.com/stacksjs/ts-cloud/commit/3bafd23)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **drivers**: a box launched by AwsBoxProvisioner requires IMDSv2 ([f455eda](https://github.com/stacksjs/ts-cloud/commit/f455eda)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))
- **compute**: every instance the Compute module builds requires IMDSv2 ([477e1e0](https://github.com/stacksjs/ts-cloud/commit/477e1e0)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))

## 🐛 Bug Fixes

- **generator**: refer to a path-mounted bucket by the logical id it has ([bb37865](https://github.com/stacksjs/ts-cloud/commit/bb37865)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))

## 📝 Documentation

- what ts-cloud hardens on AWS, and how to widen a role ([2b0bf17](https://github.com/stacksjs/ts-cloud/commit/2b0bf17)) _(by glennmichael123)_ ([stacksjs/stacks#3624](https://github.com/stacksjs/stacks/issues/3624))

## 🔧 Chores

- release v0.16.164 _(by glennmichael123)_

## Contributors

- _glennmichael123_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.162...v0.16.163)

## ✨ Features

- **guardian**: add managed guardian (zavd) service with MemoryMax, socket group, timer, and rollback ([e5828c3](https://github.com/stacksjs/ts-cloud/commit/e5828c3)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#225](https://github.com/stacksjs/ts-cloud/issues/225))

## 🐛 Bug Fixes

- **guardian**: count zavd in commitment report and update clamav assumptions ([1591f6e](https://github.com/stacksjs/ts-cloud/commit/1591f6e)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#226](https://github.com/stacksjs/ts-cloud/issues/226))

## 🔧 Chores

- release v0.16.163 ([6087fce](https://github.com/stacksjs/ts-cloud/commit/6087fce)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.161...v0.16.162)

## 🐛 Bug Fixes

- **dns**: do not copy registrar parking records when delegating a zone ([6f66f0c](https://github.com/stacksjs/ts-cloud/commit/6f66f0c)) _(by Chris Breuer <chris@stacksjs.com>)_
- **rpx**: keep wildcard DNS keys in a root-only file, not the site's .env ([f6fcdca](https://github.com/stacksjs/ts-cloud/commit/f6fcdca)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.162 ([eba0c93](https://github.com/stacksjs/ts-cloud/commit/eba0c93)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.160...v0.16.161)

## ✨ Features

- **hetzner**: replace deploys through Floating IPs ([e55865f](https://github.com/stacksjs/ts-cloud/commit/e55865f)) _(by Chris Breuer)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))
- **aws**: project.tags on everything ts-cloud creates ([794cb84](https://github.com/stacksjs/ts-cloud/commit/794cb84)) _(by Chris Breuer)_

## 🐛 Bug Fixes

- **dns**: clear registrar parking records from zones a deploy serves ([fd5732d](https://github.com/stacksjs/ts-cloud/commit/fd5732d)) _(by Chris Breuer)_
- **aws,ssl,deploy**: fix ACME ES256 signing, SigV4 headers/paths/queries, S3 XML escaping and replace-deploy safety ([bcd1341](https://github.com/stacksjs/ts-cloud/commit/bcd1341)) _(by Chris Breuer)_
- **hetzner**: unassign Floating IPs before deleting them on destroy ([2070e33](https://github.com/stacksjs/ts-cloud/commit/2070e33)) _(by Chris Breuer)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))
- **replace**: restart only the services a volume move stopped ([0bcac75](https://github.com/stacksjs/ts-cloud/commit/0bcac75)) _(by Chris Breuer)_
- **aws**: report a failed first boot, and retry the Bun install ([c6cf647](https://github.com/stacksjs/ts-cloud/commit/c6cf647)) _(by Chris Breuer)_
- **replace**: roll back from a new process, and leave a failed rollback serving ([35141ee](https://github.com/stacksjs/ts-cloud/commit/35141ee)) _(by Chris Breuer)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))
- **livecheck**: probe the app's own port, and read job user data before the job ends ([cd817af](https://github.com/stacksjs/ts-cloud/commit/cd817af)) _(by Chris Breuer)_
- **aws**: read converted XML booleans, and warm up a replace on the site's own port ([4387ab2](https://github.com/stacksjs/ts-cloud/commit/4387ab2)) _(by Chris Breuer)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))
- **jobs,livecheck**: accept dashed instance types; teardown removes run-tagged leftovers ([9cf64a3](https://github.com/stacksjs/ts-cloud/commit/9cf64a3)) _(by Chris Breuer)_ ([#260](https://github.com/stacksjs/ts-cloud/issues/260), [#262](https://github.com/stacksjs/ts-cloud/issues/262))
- **aws**: send Content-MD5 on S3 writes and never strand a new staging bucket ([17ad00b](https://github.com/stacksjs/ts-cloud/commit/17ad00b)) _(by Chris Breuer)_ ([#260](https://github.com/stacksjs/ts-cloud/issues/260), [#261](https://github.com/stacksjs/ts-cloud/issues/261), [#262](https://github.com/stacksjs/ts-cloud/issues/262))
- **livecheck**: run the security scan on live-check deploys ([98f4d19](https://github.com/stacksjs/ts-cloud/commit/98f4d19)) _(by Chris Breuer)_ ([#260](https://github.com/stacksjs/ts-cloud/issues/260), [#261](https://github.com/stacksjs/ts-cloud/issues/261), [#262](https://github.com/stacksjs/ts-cloud/issues/262))

## 📝 Documentation

- **replace**: do not state an unmeasured reroute time ([d3d6c8a](https://github.com/stacksjs/ts-cloud/commit/d3d6c8a)) _(by Chris Breuer)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))
- **replace**: note the Floating IP reroute on Hetzner ([616cb47](https://github.com/stacksjs/ts-cloud/commit/616cb47)) _(by Chris Breuer)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))

## 🔧 Chores

- **livecheck**: run the replace-deploy checks on Hetzner ([2fec6f1](https://github.com/stacksjs/ts-cloud/commit/2fec6f1)) _(by Chris Breuer)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))
- **livecheck**: retry a wait whose probe throws, instead of ending the phase ([c27dc8b](https://github.com/stacksjs/ts-cloud/commit/c27dc8b)) _(by Chris Breuer)_
- **livecheck**: run a comma-separated list of phases ([2c71755](https://github.com/stacksjs/ts-cloud/commit/2c71755)) _(by Chris Breuer)_
- **livecheck**: sweep, teardown and runner for the AWS live checks ([8a7cf9d](https://github.com/stacksjs/ts-cloud/commit/8a7cf9d)) _(by Chris Breuer)_ ([#260](https://github.com/stacksjs/ts-cloud/issues/260), [#261](https://github.com/stacksjs/ts-cloud/issues/261), [#262](https://github.com/stacksjs/ts-cloud/issues/262))

## Contributors

- _Chris Breuer_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.159...v0.16.160)

## ✨ Features

- **deploy**: replace deploys on AWS through deploy, --dry-run and rollback ([548e31a](https://github.com/stacksjs/ts-cloud/commit/548e31a)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))
- **jobs**: job:run, job:status, job:logs and job:reap commands ([6ca6868](https://github.com/stacksjs/ts-cloud/commit/6ca6868)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#262](https://github.com/stacksjs/ts-cloud/issues/262))
- **jobs**: ephemeral job machines that rent, run, upload and reap ([0bcd8c6](https://github.com/stacksjs/ts-cloud/commit/0bcd8c6)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#262](https://github.com/stacksjs/ts-cloud/issues/262))
- **deploy**: replacement-instance deploy strategy state machine ([5b5c153](https://github.com/stacksjs/ts-cloud/commit/5b5c153)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#261](https://github.com/stacksjs/ts-cloud/issues/261))
- **storage**: declarative EBS snapshot schedules for compute volumes ([a96f74e](https://github.com/stacksjs/ts-cloud/commit/a96f74e)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#260](https://github.com/stacksjs/ts-cloud/issues/260))
- **services**: pin managed Postgres and Redis releases ([7c514cc](https://github.com/stacksjs/ts-cloud/commit/7c514cc)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#268](https://github.com/stacksjs/ts-cloud/issues/268))

## 🐛 Bug Fixes

- **aws**: boot worker groups from the image of their architecture ([98d28d4](https://github.com/stacksjs/ts-cloud/commit/98d28d4)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#267](https://github.com/stacksjs/ts-cloud/issues/267))
- **aws**: run the deploy path in the config's region ([bd27abd](https://github.com/stacksjs/ts-cloud/commit/bd27abd)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#269](https://github.com/stacksjs/ts-cloud/issues/269))

## ✅ Tests

- remove real waits and size explicit timeouts for load ([71aae01](https://github.com/stacksjs/ts-cloud/commit/71aae01)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#270](https://github.com/stacksjs/ts-cloud/issues/270))

## 🔧 Chores

- release v0.16.160 ([01d1132](https://github.com/stacksjs/ts-cloud/commit/01d1132)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.158...v0.16.159)

## ✨ Features

- **pantry**: arm64 preflight, support matrix and CI for managed services ([d57f261](https://github.com/stacksjs/ts-cloud/commit/d57f261)) _(by Chris Breuer)_ ([#265](https://github.com/stacksjs/ts-cloud/issues/265))
- **workers**: opt-in pruning of custom domains removed from config ([7d63167](https://github.com/stacksjs/ts-cloud/commit/7d63167)) _(by Chris Breuer)_ ([#266](https://github.com/stacksjs/ts-cloud/issues/266))
- **aws**: declare an AWS Budget with spend alerts ([9f4b5b0](https://github.com/stacksjs/ts-cloud/commit/9f4b5b0)) _(by Chris Breuer)_ ([#264](https://github.com/stacksjs/ts-cloud/issues/264))
- **aws**: box-level CloudWatch alarms with EC2 recovery ([eb9a418](https://github.com/stacksjs/ts-cloud/commit/eb9a418)) _(by Chris Breuer)_ ([#263](https://github.com/stacksjs/ts-cloud/issues/263))
- **backups**: snapshot and back up a managed Typesense ([fc2f67c](https://github.com/stacksjs/ts-cloud/commit/fc2f67c)) _(by Chris Breuer)_ ([#259](https://github.com/stacksjs/ts-cloud/issues/259))
- **typesense**: data directory, memory, CPU and thread options ([b752d66](https://github.com/stacksjs/ts-cloud/commit/b752d66)) _(by Chris Breuer)_ ([#258](https://github.com/stacksjs/ts-cloud/issues/258))
- **aws**: EBS volumes for compute.volumes, and pre-attached disks on ssh ([955a5b9](https://github.com/stacksjs/ts-cloud/commit/955a5b9)) _(by Chris Breuer)_ ([#257](https://github.com/stacksjs/ts-cloud/issues/257))
- **aws**: converge an existing box and implement applyComputeChanges ([de7243b](https://github.com/stacksjs/ts-cloud/commit/de7243b)) _(by Chris Breuer)_ ([#256](https://github.com/stacksjs/ts-cloud/issues/256))
- **aws**: create the box's SSM instance profile automatically ([db96029](https://github.com/stacksjs/ts-cloud/commit/db96029)) _(by Chris Breuer)_ ([#254](https://github.com/stacksjs/ts-cloud/issues/254))

## 🐛 Bug Fixes

- **pantry**: type the architecture preflight for any package spec ([e3ecf9d](https://github.com/stacksjs/ts-cloud/commit/e3ecf9d)) _(by Chris Breuer)_ ([#265](https://github.com/stacksjs/ts-cloud/issues/265))
- **hetzner**: install volume-backed services once a new server mounts them ([a19736a](https://github.com/stacksjs/ts-cloud/commit/a19736a)) _(by Chris Breuer)_ ([#258](https://github.com/stacksjs/ts-cloud/issues/258))
- **aws**: compress user data and check it against EC2's limit ([d5052c3](https://github.com/stacksjs/ts-cloud/commit/d5052c3)) _(by Chris Breuer)_ ([#255](https://github.com/stacksjs/ts-cloud/issues/255))
- **aws**: give the box an Elastic IP and make its ingress declarable ([09d64b1](https://github.com/stacksjs/ts-cloud/commit/09d64b1)) _(by Chris Breuer)_ ([#253](https://github.com/stacksjs/ts-cloud/issues/253))
- **aws**: honour compute.size and compute.disk on the lightweight path ([29a2e02](https://github.com/stacksjs/ts-cloud/commit/29a2e02)) _(by Chris Breuer)_ ([#252](https://github.com/stacksjs/ts-cloud/issues/252))
- **aws**: stage releases without a CloudFormation stack ([a46b27a](https://github.com/stacksjs/ts-cloud/commit/a46b27a)) _(by Chris Breuer)_ ([#251](https://github.com/stacksjs/ts-cloud/issues/251))
- **aws**: boot the Ubuntu image of the instance type's architecture ([c6c9196](https://github.com/stacksjs/ts-cloud/commit/c6c9196)) _(by Chris Breuer)_ ([#250](https://github.com/stacksjs/ts-cloud/issues/250))

## Contributors

- _Chris Breuer_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.157...v0.16.158)

## ✨ Features

- **bedrock**: forward Converse structured output configuration ([121f951](https://github.com/stacksjs/ts-cloud/commit/121f951)) _(by Chris <chris@stacksjs.com>)_
- **deploy**: expose managed TLS hold capability ([d804247](https://github.com/stacksjs/ts-cloud/commit/d804247)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🐛 Bug Fixes

- **deploy**: preserve tenant dashboard services during reconciliation ([0c9b0ea](https://github.com/stacksjs/ts-cloud/commit/0c9b0ea)) _(by Chris <chris@stacksjs.com>)_ ([#249](https://github.com/stacksjs/ts-cloud/issues/249))
- **dns**: replace conflicting Porkbun aliases in place ([e4e9701](https://github.com/stacksjs/ts-cloud/commit/e4e9701)) _(by Chris <chris@stacksjs.com>)_
- **deploy**: scope generated dashboards to their target host (#242) ([0066b67](https://github.com/stacksjs/ts-cloud/commit/0066b67)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#241](https://github.com/stacksjs/ts-cloud/issues/241), [#242](https://github.com/stacksjs/ts-cloud/issues/242), [#242](https://github.com/stacksjs/ts-cloud/issues/242))
- **deploy**: enforce tenant TLS holds across gateway fragments ([949e33e](https://github.com/stacksjs/ts-cloud/commit/949e33e)) _(by Chris Breuer <chris@stacksjs.com>)_
- **deploy**: honor public TLS holds on managed gateways ([5f26f50](https://github.com/stacksjs/ts-cloud/commit/5f26f50)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.158 ([4df4d1d](https://github.com/stacksjs/ts-cloud/commit/4df4d1d)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_
- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.156...v0.16.157)

## 🐛 Bug Fixes

- **deploy**: reserve host cleanup for the box owner ([dff3a8e](https://github.com/stacksjs/ts-cloud/commit/dff3a8e)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_ ([#236](https://github.com/stacksjs/ts-cloud/issues/236), [#206](https://github.com/stacksjs/ts-cloud/issues/206))

## 🔧 Chores

- release v0.16.157 ([2d1e898](https://github.com/stacksjs/ts-cloud/commit/2d1e898)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.155...v0.16.156)

## 🐛 Bug Fixes

- **deploy**: honour configured compute release retention ([c570ff4](https://github.com/stacksjs/ts-cloud/commit/c570ff4)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_ ([#235](https://github.com/stacksjs/ts-cloud/issues/235))
- **deploy**: resolve attached rollback targets through their owner ([f96d5a8](https://github.com/stacksjs/ts-cloud/commit/f96d5a8)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_ ([#234](https://github.com/stacksjs/ts-cloud/issues/234))

## 🔧 Chores

- release v0.16.156 ([01f54cc](https://github.com/stacksjs/ts-cloud/commit/01f54cc)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.154...v0.16.155)

## 🐛 Bug Fixes

- **rpx**: keep the gateway running across unchanged refreshes ([45fc7fe](https://github.com/stacksjs/ts-cloud/commit/45fc7fe)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 💚 Continuous Integration

- name the Pantry publish token PANTRY_TOKEN ([95a3b06](https://github.com/stacksjs/ts-cloud/commit/95a3b06)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.155 ([a471971](https://github.com/stacksjs/ts-cloud/commit/a471971)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.153...v0.16.154)

## 🐛 Bug Fixes

- **boxes**: hold only new packages to the disk floor, not a pin change ([5658cc0](https://github.com/stacksjs/ts-cloud/commit/5658cc0)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.154 ([4831b40](https://github.com/stacksjs/ts-cloud/commit/4831b40)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.152...v0.16.153)

## 🐛 Bug Fixes

- **boxes**: install packages again when the pinned pantry changes ([7e15d05](https://github.com/stacksjs/ts-cloud/commit/7e15d05)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.153 ([bcb4c20](https://github.com/stacksjs/ts-cloud/commit/bcb4c20)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.151...v0.16.152)

## 🐛 Bug Fixes

- roll back site workers and scheduler with releases ([08ead12](https://github.com/stacksjs/ts-cloud/commit/08ead12)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.152 ([9fd9c4f](https://github.com/stacksjs/ts-cloud/commit/9fd9c4f)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.150...v0.16.151)

## ✅ Tests

- isolate host cleanup locks by fixture ([f0029e1](https://github.com/stacksjs/ts-cloud/commit/f0029e1)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#232](https://github.com/stacksjs/ts-cloud/issues/232))

## 🔧 Chores

- release v0.16.151 ([0307932](https://github.com/stacksjs/ts-cloud/commit/0307932)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.149...v0.16.150)

## 🐛 Bug Fixes

- load the release environment for Stacks background units ([f78d95c](https://github.com/stacksjs/ts-cloud/commit/f78d95c)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#231](https://github.com/stacksjs/ts-cloud/issues/231))
- load the selected environment for compute rollback ([ba22f8a](https://github.com/stacksjs/ts-cloud/commit/ba22f8a)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#230](https://github.com/stacksjs/ts-cloud/issues/230))

## 🔧 Chores

- release v0.16.150 ([f7b8ed9](https://github.com/stacksjs/ts-cloud/commit/f7b8ed9)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.148...v0.16.149)

## ⚡ Performance Improvements

- **host-cleanup**: start the deploy-time run in the background and skip it when one ran recently ([f32b71f](https://github.com/stacksjs/ts-cloud/commit/f32b71f)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.149 ([3d9dbd1](https://github.com/stacksjs/ts-cloud/commit/3d9dbd1)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.147...v0.16.148)

## 🐛 Bug Fixes

- reject gateway protocol policy drift before restart ([67131b2](https://github.com/stacksjs/ts-cloud/commit/67131b2)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_
- retain deployment start signals until workers read them ([6192cde](https://github.com/stacksjs/ts-cloud/commit/6192cde)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.148 ([76508eb](https://github.com/stacksjs/ts-cloud/commit/76508eb)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.146...v0.16.147)

## ✨ Features

- **waf**: carry exclusions and ship audit events to Guardian ([afe22ea](https://github.com/stacksjs/ts-cloud/commit/afe22ea)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_ ([#224](https://github.com/stacksjs/ts-cloud/issues/224))

## 🐛 Bug Fixes

- **email**: honour email.server.scan on the SES receipt rule ([466aede](https://github.com/stacksjs/ts-cloud/commit/466aede)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.147 ([52df4e0](https://github.com/stacksjs/ts-cloud/commit/52df4e0)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.145...v0.16.146)

## 🐛 Bug Fixes

- bound MemorySwapMax so unit memory limits bind ([9884f82](https://github.com/stacksjs/ts-cloud/commit/9884f82)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.146 ([fc5d41d](https://github.com/stacksjs/ts-cloud/commit/fc5d41d)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.143...v0.16.144)

## ✨ Features

- **deploy**: ship a project's sites concurrently with compute.deployConcurrency (#223) ([846578d](https://github.com/stacksjs/ts-cloud/commit/846578d)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#223](https://github.com/stacksjs/ts-cloud/issues/223), [#223](https://github.com/stacksjs/ts-cloud/issues/223))

## 🐛 Bug Fixes

- **mail**: a managed credential asks the mail server to replace it with --force ([1dc3acd](https://github.com/stacksjs/ts-cloud/commit/1dc3acd)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.144 ([7467081](https://github.com/stacksjs/ts-cloud/commit/7467081)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.142...v0.16.143)

## 🐛 Bug Fixes

- **vitess**: retrofit the primary guard onto live boxes on owner deploys ([6adc2e1](https://github.com/stacksjs/ts-cloud/commit/6adc2e1)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.143 ([95fd6af](https://github.com/stacksjs/ts-cloud/commit/95fd6af)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.141...v0.16.142)

## 🐛 Bug Fixes

- **vitess**: keep a restarted primary writable without VTOrc ([4f605ad](https://github.com/stacksjs/ts-cloud/commit/4f605ad)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.142 ([f4e3b56](https://github.com/stacksjs/ts-cloud/commit/f4e3b56)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.140...v0.16.141)

## 🐛 Bug Fixes

- **hetzner**: annotate the user_data limit for isolated declarations ([a4672db](https://github.com/stacksjs/ts-cloud/commit/a4672db)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.141 ([83da65c](https://github.com/stacksjs/ts-cloud/commit/83da65c)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.139...v0.16.140)

## 🐛 Bug Fixes

- **hetzner**: pack a first-boot script that would not fit in user_data ([220c958](https://github.com/stacksjs/ts-cloud/commit/220c958)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.140 ([030a869](https://github.com/stacksjs/ts-cloud/commit/030a869)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.138...v0.16.139)

## 🐛 Bug Fixes

- **dns**: export the provider search from the package root ([c97b2d9](https://github.com/stacksjs/ts-cloud/commit/c97b2d9)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.139 ([7ae207a](https://github.com/stacksjs/ts-cloud/commit/7ae207a)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.137...v0.16.138)

## 🐛 Bug Fixes

- **dns**: a provider that cannot answer does not end the search, and the one serving the zone wins ([4e241b8](https://github.com/stacksjs/ts-cloud/commit/4e241b8)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.138 ([1efbbc2](https://github.com/stacksjs/ts-cloud/commit/1efbbc2)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.136...v0.16.137)

## 🐛 Bug Fixes

- **hetzner**: preserve operator keys when rotating deployment identities ([1d995bd](https://github.com/stacksjs/ts-cloud/commit/1d995bd)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.137 ([43e1ecc](https://github.com/stacksjs/ts-cloud/commit/43e1ecc)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.135...v0.16.136)

## ✨ Features

- **dns**: a registrar can be pointed at a Route 53 hosted zone ([058483b](https://github.com/stacksjs/ts-cloud/commit/058483b)) _(by Chris Breuer)_
- **cdn**: a deploy waits for a new Cloudflare zone's certificate and proxies in the same run ([4d86d66](https://github.com/stacksjs/ts-cloud/commit/4d86d66)) _(by Chris Breuer)_

## Contributors

- _Chris Breuer_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.134...v0.16.135)

## 🐛 Bug Fixes

- **s3**: give an upload a deadline that grows with its body ([e66732d](https://github.com/stacksjs/ts-cloud/commit/e66732d)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.135 ([87cb165](https://github.com/stacksjs/ts-cloud/commit/87cb165)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.133...v0.16.134)

## ✅ Tests

- **pantry**: accept GNU and BSD readlink output for a missing .bin entry ([5813412](https://github.com/stacksjs/ts-cloud/commit/5813412)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.134 ([27ab81e](https://github.com/stacksjs/ts-cloud/commit/27ab81e)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.132...v0.16.133)

## 🐛 Bug Fixes

- **vitess**: find mysqld when pantry's .bin entry is a launcher script ([ae8d635](https://github.com/stacksjs/ts-cloud/commit/ae8d635)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.133 ([e83019a](https://github.com/stacksjs/ts-cloud/commit/e83019a)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.131...v0.16.132)

## 🐛 Bug Fixes

- **deploy**: disable stale release instances so they do not start at boot ([b15ada1](https://github.com/stacksjs/ts-cloud/commit/b15ada1)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.132 ([3b621a0](https://github.com/stacksjs/ts-cloud/commit/3b621a0)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.130...v0.16.131)

## 🐛 Bug Fixes

- **maintenance**: restart services one at a time after library updates ([57ca3af](https://github.com/stacksjs/ts-cloud/commit/57ca3af)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.131 ([de68549](https://github.com/stacksjs/ts-cloud/commit/de68549)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.129...v0.16.130)

## 🐛 Bug Fixes

- **dashboard**: answer a request with an unparseable URL 400 instead of throwing ([52a6eaf](https://github.com/stacksjs/ts-cloud/commit/52a6eaf)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.130 ([4909ab7](https://github.com/stacksjs/ts-cloud/commit/4909ab7)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.128...v0.16.129)

## ✨ Features

- **aws**: back a worker group off when its launches never become workers ([7bc06e9](https://github.com/stacksjs/ts-cloud/commit/7bc06e9)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.129 ([f79863c](https://github.com/stacksjs/ts-cloud/commit/f79863c)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.127...v0.16.128)

## 🐛 Bug Fixes

- **rpx**: print certificate coverage findings in the deploy log ([ab5383d](https://github.com/stacksjs/ts-cloud/commit/ab5383d)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.128 ([07ceb3c](https://github.com/stacksjs/ts-cloud/commit/07ceb3c)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.126...v0.16.127)

## 🐛 Bug Fixes

- **rpx**: fail the renewal run when a served hostname's certificate will not renew ([685f38f](https://github.com/stacksjs/ts-cloud/commit/685f38f)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.127 ([032e04d](https://github.com/stacksjs/ts-cloud/commit/032e04d)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.125...v0.16.126)

## ✨ Features

- **runtime**: site inventory, kubectl adapter and checked host keys for remote runs ([0e44fb6](https://github.com/stacksjs/ts-cloud/commit/0e44fb6)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.126 ([ed702be](https://github.com/stacksjs/ts-cloud/commit/ed702be)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.124...v0.16.125)

## 🐛 Bug Fixes

- qualify unpublished transitive SDK archives through the package graph ([0250570](https://github.com/stacksjs/ts-cloud/commit/0250570)) _(by Chris <chris@stacksjs.com>)_ ([#216](https://github.com/stacksjs/ts-cloud/issues/216))

## 🔧 Chores

- release v0.16.125 ([17d3275](https://github.com/stacksjs/ts-cloud/commit/17d3275)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.123...v0.16.124)

## 🐛 Bug Fixes

- ship and qualify the public core JSON schema ([41b8d6d](https://github.com/stacksjs/ts-cloud/commit/41b8d6d)) _(by Chris <chris@stacksjs.com>)_ ([#216](https://github.com/stacksjs/ts-cloud/issues/216))

## 🔧 Chores

- release v0.16.124 ([743df3b](https://github.com/stacksjs/ts-cloud/commit/743df3b)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.122...v0.16.123)

## ✨ Features

- **aws**: run a spot worker group on-demand while Spot runs dry ([ccbe060](https://github.com/stacksjs/ts-cloud/commit/ccbe060)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.123 ([e095c86](https://github.com/stacksjs/ts-cloud/commit/e095c86)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.121...v0.16.122)

## 🐛 Bug Fixes

- **boxes**: converge with umask 022, whatever the caller's ([501d756](https://github.com/stacksjs/ts-cloud/commit/501d756)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.122 ([7661eba](https://github.com/stacksjs/ts-cloud/commit/7661eba)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.120...v0.16.121)

## 🐛 Bug Fixes

- **aws**: put worker output on the serial console as well ([fa81163](https://github.com/stacksjs/ts-cloud/commit/fa81163)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.121 ([d89a8b8](https://github.com/stacksjs/ts-cloud/commit/d89a8b8)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.119...v0.16.120)

## 🐛 Bug Fixes

- **aws**: give a worker group no API off EC2 without keys ([0105b7f](https://github.com/stacksjs/ts-cloud/commit/0105b7f)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.120 ([09a786c](https://github.com/stacksjs/ts-cloud/commit/09a786c)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.118...v0.16.119)

## 🐛 Bug Fixes

- **aws**: report what a worker group apply did, not what it would do ([926f0b8](https://github.com/stacksjs/ts-cloud/commit/926f0b8)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.119 ([721ee0f](https://github.com/stacksjs/ts-cloud/commit/721ee0f)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.117...v0.16.118)

## ✨ Features

- **aws**: worker groups on a network they own ([375795e](https://github.com/stacksjs/ts-cloud/commit/375795e)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.118 ([71f514b](https://github.com/stacksjs/ts-cloud/commit/71f514b)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.116...v0.16.117)

## ✨ Features

- **aws**: worker groups that grow with a queue and shrink to zero ([087e3a7](https://github.com/stacksjs/ts-cloud/commit/087e3a7)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.117 ([19a55dc](https://github.com/stacksjs/ts-cloud/commit/19a55dc)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.115...v0.16.116)

## ✨ Features

- **postgres**: converge declared server settings on every database setup ([949532e](https://github.com/stacksjs/ts-cloud/commit/949532e)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.116 ([b998f1f](https://github.com/stacksjs/ts-cloud/commit/b998f1f)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.114...v0.16.115)

## 🐛 Bug Fixes

- **runtime**: batch systemd inventory property discovery ([7434777](https://github.com/stacksjs/ts-cloud/commit/7434777)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.115 ([e843868](https://github.com/stacksjs/ts-cloud/commit/e843868)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.113...v0.16.114)

## 🐛 Bug Fixes

- **deploy**: accept child listeners owned by the new service ([3a43c9a](https://github.com/stacksjs/ts-cloud/commit/3a43c9a)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.114 ([ab302eb](https://github.com/stacksjs/ts-cloud/commit/ab302eb)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.112...v0.16.113)

## 🐛 Bug Fixes

- retain deployment group ownership until cleanup completes ([579ab61](https://github.com/stacksjs/ts-cloud/commit/579ab61)) _(by Chris Breuer <chris@stacksjs.com>)_
- own remote deployment processes through controller leases ([f430145](https://github.com/stacksjs/ts-cloud/commit/f430145)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.113 ([c243cc1](https://github.com/stacksjs/ts-cloud/commit/c243cc1)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.111...v0.16.112)

## 🐛 Bug Fixes

- verify the host process deadline implementation ([497dd02](https://github.com/stacksjs/ts-cloud/commit/497dd02)) _(by Chris Breuer <chris@stacksjs.com>)_
- enforce explicit host deployment deadlines ([a78991d](https://github.com/stacksjs/ts-cloud/commit/a78991d)) _(by Chris Breuer <chris@stacksjs.com>)_

## ✅ Tests

- capture owned process state for Linux deadline failure ([564d1d9](https://github.com/stacksjs/ts-cloud/commit/564d1d9)) _(by Chris Breuer <chris@stacksjs.com>)_
- await host deadline escalation asynchronously ([81d8caa](https://github.com/stacksjs/ts-cloud/commit/81d8caa)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.112 ([3fdde30](https://github.com/stacksjs/ts-cloud/commit/3fdde30)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.110...v0.16.111)

## 🐛 Bug Fixes

- cancel rejected immediate dashboard actions ([eeee61c](https://github.com/stacksjs/ts-cloud/commit/eeee61c)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.111 ([c7f0aff](https://github.com/stacksjs/ts-cloud/commit/c7f0aff)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.109...v0.16.110)

## 🐛 Bug Fixes

- retire blocked immediate runtime operations atomically ([b173299](https://github.com/stacksjs/ts-cloud/commit/b173299)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.110 ([c6a755b](https://github.com/stacksjs/ts-cloud/commit/c6a755b)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.108...v0.16.109)

## 🐛 Bug Fixes

- select active release for liveness probes ([149b484](https://github.com/stacksjs/ts-cloud/commit/149b484)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.109 ([21cf617](https://github.com/stacksjs/ts-cloud/commit/21cf617)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.107...v0.16.108)

## ✨ Features

- **proxy**: configure owner HTTP/2 policy for RPX gateways ([d8bad33](https://github.com/stacksjs/ts-cloud/commit/d8bad33)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.108 ([b5fa3d4](https://github.com/stacksjs/ts-cloud/commit/b5fa3d4)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.106...v0.16.107)

## 🐛 Bug Fixes

- **deploy**: reconcile complete dashboard service families ([7062d1a](https://github.com/stacksjs/ts-cloud/commit/7062d1a)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.107 ([9873329](https://github.com/stacksjs/ts-cloud/commit/9873329)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.105...v0.16.106)

## 🐛 Bug Fixes

- **cli**: reject unsupported runtime dry runs ([e5f9593](https://github.com/stacksjs/ts-cloud/commit/e5f9593)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.106 ([bacbb63](https://github.com/stacksjs/ts-cloud/commit/bacbb63)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.104...v0.16.105)

## 🐛 Bug Fixes

- reconcile managed search on existing owned hosts ([17f67ef](https://github.com/stacksjs/ts-cloud/commit/17f67ef)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.105 ([532be6d](https://github.com/stacksjs/ts-cloud/commit/532be6d)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.103...v0.16.104)

## ✨ Features

- provision authenticated managed Typesense ([a84d098](https://github.com/stacksjs/ts-cloud/commit/a84d098)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🐛 Bug Fixes

- keep managed search credentials on the private host ([fe64452](https://github.com/stacksjs/ts-cloud/commit/fe64452)) _(by Chris Breuer <chris@stacksjs.com>)_
- recover interrupted Typesense credential activation ([66726e2](https://github.com/stacksjs/ts-cloud/commit/66726e2)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.104 ([922397f](https://github.com/stacksjs/ts-cloud/commit/922397f)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.102...v0.16.103)

## 🐛 Bug Fixes

- **s3**: support bounded metadata deadlines for bulk transfers ([779417d](https://github.com/stacksjs/ts-cloud/commit/779417d)) _(by Chris Breuer <chris@stacksjs.com>)_

## ✅ Tests

- **storage**: isolate both container cleanup backends in host fixtures ([d716f46](https://github.com/stacksjs/ts-cloud/commit/d716f46)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.103 ([1b38673](https://github.com/stacksjs/ts-cloud/commit/1b38673)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.101...v0.16.102)

## 🐛 Bug Fixes

- **storage**: verify completed placements before backup exclusion ([04d109f](https://github.com/stacksjs/ts-cloud/commit/04d109f)) _(by Chris Breuer <chris@stacksjs.com>)_

## ✅ Tests

- **storage**: retain the selected Bun through privileged fixtures ([7eb9749](https://github.com/stacksjs/ts-cloud/commit/7eb9749)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.102 ([47fa1ae](https://github.com/stacksjs/ts-cloud/commit/47fa1ae)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.100...v0.16.101)

## 🐛 Bug Fixes

- **s3**: verify ambiguous completion and avoid multipart for small streams ([b860699](https://github.com/stacksjs/ts-cloud/commit/b860699)) _(by Chris Breuer <chris@stacksjs.com>)_

## ⚡ Performance Improvements

- **s3**: overlap two bounded stream parts with safe failure drainage ([9356843](https://github.com/stacksjs/ts-cloud/commit/9356843)) _(by Chris Breuer <chris@stacksjs.com>)_

## ✅ Tests

- synchronize runner work with the observed drain signal ([df0fabc](https://github.com/stacksjs/ts-cloud/commit/df0fabc)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.101 ([367a7cc](https://github.com/stacksjs/ts-cloud/commit/367a7cc)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.99...v0.16.100)

## 🐛 Bug Fixes

- **s3**: retry binary multipart parts through the signed transport ([c2a77c4](https://github.com/stacksjs/ts-cloud/commit/c2a77c4)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.100 ([8309eba](https://github.com/stacksjs/ts-cloud/commit/8309eba)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.98...v0.16.99)

## 🐛 Bug Fixes

- serialize persistent cutovers and reject restarted writers ([9de6be1](https://github.com/stacksjs/ts-cloud/commit/9de6be1)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.99 ([ec62449](https://github.com/stacksjs/ts-cloud/commit/ec62449)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.97...v0.16.98)

## 🐛 Bug Fixes

- preserve persistent storage policy across release-only deployments ([af01a35](https://github.com/stacksjs/ts-cloud/commit/af01a35)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.98 ([1a78d5b](https://github.com/stacksjs/ts-cloud/commit/1a78d5b)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.96...v0.16.97)

## ✨ Features

- stream object storage reads and multipart writes with bounded memory ([c32af2a](https://github.com/stacksjs/ts-cloud/commit/c32af2a)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.97 ([a9b6b97](https://github.com/stacksjs/ts-cloud/commit/a9b6b97)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.95...v0.16.96)

## 🐛 Bug Fixes

- recover persistent writers when rollback reload fails ([7a8af6a](https://github.com/stacksjs/ts-cloud/commit/7a8af6a)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.96 ([dac2951](https://github.com/stacksjs/ts-cloud/commit/dac2951)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.94...v0.16.95)

## 🐛 Bug Fixes

- place persistent application data on managed compute volumes ([b4dab8d](https://github.com/stacksjs/ts-cloud/commit/b4dab8d)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.95 ([29c6061](https://github.com/stacksjs/ts-cloud/commit/29c6061)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.93...v0.16.94)

## ✨ Features

- **cloud**: upgrade gateway runtimes without reprovisioning hosts ([4595a68](https://github.com/stacksjs/ts-cloud/commit/4595a68)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.94 ([38d359b](https://github.com/stacksjs/ts-cloud/commit/38d359b)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.92...v0.16.93)

## 🐛 Bug Fixes

- use the released shared lint toolchain ([fe37dab](https://github.com/stacksjs/ts-cloud/commit/fe37dab)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.93 ([14452c4](https://github.com/stacksjs/ts-cloud/commit/14452c4)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.91...v0.16.92)

## 🐛 Bug Fixes

- **deploy**: keep extracted artifacts owned by the host ([d0bf8d6](https://github.com/stacksjs/ts-cloud/commit/d0bf8d6)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.92 ([4953084](https://github.com/stacksjs/ts-cloud/commit/4953084)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.90...v0.16.91)

## ✨ Features

- **core**: resolve profile credentials from config files, including credential_process ([d8e44ca](https://github.com/stacksjs/ts-cloud/commit/d8e44ca)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **aws**: honor credential_process profiles in AWSClient and resolveCredentials ([06785d1](https://github.com/stacksjs/ts-cloud/commit/06785d1)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.91 ([651977a](https://github.com/stacksjs/ts-cloud/commit/651977a)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.89...v0.16.90)

## 🐛 Bug Fixes

- release the storage coordinator before waiting for maintenance ([2f9fb88](https://github.com/stacksjs/ts-cloud/commit/2f9fb88)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.90 ([f40e4f4](https://github.com/stacksjs/ts-cloud/commit/f40e4f4)) _(by Chris <chris@stacksjs.com>)_
- **deps**: let buddy-bot own npm, leave renovate only composer ([a9f7907](https://github.com/stacksjs/ts-cloud/commit/a9f7907)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#187](https://github.com/stacksjs/ts-cloud/issues/187), [#188](https://github.com/stacksjs/ts-cloud/issues/188))

## Contributors

- _Chris <chris@stacksjs.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.88...v0.16.89)

## 🐛 Bug Fixes

- honor artifact retention windows under disk pressure ([a653931](https://github.com/stacksjs/ts-cloud/commit/a653931)) _(by Chris Breuer <chris@stacksjs.com>)_

## ✅ Tests

- accept permission reconciliation before package installation ([0ba6c34](https://github.com/stacksjs/ts-cloud/commit/0ba6c34)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.89 ([1ec05d4](https://github.com/stacksjs/ts-cloud/commit/1ec05d4)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_
- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.87...v0.16.88)

## 🐛 Bug Fixes

- isolate backup permissions from unprivileged service provisioning ([6f02b6f](https://github.com/stacksjs/ts-cloud/commit/6f02b6f)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.88 ([216d6df](https://github.com/stacksjs/ts-cloud/commit/216d6df)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.86...v0.16.87)

## 🐛 Bug Fixes

- provision backups from the verified public release by default ([b2a5b5b](https://github.com/stacksjs/ts-cloud/commit/b2a5b5b)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.87 ([827c0f7](https://github.com/stacksjs/ts-cloud/commit/827c0f7)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.85...v0.16.86)

## 🐛 Bug Fixes

- retain system administration tools during service provisioning ([f1f76d1](https://github.com/stacksjs/ts-cloud/commit/f1f76d1)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.86 ([df4c160](https://github.com/stacksjs/ts-cloud/commit/df4c160)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.84...v0.16.85)

## ✨ Features

- reconcile reverse DNS on owned Hetzner servers ([a39c036](https://github.com/stacksjs/ts-cloud/commit/a39c036)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.85 ([07039ed](https://github.com/stacksjs/ts-cloud/commit/07039ed)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.83...v0.16.84)

## 🐛 Bug Fixes

- preserve the primary mail domain signer across deployments ([b7407e4](https://github.com/stacksjs/ts-cloud/commit/b7407e4)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.84 ([36d4bfd](https://github.com/stacksjs/ts-cloud/commit/36d4bfd)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.82...v0.16.83)

## 🐛 Bug Fixes

- reload private gateway certificates in the mail service ([1f04544](https://github.com/stacksjs/ts-cloud/commit/1f04544)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.83 ([6c3264e](https://github.com/stacksjs/ts-cloud/commit/6c3264e)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.81...v0.16.82)

## 🐛 Bug Fixes

- verify versioned backup archives before provisioning ([02c6f8a](https://github.com/stacksjs/ts-cloud/commit/02c6f8a)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.82 ([73779da](https://github.com/stacksjs/ts-cloud/commit/73779da)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.80...v0.16.81)

## 🐛 Bug Fixes

- reconcile declared recovery and mail services on owned servers ([6600971](https://github.com/stacksjs/ts-cloud/commit/6600971)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.81 ([a8c14a4](https://github.com/stacksjs/ts-cloud/commit/a8c14a4)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.79...v0.16.80)

## 🐛 Bug Fixes

- provision private encrypted recovery backups ([0c55ac9](https://github.com/stacksjs/ts-cloud/commit/0c55ac9)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.80 ([ff9556b](https://github.com/stacksjs/ts-cloud/commit/ff9556b)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.78...v0.16.79)

## 🐛 Bug Fixes

- keep the managed Bun runtime outside protected homes ([f0d44db](https://github.com/stacksjs/ts-cloud/commit/f0d44db)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.79 ([cedce8c](https://github.com/stacksjs/ts-cloud/commit/cedce8c)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.77...v0.16.78)

## 🐛 Bug Fixes

- load the site environment before starting daemons ([69183af](https://github.com/stacksjs/ts-cloud/commit/69183af)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.78 ([b2cc150](https://github.com/stacksjs/ts-cloud/commit/b2cc150)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.76...v0.16.77)

## 🐛 Bug Fixes

- resolve relative daemon executables for systemd ([351024e](https://github.com/stacksjs/ts-cloud/commit/351024e)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.77 ([7ddaaab](https://github.com/stacksjs/ts-cloud/commit/7ddaaab)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.75...v0.16.76)

## 🐛 Bug Fixes

- preserve resolved values in release pre-start environments ([3168743](https://github.com/stacksjs/ts-cloud/commit/3168743)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.76 ([3ba880a](https://github.com/stacksjs/ts-cloud/commit/3ba880a)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.74...v0.16.75)

## 🐛 Bug Fixes

- enforce password authentication for owned PostgreSQL installations ([6beac7d](https://github.com/stacksjs/ts-cloud/commit/6beac7d)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.75 ([852575f](https://github.com/stacksjs/ts-cloud/commit/852575f)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.73...v0.16.74)

## 🐛 Bug Fixes

- activate managed database tools before release pre-start commands ([ff3e989](https://github.com/stacksjs/ts-cloud/commit/ff3e989)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.74 ([93bed88](https://github.com/stacksjs/ts-cloud/commit/93bed88)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.72...v0.16.73)

## 🐛 Bug Fixes

- retain residency evidence from the legacy provider response ([f746bcb](https://github.com/stacksjs/ts-cloud/commit/f746bcb)) _(by Chris <chris@stacksjs.com>)_
- enforce residency when provisioning dedicated enterprise hosts ([63d5e99](https://github.com/stacksjs/ts-cloud/commit/63d5e99)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.73 ([d611bc2](https://github.com/stacksjs/ts-cloud/commit/d611bc2)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.71...v0.16.72)

## 🐛 Bug Fixes

- hide other tenants from isolated runtime namespaces ([3f39c7e](https://github.com/stacksjs/ts-cloud/commit/3f39c7e)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.72 ([1e82075](https://github.com/stacksjs/ts-cloud/commit/1e82075)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.69...v0.16.70)

## 🐛 Bug Fixes

- honor release-local background runtimes ([64ab19d](https://github.com/stacksjs/ts-cloud/commit/64ab19d)) _(by Chris Breuer <chris@stacksjs.com>)_ ([#197](https://github.com/stacksjs/ts-cloud/issues/197))

## 🔧 Chores

- release v0.16.70 ([dd89a99](https://github.com/stacksjs/ts-cloud/commit/dd89a99)) _(by Chris Breuer <chris@stacksjs.com>)_

## Contributors

- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.67...v0.16.68)

## 🐛 Bug Fixes

- **storage**: support native R2 clients and preserve binary downloads ([00b70e0](https://github.com/stacksjs/ts-cloud/commit/00b70e0)) _(by Chris <chris@stacksjs.com>)_
- **mail**: make DNSBL rejection an explicit provisioning policy ([b3811e6](https://github.com/stacksjs/ts-cloud/commit/b3811e6)) _(by Chris Breuer <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.68 ([19edea3](https://github.com/stacksjs/ts-cloud/commit/19edea3)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_
- _Chris Breuer <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.66...v0.16.67)

## ✨ Features

- **deploy**: share stx's client bundle cache across releases ([0bf4593](https://github.com/stacksjs/ts-cloud/commit/0bf4593)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.67 ([b525d83](https://github.com/stacksjs/ts-cloud/commit/b525d83)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.65...v0.16.66)

## 🐛 Bug Fixes

- reject incomplete sandbox policy state reads ([4ce3c7d](https://github.com/stacksjs/ts-cloud/commit/4ce3c7d)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_
- converge scoped Chrome sandbox policies for managed jobs ([fc0364f](https://github.com/stacksjs/ts-cloud/commit/fc0364f)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.66 ([9e163ef](https://github.com/stacksjs/ts-cloud/commit/9e163ef)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.64...v0.16.65)

## 🐛 Bug Fixes

- **boxes**: drain only service main processes ([cce4290](https://github.com/stacksjs/ts-cloud/commit/cce4290)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.65 ([6067a2e](https://github.com/stacksjs/ts-cloud/commit/6067a2e)) _(by Chris Breuer <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris Breuer <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.63...v0.16.64)

## ✨ Features

- **boxes**: restart a changed draining service after its current work ([a724e37](https://github.com/stacksjs/ts-cloud/commit/a724e37)) _(by Chris <chris@stacksjs.com>)_

## 🐛 Bug Fixes

- **boxes**: pin an adopted box's host key before the first command ([c69f9bf](https://github.com/stacksjs/ts-cloud/commit/c69f9bf)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.64 ([153bee2](https://github.com/stacksjs/ts-cloud/commit/153bee2)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.62...v0.16.63)

## 🐛 Bug Fixes

- **hetzner**: send firewall targets as { server: { id } } ([4e0035f](https://github.com/stacksjs/ts-cloud/commit/4e0035f)) _(by Chris <chris@stacksjs.com>)_

## 💚 Continuous Integration

- **release**: publish again until npm shows every package ([a387dc6](https://github.com/stacksjs/ts-cloud/commit/a387dc6)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.63 ([55ca4ca](https://github.com/stacksjs/ts-cloud/commit/55ca4ca)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.61...v0.16.62)

## 🐛 Bug Fixes

- **boxes**: give pantry's Chrome its sandbox and floor only real installs ([198c375](https://github.com/stacksjs/ts-cloud/commit/198c375)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.62 ([a103a33](https://github.com/stacksjs/ts-cloud/commit/a103a33)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.60...v0.16.61)

## 🐛 Bug Fixes

- **boxes**: put pantry packages on PATH only when a box declares some ([123fbb8](https://github.com/stacksjs/ts-cloud/commit/123fbb8)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.61 ([f61c1ce](https://github.com/stacksjs/ts-cloud/commit/f61c1ce)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.59...v0.16.60)

## ✨ Features

- **boxes**: resize a declared box after draining its services ([cdb5cb9](https://github.com/stacksjs/ts-cloud/commit/cdb5cb9)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.60 ([50fb25c](https://github.com/stacksjs/ts-cloud/commit/50fb25c)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.58...v0.16.59)

## ✨ Features

- **boxes**: declared machines converged through pantry and user units ([3cf451d](https://github.com/stacksjs/ts-cloud/commit/3cf451d)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.59 ([60b29dd](https://github.com/stacksjs/ts-cloud/commit/60b29dd)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.57...v0.16.58)

## 🐛 Bug Fixes

- scope rollback runtime hooks and preserve webmail permissions ([74adbc8](https://github.com/stacksjs/ts-cloud/commit/74adbc8)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.58 ([eed357b](https://github.com/stacksjs/ts-cloud/commit/eed357b)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.56...v0.16.57)

## 🐛 Bug Fixes

- resolve scp SSH transport through PATH ([b050088](https://github.com/stacksjs/ts-cloud/commit/b050088)) _(by Chris <chris@stacksjs.com>)_

## 📝 Documentation

- **compute**: correct storage integration heading level ([68710cc](https://github.com/stacksjs/ts-cloud/commit/68710cc)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.57 ([144684a](https://github.com/stacksjs/ts-cloud/commit/144684a)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.55...v0.16.56)

## Fixes

- Isolate the root recovery view from shared mount propagation and verify filesystem identity before reclaiming deployment duplicates.
- Exercise the actual storage agent in a Linux mount namespace to protect deployment data during cleanup.

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.54...v0.16.55)

## Fixes

- Configure external deployment-storage locks and systemd consumers through typed cloud configuration.
- Allow safe policy updates without relocating active deployment storage.

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.53...v0.16.54)

## Fixes

- Persist verified deployment mounts incrementally and flush the staged copy before activation.
- Keep storage-failure alerts within webhook message limits when many mounts fail together.

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.52...v0.16.53)

## Features

- Apply typed Hetzner server resizing, persistent volumes and deployment storage with cloud apply.
- Migrate releases and deployment backups online with checksum verification, deployment locks, persistent mounts and application health comparisons.
- Report per-filesystem usage and mount health in monitoring, telemetry and the dashboard.

## Fixes

- Resolve webhook secrets from protected server env files, escape notification payloads, and retry failed alert deliveries.

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.51...v0.16.52)

## 🐛 Bug Fixes

- preserve active Bun cache extraction directories ([abc3640](https://github.com/stacksjs/ts-cloud/commit/abc3640)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.52 ([93ca81b](https://github.com/stacksjs/ts-cloud/commit/93ca81b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.50...v0.16.51)

## ✨ Features

- **mail**: configure attachment limits and undo send defaults ([7a8bc65](https://github.com/stacksjs/ts-cloud/commit/7a8bc65)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.51 ([339ede5](https://github.com/stacksjs/ts-cloud/commit/339ede5)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.49...v0.16.50)

## ✨ Features

- **mail**: manage webmail routes and TLS through cloud configuration ([d940531](https://github.com/stacksjs/ts-cloud/commit/d940531)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.50 ([616f87c](https://github.com/stacksjs/ts-cloud/commit/616f87c)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.48...v0.16.49)

## 🐛 Bug Fixes

- **rpx**: name dns-01 in a wildcard renewal unit's description ([e061264](https://github.com/stacksjs/ts-cloud/commit/e061264)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.49 ([e587afa](https://github.com/stacksjs/ts-cloud/commit/e587afa)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.47...v0.16.48)

## ✨ Features

- **rpx**: site aliases, including a wildcard with its own dns-01 certificate ([82712b1](https://github.com/stacksjs/ts-cloud/commit/82712b1)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.48 ([505737e](https://github.com/stacksjs/ts-cloud/commit/505737e)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.46...v0.16.47)

## ✨ Features

- **core**: declare cloud.previews in the config type ([d78941d](https://github.com/stacksjs/ts-cloud/commit/d78941d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.47 ([82bc879](https://github.com/stacksjs/ts-cloud/commit/82bc879)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.45...v0.16.46)

## ✨ Features

- **dns**: remove one host's address records ([16dff0e](https://github.com/stacksjs/ts-cloud/commit/16dff0e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.46 ([086d434](https://github.com/stacksjs/ts-cloud/commit/086d434)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.44...v0.16.45)

## ✨ Features

- **fly**: deploy to Fly.io Machines ([b2960fe](https://github.com/stacksjs/ts-cloud/commit/b2960fe)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#1044](https://github.com/stacksjs/ts-cloud/issues/1044))

## 🔧 Chores

- release v0.16.45 ([ab8edf1](https://github.com/stacksjs/ts-cloud/commit/ab8edf1)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.43...v0.16.44)

## ✨ Features

- **bedrock**: stream the Converse API ([7f250ce](https://github.com/stacksjs/ts-cloud/commit/7f250ce)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.44 ([74d6e74](https://github.com/stacksjs/ts-cloud/commit/74d6e74)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.42...v0.16.43)

## ✨ Features

- **dns**: declare a zone's tiered cache ([d7ae40d](https://github.com/stacksjs/ts-cloud/commit/d7ae40d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.43 ([48fd1ad](https://github.com/stacksjs/ts-cloud/commit/48fd1ad)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.41...v0.16.42)

## ✨ Features

- **workers**: deploy Cloudflare Workers with R2 bindings and custom domains ([4275175](https://github.com/stacksjs/ts-cloud/commit/4275175)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📝 Documentation

- **cloudflare**: declaring Workers with R2 bindings and custom domains ([2248288](https://github.com/stacksjs/ts-cloud/commit/2248288)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.42 ([bea011a](https://github.com/stacksjs/ts-cloud/commit/bea011a)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.40...v0.16.41)

## ✨ Features

- **ec2**: key pairs, self-terminating machines and disk sizes at launch ([dddd86a](https://github.com/stacksjs/ts-cloud/commit/dddd86a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.41 ([cda7399](https://github.com/stacksjs/ts-cloud/commit/cda7399)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.39...v0.16.40)

## ✨ Features

- **r2**: provision Cloudflare R2 buckets with custom domains on deploy ([f6b0e5e](https://github.com/stacksjs/ts-cloud/commit/f6b0e5e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📝 Documentation

- **cloudflare**: declaring R2 buckets with custom domains ([919eac2](https://github.com/stacksjs/ts-cloud/commit/919eac2)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.40 ([fb2768f](https://github.com/stacksjs/ts-cloud/commit/fb2768f)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.38...v0.16.39)

## 🐛 Bug Fixes

- **bedrock**: type Converse as Converse, and request model access through APIs that exist ([02a3f75](https://github.com/stacksjs/ts-cloud/commit/02a3f75)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.39 ([1c36aa2](https://github.com/stacksjs/ts-cloud/commit/1c36aa2)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.37...v0.16.38)

## 🐛 Bug Fixes

- **bedrock**: sign runtime requests as AWS scopes them and decode the event streams ([0d8a61c](https://github.com/stacksjs/ts-cloud/commit/0d8a61c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.38 ([24c9b09](https://github.com/stacksjs/ts-cloud/commit/24c9b09)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.36...v0.16.37)

## 🐛 Bug Fixes

- **compute**: launch the jump box from the region's own Amazon Linux, with no key pair it never needed ([8a25284](https://github.com/stacksjs/ts-cloud/commit/8a25284)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#2862](https://github.com/stacksjs/ts-cloud/issues/2862))

## 🔧 Chores

- release v0.16.37 ([9a7ff75](https://github.com/stacksjs/ts-cloud/commit/9a7ff75)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.35...v0.16.36)

## ✨ Features

- **s3**: list one level of a bucket with a delimiter ([3093104](https://github.com/stacksjs/ts-cloud/commit/3093104)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.36 ([3dfa2a1](https://github.com/stacksjs/ts-cloud/commit/3dfa2a1)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.34...v0.16.35)

## 🐛 Bug Fixes

- **backups**: run ts-backups start, its actual backup command ([24f5228](https://github.com/stacksjs/ts-cloud/commit/24f5228)) _(by Chris <chrisbreuer93@gmail.com>)_
- **types**: typecheck workspace packages against their sources ([cfb2913](https://github.com/stacksjs/ts-cloud/commit/cfb2913)) _(by Chris <chrisbreuer93@gmail.com>)_

## ✅ Tests

- make the timing-sensitive tests deterministic under load ([78fe320](https://github.com/stacksjs/ts-cloud/commit/78fe320)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.35 ([6638c06](https://github.com/stacksjs/ts-cloud/commit/6638c06)) _(by Chris <chrisbreuer93@gmail.com>)_
- **lint**: drop unused imports ([852edca](https://github.com/stacksjs/ts-cloud/commit/852edca)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.33...v0.16.34)

## ✨ Features

- **rollback**: --all and --only-if-live, so a failed deploy can undo itself ([b3a87c2](https://github.com/stacksjs/ts-cloud/commit/b3a87c2)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.34 ([535beda](https://github.com/stacksjs/ts-cloud/commit/535beda)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.32...v0.16.33)

## 🐛 Bug Fixes

- **rollback**: go back to the release the deploy replaced, and check it first ([3b4eb25](https://github.com/stacksjs/ts-cloud/commit/3b4eb25)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.33 ([aaeace2](https://github.com/stacksjs/ts-cloud/commit/aaeace2)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.31...v0.16.32)

## 🐛 Bug Fixes

- **deploy**: a failed cutover always puts the previous release back ([45a31fe](https://github.com/stacksjs/ts-cloud/commit/45a31fe)) _(by Chris <chrisbreuer93@gmail.com>)_
- **test**: keep bun's test discovery out of pantry/ and dist/ ([cb4d82a](https://github.com/stacksjs/ts-cloud/commit/cb4d82a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.32 ([e89aac7](https://github.com/stacksjs/ts-cloud/commit/e89aac7)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.30...v0.16.31)

## 🐛 Bug Fixes

- **deploy**: let a declared memory limit replace the one the box resolved ([10a388d](https://github.com/stacksjs/ts-cloud/commit/10a388d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.31 ([924c4ad](https://github.com/stacksjs/ts-cloud/commit/924c4ad)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.29...v0.16.30)

## 🐛 Bug Fixes

- **cloudfront**: make the config builder's array branches emit valid lists or refuse ([0dfd800](https://github.com/stacksjs/ts-cloud/commit/0dfd800)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.30 ([bba0f8e](https://github.com/stacksjs/ts-cloud/commit/bba0f8e)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.28...v0.16.29)

## 🐛 Bug Fixes

- **cloudfront**: read config origins through one helper and write aliases as CNAMEs ([3fe35ae](https://github.com/stacksjs/ts-cloud/commit/3fe35ae)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.29 ([7ac9ab7](https://github.com/stacksjs/ts-cloud/commit/7ac9ab7)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.27...v0.16.28)

## 🐛 Bug Fixes

- **secrets-manager**: use the profile the client is given ([94a5a5b](https://github.com/stacksjs/ts-cloud/commit/94a5a5b)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.28 ([c82f6f6](https://github.com/stacksjs/ts-cloud/commit/c82f6f6)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.26...v0.16.27)

## 🐛 Bug Fixes

- **cli**: honor the global --profile/--region and name rejected credentials ([6b47380](https://github.com/stacksjs/ts-cloud/commit/6b47380)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.27 ([c957161](https://github.com/stacksjs/ts-cloud/commit/c957161)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.25...v0.16.26)

## 🐛 Bug Fixes

- **cloudfront**: type getDistributionConfig as the raw config it returns ([5d2e921](https://github.com/stacksjs/ts-cloud/commit/5d2e921)) _(by Chris <chrisbreuer93@gmail.com>)_

## ✅ Tests

- **deploy**: stub CloudFront aliases in the shapes the client returns ([b54e387](https://github.com/stacksjs/ts-cloud/commit/b54e387)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.26 ([ab08c40](https://github.com/stacksjs/ts-cloud/commit/ab08c40)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.24...v0.16.25)

## 🐛 Bug Fixes

- **aws**: read CloudFront ETags from headers, aliases as lists, and empty RDS snapshot lists ([6ba740a](https://github.com/stacksjs/ts-cloud/commit/6ba740a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.25 ([2ac9cd9](https://github.com/stacksjs/ts-cloud/commit/2ac9cd9)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.23...v0.16.24)

## 🐛 Bug Fixes

- **aws**: convert parsed XML values only when the number reads back the same ([bd3a256](https://github.com/stacksjs/ts-cloud/commit/bd3a256)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.24 ([209a6d7](https://github.com/stacksjs/ts-cloud/commit/209a6d7)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.22...v0.16.23)

## 🐛 Bug Fixes

- **aws**: parse ElastiCache and IAM responses structurally ([b58fae4](https://github.com/stacksjs/ts-cloud/commit/b58fae4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.23 ([cd08f75](https://github.com/stacksjs/ts-cloud/commit/cd08f75)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.21...v0.16.22)

## 🐛 Bug Fixes

- **aws**: read SNS, SQS, CloudFormation, CloudFront and IAM responses in the shape the parser returns ([b2cbbde](https://github.com/stacksjs/ts-cloud/commit/b2cbbde)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.22 ([6c09f03](https://github.com/stacksjs/ts-cloud/commit/6c09f03)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.20...v0.16.21)

## 🐛 Bug Fixes

- **secrets-manager**: send a ClientRequestToken on updateSecret and putSecretValue ([c45b91a](https://github.com/stacksjs/ts-cloud/commit/c45b91a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.21 ([767cc04](https://github.com/stacksjs/ts-cloud/commit/767cc04)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.19...v0.16.20)

## 🐛 Bug Fixes

- **ses**: read send quota and statistics through the stripped XML root ([3401f95](https://github.com/stacksjs/ts-cloud/commit/3401f95)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.20 ([868c9b3](https://github.com/stacksjs/ts-cloud/commit/868c9b3)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.18...v0.16.19)

## 🐛 Bug Fixes

- **s3**: read bucket configuration getters through the stripped XML root ([528a276](https://github.com/stacksjs/ts-cloud/commit/528a276)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.19 ([67d4328](https://github.com/stacksjs/ts-cloud/commit/67d4328)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.17...v0.16.18)

## ✨ Features

- **cdn**: fail a website bucket over to a replica in another region ([b3b7130](https://github.com/stacksjs/ts-cloud/commit/b3b7130)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#1159](https://github.com/stacksjs/ts-cloud/issues/1159))
- **core**: validate origin groups, tune origin connections, plan bucket failover ([f149d76](https://github.com/stacksjs/ts-cloud/commit/f149d76)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#1159](https://github.com/stacksjs/ts-cloud/issues/1159))

## 🐛 Bug Fixes

- **s3**: read bucket versioning from the unwrapped XML and encode copy keys ([b6934c5](https://github.com/stacksjs/ts-cloud/commit/b6934c5)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#1159](https://github.com/stacksjs/ts-cloud/issues/1159))

## 📝 Documentation

- **cdn**: document bucket failover, connection tuning and validation ([91dcd78](https://github.com/stacksjs/ts-cloud/commit/91dcd78)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#1159](https://github.com/stacksjs/ts-cloud/issues/1159))

## 🔧 Chores

- release v0.16.18 ([98f4a53](https://github.com/stacksjs/ts-cloud/commit/98f4a53)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.16...v0.16.17)

## ✨ Features

- **drivers**: run host cleanup on a timer, after failed deploys, and by disk pressure ([2407a93](https://github.com/stacksjs/ts-cloud/commit/2407a93)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#195](https://github.com/stacksjs/ts-cloud/issues/195))
- **core**: type compute.hostCleanup ([2ce4dac](https://github.com/stacksjs/ts-cloud/commit/2ce4dac)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#195](https://github.com/stacksjs/ts-cloud/issues/195))

## 🐛 Bug Fixes

- **drivers**: prune the release artifact cache from host cleanup ([fd8a0ec](https://github.com/stacksjs/ts-cloud/commit/fd8a0ec)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#194](https://github.com/stacksjs/ts-cloud/issues/194))

## 📝 Documentation

- **config**: document host disk cleanup ([236376a](https://github.com/stacksjs/ts-cloud/commit/236376a)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#195](https://github.com/stacksjs/ts-cloud/issues/195))

## 🔧 Chores

- release v0.16.17 ([2980970](https://github.com/stacksjs/ts-cloud/commit/2980970)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.15...v0.16.16)

## ✨ Features

- **cdn**: fail over to a second origin with failoverOrigin ([054acc3](https://github.com/stacksjs/ts-cloud/commit/054acc3)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#1159](https://github.com/stacksjs/ts-cloud/issues/1159))
- **core**: build CloudFront origin groups for origin failover ([9ff169c](https://github.com/stacksjs/ts-cloud/commit/9ff169c)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#1159](https://github.com/stacksjs/ts-cloud/issues/1159))

## 📝 Documentation

- **cdn**: document CloudFront origin failover as experimental ([ab45187](https://github.com/stacksjs/ts-cloud/commit/ab45187)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#1159](https://github.com/stacksjs/ts-cloud/issues/1159))

## 🔧 Chores

- release v0.16.16 ([7861380](https://github.com/stacksjs/ts-cloud/commit/7861380)) _(by Chris <chrisbreuer93@gmail.com>)_
- run @stacksjs/logsmith, not the unrelated npm 'logsmith' ([96979e5](https://github.com/stacksjs/ts-cloud/commit/96979e5)) _(by Chris <chrisbreuer93@gmail.com>)_
- release through @stacksjs/bumpx, not the unrelated npm 'bumpx' ([6e77dd2](https://github.com/stacksjs/ts-cloud/commit/6e77dd2)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.14...v0.16.15)

## 🐛 Bug Fixes

- **liveness**: stop restarting a unit during its startup, and back off repeated restarts ([4b0bfa1](https://github.com/stacksjs/ts-cloud/commit/4b0bfa1)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.15 ([fa25730](https://github.com/stacksjs/ts-cloud/commit/fa25730)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.13...v0.16.14)

## 🐛 Bug Fixes

- **cdn**: share identical Cloudflare rules across a zone's tenants ([0497d9b](https://github.com/stacksjs/ts-cloud/commit/0497d9b)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.14 ([4f7a2e9](https://github.com/stacksjs/ts-cloud/commit/4f7a2e9)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.12...v0.16.13)

## 🐛 Bug Fixes

- **deploy**: keep stx image variants in shared/ so a release starts warm ([d89dee2](https://github.com/stacksjs/ts-cloud/commit/d89dee2)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.13 ([39ed77b](https://github.com/stacksjs/ts-cloud/commit/39ed77b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.11...v0.16.12)

## 🐛 Bug Fixes

- **dns**: split long TXT values for Route53 ([6ea3ada](https://github.com/stacksjs/ts-cloud/commit/6ea3ada)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.12 ([aa4ca3f](https://github.com/stacksjs/ts-cloud/commit/aa4ca3f)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.10...v0.16.11)

## 🐛 Bug Fixes

- **cdn**: stop one tenant's deploy erasing every other tenant's rules ([41c80c5](https://github.com/stacksjs/ts-cloud/commit/41c80c5)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.11 ([e1a1909](https://github.com/stacksjs/ts-cloud/commit/e1a1909)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.9...v0.16.10)

## 🐛 Bug Fixes

- **dns**: let Porkbun upsert find records below the apex ([060d24b](https://github.com/stacksjs/ts-cloud/commit/060d24b)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.10 ([fbbbecf](https://github.com/stacksjs/ts-cloud/commit/fbbbecf)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.8...v0.16.9)

## 🐛 Bug Fixes

- **queue**: start Stacks workers from the installed package ([791f6e0](https://github.com/stacksjs/ts-cloud/commit/791f6e0)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.9 ([4ca9c13](https://github.com/stacksjs/ts-cloud/commit/4ca9c13)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.7...v0.16.8)

## 🐛 Bug Fixes

- **security**: skip Claude Code worktrees in the pre-deploy scan ([5009244](https://github.com/stacksjs/ts-cloud/commit/5009244)) _(by Chris <chrisbreuer93@gmail.com>)_
- **sqlite**: read the path a Stacks app actually sets ([27032d3](https://github.com/stacksjs/ts-cloud/commit/27032d3)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.8 ([fef10ce](https://github.com/stacksjs/ts-cloud/commit/fef10ce)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.6...v0.16.7)

## 🐛 Bug Fixes

- **ssl**: publish a domain's and its wildcard's DNS challenges together ([5383770](https://github.com/stacksjs/ts-cloud/commit/5383770)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.7 ([e8c7947](https://github.com/stacksjs/ts-cloud/commit/e8c7947)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.5...v0.16.6)

## 🐛 Bug Fixes

- **dns**: copy every value when records share a name, and verify them ([b10cbc5](https://github.com/stacksjs/ts-cloud/commit/b10cbc5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **release**: point the release script at @stacksjs/bumpx ([d70fd2c](https://github.com/stacksjs/ts-cloud/commit/d70fd2c)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.6 ([6d92318](https://github.com/stacksjs/ts-cloud/commit/6d92318)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.4...v0.16.5)

## 🐛 Bug Fixes

- **deploy**: give the port its own, longer wait ([d7a8ce5](https://github.com/stacksjs/ts-cloud/commit/d7a8ce5)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.5 ([cdb4f32](https://github.com/stacksjs/ts-cloud/commit/cdb4f32)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.3...v0.16.4)

## 🐛 Bug Fixes

- **deploy**: check which instance holds the port before trusting the gate ([6620e63](https://github.com/stacksjs/ts-cloud/commit/6620e63)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.4 ([8222aa8](https://github.com/stacksjs/ts-cloud/commit/8222aa8)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.2...v0.16.3)

## 🐛 Bug Fixes

- **deploy**: poll the health gate instead of asking once ([1edf61e](https://github.com/stacksjs/ts-cloud/commit/1edf61e)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.3 ([926703d](https://github.com/stacksjs/ts-cloud/commit/926703d)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.1...v0.16.2)

## 🐛 Bug Fixes

- **rpx**: stop a tenant deploy restarting the shared gateway for nothing ([4b39fe9](https://github.com/stacksjs/ts-cloud/commit/4b39fe9)) _(by Chris <chris@stacksjs.com>)_

## 🔧 Chores

- release v0.16.2 ([27b0d1e](https://github.com/stacksjs/ts-cloud/commit/27b0d1e)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.16.0...v0.16.1)

## 🐛 Bug Fixes

- **hetzner**: raise MaxStartups above what a parallel deploy needs ([d0710ea](https://github.com/stacksjs/ts-cloud/commit/d0710ea)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.1 ([f9446a6](https://github.com/stacksjs/ts-cloud/commit/f9446a6)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.15.1...v0.16.0)

## ✨ Features

- **deploy**: let a site start from an executable, not only a module ([31cd359](https://github.com/stacksjs/ts-cloud/commit/31cd359)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.16.0 ([af7f5a1](https://github.com/stacksjs/ts-cloud/commit/af7f5a1)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.15.0...v0.15.1)

## 🐛 Bug Fixes

- **dns**: say when a managed transform id is not one Cloudflare knows ([bff70a6](https://github.com/stacksjs/ts-cloud/commit/bff70a6)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.15.1 ([3d7075d](https://github.com/stacksjs/ts-cloud/commit/3d7075d)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.14.0...v0.15.0)

## ✨ Features

- **dns**: declare visitor location headers on the zone ([98b7140](https://github.com/stacksjs/ts-cloud/commit/98b7140)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.15.0 ([18ff67d](https://github.com/stacksjs/ts-cloud/commit/18ff67d)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.13.1...v0.14.0)

## ✨ Features

- **dns**: reconcile declared zone settings on every deploy ([49d4120](https://github.com/stacksjs/ts-cloud/commit/49d4120)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.14.0 ([ba38196](https://github.com/stacksjs/ts-cloud/commit/ba38196)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.13.0...v0.13.1)

## 🐛 Bug Fixes

- **porkbun**: read and write nameservers at the domain endpoint ([00f6d5f](https://github.com/stacksjs/ts-cloud/commit/00f6d5f)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.13.1 ([2b1be48](https://github.com/stacksjs/ts-cloud/commit/2b1be48)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.16...v0.13.0)

## ✨ Features

- **dns**: delegate a zone to its provider from config, on deploy ([ed901af](https://github.com/stacksjs/ts-cloud/commit/ed901af)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.13.0 ([6743978](https://github.com/stacksjs/ts-cloud/commit/6743978)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.15...v0.12.16)

## 🐛 Bug Fixes

- **rpx**: a tenant deploy no longer reprovisions the box's gateway ([c046ad1](https://github.com/stacksjs/ts-cloud/commit/c046ad1)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.12.16 ([6b58b32](https://github.com/stacksjs/ts-cloud/commit/6b58b32)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.14...v0.12.15)

## 🐛 Bug Fixes

- **exports**: surface the rpx gateway builders site:move refreshes with ([a822ca7](https://github.com/stacksjs/ts-cloud/commit/a822ca7)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.12.15 ([26fd679](https://github.com/stacksjs/ts-cloud/commit/26fd679)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.13...v0.12.14)

## 🐛 Bug Fixes

- **exports**: surface DEFAULT_RPX_CERTS_DIR for site:move's certificate effects ([b38aee8](https://github.com/stacksjs/ts-cloud/commit/b38aee8)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.12.14 ([4b1fa23](https://github.com/stacksjs/ts-cloud/commit/4b1fa23)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.12...v0.12.13)

## 🐛 Bug Fixes

- **exports**: surface isLocalDatabase, which site:move tells callers to use ([a2e8449](https://github.com/stacksjs/ts-cloud/commit/a2e8449)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.12.13 ([b69fdef](https://github.com/stacksjs/ts-cloud/commit/b69fdef)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.11...v0.12.12)

## ✨ Features

- **ssh**: serve LAN hosts from the box's own certificate authority ([0e0283e](https://github.com/stacksjs/ts-cloud/commit/0e0283e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.12.12 ([6929dd3](https://github.com/stacksjs/ts-cloud/commit/6929dd3)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.10...v0.12.11)

## ✨ Features

- **ssh**: deploy to a Linux host you already own ([0719e68](https://github.com/stacksjs/ts-cloud/commit/0719e68)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **operations**: the inventory read a location Hetzner no longer sends (#193) ([ba6c2f2](https://github.com/stacksjs/ts-cloud/commit/ba6c2f2)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#193](https://github.com/stacksjs/ts-cloud/issues/193), [#193](https://github.com/stacksjs/ts-cloud/issues/193))

## ♻️ Code Refactoring

- **state**: share the driver state and honour the configured state dir ([e6bc13d](https://github.com/stacksjs/ts-cloud/commit/e6bc13d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📝 Documentation

- the ssh provider and the Raspberry Pi guide ([c47448c](https://github.com/stacksjs/ts-cloud/commit/c47448c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- release v0.12.11 ([8f79aa7](https://github.com/stacksjs/ts-cloud/commit/8f79aa7)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Glenn Michael Torregosa <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.7...v0.12.8)

## 🐛 Bug Fixes

- **mail**: provision accounts into the database the server reads ([6e0f6a4](https://github.com/stacksjs/ts-cloud/commit/6e0f6a4)) _(by Chris <chris@stacksjs.com>)_

## 🧹 Chores

- release v0.12.8 ([a82bec1](https://github.com/stacksjs/ts-cloud/commit/a82bec1)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.6...v0.12.7)

## 🚀 Features

- **deploy**: say when postgres is running out of connections ([3c57bc0](https://github.com/stacksjs/ts-cloud/commit/3c57bc0)) _(by Chris <chris@stacksjs.com>)_

## 🧹 Chores

- release v0.12.7 ([38f3c80](https://github.com/stacksjs/ts-cloud/commit/38f3c80)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.5...v0.12.6)

## 🚀 Features

- **deploy**: show the part of the script bash rejected ([7a8fd5a](https://github.com/stacksjs/ts-cloud/commit/7a8fd5a)) _(by Chris <chris@stacksjs.com>)_

## 🧹 Chores

- release v0.12.6 ([c739d74](https://github.com/stacksjs/ts-cloud/commit/c739d74)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.4...v0.12.5)

## 🚀 Features

- **config**: let a project say it has retired a domain ([1232478](https://github.com/stacksjs/ts-cloud/commit/1232478)) _(by Chris <chris@stacksjs.com>)_

## 🐛 Bug Fixes

- **deploy**: stage the remote script instead of running it off stdin ([2fb287f](https://github.com/stacksjs/ts-cloud/commit/2fb287f)) _(by Chris <chris@stacksjs.com>)_

## 🧹 Chores

- release v0.12.5 ([c13b1df](https://github.com/stacksjs/ts-cloud/commit/c13b1df)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.3...v0.12.4)

## 🐛 Bug Fixes

- **deploy**: let the box speak, so the commitment report is worth emitting ([20082c2](https://github.com/stacksjs/ts-cloud/commit/20082c2)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.12.4 ([98af24c](https://github.com/stacksjs/ts-cloud/commit/98af24c)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.2...v0.12.3)

## 🚀 Features

- **deploy**: resolve memoryHigh from the box, and say what it has been promised ([346075a](https://github.com/stacksjs/ts-cloud/commit/346075a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.12.3 ([fab0356](https://github.com/stacksjs/ts-cloud/commit/fab0356)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.1...v0.12.2)

## 🐛 Bug Fixes

- **deploy**: reconcile the implicit template slice so it cannot cap the service ([7f0f614](https://github.com/stacksjs/ts-cloud/commit/7f0f614)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.12.2 ([5bbfed4](https://github.com/stacksjs/ts-cloud/commit/5bbfed4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update all non-major dependencies (#181) ([b05b335](https://github.com/stacksjs/ts-cloud/commit/b05b335)) _(by [renovate[bot] <29139614+renovate[bot]@users.noreply.github.com>](https://github.com/renovate[bot]))_ ([#181](https://github.com/stacksjs/ts-cloud/issues/181), [#181](https://github.com/stacksjs/ts-cloud/issues/181))

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _[renovate[bot] <29139614+renovate[bot]@users.noreply.github.com>](https://github.com/renovate[bot])_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.12.0...v0.12.1)

## 🐛 Bug Fixes

- **pages**: register uploaded hashes so redeploys are incremental ([b65899b](https://github.com/stacksjs/ts-cloud/commit/b65899b)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.12.1 ([16ba63b](https://github.com/stacksjs/ts-cloud/commit/16ba63b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.11.7...v0.12.0)

## 🚀 Features

- **pages**: deploy static sites to Cloudflare Pages ([e9ebc00](https://github.com/stacksjs/ts-cloud/commit/e9ebc00)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: refuse to destroy a server still holding a moved site's rollback (#183) ([d660526](https://github.com/stacksjs/ts-cloud/commit/d660526)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#183](https://github.com/stacksjs/ts-cloud/issues/183), [#183](https://github.com/stacksjs/ts-cloud/issues/183))

## 🐛 Bug Fixes

- **db**: name a dump once, so the file written is the file reported (#186) ([1c7bc9b](https://github.com/stacksjs/ts-cloud/commit/1c7bc9b)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#186](https://github.com/stacksjs/ts-cloud/issues/186), [#186](https://github.com/stacksjs/ts-cloud/issues/186))
- **ui**: stop passing a type argument to a chart helper that has none (#185) ([ffe7a10](https://github.com/stacksjs/ts-cloud/commit/ffe7a10)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#185](https://github.com/stacksjs/ts-cloud/issues/185), [#185](https://github.com/stacksjs/ts-cloud/issues/185))

## 🧪 Tests

- **fleet**: prove the database and hostname halves of a transfer on real machines (#184) ([7e5165e](https://github.com/stacksjs/ts-cloud/commit/7e5165e)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#184](https://github.com/stacksjs/ts-cloud/issues/184), [#184](https://github.com/stacksjs/ts-cloud/issues/184))

## 🧹 Chores

- release v0.12.0 ([8b82a0d](https://github.com/stacksjs/ts-cloud/commit/8b82a0d)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Glenn Michael Torregosa <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.11.6...v0.11.7)

## 🐛 Bug Fixes

- **cdn**: stop the edge caching a page's SPA fragment under the page's url ([1b72659](https://github.com/stacksjs/ts-cloud/commit/1b72659)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.11.7 ([dd69554](https://github.com/stacksjs/ts-cloud/commit/dd69554)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.11.5...v0.11.6)

## 🚀 Features

- **deploy**: restart a service that is alive but no longer answering ([e6a9b88](https://github.com/stacksjs/ts-cloud/commit/e6a9b88)) _(by Chris <chris@stacksjs.com>)_

## 🧹 Chores

- release v0.11.6 ([2cf1d86](https://github.com/stacksjs/ts-cloud/commit/2cf1d86)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.11.4...v0.11.5)

## 🚀 Features

- **mail**: MTA-STS, both halves of it ([18c6c95](https://github.com/stacksjs/ts-cloud/commit/18c6c95)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.11.5 ([e8c8a87](https://github.com/stacksjs/ts-cloud/commit/e8c8a87)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.11.3...v0.11.4)

## 🐛 Bug Fixes

- **types**: let a project actually configure emailObfuscation ([fc7e0a7](https://github.com/stacksjs/ts-cloud/commit/fc7e0a7)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.11.4 ([c7f1d61](https://github.com/stacksjs/ts-cloud/commit/c7f1d61)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.11.2...v0.11.3)

## 🚀 Features

- **cloudflare**: stop the edge rewriting the origin's HTML ([b698819](https://github.com/stacksjs/ts-cloud/commit/b698819)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.11.3 ([385696b](https://github.com/stacksjs/ts-cloud/commit/385696b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.11.1...v0.11.2)

## 🐛 Bug Fixes

- **cloudflare**: never proxy a host the edge has no certificate for ([caf48f3](https://github.com/stacksjs/ts-cloud/commit/caf48f3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dns**: five faults a real zone migration found that tests did not ([06d063c](https://github.com/stacksjs/ts-cloud/commit/06d063c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: fail generate when the template does not validate ([03649af](https://github.com/stacksjs/ts-cloud/commit/03649af)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.11.2 ([27d51d8](https://github.com/stacksjs/ts-cloud/commit/27d51d8)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.11.0...v0.11.1)

## 🐛 Bug Fixes

- **dns**: let a migration be reviewed before it is credentialed ([371e9c4](https://github.com/stacksjs/ts-cloud/commit/371e9c4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧪 Tests

- **compute**: prove appUpdates reaches both boot paths ([a5cf817](https://github.com/stacksjs/ts-cloud/commit/a5cf817)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.11.1 ([cc6d44a](https://github.com/stacksjs/ts-cloud/commit/cc6d44a)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.10.0...v0.11.0)

## 🚀 Features

- **compute**: keep deployed tools updated, natively ([71d95e1](https://github.com/stacksjs/ts-cloud/commit/71d95e1)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.11.0 ([79fbde5](https://github.com/stacksjs/ts-cloud/commit/79fbde5)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.9.4...v0.10.0)

## 🚀 Features

- **dns**: migrate a whole zone onto Cloudflare, records and all ([d4c2222](https://github.com/stacksjs/ts-cloud/commit/d4c2222)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mail**: a mail server, and the same binary as the local mail trap ([b86701c](https://github.com/stacksjs/ts-cloud/commit/b86701c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: move a deployed site to another server (#176) ([fd77d10](https://github.com/stacksjs/ts-cloud/commit/fd77d10)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#176](https://github.com/stacksjs/ts-cloud/issues/176), [#176](https://github.com/stacksjs/ts-cloud/issues/176))
- **consolidation**: report an attach's credential radius, and rename a server in place (#175) ([3fc683e](https://github.com/stacksjs/ts-cloud/commit/3fc683e)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#175](https://github.com/stacksjs/ts-cloud/issues/175), [#175](https://github.com/stacksjs/ts-cloud/issues/175))

## 🐛 Bug Fixes

- **mail**: a catcher that actually catches ([c20592e](https://github.com/stacksjs/ts-cloud/commit/c20592e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: carry a site's TLS material when it moves (#179) ([80d6625](https://github.com/stacksjs/ts-cloud/commit/80d6625)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#179](https://github.com/stacksjs/ts-cloud/issues/179), [#179](https://github.com/stacksjs/ts-cloud/issues/179))
- **test**: give the last three dashboard integrations a real timeout (#177) ([21db7bb](https://github.com/stacksjs/ts-cloud/commit/21db7bb)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#177](https://github.com/stacksjs/ts-cloud/issues/177), [#177](https://github.com/stacksjs/ts-cloud/issues/177))
- **fleet**: carry the on-box database when a site moves (#178) ([2150915](https://github.com/stacksjs/ts-cloud/commit/2150915)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#178](https://github.com/stacksjs/ts-cloud/issues/178), [#178](https://github.com/stacksjs/ts-cloud/issues/178))
- **deploy**: keep SQLite across deploys, and preflight an attached host's services (#174) ([2973082](https://github.com/stacksjs/ts-cloud/commit/2973082)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#174](https://github.com/stacksjs/ts-cloud/issues/174), [#174](https://github.com/stacksjs/ts-cloud/issues/174))

## 📚 Documentation

- **mail**: the mail server on the landing page ([28928f5](https://github.com/stacksjs/ts-cloud/commit/28928f5)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧪 Tests

- **fleet**: run site:move against two real machines (#180) ([0782fcd](https://github.com/stacksjs/ts-cloud/commit/0782fcd)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#180](https://github.com/stacksjs/ts-cloud/issues/180), [#180](https://github.com/stacksjs/ts-cloud/issues/180))

## 🧹 Chores

- release v0.10.0 ([78aaa96](https://github.com/stacksjs/ts-cloud/commit/78aaa96)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Glenn Michael Torregosa <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.9.3...v0.9.4)

## ⚡ Performance Improvements

- **build**: minify the library, as the executables already were ([f571afb](https://github.com/stacksjs/ts-cloud/commit/f571afb)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.9.4 ([4ef367c](https://github.com/stacksjs/ts-cloud/commit/4ef367c)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.9.2...v0.9.3)

## 🐛 Bug Fixes

- **deploy**: allocate site ports per box, so a second attach cannot collide (#170) ([cfc2dc6](https://github.com/stacksjs/ts-cloud/commit/cfc2dc6)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#170](https://github.com/stacksjs/ts-cloud/issues/170), [#170](https://github.com/stacksjs/ts-cloud/issues/170))

## ⚡ Performance Improvements

- **build**: stop shipping the same code twice, in the dashboard and the bins ([1573ba0](https://github.com/stacksjs/ts-cloud/commit/1573ba0)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📚 Documentation

- **cloud**: say what attaching does to a credential's blast radius (#171) ([71c7046](https://github.com/stacksjs/ts-cloud/commit/71c7046)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#171](https://github.com/stacksjs/ts-cloud/issues/171), [#171](https://github.com/stacksjs/ts-cloud/issues/171))

## 🧹 Chores

- release v0.9.3 ([b50b580](https://github.com/stacksjs/ts-cloud/commit/b50b580)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Glenn Michael Torregosa <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.9.1...v0.9.2)

## 🚀 Features

- **dns**: declare mail and verification records in config ([3eb3d0d](https://github.com/stacksjs/ts-cloud/commit/3eb3d0d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.9.2 ([9466328](https://github.com/stacksjs/ts-cloud/commit/9466328)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.9.0...v0.9.1)

## 🐛 Bug Fixes

- **exports**: surface CloudflareProvider from the package root ([5f6f969](https://github.com/stacksjs/ts-cloud/commit/5f6f969)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.9.1 ([23258b5](https://github.com/stacksjs/ts-cloud/commit/23258b5)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.8.3...v0.9.0)

## 🚀 Features

- **cloudflare**: manage the proxy CDN, zone settings, and cache rules ([dfe675d](https://github.com/stacksjs/ts-cloud/commit/dfe675d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **cloudflare,acme**: correct DNS readiness check and cache rule overlap ([a817a79](https://github.com/stacksjs/ts-cloud/commit/a817a79)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.9.0 ([53fb6b4](https://github.com/stacksjs/ts-cloud/commit/53fb6b4)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.8.2...v0.8.3)

## 🐛 Bug Fixes

- **exports**: surface gatewayHostnames from the package root ([c93b5e4](https://github.com/stacksjs/ts-cloud/commit/c93b5e4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.8.3 ([bdfe5f5](https://github.com/stacksjs/ts-cloud/commit/bdfe5f5)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.8.1...v0.8.2)

## 🚀 Features

- **rpx**: export gatewayHostnames so DNS publishes exactly what the gateway routes ([61193aa](https://github.com/stacksjs/ts-cloud/commit/61193aa)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.8.2 ([2593c59](https://github.com/stacksjs/ts-cloud/commit/2593c59)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.8.0...v0.8.1)

## 🐛 Bug Fixes

- **deploy**: sort release content candidates ([129fa82](https://github.com/stacksjs/ts-cloud/commit/129fa82)) _(by Chris <chris@stacksjs.com>)_

## 🧹 Chores

- release v0.8.1 ([d7316b9](https://github.com/stacksjs/ts-cloud/commit/d7316b9)) _(by Chris <chris@stacksjs.com>)_

## Contributors

- _Chris <chris@stacksjs.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.126...v0.7.127)

## 🐛 Bug Fixes

- **deploy**: give queue workers, daemons and schedulers a memory ceiling too ([e73cd14](https://github.com/stacksjs/ts-cloud/commit/e73cd14)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.127 ([cc3c754](https://github.com/stacksjs/ts-cloud/commit/cc3c754)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.125...v0.7.126)

## 🚀 Features

- **deploy**: let a site say how long it may take to stop ([75584f0](https://github.com/stacksjs/ts-cloud/commit/75584f0)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.126 ([f83c897](https://github.com/stacksjs/ts-cloud/commit/f83c897)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.124...v0.7.125)

## 🐛 Bug Fixes

- **deploy**: stop demanding DNS credentials for work the deploy will not do ([b50a6ff](https://github.com/stacksjs/ts-cloud/commit/b50a6ff)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.125 ([db9980c](https://github.com/stacksjs/ts-cloud/commit/db9980c)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.123...v0.7.124)

## 🚀 Features

- **deploy**: declare CPU, IO and task priority alongside memory ([3f31915](https://github.com/stacksjs/ts-cloud/commit/3f31915)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.124 ([48b2dee](https://github.com/stacksjs/ts-cloud/commit/48b2dee)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.122...v0.7.123)

## 🐛 Bug Fixes

- **deploy**: let a portless site carry a memory ceiling from config ([0613d93](https://github.com/stacksjs/ts-cloud/commit/0613d93)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.123 ([0e11c02](https://github.com/stacksjs/ts-cloud/commit/0e11c02)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.121...v0.7.122)

## 🐛 Bug Fixes

- **deploy**: gate on the socket, not just on the unit being active ([6c3267d](https://github.com/stacksjs/ts-cloud/commit/6c3267d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.122 ([7c676ec](https://github.com/stacksjs/ts-cloud/commit/7c676ec)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.120...v0.7.121)

## 🐛 Bug Fixes

- **deploy**: refuse a release that would 404, instead of shipping it ([420e0b4](https://github.com/stacksjs/ts-cloud/commit/420e0b4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.121 ([15f9776](https://github.com/stacksjs/ts-cloud/commit/15f9776)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.118...v0.7.119)

## 🐛 Bug Fixes

- **deploy**: support attached compute artifacts cleanly ([c30cd5c](https://github.com/stacksjs/ts-cloud/commit/c30cd5c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.119 ([c54b6b9](https://github.com/stacksjs/ts-cloud/commit/c54b6b9)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.117...v0.7.118)

## 🐛 Bug Fixes

- **deploy**: keep server apps out of bucket pipeline ([d38cae9](https://github.com/stacksjs/ts-cloud/commit/d38cae9)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.118 ([cb69edf](https://github.com/stacksjs/ts-cloud/commit/cb69edf)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.116...v0.7.117)

## ⚡ Performance Improvements

- **hetzner**: cache release uploads by content ([1630c60](https://github.com/stacksjs/ts-cloud/commit/1630c60)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: package shared source roots once ([39be9f4](https://github.com/stacksjs/ts-cloud/commit/39be9f4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.117 ([a472558](https://github.com/stacksjs/ts-cloud/commit/a472558)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.115...v0.7.116)

## 🚀 Features

- **security**: let a project exclude directories from the secret scan ([f05914b](https://github.com/stacksjs/ts-cloud/commit/f05914b)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.116 ([df6d6dc](https://github.com/stacksjs/ts-cloud/commit/df6d6dc)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.114...v0.7.115)

## 🐛 Bug Fixes

- **security**: scan an empty artifact when the deploy ships no files ([9fd0da5](https://github.com/stacksjs/ts-cloud/commit/9fd0da5)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.115 ([e57d442](https://github.com/stacksjs/ts-cloud/commit/e57d442)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.113...v0.7.114)

## 🐛 Bug Fixes

- **deploy**: regenerate the gateway when no site ships a release ([5d245e5](https://github.com/stacksjs/ts-cloud/commit/5d245e5)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.114 ([47e9674](https://github.com/stacksjs/ts-cloud/commit/47e9674)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.112...v0.7.113)

## 🐛 Bug Fixes

- **deploy**: keep gateway-only sites out of the bucket pipeline ([bb7d62f](https://github.com/stacksjs/ts-cloud/commit/bb7d62f)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.113 ([fd3db77](https://github.com/stacksjs/ts-cloud/commit/fd3db77)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.110...v0.7.111)

## 🐛 Bug Fixes

- **rpx-gateway**: stop the gateway crash-looping when something else holds :443 ([29244d4](https://github.com/stacksjs/ts-cloud/commit/29244d4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **s3**: accept multipart responses without the XML envelope ([993197b](https://github.com/stacksjs/ts-cloud/commit/993197b)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.111 ([b791d46](https://github.com/stacksjs/ts-cloud/commit/b791d46)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.109...v0.7.110)

## 🐛 Bug Fixes

- **spend**: stop route detection mislabelling project-wide series ([32dc27e](https://github.com/stacksjs/ts-cloud/commit/32dc27e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.110 ([ce67cbf](https://github.com/stacksjs/ts-cloud/commit/ce67cbf)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.108...v0.7.109)

## 🚀 Features

- cap cloud spend and protect the edge by default ([7dec423](https://github.com/stacksjs/ts-cloud/commit/7dec423)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.109 ([36fbf16](https://github.com/stacksjs/ts-cloud/commit/36fbf16)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.107...v0.7.108)

## 🚀 Features

- **dashboard**: tell a snapshot deploy apart from a broken one ([d719522](https://github.com/stacksjs/ts-cloud/commit/d719522)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: draw the deployed infrastructure as a diagram ([d6f3472](https://github.com/stacksjs/ts-cloud/commit/d6f3472)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **build**: strip the `// @bun` pragma, which makes Bun read bundles as latin-1 ([1fb3f34](https://github.com/stacksjs/ts-cloud/commit/1fb3f34)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: make the cockpit survive being shipped to a real box ([17e1899](https://github.com/stacksjs/ts-cloud/commit/17e1899)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: keep the infrastructure map consistent with the payload it ships ([4bdb498](https://github.com/stacksjs/ts-cloud/commit/4bdb498)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.108 ([ec98cb2](https://github.com/stacksjs/ts-cloud/commit/ec98cb2)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.106...v0.7.107)

## 🚀 Features

- **deploy**: export the egress collection surface ([f52b54f](https://github.com/stacksjs/ts-cloud/commit/f52b54f)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.107 ([0c6a90f](https://github.com/stacksjs/ts-cloud/commit/0c6a90f)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.105...v0.7.106)

## 🚀 Features

- **monitoring**: collect object-storage egress from the apps that serve it ([783f6b4](https://github.com/stacksjs/ts-cloud/commit/783f6b4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **monitoring**: account for bandwidth as rates, period totals, and an allowance ([3a5caef](https://github.com/stacksjs/ts-cloud/commit/3a5caef)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.106 ([7d805dc](https://github.com/stacksjs/ts-cloud/commit/7d805dc)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.104...v0.7.105)

## 🧹 Chores

- release v0.7.105 ([d7c021a](https://github.com/stacksjs/ts-cloud/commit/d7c021a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📄 Miscellaneous

- Revert "feat(dns): provision mail DNS on deploy" ([a3a7399](https://github.com/stacksjs/ts-cloud/commit/a3a7399)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.103...v0.7.104)

## 🚀 Features

- **dns**: provision mail DNS on deploy ([5fe7a19](https://github.com/stacksjs/ts-cloud/commit/5fe7a19)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.104 ([1319183](https://github.com/stacksjs/ts-cloud/commit/1319183)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.102...v0.7.103)

## 🐛 Bug Fixes

- **vitess**: converge interrupted auth rotations ([789b40e](https://github.com/stacksjs/ts-cloud/commit/789b40e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.103 ([63513eb](https://github.com/stacksjs/ts-cloud/commit/63513eb)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.101...v0.7.102)

## 🐛 Bug Fixes

- **vitess**: reload rotated router credentials ([8d10425](https://github.com/stacksjs/ts-cloud/commit/8d10425)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.102 ([853d7e6](https://github.com/stacksjs/ts-cloud/commit/853d7e6)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.100...v0.7.101)

## 🐛 Bug Fixes

- **vitess**: honor configured static password ([f0b5c13](https://github.com/stacksjs/ts-cloud/commit/f0b5c13)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.101 ([ed80c18](https://github.com/stacksjs/ts-cloud/commit/ed80c18)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.99...v0.7.100)

## 🐛 Bug Fixes

- **vitess**: publish serving topology after election ([06f8d88](https://github.com/stacksjs/ts-cloud/commit/06f8d88)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.100 ([79f5552](https://github.com/stacksjs/ts-cloud/commit/79f5552)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.98...v0.7.99)

## 🐛 Bug Fixes

- **pantry**: upgrade the provisioning CLI ([f6d4fb3](https://github.com/stacksjs/ts-cloud/commit/f6d4fb3)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.99 ([c64a8f3](https://github.com/stacksjs/ts-cloud/commit/c64a8f3)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.97...v0.7.98)

## 🐛 Bug Fixes

- **hetzner**: secure remote provisioning ([5c6b6a4](https://github.com/stacksjs/ts-cloud/commit/5c6b6a4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.98 ([6274f70](https://github.com/stacksjs/ts-cloud/commit/6274f70)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.96...v0.7.97)

## 🚀 Features

- **vitess**: provision clusters from the dashboard ([d5b6de5](https://github.com/stacksjs/ts-cloud/commit/d5b6de5)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **dashboard**: restrict Vitess provisioning to admins ([d6bc9e0](https://github.com/stacksjs/ts-cloud/commit/d6bc9e0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: keep database credentials out of releases ([f780422](https://github.com/stacksjs/ts-cloud/commit/f780422)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.97 ([1ab8ebd](https://github.com/stacksjs/ts-cloud/commit/1ab8ebd)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.95...v0.7.96)

## 🐛 Bug Fixes

- **vitess**: make a provisioned cluster actually able to serve ([6b2b0ce](https://github.com/stacksjs/ts-cloud/commit/6b2b0ce)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.96 ([0542ac0](https://github.com/stacksjs/ts-cloud/commit/0542ac0)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.94...v0.7.95)

## 🐛 Bug Fixes

- **tls**: keep gateway ready between ACME challenges ([302f64f](https://github.com/stacksjs/ts-cloud/commit/302f64f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **vitess**: pin mysql to the GA release ts-cloud already installs ([3ed2c5d](https://github.com/stacksjs/ts-cloud/commit/3ed2c5d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.95 ([b3946fa](https://github.com/stacksjs/ts-cloud/commit/b3946fa)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.93...v0.7.94)

## 🚀 Features

- **deploy**: preserve shared state across releases ([1e4b4f4](https://github.com/stacksjs/ts-cloud/commit/1e4b4f4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **vitess**: provision Vitess on-box via services.vitess ([055cda3](https://github.com/stacksjs/ts-cloud/commit/055cda3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **vitess**: add control-plane provisioning and online DDL management ([c88ac34](https://github.com/stacksjs/ts-cloud/commit/c88ac34)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: surface and manage vitess properly ([2a1ab3c](https://github.com/stacksjs/ts-cloud/commit/2a1ab3c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **db**: support vitess as an always-external engine ([31f4e9a](https://github.com/stacksjs/ts-cloud/commit/31f4e9a)) _(by Chris <chrisbreuer93@gmail.com>)_
- export reloadRpxGateway and renewRpxCertificates ([8fe8f39](https://github.com/stacksjs/ts-cloud/commit/8fe8f39)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: plan a workload migration between two servers ([dd8f9ec](https://github.com/stacksjs/ts-cloud/commit/dd8f9ec)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: plan a role swap for a server type that cannot be bought again ([65fa8b5](https://github.com/stacksjs/ts-cloud/commit/65fa8b5)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **vitess**: make provisioning actually work, verified on a real box ([4be1269](https://github.com/stacksjs/ts-cloud/commit/4be1269)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ci**: recognise flags that have a short alias ([a3306c1](https://github.com/stacksjs/ts-cloud/commit/a3306c1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **vitess**: encode the combo topology as the proto vtcombo expects ([5f547c0](https://github.com/stacksjs/ts-cloud/commit/5f547c0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **vitess**: query things that actually exist in vtgate ([d6534e2](https://github.com/stacksjs/ts-cloud/commit/d6534e2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **vitess**: use the flag names Vitess actually accepts ([651fd7c](https://github.com/stacksjs/ts-cloud/commit/651fd7c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **vitess**: resolve the vtctldclient release asset instead of guessing it ([7f61a0d](https://github.com/stacksjs/ts-cloud/commit/7f61a0d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: move attached volumes with the workload ([1b5c7ee](https://github.com/stacksjs/ts-cloud/commit/1b5c7ee)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: park a name on a temporary while two servers swap them ([de49e31](https://github.com/stacksjs/ts-cloud/commit/de49e31)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: derive placement from location now that datacenter is gone ([4ee9419](https://github.com/stacksjs/ts-cloud/commit/4ee9419)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🤖 Continuous Integration

- catch Vitess upstream drift on a schedule ([a237be6](https://github.com/stacksjs/ts-cloud/commit/a237be6)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.94 ([39be2f4](https://github.com/stacksjs/ts-cloud/commit/39be2f4)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.92...v0.7.93)

## ⚡ Performance Improvements

- maintain telemetry source rollups ([6af6ec0](https://github.com/stacksjs/ts-cloud/commit/6af6ec0)) _(by Chris <chrisbreuer93@gmail.com>)_
- stream control plane backups to disk ([14ae18d](https://github.com/stacksjs/ts-cloud/commit/14ae18d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.93 ([f546434](https://github.com/stacksjs/ts-cloud/commit/f546434)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.91...v0.7.92)

## 🐛 Bug Fixes

- preserve dashboard routes on partial deploys ([2c57998](https://github.com/stacksjs/ts-cloud/commit/2c57998)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.92 ([f04016b](https://github.com/stacksjs/ts-cloud/commit/f04016b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.90...v0.7.91)

## 🐛 Bug Fixes

- support state-only attached deploys ([10a0a2d](https://github.com/stacksjs/ts-cloud/commit/10a0a2d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.91 ([f6cd30d](https://github.com/stacksjs/ts-cloud/commit/f6cd30d)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.89...v0.7.90)

## ⚡ Performance Improvements

- reduce dashboard telemetry maintenance ([b44d0a0](https://github.com/stacksjs/ts-cloud/commit/b44d0a0)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.90 ([f487a3a](https://github.com/stacksjs/ts-cloud/commit/f487a3a)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.88...v0.7.89)

## ⚡ Performance Improvements

- add a dedicated Stacks scheduler runtime ([041cc64](https://github.com/stacksjs/ts-cloud/commit/041cc64)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.89 ([881838a](https://github.com/stacksjs/ts-cloud/commit/881838a)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.87...v0.7.88)

## ⚡ Performance Improvements

- ship a dedicated dashboard runtime ([55d6044](https://github.com/stacksjs/ts-cloud/commit/55d6044)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.88 ([7ad1b6f](https://github.com/stacksjs/ts-cloud/commit/7ad1b6f)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.86...v0.7.87)

## 🐛 Bug Fixes

- enforce production runtime environments ([88c7906](https://github.com/stacksjs/ts-cloud/commit/88c7906)) _(by Chris <chrisbreuer93@gmail.com>)_

## ⚡ Performance Improvements

- compile the rpx gateway for production ([3d55229](https://github.com/stacksjs/ts-cloud/commit/3d55229)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.87 ([6134201](https://github.com/stacksjs/ts-cloud/commit/6134201)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.85...v0.7.86)

## ♻️ Code Refactoring

- **dns**: make dual-stack DNS driver-agnostic ([c2bc0b2](https://github.com/stacksjs/ts-cloud/commit/c2bc0b2)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.86 ([1aaac38](https://github.com/stacksjs/ts-cloud/commit/1aaac38)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.84...v0.7.85)

## 🚀 Features

- **dns**: publish AAAA records for dual-stack boxes ([96c0517](https://github.com/stacksjs/ts-cloud/commit/96c0517)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.85 ([4f2c2a9](https://github.com/stacksjs/ts-cloud/commit/4f2c2a9)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.83...v0.7.84)

## ⚡ Performance Improvements

- **dashboard**: bound route health probes ([7c7315e](https://github.com/stacksjs/ts-cloud/commit/7c7315e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.84 ([53554f5](https://github.com/stacksjs/ts-cloud/commit/53554f5)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.82...v0.7.83)

## ⚡ Performance Improvements

- **rpx**: limit shared gateway tls state ([c9ed29b](https://github.com/stacksjs/ts-cloud/commit/c9ed29b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **monitoring**: batch host metric collection ([54423e7](https://github.com/stacksjs/ts-cloud/commit/54423e7)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.83 ([99b8615](https://github.com/stacksjs/ts-cloud/commit/99b8615)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.81...v0.7.82)

## 🐛 Bug Fixes

- **dashboard**: prune stale tenant routes ([a9c16e0](https://github.com/stacksjs/ts-cloud/commit/a9c16e0)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.82 ([6cc7b03](https://github.com/stacksjs/ts-cloud/commit/6cc7b03)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.80...v0.7.81)

## 🐛 Bug Fixes

- **dashboard**: ignore invalid legacy identities ([293a1e3](https://github.com/stacksjs/ts-cloud/commit/293a1e3)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.81 ([93c937c](https://github.com/stacksjs/ts-cloud/commit/93c937c)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.79...v0.7.80)

## 🐛 Bug Fixes

- **hetzner**: isolate concurrent release uploads ([c7fce2c](https://github.com/stacksjs/ts-cloud/commit/c7fce2c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.80 ([1e1c033](https://github.com/stacksjs/ts-cloud/commit/1e1c033)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.78...v0.7.79)

## 🐛 Bug Fixes

- **hetzner**: honor attached server state pins ([9bfc689](https://github.com/stacksjs/ts-cloud/commit/9bfc689)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.79 ([6fc15d0](https://github.com/stacksjs/ts-cloud/commit/6fc15d0)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.77...v0.7.78)

## 🐛 Bug Fixes

- **dashboard**: reconcile stale server instances ([0be1fd2](https://github.com/stacksjs/ts-cloud/commit/0be1fd2)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.78 ([10e5dc4](https://github.com/stacksjs/ts-cloud/commit/10e5dc4)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.76...v0.7.77)

## 🐛 Bug Fixes

- **dashboard**: enforce one instance per server ([195df5d](https://github.com/stacksjs/ts-cloud/commit/195df5d)) _(by Chris <chrisbreuer93@gmail.com>)_

## ⚡ Performance Improvements

- **dashboard**: smooth telemetry collection ([3edc721](https://github.com/stacksjs/ts-cloud/commit/3edc721)) _(by Chris <chrisbreuer93@gmail.com>)_
- **queue**: coordinate idle worker polling ([a86007d](https://github.com/stacksjs/ts-cloud/commit/a86007d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.77 ([599a604](https://github.com/stacksjs/ts-cloud/commit/599a604)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.75...v0.7.76)

## 🐛 Bug Fixes

- **monitoring**: drain route probe responses ([a794e69](https://github.com/stacksjs/ts-cloud/commit/a794e69)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.76 ([18523de](https://github.com/stacksjs/ts-cloud/commit/18523de)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.74...v0.7.75)

## 🐛 Bug Fixes

- **deploy**: validate attached compute targets ([2dc9ee6](https://github.com/stacksjs/ts-cloud/commit/2dc9ee6)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.75 ([a0ac05b](https://github.com/stacksjs/ts-cloud/commit/a0ac05b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.73...v0.7.74)

## 🐛 Bug Fixes

- **security**: distinguish framework paths from secrets ([1754a24](https://github.com/stacksjs/ts-cloud/commit/1754a24)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.74 ([2850418](https://github.com/stacksjs/ts-cloud/commit/2850418)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.72...v0.7.73)

## 🐛 Bug Fixes

- **security**: ignore generated framework backups ([3e46803](https://github.com/stacksjs/ts-cloud/commit/3e46803)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.73 ([75624c3](https://github.com/stacksjs/ts-cloud/commit/75624c3)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.71...v0.7.72)

## ⚡ Performance Improvements

- **monitoring**: use bodyless route probes ([4dfc3a4](https://github.com/stacksjs/ts-cloud/commit/4dfc3a4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.72 ([6b9b6a4](https://github.com/stacksjs/ts-cloud/commit/6b9b6a4)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.70...v0.7.71)

## 🐛 Bug Fixes

- **security**: ignore typed module paths in secret scans ([06a7f96](https://github.com/stacksjs/ts-cloud/commit/06a7f96)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.71 ([4b0b0d7](https://github.com/stacksjs/ts-cloud/commit/4b0b0d7)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.69...v0.7.70)

## 🐛 Bug Fixes

- **queue**: wake workers across shared stores ([07dfc18](https://github.com/stacksjs/ts-cloud/commit/07dfc18)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.70 ([73df4bf](https://github.com/stacksjs/ts-cloud/commit/73df4bf)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.68...v0.7.69)

## ⚡ Performance Improvements

- **queue**: wake workers instead of busy polling ([7dfa5ef](https://github.com/stacksjs/ts-cloud/commit/7dfa5ef)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.69 ([f65cac4](https://github.com/stacksjs/ts-cloud/commit/f65cac4)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.67...v0.7.68)

## 🐛 Bug Fixes

- **hetzner**: tolerate concurrent release rollovers ([6d70831](https://github.com/stacksjs/ts-cloud/commit/6d70831)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.68 ([a5183c7](https://github.com/stacksjs/ts-cloud/commit/a5183c7)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.66...v0.7.67)

## 🐛 Bug Fixes

- **dns**: validate and normalize Route53 records ([9beec7c](https://github.com/stacksjs/ts-cloud/commit/9beec7c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.67 ([4306e8a](https://github.com/stacksjs/ts-cloud/commit/4306e8a)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.65...v0.7.66)

## 🐛 Bug Fixes

- **dashboard**: recover from stale local package pins ([91322d7](https://github.com/stacksjs/ts-cloud/commit/91322d7)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.66 ([1d9b38f](https://github.com/stacksjs/ts-cloud/commit/1d9b38f)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.64...v0.7.65)

## 🐛 Bug Fixes

- **security**: distinguish source digests from secrets ([9434ac5](https://github.com/stacksjs/ts-cloud/commit/9434ac5)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.65 ([e9fc4e1](https://github.com/stacksjs/ts-cloud/commit/e9fc4e1)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.63...v0.7.64)

## 🚀 Features

- **hetzner**: add historical server monitoring ([c73950c](https://github.com/stacksjs/ts-cloud/commit/c73950c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: automate guarded host operations ([62aad65](https://github.com/stacksjs/ts-cloud/commit/62aad65)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: add historical host observability ([ceef84b](https://github.com/stacksjs/ts-cloud/commit/ceef84b)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **dashboard**: reconcile attached site ownership ([50a78a1](https://github.com/stacksjs/ts-cloud/commit/50a78a1)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.64 ([314352d](https://github.com/stacksjs/ts-cloud/commit/314352d)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.62...v0.7.63)

## 🐛 Bug Fixes

- **deploy**: decide 'is this release live' when the trap fires, not when it is armed ([658570c](https://github.com/stacksjs/ts-cloud/commit/658570c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.63 ([5fafb7b](https://github.com/stacksjs/ts-cloud/commit/5fafb7b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.61...v0.7.62)

## 🐛 Bug Fixes

- **deploy**: resolve both paths before deciding a release is live ([55d0617](https://github.com/stacksjs/ts-cloud/commit/55d0617)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.62 ([4b1a9ea](https://github.com/stacksjs/ts-cloud/commit/4b1a9ea)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.60...v0.7.61)

## 🐛 Bug Fixes

- **deploy**: serialize deploys per site, and never wipe the live release ([ce56314](https://github.com/stacksjs/ts-cloud/commit/ce56314)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.61 ([66fee88](https://github.com/stacksjs/ts-cloud/commit/66fee88)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.59...v0.7.60)

## 🚀 Features

- **config**: make the local state directory configurable ([e94648a](https://github.com/stacksjs/ts-cloud/commit/e94648a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **cache**: stop creating the template cache directory at import time ([43bbb1c](https://github.com/stacksjs/ts-cloud/commit/43bbb1c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.60 ([0da7625](https://github.com/stacksjs/ts-cloud/commit/0da7625)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.58...v0.7.59)

## 🐛 Bug Fixes

- **porkbun**: clear the parking ALIAS so apex A records persist ([6847bb4](https://github.com/stacksjs/ts-cloud/commit/6847bb4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.59 ([e68e847](https://github.com/stacksjs/ts-cloud/commit/e68e847)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.57...v0.7.58)

## 🧪 Tests

- **security**: give the dashboard integration test a real timeout ([e9386f6](https://github.com/stacksjs/ts-cloud/commit/e9386f6)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.58 ([9820f71](https://github.com/stacksjs/ts-cloud/commit/9820f71)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.56...v0.7.57)

## 🚀 Features

- **cloudfront**: add protected media delivery ([897ff59](https://github.com/stacksjs/ts-cloud/commit/897ff59)) _(by Chris <chrisbreuer93@gmail.com>)_
- **media**: add native delivery signing ([6176f0d](https://github.com/stacksjs/ts-cloud/commit/6176f0d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cost**: add actionable optimization advice ([0e5c12d](https://github.com/stacksjs/ts-cloud/commit/0e5c12d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **resources**: detect real idle resources ([3785591](https://github.com/stacksjs/ts-cloud/commit/3785591)) _(by Chris <chrisbreuer93@gmail.com>)_
- **resources**: add real AWS inventory ([3abf0fb](https://github.com/stacksjs/ts-cloud/commit/3abf0fb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cost**: implement projections trends and egress ([beb8162](https://github.com/stacksjs/ts-cloud/commit/beb8162)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cost**: add cached dimension queries ([b24dc74](https://github.com/stacksjs/ts-cloud/commit/b24dc74)) _(by Chris <chrisbreuer93@gmail.com>)_
- **storage**: complete S3-compatible endpoints ([824bc80](https://github.com/stacksjs/ts-cloud/commit/824bc80)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: operate maintenance and recovery ([e2bc08f](https://github.com/stacksjs/ts-cloud/commit/e2bc08f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **maintenance**: secure platform lifecycle ([c69d555](https://github.com/stacksjs/ts-cloud/commit/c69d555)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: operate regional failover ([b0a975c](https://github.com/stacksjs/ts-cloud/commit/b0a975c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **regions**: orchestrate regional topology ([50352fb](https://github.com/stacksjs/ts-cloud/commit/50352fb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: manage capacity and placement ([6e97507](https://github.com/stacksjs/ts-cloud/commit/6e97507)) _(by Chris <chrisbreuer93@gmail.com>)_
- **build**: execute isolated remote builds ([0e1d04c](https://github.com/stacksjs/ts-cloud/commit/0e1d04c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **scheduler**: add durable capacity placement ([f765173](https://github.com/stacksjs/ts-cloud/commit/f765173)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: execute reviewed bootstrap plans ([a8dd0e8](https://github.com/stacksjs/ts-cloud/commit/a8dd0e8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: manage fleet enrollment ([0e54a81](https://github.com/stacksjs/ts-cloud/commit/0e54a81)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add fleet onboarding workspace ([e65fac0](https://github.com/stacksjs/ts-cloud/commit/e65fac0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: add strict ssh validation driver ([2d534af](https://github.com/stacksjs/ts-cloud/commit/2d534af)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: add durable server enrollment ([e9a0695](https://github.com/stacksjs/ts-cloud/commit/e9a0695)) _(by Chris <chrisbreuer93@gmail.com>)_
- **storage**: restore replacement volumes ([3018b9a](https://github.com/stacksjs/ts-cloud/commit/3018b9a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **storage**: reconcile compose volumes ([844bd7e](https://github.com/stacksjs/ts-cloud/commit/844bd7e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add persistent volume workspace ([7065ae1](https://github.com/stacksjs/ts-cloud/commit/7065ae1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **storage**: add named and cloud volume drivers ([c0d9e50](https://github.com/stacksjs/ts-cloud/commit/c0d9e50)) _(by Chris <chrisbreuer93@gmail.com>)_
- **storage**: add persistent volume lifecycle ([1922fc7](https://github.com/stacksjs/ts-cloud/commit/1922fc7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **config**: add function-level overrides ([56b5842](https://github.com/stacksjs/ts-cloud/commit/56b5842)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: manage scoped configuration ([3731f80](https://github.com/stacksjs/ts-cloud/commit/3731f80)) _(by Chris <chrisbreuer93@gmail.com>)_
- **config**: migrate configured environment values ([8923a20](https://github.com/stacksjs/ts-cloud/commit/8923a20)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add scoped configuration workspace ([dfa08d5](https://github.com/stacksjs/ts-cloud/commit/dfa08d5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose unified configuration workflows ([c9c03be](https://github.com/stacksjs/ts-cloud/commit/c9c03be)) _(by Chris <chrisbreuer93@gmail.com>)_
- **config**: unify resolution and secret backends ([c7f514d](https://github.com/stacksjs/ts-cloud/commit/c7f514d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **config**: add scoped configuration model ([aeaeb71](https://github.com/stacksjs/ts-cloud/commit/aeaeb71)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: protect AWS infrastructure ([1addf19](https://github.com/stacksjs/ts-cloud/commit/1addf19)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: protect files and control plane ([99f5716](https://github.com/stacksjs/ts-cloud/commit/99f5716)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: operate recovery workflows ([b98bf40](https://github.com/stacksjs/ts-cloud/commit/b98bf40)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add recovery operations workspace ([8f45d4d](https://github.com/stacksjs/ts-cloud/commit/8f45d4d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose recovery operations ([9871d65](https://github.com/stacksjs/ts-cloud/commit/9871d65)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: restore local databases and volumes ([1565e1b](https://github.com/stacksjs/ts-cloud/commit/1565e1b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: operate managed database snapshots ([f0103fd](https://github.com/stacksjs/ts-cloud/commit/f0103fd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: schedule and verify recovery jobs ([416bf36](https://github.com/stacksjs/ts-cloud/commit/416bf36)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: support encrypted resumable S3 storage ([d86ccd7](https://github.com/stacksjs/ts-cloud/commit/d86ccd7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: add recovery control plane ([c5a23d8](https://github.com/stacksjs/ts-cloud/commit/c5a23d8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: surface data service metrics and state ([4a8d4dc](https://github.com/stacksjs/ts-cloud/commit/4a8d4dc)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: expose complete data lifecycle operations ([d70341f](https://github.com/stacksjs/ts-cloud/commit/d70341f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **data**: restore managed databases safely ([e226cd9](https://github.com/stacksjs/ts-cloud/commit/e226cd9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **data**: operate on-box database runtimes ([21e804a](https://github.com/stacksjs/ts-cloud/commit/21e804a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: operate data service lifecycle ([f6150ea](https://github.com/stacksjs/ts-cloud/commit/f6150ea)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: unify data service operations ([12333d2](https://github.com/stacksjs/ts-cloud/commit/12333d2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose data service lifecycle ([f790018](https://github.com/stacksjs/ts-cloud/commit/f790018)) _(by Chris <chrisbreuer93@gmail.com>)_
- **data**: encrypt service credentials at rest ([e2b88e2](https://github.com/stacksjs/ts-cloud/commit/e2b88e2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **data**: operate managed AWS services ([bba10c2](https://github.com/stacksjs/ts-cloud/commit/bba10c2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **data**: add service lifecycle control plane ([add5c71](https://github.com/stacksjs/ts-cloud/commit/add5c71)) _(by Chris <chrisbreuer93@gmail.com>)_
- **jobs**: reconcile provider schedule state ([e0b9779](https://github.com/stacksjs/ts-cloud/commit/e0b9779)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: manage jobs and workers ([b9eab35](https://github.com/stacksjs/ts-cloud/commit/b9eab35)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: unify jobs and workers workspace ([164d809](https://github.com/stacksjs/ts-cloud/commit/164d809)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: operate schedules and workers ([751d875](https://github.com/stacksjs/ts-cloud/commit/751d875)) _(by Chris <chrisbreuer93@gmail.com>)_
- **jobs**: add durable scheduling control plane ([fd21288](https://github.com/stacksjs/ts-cloud/commit/fd21288)) _(by Chris <chrisbreuer93@gmail.com>)_
- **notifications**: bound and template routed messages ([5b0cb8e](https://github.com/stacksjs/ts-cloud/commit/5b0cb8e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add alerts and health workspace ([a5f0c4b](https://github.com/stacksjs/ts-cloud/commit/a5f0c4b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: operate alerts and health checks ([5b83e07](https://github.com/stacksjs/ts-cloud/commit/5b83e07)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: operate health checks and alerts ([20ff755](https://github.com/stacksjs/ts-cloud/commit/20ff755)) _(by Chris <chrisbreuer93@gmail.com>)_
- **release**: enforce named health gates ([18affe0](https://github.com/stacksjs/ts-cloud/commit/18affe0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **alerts**: persist health and notification lifecycles ([bc516f9](https://github.com/stacksjs/ts-cloud/commit/bc516f9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: control observability collection ([ab87e9c](https://github.com/stacksjs/ts-cloud/commit/ab87e9c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: query and manage telemetry ([18873d7](https://github.com/stacksjs/ts-cloud/commit/18873d7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **telemetry**: configure collection and live tail ([336811d](https://github.com/stacksjs/ts-cloud/commit/336811d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add correlated observability workspace ([80abee4](https://github.com/stacksjs/ts-cloud/commit/80abee4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: query and export telemetry ([5eb37cf](https://github.com/stacksjs/ts-cloud/commit/5eb37cf)) _(by Chris <chrisbreuer93@gmail.com>)_
- **telemetry**: collect correlated provider signals ([5a89965](https://github.com/stacksjs/ts-cloud/commit/5a89965)) _(by Chris <chrisbreuer93@gmail.com>)_
- **telemetry**: persist normalized signals ([1bbdc04](https://github.com/stacksjs/ts-cloud/commit/1bbdc04)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: operate workload diagnostics ([5592c90](https://github.com/stacksjs/ts-cloud/commit/5592c90)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: access runtime diagnostics ([c718be3](https://github.com/stacksjs/ts-cloud/commit/c718be3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: stream runtime diagnostics ([60665f9](https://github.com/stacksjs/ts-cloud/commit/60665f9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **runtime**: add scoped diagnostic access ([6d60ea1](https://github.com/stacksjs/ts-cloud/commit/6d60ea1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add workload runtime explorer ([423c3ed](https://github.com/stacksjs/ts-cloud/commit/423c3ed)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: manage provider workloads ([833b976](https://github.com/stacksjs/ts-cloud/commit/833b976)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose scoped runtime operations ([8a6528d](https://github.com/stacksjs/ts-cloud/commit/8a6528d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **runtime**: execute scoped lifecycle operations ([cd992d4](https://github.com/stacksjs/ts-cloud/commit/cd992d4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **runtime**: discover live provider workloads ([1217b7a](https://github.com/stacksjs/ts-cloud/commit/1217b7a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **runtime**: model provider workloads ([04c4415](https://github.com/stacksjs/ts-cloud/commit/04c4415)) _(by Chris <chrisbreuer93@gmail.com>)_
- **audit**: record every dashboard mutation ([d99b56c](https://github.com/stacksjs/ts-cloud/commit/d99b56c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **infra**: preserve stateful backend data ([ae125b2](https://github.com/stacksjs/ts-cloud/commit/ae125b2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: deploy full-stack container backends ([2c2209a](https://github.com/stacksjs/ts-cloud/commit/2c2209a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **containers**: publish immutable ECR artifacts ([c24a2d4](https://github.com/stacksjs/ts-cloud/commit/c24a2d4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: orchestrate existing frontend backends ([c72598d](https://github.com/stacksjs/ts-cloud/commit/c72598d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fargate**: restrict ALB origins by header ([a6cc294](https://github.com/stacksjs/ts-cloud/commit/a6cc294)) _(by Chris <chrisbreuer93@gmail.com>)_
- **presets**: add existing frontend backend stack ([dcf40b2](https://github.com/stacksjs/ts-cloud/commit/dcf40b2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fargate**: provision load balanced services ([5bda899](https://github.com/stacksjs/ts-cloud/commit/5bda899)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dns**: support external API domain records ([42ebf96](https://github.com/stacksjs/ts-cloud/commit/42ebf96)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: deploy static site API origins ([b14c32d](https://github.com/stacksjs/ts-cloud/commit/b14c32d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: attach private APIs to static sites ([b2e9bfc](https://github.com/stacksjs/ts-cloud/commit/b2e9bfc)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws**: support private lambda url origins ([ba860d0](https://github.com/stacksjs/ts-cloud/commit/ba860d0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cdn**: patch existing distribution origins safely ([ccaa431](https://github.com/stacksjs/ts-cloud/commit/ccaa431)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: manage releases and promotion ([8946def](https://github.com/stacksjs/ts-cloud/commit/8946def)) _(by Chris <chrisbreuer93@gmail.com>)_
- **releases**: add explicit rollback workflow ([f81a066](https://github.com/stacksjs/ts-cloud/commit/f81a066)) _(by Chris <chrisbreuer93@gmail.com>)_
- **releases**: execute durable activation and rollback ([7a101b2](https://github.com/stacksjs/ts-cloud/commit/7a101b2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose unified release lifecycle ([a2e9364](https://github.com/stacksjs/ts-cloud/commit/a2e9364)) _(by Chris <chrisbreuer93@gmail.com>)_
- **releases**: manage promotion from cli ([a030c37](https://github.com/stacksjs/ts-cloud/commit/a030c37)) _(by Chris <chrisbreuer93@gmail.com>)_
- **releases**: define provider activation contract ([5ce292e](https://github.com/stacksjs/ts-cloud/commit/5ce292e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **releases**: persist immutable activation model ([ac9bf4b](https://github.com/stacksjs/ts-cloud/commit/ac9bf4b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **compose**: validate custom template catalogs ([934bbd3](https://github.com/stacksjs/ts-cloud/commit/934bbd3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: operate compose application topology ([9d2098b](https://github.com/stacksjs/ts-cloud/commit/9d2098b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: manage compose applications ([60e3202](https://github.com/stacksjs/ts-cloud/commit/60e3202)) _(by Chris <chrisbreuer93@gmail.com>)_
- **compose**: execute durable service operations ([62d8e7e](https://github.com/stacksjs/ts-cloud/commit/62d8e7e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **compose**: persist application lifecycle ([423ab1f](https://github.com/stacksjs/ts-cloud/commit/423ab1f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **compose**: normalize safe multi-service manifests ([db6e765](https://github.com/stacksjs/ts-cloud/commit/db6e765)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: publish source deployment status ([79ca5bb](https://github.com/stacksjs/ts-cloud/commit/79ca5bb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: reconcile branch lifecycle ([af4a637](https://github.com/stacksjs/ts-cloud/commit/af4a637)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: manage preview environments ([d1cd1f2](https://github.com/stacksjs/ts-cloud/commit/d1cd1f2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: manage preview environments ([a7e7443](https://github.com/stacksjs/ts-cloud/commit/a7e7443)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: manage ttl lifecycle from cli ([a1280c8](https://github.com/stacksjs/ts-cloud/commit/a1280c8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: reconcile ttl cleanup and resources ([f96a5b6](https://github.com/stacksjs/ts-cloud/commit/f96a5b6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: deploy immutable isolated stacks ([3231afb](https://github.com/stacksjs/ts-cloud/commit/3231afb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: reconcile pull request lifecycle ([e184f05](https://github.com/stacksjs/ts-cloud/commit/e184f05)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: persist isolated environment policy ([d5faf12](https://github.com/stacksjs/ts-cloud/commit/d5faf12)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: consume queued deployment jobs ([748b567](https://github.com/stacksjs/ts-cloud/commit/748b567)) _(by Chris <chrisbreuer93@gmail.com>)_
- **queue**: execute scoped deployment commands ([4782633](https://github.com/stacksjs/ts-cloud/commit/4782633)) _(by Chris <chrisbreuer93@gmail.com>)_
- **queue**: run bounded durable workers ([c714903](https://github.com/stacksjs/ts-cloud/commit/c714903)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add live deployment queue console ([0b245da](https://github.com/stacksjs/ts-cloud/commit/0b245da)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: manage durable operation queues ([e49a3da](https://github.com/stacksjs/ts-cloud/commit/e49a3da)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose durable deployment queue ([4b3a822](https://github.com/stacksjs/ts-cloud/commit/4b3a822)) _(by Chris <chrisbreuer93@gmail.com>)_
- **queue**: route deployments through durable jobs ([ade6ffe](https://github.com/stacksjs/ts-cloud/commit/ade6ffe)) _(by Chris <chrisbreuer93@gmail.com>)_
- **queue**: add durable operation orchestration ([d181a5c](https://github.com/stacksjs/ts-cloud/commit/d181a5c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose application onboarding ([1009621](https://github.com/stacksjs/ts-cloud/commit/1009621)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: add reproducible application onboarding ([02a1c55](https://github.com/stacksjs/ts-cloud/commit/02a1c55)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add guided application wizard ([62b9909](https://github.com/stacksjs/ts-cloud/commit/62b9909)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: detect bounded git workspaces ([0cb9353](https://github.com/stacksjs/ts-cloud/commit/0cb9353)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: expose application onboarding APIs ([138e071](https://github.com/stacksjs/ts-cloud/commit/138e071)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: confirm and queue application plans ([6030220](https://github.com/stacksjs/ts-cloud/commit/6030220)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: inspect application sources safely ([5489968](https://github.com/stacksjs/ts-cloud/commit/5489968)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: secure private registry connections ([648e08a](https://github.com/stacksjs/ts-cloud/commit/648e08a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: persist resumable secret-free drafts ([851a9f3](https://github.com/stacksjs/ts-cloud/commit/851a9f3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: add pluggable application plans ([7959880](https://github.com/stacksjs/ts-cloud/commit/7959880)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: audit provider scope and webhook changes ([a3caec7](https://github.com/stacksjs/ts-cloud/commit/a3caec7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose git source automation ([1d52770](https://github.com/stacksjs/ts-cloud/commit/1d52770)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: manage git deployment sources ([6f32179](https://github.com/stacksjs/ts-cloud/commit/6f32179)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add git integrations workspace ([fdc2d2e](https://github.com/stacksjs/ts-cloud/commit/fdc2d2e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: expose git source APIs ([e5d719e](https://github.com/stacksjs/ts-cloud/commit/e5d719e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: manage pinned deploy keys ([238e692](https://github.com/stacksjs/ts-cloud/commit/238e692)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: orchestrate repository connections ([05411bd](https://github.com/stacksjs/ts-cloud/commit/05411bd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: add bounded git workspaces ([868c883](https://github.com/stacksjs/ts-cloud/commit/868c883)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: verify and enqueue git webhooks ([cb58403](https://github.com/stacksjs/ts-cloud/commit/cb58403)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: persist webhook deliveries ([15d742b](https://github.com/stacksjs/ts-cloud/commit/15d742b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: add hosted git adapters ([ab5704d](https://github.com/stacksjs/ts-cloud/commit/ab5704d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: persist encrypted git connections ([4f8629b](https://github.com/stacksjs/ts-cloud/commit/4f8629b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: gate container releases ([d3f409a](https://github.com/stacksjs/ts-cloud/commit/d3f409a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **security**: record container release evidence ([d7a16af](https://github.com/stacksjs/ts-cloud/commit/d7a16af)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add security posture center ([1aeb06f](https://github.com/stacksjs/ts-cloud/commit/1aeb06f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **security**: enforce cli deployment policies ([68ed391](https://github.com/stacksjs/ts-cloud/commit/68ed391)) _(by Chris <chrisbreuer93@gmail.com>)_
- **security**: gate production operations ([229588a](https://github.com/stacksjs/ts-cloud/commit/229588a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **security**: attach sbom and provenance artifacts ([d52c5b8](https://github.com/stacksjs/ts-cloud/commit/d52c5b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **security**: run bounded posture scanners ([a8068a1](https://github.com/stacksjs/ts-cloud/commit/a8068a1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **security**: persist posture findings and gates ([21b9f00](https://github.com/stacksjs/ts-cloud/commit/21b9f00)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: stream scoped automation events ([6949d93](https://github.com/stacksjs/ts-cloud/commit/6949d93)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: add automation token controls ([d2a275e](https://github.com/stacksjs/ts-cloud/commit/d2a275e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: expose versioned automation contract ([53f8d11](https://github.com/stacksjs/ts-cloud/commit/53f8d11)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: add scoped machine identities ([e6804f4](https://github.com/stacksjs/ts-cloud/commit/e6804f4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: add oidc operator controls ([d2b9a53](https://github.com/stacksjs/ts-cloud/commit/d2b9a53)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: connect dashboard oidc login ([3e37b54](https://github.com/stacksjs/ts-cloud/commit/3e37b54)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: verify oidc authorization flow ([f449cdf](https://github.com/stacksjs/ts-cloud/commit/f449cdf)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: persist oidc provider state ([5594bd9](https://github.com/stacksjs/ts-cloud/commit/5594bd9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: enforce MFA and recent auth ([370c43d](https://github.com/stacksjs/ts-cloud/commit/370c43d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: add encrypted TOTP factors ([3099660](https://github.com/stacksjs/ts-cloud/commit/3099660)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add account security center ([b9a6c82](https://github.com/stacksjs/ts-cloud/commit/b9a6c82)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: add recovery and session controls ([90466a6](https://github.com/stacksjs/ts-cloud/commit/90466a6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: add durable identity sessions ([3f769e3](https://github.com/stacksjs/ts-cloud/commit/3f769e3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: add organization access management ([332956f](https://github.com/stacksjs/ts-cloud/commit/332956f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: enforce scoped dashboard policies ([3112d6e](https://github.com/stacksjs/ts-cloud/commit/3112d6e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: add organization RBAC foundation ([52a6e6c](https://github.com/stacksjs/ts-cloud/commit/52a6e6c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **search**: add global resource discovery ([b308f1e](https://github.com/stacksjs/ts-cloud/commit/b308f1e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: add environment-scoped dashboard shell ([906f51c](https://github.com/stacksjs/ts-cloud/commit/906f51c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: persist operator activity ([58f26f7](https://github.com/stacksjs/ts-cloud/commit/58f26f7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: add control-plane maintenance commands ([0a0af45](https://github.com/stacksjs/ts-cloud/commit/0a0af45)) _(by Chris <chrisbreuer93@gmail.com>)_
- **control-plane**: add durable state store ([a7edc4c](https://github.com/stacksjs/ts-cloud/commit/a7edc4c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **deploy**: skip redirect-only sites when packaging releases ([b5a8038](https://github.com/stacksjs/ts-cloud/commit/b5a8038)) _(by Chris <chrisbreuer93@gmail.com>)_
- **rpx**: state the ACME directory explicitly in the gateway fragment ([9493624](https://github.com/stacksjs/ts-cloud/commit/9493624)) _(by Chris <chrisbreuer93@gmail.com>)_
- **types**: restore strict repository checks ([50b1bb8](https://github.com/stacksjs/ts-cloud/commit/50b1bb8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: cover infrastructure route policies ([90a0e17](https://github.com/stacksjs/ts-cloud/commit/90a0e17)) _(by Chris <chrisbreuer93@gmail.com>)_
- **build**: emit fleet and storage declarations ([24d6d91](https://github.com/stacksjs/ts-cloud/commit/24d6d91)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: eliminate placeholder command success ([40087f1](https://github.com/stacksjs/ts-cloud/commit/40087f1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: authorize volume lifecycle routes ([0648d35](https://github.com/stacksjs/ts-cloud/commit/0648d35)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: scope configuration table headers ([3b47b45](https://github.com/stacksjs/ts-cloud/commit/3b47b45)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: wait for provider readiness ([5b2932a](https://github.com/stacksjs/ts-cloud/commit/5b2932a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: harden recovery execution ([0141e0e](https://github.com/stacksjs/ts-cloud/commit/0141e0e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: label alert delivery columns ([b96a4a7](https://github.com/stacksjs/ts-cloud/commit/b96a4a7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **data**: validate actions and connection guidance ([4bb25f5](https://github.com/stacksjs/ts-cloud/commit/4bb25f5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **data**: honor region and report runtime metrics ([02335c8](https://github.com/stacksjs/ts-cloud/commit/02335c8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **jobs**: preserve idempotent config reconciliation ([b23fce1](https://github.com/stacksjs/ts-cloud/commit/b23fce1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **jobs**: restrict recurring operation targets ([62da394](https://github.com/stacksjs/ts-cloud/commit/62da394)) _(by Chris <chrisbreuer93@gmail.com>)_
- **telemetry**: distinguish unavailable provider signals ([8742e48](https://github.com/stacksjs/ts-cloud/commit/8742e48)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: remove sample telemetry fallbacks ([8614eef](https://github.com/stacksjs/ts-cloud/commit/8614eef)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: sanitize runtime operation input ([758b18a](https://github.com/stacksjs/ts-cloud/commit/758b18a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: improve dashboard accessibility ([a4659eb](https://github.com/stacksjs/ts-cloud/commit/a4659eb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: render resilient resource states ([baa8e51](https://github.com/stacksjs/ts-cloud/commit/baa8e51)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: surface stale dashboard polling ([eeab6b8](https://github.com/stacksjs/ts-cloud/commit/eeab6b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: guard dashboard mutations ([7c8b2de](https://github.com/stacksjs/ts-cloud/commit/7c8b2de)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: identify resources in operation confirms ([28fccc7](https://github.com/stacksjs/ts-cloud/commit/28fccc7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws**: honor profiles for stack and registry clients ([f3f7d06](https://github.com/stacksjs/ts-cloud/commit/f3f7d06)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: authorize release dashboard routes ([90f5b22](https://github.com/stacksjs/ts-cloud/commit/90f5b22)) _(by Chris <chrisbreuer93@gmail.com>)_
- **queue**: preserve fifo timestamp ties ([c8418be](https://github.com/stacksjs/ts-cloud/commit/c8418be)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: harden policy and branch lifecycle ([e2a7215](https://github.com/stacksjs/ts-cloud/commit/e2a7215)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: ignore generated dependency trees ([050d495](https://github.com/stacksjs/ts-cloud/commit/050d495)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: fail closed on expired credentials ([f810ad8](https://github.com/stacksjs/ts-cloud/commit/f810ad8)) _(by Chris <chrisbreuer93@gmail.com>)_

## ♻️ Code Refactoring

- **ui**: centralize operation confirmation ([cbc4c25](https://github.com/stacksjs/ts-cloud/commit/cbc4c25)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📚 Documentation

- link the community as stacksjs.com/discord ([32fc036](https://github.com/stacksjs/ts-cloud/commit/32fc036)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fargate**: add existing frontend runbook ([349e368](https://github.com/stacksjs/ts-cloud/commit/349e368)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: add static API origin runbook ([52c0ceb](https://github.com/stacksjs/ts-cloud/commit/52c0ceb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **releases**: document promotion and rollback ([e2c1562](https://github.com/stacksjs/ts-cloud/commit/e2c1562)) _(by Chris <chrisbreuer93@gmail.com>)_
- **compose**: document application and catalog workflows ([07f20f9](https://github.com/stacksjs/ts-cloud/commit/07f20f9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **previews**: document isolated environment lifecycle ([93cc4de](https://github.com/stacksjs/ts-cloud/commit/93cc4de)) _(by Chris <chrisbreuer93@gmail.com>)_
- **queue**: document durable deployment operations ([3e3de3d](https://github.com/stacksjs/ts-cloud/commit/3e3de3d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: document guided application setup ([6f5601c](https://github.com/stacksjs/ts-cloud/commit/6f5601c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **source**: document git integrations ([c8a88d4](https://github.com/stacksjs/ts-cloud/commit/c8a88d4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **security**: document posture workflows ([64061fa](https://github.com/stacksjs/ts-cloud/commit/64061fa)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: complete openapi operation metadata ([6d227ad](https://github.com/stacksjs/ts-cloud/commit/6d227ad)) _(by Chris <chrisbreuer93@gmail.com>)_

## 💅 Styles

- **repo**: normalize examples and tooling ([1e979e0](https://github.com/stacksjs/ts-cloud/commit/1e979e0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: normalize dashboard formatting ([0a3ef04](https://github.com/stacksjs/ts-cloud/commit/0a3ef04)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ts-cloud**: normalize package fixtures ([14a7054](https://github.com/stacksjs/ts-cloud/commit/14a7054)) _(by Chris <chrisbreuer93@gmail.com>)_
- **operations**: normalize runtime formatting ([5595813](https://github.com/stacksjs/ts-cloud/commit/5595813)) _(by Chris <chrisbreuer93@gmail.com>)_
- **data**: normalize lifecycle formatting ([0fca522](https://github.com/stacksjs/ts-cloud/commit/0fca522)) _(by Chris <chrisbreuer93@gmail.com>)_
- **control-plane**: normalize service formatting ([bd4e5bd](https://github.com/stacksjs/ts-cloud/commit/bd4e5bd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: normalize deployment formatting ([aafdc9a](https://github.com/stacksjs/ts-cloud/commit/aafdc9a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **infrastructure**: normalize provider formatting ([b5f9a7e](https://github.com/stacksjs/ts-cloud/commit/b5f9a7e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: normalize command formatting ([f45f532](https://github.com/stacksjs/ts-cloud/commit/f45f532)) _(by Chris <chrisbreuer93@gmail.com>)_
- **core**: normalize package fixtures ([8fed711](https://github.com/stacksjs/ts-cloud/commit/8fed711)) _(by Chris <chrisbreuer93@gmail.com>)_
- **core**: normalize source formatting ([b6cc48b](https://github.com/stacksjs/ts-cloud/commit/b6cc48b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws-types**: normalize package formatting ([12037fc](https://github.com/stacksjs/ts-cloud/commit/12037fc)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧪 Tests

- **cloudfront**: cover protected media setup ([8345e86](https://github.com/stacksjs/ts-cloud/commit/8345e86)) _(by Chris <chrisbreuer93@gmail.com>)_
- **storage**: align endpoint transport assertions ([23c5b90](https://github.com/stacksjs/ts-cloud/commit/23c5b90)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: isolate unsupported exit codes ([2b03025](https://github.com/stacksjs/ts-cloud/commit/2b03025)) _(by Chris <chrisbreuer93@gmail.com>)_
- **config**: cover provider secret backends ([964870d](https://github.com/stacksjs/ts-cloud/commit/964870d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **onboarding**: cover deployment strategy matrix ([950d56e](https://github.com/stacksjs/ts-cloud/commit/950d56e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: isolate oidc integration ([8a10ab7](https://github.com/stacksjs/ts-cloud/commit/8a10ab7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: cover dashboard oidc flow ([dd901bd](https://github.com/stacksjs/ts-cloud/commit/dd901bd)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.57 ([db94f54](https://github.com/stacksjs/ts-cloud/commit/db94f54)) _(by Chris <chrisbreuer93@gmail.com>)_
- **lint**: enforce strict pickier checks ([db7e8ca](https://github.com/stacksjs/ts-cloud/commit/db7e8ca)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.55...v0.7.56)

## 🐛 Bug Fixes

- **deploy**: scope AWS identity checks to AWS ([4143abb](https://github.com/stacksjs/ts-cloud/commit/4143abb)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.56 ([9b6697e](https://github.com/stacksjs/ts-cloud/commit/9b6697e)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.54...v0.7.55)

## 🐛 Bug Fixes

- **deploy**: honor DNS skip for server deploys ([2dbeaff](https://github.com/stacksjs/ts-cloud/commit/2dbeaff)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.55 ([c62d10a](https://github.com/stacksjs/ts-cloud/commit/c62d10a)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.53...v0.7.54)

## 🐛 Bug Fixes

- **deploy**: fail CI and configure Hetzner SSH ([8a1e764](https://github.com/stacksjs/ts-cloud/commit/8a1e764)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.54 ([a0b11ed](https://github.com/stacksjs/ts-cloud/commit/a0b11ed)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.52...v0.7.53)

## 🐛 Bug Fixes

- **deploy**: improve generated environment metadata ([cb39341](https://github.com/stacksjs/ts-cloud/commit/cb39341)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.53 ([453f351](https://github.com/stacksjs/ts-cloud/commit/453f351)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.51...v0.7.52)

## 🐛 Bug Fixes

- **deploy**: make quick deploy environment-aware ([14a4373](https://github.com/stacksjs/ts-cloud/commit/14a4373)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.52 ([0ea4351](https://github.com/stacksjs/ts-cloud/commit/0ea4351)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.50...v0.7.51)

## 🐛 Bug Fixes

- **deploy**: reconcile TLS after DNS ([d9ba10d](https://github.com/stacksjs/ts-cloud/commit/d9ba10d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.51 ([98dba55](https://github.com/stacksjs/ts-cloud/commit/98dba55)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.49...v0.7.50)

## 🐛 Bug Fixes

- **hetzner**: honor attached project ownership ([5537e9c](https://github.com/stacksjs/ts-cloud/commit/5537e9c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.50 ([5c6946e](https://github.com/stacksjs/ts-cloud/commit/5c6946e)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.48...v0.7.49)

## 🐛 Bug Fixes

- **cdn**: resolve Origin Shield deployment region ([9710630](https://github.com/stacksjs/ts-cloud/commit/9710630)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.49 ([e17d4e8](https://github.com/stacksjs/ts-cloud/commit/e17d4e8)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.47...v0.7.48)

## 🚀 Features

- **sftp**: provision Transfer Family servers ([168df63](https://github.com/stacksjs/ts-cloud/commit/168df63)) _(by Chris <chrisbreuer93@gmail.com>)_
- **lambda**: support CloudWatch Lambda Insights ([873ffcb](https://github.com/stacksjs/ts-cloud/commit/873ffcb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cdn**: configure CloudFront Origin Shield ([e4933f9](https://github.com/stacksjs/ts-cloud/commit/e4933f9)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.48 ([2001162](https://github.com/stacksjs/ts-cloud/commit/2001162)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.46...v0.7.47)

## 🐛 Bug Fixes

- **dashboard**: prune orphaned UI caches ([f6a6bb7](https://github.com/stacksjs/ts-cloud/commit/f6a6bb7)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.47 ([a760bb1](https://github.com/stacksjs/ts-cloud/commit/a760bb1)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.45...v0.7.46)

## 🐛 Bug Fixes

- **dashboard**: clean temporary UI builds ([2fa523d](https://github.com/stacksjs/ts-cloud/commit/2fa523d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.46 ([672a2f9](https://github.com/stacksjs/ts-cloud/commit/672a2f9)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.44...v0.7.45)

## 🐛 Bug Fixes

- **dns**: time out stalled Porkbun requests ([f91c573](https://github.com/stacksjs/ts-cloud/commit/f91c573)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.45 ([ebb2d9e](https://github.com/stacksjs/ts-cloud/commit/ebb2d9e)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.43...v0.7.44)

## 🐛 Bug Fixes

- **dns**: delete Porkbun records by id ([0d3c589](https://github.com/stacksjs/ts-cloud/commit/0d3c589)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.44 ([4f256b3](https://github.com/stacksjs/ts-cloud/commit/4f256b3)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.42...v0.7.43)

## 🧪 Tests

- **dns**: preserve Bun fetch helpers ([38f862e](https://github.com/stacksjs/ts-cloud/commit/38f862e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.43 ([de8d451](https://github.com/stacksjs/ts-cloud/commit/de8d451)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.41...v0.7.42)

## 🐛 Bug Fixes

- **dns**: retry transient Porkbun failures ([ea62fc9](https://github.com/stacksjs/ts-cloud/commit/ea62fc9)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.42 ([58b3537](https://github.com/stacksjs/ts-cloud/commit/58b3537)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.40...v0.7.41)

## 🐛 Bug Fixes

- **dns**: remove stale subdomain addresses ([19d06d1](https://github.com/stacksjs/ts-cloud/commit/19d06d1)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.41 ([ddd943d](https://github.com/stacksjs/ts-cloud/commit/ddd943d)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.39...v0.7.40)

## 🐛 Bug Fixes

- **dns**: reconcile redirect site addresses ([51afbaa](https://github.com/stacksjs/ts-cloud/commit/51afbaa)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.40 ([75b133b](https://github.com/stacksjs/ts-cloud/commit/75b133b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.38...v0.7.39)

## 🧹 Chores

- release v0.7.39 ([5e37404](https://github.com/stacksjs/ts-cloud/commit/5e37404)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.37...v0.7.38)

## 🐛 Bug Fixes

- **release**: use resilient Pantry releases ([3773578](https://github.com/stacksjs/ts-cloud/commit/3773578)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.38 ([836ccdb](https://github.com/stacksjs/ts-cloud/commit/836ccdb)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.36...v0.7.37)

## 🐛 Bug Fixes

- **deploy**: clean stale host data ([5deaeb0](https://github.com/stacksjs/ts-cloud/commit/5deaeb0)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.37 ([5929654](https://github.com/stacksjs/ts-cloud/commit/5929654)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.35...v0.7.36)

## 🐛 Bug Fixes

- **hetzner**: preserve configured service ports ([2fcb981](https://github.com/stacksjs/ts-cloud/commit/2fcb981)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.36 ([5faf5bf](https://github.com/stacksjs/ts-cloud/commit/5faf5bf)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.34...v0.7.35)

## 🐛 Bug Fixes

- **compute**: enforce resilience across providers ([25c4e58](https://github.com/stacksjs/ts-cloud/commit/25c4e58)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.35 ([75181c5](https://github.com/stacksjs/ts-cloud/commit/75181c5)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.33...v0.7.34)

## 🐛 Bug Fixes

- **hetzner**: contain shared host memory pressure ([a37fb8c](https://github.com/stacksjs/ts-cloud/commit/a37fb8c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.34 ([e8c2c82](https://github.com/stacksjs/ts-cloud/commit/e8c2c82)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.32...v0.7.33)

## 🐛 Bug Fixes

- **deploy**: keep the unit prune pipeline from failing the script on empty match ([bc21a20](https://github.com/stacksjs/ts-cloud/commit/bc21a20)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.33 ([0587374](https://github.com/stacksjs/ts-cloud/commit/0587374)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.31...v0.7.32)

## 🐛 Bug Fixes

- **dashboard**: connect cockpit postgres tools over the local socket ([aedc4d6](https://github.com/stacksjs/ts-cloud/commit/aedc4d6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: run local postgres admin commands over the unix socket ([f91ad26](https://github.com/stacksjs/ts-cloud/commit/f91ad26)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.32 ([48bf603](https://github.com/stacksjs/ts-cloud/commit/48bf603)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.30...v0.7.31)

## 🚀 Features

- **core**: canonical appDatabase resolution via resolveAppDatabase ([60539cc](https://github.com/stacksjs/ts-cloud/commit/60539cc)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **gateway**: default the generated rpx launcher to verbose logging ([0570399](https://github.com/stacksjs/ts-cloud/commit/0570399)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: create the tenant database on attach-mode hetzner deploys ([214514e](https://github.com/stacksjs/ts-cloud/commit/214514e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: run fleet DB backups on the services box — PHP fleets included ([ab7641a](https://github.com/stacksjs/ts-cloud/commit/ab7641a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **gateway**: stage the rpx install and swap it in atomically ([2a6c15e](https://github.com/stacksjs/ts-cloud/commit/2a6c15e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: wire the services env for bun/node/deno deploys, not just PHP ([0ddeebd](https://github.com/stacksjs/ts-cloud/commit/0ddeebd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: stop duplicating the services stack on bun-fleet app boxes ([bb44541](https://github.com/stacksjs/ts-cloud/commit/bb44541)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: reload the fleet load balancer's routes instead of installing gateways on app boxes ([63655ba](https://github.com/stacksjs/ts-cloud/commit/63655ba)) _(by Chris <chrisbreuer93@gmail.com>)_
- **local-box**: answer compute-target queries only for the app role ([8073c6b](https://github.com/stacksjs/ts-cloud/commit/8073c6b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: refresh the bun-fleet load balancer's rpx routes on every provision ([c63974d](https://github.com/stacksjs/ts-cloud/commit/c63974d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **gateway**: add an rpx route-fragment refresh for provisioned gateways ([85db05b](https://github.com/stacksjs/ts-cloud/commit/85db05b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: write driver state atomically ([d234ac0](https://github.com/stacksjs/ts-cloud/commit/d234ac0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: redact lowercase and exported env assignments from error output ([6b3803b](https://github.com/stacksjs/ts-cloud/commit/6b3803b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **gateway**: write rpx route fragments root-only (0600) ([3d5d0cb](https://github.com/stacksjs/ts-cloud/commit/3d5d0cb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: remove failed releases so rollback never activates them ([e1ceb95](https://github.com/stacksjs/ts-cloud/commit/e1ceb95)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: namespace staged release tarballs by slug and release id ([747c8f5](https://github.com/stacksjs/ts-cloud/commit/747c8f5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **db**: grant postgres read-only defaults for the app role ([b248b6b](https://github.com/stacksjs/ts-cloud/commit/b248b6b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **firewall**: drop out-of-range ufw ports instead of aborting the bootstrap ([36744fc](https://github.com/stacksjs/ts-cloud/commit/36744fc)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: record the site's real branch in the deploy history ([8b70d92](https://github.com/stacksjs/ts-cloud/commit/8b70d92)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: base64-encode EC2 user data as UTF-8 ([46fe670](https://github.com/stacksjs/ts-cloud/commit/46fe670)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws**: honor the caller's timeout when polling SSM commands ([f71cf06](https://github.com/stacksjs/ts-cloud/commit/f71cf06)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: strip the managed authorized_keys block when the key list empties ([6b2e9a9](https://github.com/stacksjs/ts-cloud/commit/6b2e9a9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: stop escaping $ in the generated Caddyfile ([04545a0](https://github.com/stacksjs/ts-cloud/commit/04545a0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ssl**: point certbot at the ts-cloud nginx wrapper ([f452b91](https://github.com/stacksjs/ts-cloud/commit/f452b91)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ssl**: reload the ts-cloud-nginx unit after cert renewal ([10f0248](https://github.com/stacksjs/ts-cloud/commit/10f0248)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: reconcile firewall rules and ssh key on reused servers ([c281303](https://github.com/stacksjs/ts-cloud/commit/c281303)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: paginate cloud API list calls ([1ef279e](https://github.com/stacksjs/ts-cloud/commit/1ef279e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: tolerate a stale pinned server id in getComputeOutputs ([df4dbd1](https://github.com/stacksjs/ts-cloud/commit/df4dbd1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: fail provisioning when cloud-init reports an error ([ffa3e89](https://github.com/stacksjs/ts-cloud/commit/ffa3e89)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: shell-quote git url, branch, tag, and commit in clone scripts ([ab28ee9](https://github.com/stacksjs/ts-cloud/commit/ab28ee9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: never disable the templated unit when pruning stale instances ([2d58014](https://github.com/stacksjs/ts-cloud/commit/2d58014)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📚 Documentation

- document the driver-based architecture and the AWS + Hetzner providers ([da13c7e](https://github.com/stacksjs/ts-cloud/commit/da13c7e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧪 Tests

- **db**: expect the FOR ROLE default privileges grant ([bb14afb](https://github.com/stacksjs/ts-cloud/commit/bb14afb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: expect the shell-quoted git clone in the laravel e2e ([098bab7](https://github.com/stacksjs/ts-cloud/commit/098bab7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: assert the GitHub-release pantry installer ([3e5afbe](https://github.com/stacksjs/ts-cloud/commit/3e5afbe)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws**: read the pinned instance id from storage/cloud/state ([2acfbe3](https://github.com/stacksjs/ts-cloud/commit/2acfbe3)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.31 ([c539ac0](https://github.com/stacksjs/ts-cloud/commit/c539ac0)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.29...v0.7.30)

## 🐛 Bug Fixes

- **deploy**: strip PORT* from shipped env so systemd owns the port ([03862ab](https://github.com/stacksjs/ts-cloud/commit/03862ab)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.30 ([d203d3f](https://github.com/stacksjs/ts-cloud/commit/d203d3f)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.27...v0.7.28)

## 🐛 Bug Fixes

- **hetzner**: install pantry from its GitHub release, not the dead pantry.dev ([2b267ab](https://github.com/stacksjs/ts-cloud/commit/2b267ab)) _(by Chris <chrisbreuer93@gmail.com>)_

## ♻️ Code Refactoring

- **state**: store deploy state under storage/cloud/state ([49ab22c](https://github.com/stacksjs/ts-cloud/commit/49ab22c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.28 ([47a96d3](https://github.com/stacksjs/ts-cloud/commit/47a96d3)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.26...v0.7.27)

## 🐛 Bug Fixes

- **rpx-gateway**: write gateway files atomically so overlapping deploys never drop a host ([ccf82f1](https://github.com/stacksjs/ts-cloud/commit/ccf82f1)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.27 ([1b43007](https://github.com/stacksjs/ts-cloud/commit/1b43007)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.25...v0.7.26)

## 🐛 Bug Fixes

- **dashboard**: only claim dashboard.<apex> for an apex the project owns ([1f5dc3e](https://github.com/stacksjs/ts-cloud/commit/1f5dc3e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.26 ([a5f6db6](https://github.com/stacksjs/ts-cloud/commit/a5f6db6)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.24...v0.7.25)

## 🐛 Bug Fixes

- **dashboard**: opt out of the zero-downtime overlap it cannot satisfy ([44d4e84](https://github.com/stacksjs/ts-cloud/commit/44d4e84)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.25 ([373bd00](https://github.com/stacksjs/ts-cloud/commit/373bd00)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.23...v0.7.24)

## 🐛 Bug Fixes

- **deploy**: make --site actually narrow a compute deploy ([a4d15b7](https://github.com/stacksjs/ts-cloud/commit/a4d15b7)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.24 ([14564db](https://github.com/stacksjs/ts-cloud/commit/14564db)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.22...v0.7.23)

## 🐛 Bug Fixes

- **dashboard**: ship the resolved cloud config, not the config source ([96fb9f0](https://github.com/stacksjs/ts-cloud/commit/96fb9f0)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.23 ([edca2b8](https://github.com/stacksjs/ts-cloud/commit/edca2b8)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.21...v0.7.22)

## 🐛 Bug Fixes

- **dashboard**: deploy the live dashboard by default, with working auth ([b2751e4](https://github.com/stacksjs/ts-cloud/commit/b2751e4)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📚 Documentation

- describe the live dashboard as the deployed default ([d907d00](https://github.com/stacksjs/ts-cloud/commit/d907d00)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.22 ([9a209d8](https://github.com/stacksjs/ts-cloud/commit/9a209d8)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.20...v0.7.21)

## 🚀 Features

- **dashboard**: rate-limit failed logins ([bc4f00e](https://github.com/stacksjs/ts-cloud/commit/bc4f00e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **dashboard**: stop site:settings from being root on a shared box ([a27392d](https://github.com/stacksjs/ts-cloud/commit/a27392d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.21 ([a16860b](https://github.com/stacksjs/ts-cloud/commit/a16860b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.19...v0.7.20)

## 🐛 Bug Fixes

- **ui**: stop showing members a server that does not exist ([9453391](https://github.com/stacksjs/ts-cloud/commit/9453391)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.20 ([9be9fb4](https://github.com/stacksjs/ts-cloud/commit/9be9fb4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: bump better-dx to 0.2.18 ([5e86f6b](https://github.com/stacksjs/ts-cloud/commit/5e86f6b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.18...v0.7.19)

## 🚀 Features

- **ui**: add the Team page for inviting collaborators to sites ([755394e](https://github.com/stacksjs/ts-cloud/commit/755394e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: make the cockpit scope-aware and add sign-out ([782059a](https://github.com/stacksjs/ts-cloud/commit/782059a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: require a session and enforce per-site scope on every request ([c5ab7f1](https://github.com/stacksjs/ts-cloud/commit/c5ab7f1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: scope resolved data to the caller's sites ([508402e](https://github.com/stacksjs/ts-cloud/commit/508402e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: map every API route to a capability, failing closed ([4af52dd](https://github.com/stacksjs/ts-cloud/commit/4af52dd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: add identity, sessions and per-site authorization model ([cb7e215](https://github.com/stacksjs/ts-cloud/commit/cb7e215)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **hetzner**: resolve every setting through one documented chain ([1d5c5ec](https://github.com/stacksjs/ts-cloud/commit/1d5c5ec)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📚 Documentation

- cover the collaborator model and Hetzner config precedence ([91a8675](https://github.com/stacksjs/ts-cloud/commit/91a8675)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.19 ([5bb41b0](https://github.com/stacksjs/ts-cloud/commit/5bb41b0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **security**: ignore the whole .ts-cloud state directory ([52c6ef0](https://github.com/stacksjs/ts-cloud/commit/52c6ef0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: declare bun ^1.3.14 in deps.yaml ([487559f](https://github.com/stacksjs/ts-cloud/commit/487559f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **pkg**: add sideEffects:false to @ts-cloud/aws-types (publint) ([d9340ea](https://github.com/stacksjs/ts-cloud/commit/d9340ea)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.17...v0.7.18)

## 🧹 Chores

- release v0.7.18 ([6339446](https://github.com/stacksjs/ts-cloud/commit/6339446)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.16...v0.7.17)

## 🧹 Chores

- release v0.7.17 ([09a0335](https://github.com/stacksjs/ts-cloud/commit/09a0335)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.15...v0.7.16)

## 🧹 Chores

- release v0.7.16 ([e3aaefe](https://github.com/stacksjs/ts-cloud/commit/e3aaefe)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.14...v0.7.15)

## 🚀 Features

- **deploy**: guard site release dirs against cross-project deploys ([d35f0ee](https://github.com/stacksjs/ts-cloud/commit/d35f0ee)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **deploy**: stage injected dashboard artifacts under their domain-keyed sites ([0d5f979](https://github.com/stacksjs/ts-cloud/commit/0d5f979)) _(by Chris <chrisbreuer93@gmail.com>)_
- **core**: key injected management dashboards by domain, never bare 'dashboard' ([70b8de1](https://github.com/stacksjs/ts-cloud/commit/70b8de1)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.15 ([a23e094](https://github.com/stacksjs/ts-cloud/commit/a23e094)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.13...v0.7.14)

## 🐛 Bug Fixes

- complete deployment config types ([5d7c2ed](https://github.com/stacksjs/ts-cloud/commit/5d7c2ed)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.14 ([a4e027a](https://github.com/stacksjs/ts-cloud/commit/a4e027a)) _(by Chris <chrisbreuer93@gmail.com>)_
- modernize Bun package tooling ([40ccd83](https://github.com/stacksjs/ts-cloud/commit/40ccd83)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.12...v0.7.13)

## 🐛 Bug Fixes

- **security**: redact failed SSH deployment commands ([419f13a](https://github.com/stacksjs/ts-cloud/commit/419f13a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🤖 Continuous Integration

- upgrade setup-bun action ([affe4ff](https://github.com/stacksjs/ts-cloud/commit/affe4ff)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🧹 Chores

- release v0.7.13 ([61c0c2b](https://github.com/stacksjs/ts-cloud/commit/61c0c2b)) _(by Chris <chrisbreuer93@gmail.com>)_
- upgrade to TypeScript 7 ([112ef58](https://github.com/stacksjs/ts-cloud/commit/112ef58)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.11...v0.7.12)

### 🚀 Features

- **config**: add cloud.attachTo for shared-box multi-tenancy ([5a1fc2d](https://github.com/stacksjs/ts-cloud/commit/5a1fc2d)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.12 ([a75f6a0](https://github.com/stacksjs/ts-cloud/commit/a75f6a0)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.10...v0.7.11)

### 🚀 Features

- **dashboard**: inject a per-apex dashboard site for every domain on deploy ([621012f](https://github.com/stacksjs/ts-cloud/commit/621012f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: resolve one management dashboard per apex domain ([fe6a9c1](https://github.com/stacksjs/ts-cloud/commit/fe6a9c1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **db**: support SingleStore as a managed database engine ([f846c4d](https://github.com/stacksjs/ts-cloud/commit/f846c4d)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **deploy**: self-heal zero-downtime cutover without SO_REUSEPORT ([fc8e410](https://github.com/stacksjs/ts-cloud/commit/fc8e410)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: give each per-apex dashboard its own release tarball ([588cdc2](https://github.com/stacksjs/ts-cloud/commit/588cdc2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: skip redirect-only sites when deriving dashboards ([8f1e70f](https://github.com/stacksjs/ts-cloud/commit/8f1e70f)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.11 ([8505db4](https://github.com/stacksjs/ts-cloud/commit/8505db4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: refresh bun.lock to pick up pickier 0.1.37 ([a43e56c](https://github.com/stacksjs/ts-cloud/commit/a43e56c)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.9...v0.7.10)

### 🚀 Features

- **deploy**: true zero-downtime cutover for ported compute sites ([53fa4fc](https://github.com/stacksjs/ts-cloud/commit/53fa4fc)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.10 ([01ffca7](https://github.com/stacksjs/ts-cloud/commit/01ffca7)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.8...v0.7.9)

### 🧹 Chores

- release v0.7.9 ([01b4e88](https://github.com/stacksjs/ts-cloud/commit/01b4e88)) _(by Chris <chrisbreuer93@gmail.com>)_

### ⏪ Reverts

- drop sideEffects:false — it corrupts Bun-bundled dist output ([fbd41d8](https://github.com/stacksjs/ts-cloud/commit/fbd41d8)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.7...v0.7.8)

### ⚡ Performance Improvements

- declare packages side-effect free for consumer tree-shaking ([813d3ff](https://github.com/stacksjs/ts-cloud/commit/813d3ff)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.8 ([7719e30](https://github.com/stacksjs/ts-cloud/commit/7719e30)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.6...v0.7.7)

### 🚀 Features

- **drivers**: provider-agnostic single-box provisioning (Hetzner + AWS EC2) ([22c395b](https://github.com/stacksjs/ts-cloud/commit/22c395b)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.7 ([714c7c2](https://github.com/stacksjs/ts-cloud/commit/714c7c2)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.5...v0.7.6)

### 🐛 Bug Fixes

- **build**: ship JS bundles for all subpath exports; re-export provisioning helpers from root ([b8f0ce5](https://github.com/stacksjs/ts-cloud/commit/b8f0ce5)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.6 ([2c89313](https://github.com/stacksjs/ts-cloud/commit/2c89313)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.4...v0.7.5)

### 🚀 Features

- **drivers**: idempotent Hetzner provisioning + shared remote-exec helpers ([b86044e](https://github.com/stacksjs/ts-cloud/commit/b86044e)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.5 ([e193fc8](https://github.com/stacksjs/ts-cloud/commit/e193fc8)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.3...v0.7.4)

### 🐛 Bug Fixes

- **drivers**: pin compute targets from project state when label/tag scans miss (shared-box deploys) ([0e58f17](https://github.com/stacksjs/ts-cloud/commit/0e58f17)) _(by Chris <chrisbreuer93@gmail.com>)_
- **rpx-gateway**: auto-add a www redirect for apex domains ([6d373a2](https://github.com/stacksjs/ts-cloud/commit/6d373a2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ci**: skip Releaser run for rolling vX.Y.x/vX.x.x alias tags ([eb635cb](https://github.com/stacksjs/ts-cloud/commit/eb635cb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **test**: stop relying on ambient HCLOUD_TOKEN in box-mode gate test ([f89a6f5](https://github.com/stacksjs/ts-cloud/commit/f89a6f5)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.4 ([c8ec812](https://github.com/stacksjs/ts-cloud/commit/c8ec812)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.2...HEAD)

### 🐛 Bug Fixes

- **hetzner**: two bugs found during live bun-fleet e2e verification ([8596ad8](https://github.com/stacksjs/ts-cloud/commit/8596ad8)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.7.1...HEAD)

### 🚀 Features

- **hetzner**: load-balanced bun/node/deno fleet via rpx v0.11.24+ ([fcb45a9](https://github.com/stacksjs/ts-cloud/commit/fcb45a9)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.6.2...v0.7.0)

### 🐛 Bug Fixes

- **hetzner**: stage releases per-site so a shared SHA can't cross-contaminate ([a6e77b8](https://github.com/stacksjs/ts-cloud/commit/a6e77b8)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.7.0 ([238f9af](https://github.com/stacksjs/ts-cloud/commit/238f9af)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.6.1...v0.6.2)

### 🐛 Bug Fixes

- **compute**: always regenerate rpx gateway from the full site model ([a7eb786](https://github.com/stacksjs/ts-cloud/commit/a7eb786)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.6.2 ([f857c02](https://github.com/stacksjs/ts-cloud/commit/f857c02)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.6.0...v0.6.1)

### 💅 Styles

- **ui**: taste pass on the dashboard design system ([6ac621f](https://github.com/stacksjs/ts-cloud/commit/6ac621f)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧪 Tests

- **local-box**: clear TS_CLOUD_DASHBOARD_BOX before each test too ([b3933b1](https://github.com/stacksjs/ts-cloud/commit/b3933b1)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.6.1 ([4e23dda](https://github.com/stacksjs/ts-cloud/commit/4e23dda)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.35...v0.6.0)

### 🚀 Features

- **dashboard**: export ensureManagementDashboard + helpers from the package ([ebfb3b4](https://github.com/stacksjs/ts-cloud/commit/ebfb3b4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: cloud deploy auto-routes serverless projects to Lambda ([b25ab0b](https://github.com/stacksjs/ts-cloud/commit/b25ab0b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: reject server+serverless coexistence up front ([7a18a52](https://github.com/stacksjs/ts-cloud/commit/7a18a52)) _(by Chris <chrisbreuer93@gmail.com>)_
- **core**: make server and serverless mutually exclusive (drop hybrid) ([f0848be](https://github.com/stacksjs/ts-cloud/commit/f0848be)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: redirects field on the site editor ([c30ea54](https://github.com/stacksjs/ts-cloud/commit/c30ea54)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: edit site redirects from the dashboard ([b138507](https://github.com/stacksjs/ts-cloud/commit/b138507)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: serverless traces page ([4210e22](https://github.com/stacksjs/ts-cloud/commit/4210e22)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: serverless X-Ray traces endpoint ([17e6fb5](https://github.com/stacksjs/ts-cloud/commit/17e6fb5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws**: add X-Ray client for trace summaries and batch traces ([b91de38](https://github.com/stacksjs/ts-cloud/commit/b91de38)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: web terminal page ([1aff2a4](https://github.com/stacksjs/ts-cloud/commit/1aff2a4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: web terminal over WebSocket ([dde4c3a](https://github.com/stacksjs/ts-cloud/commit/dde4c3a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: per-database backup + dumps list on the database page ([9bcf1c5](https://github.com/stacksjs/ts-cloud/commit/9bcf1c5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: per-database backups ([7d2a2c8](https://github.com/stacksjs/ts-cloud/commit/7d2a2c8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: domain aliases field on the site editor ([efb1854](https://github.com/stacksjs/ts-cloud/commit/efb1854)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: edit site domain aliases from the dashboard ([b8b57a9](https://github.com/stacksjs/ts-cloud/commit/b8b57a9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: server firewall manager, command runner, and PHP version ([060582c](https://github.com/stacksjs/ts-cloud/commit/060582c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: interactive serverless operations ([35150fe](https://github.com/stacksjs/ts-cloud/commit/35150fe)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: honor explicit mode + wire operation endpoints ([284e2d7](https://github.com/stacksjs/ts-cloud/commit/284e2d7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: serverless mutating operations module ([5b8671b](https://github.com/stacksjs/ts-cloud/commit/5b8671b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: firewall allowed-ports config editor ([8452582](https://github.com/stacksjs/ts-cloud/commit/8452582)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws**: add CloudWatch deleteAlarms ([749ba89](https://github.com/stacksjs/ts-cloud/commit/749ba89)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: compose a dataServices list for the serverless overview ([da47f08](https://github.com/stacksjs/ts-cloud/commit/da47f08)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: secure-by-default auth for the management dashboard ([365610e](https://github.com/stacksjs/ts-cloud/commit/365610e)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **dashboard**: framework-aware worker/scheduler ops + server command runner ([f6935dc](https://github.com/stacksjs/ts-cloud/commit/f6935dc)) _(by Chris <chrisbreuer93@gmail.com>)_

### ♻️ Code Refactoring

- **dashboard**: resolve mode via the shared core detector ([d5611d6](https://github.com/stacksjs/ts-cloud/commit/d5611d6)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.6.0 ([218cc26](https://github.com/stacksjs/ts-cloud/commit/218cc26)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: remove em-dashes from dashboard copy ([fefabe6](https://github.com/stacksjs/ts-cloud/commit/fefabe6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **scripts**: add Bun WebView dashboard screenshot tool ([55607a6](https://github.com/stacksjs/ts-cloud/commit/55607a6)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.34...v0.5.35)

### 🐛 Bug Fixes

- **bootstrap**: export HOME before installing bun — cloud-init runs under set -u without HOME, so bun's install.sh aborted with 'HOME: unbound variable' and a from-scratch provision never got /usr/local/bin/bun (adopting an existing box masked it) ([eb580fa](https://github.com/stacksjs/ts-cloud/commit/eb580fa)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.35 ([bb0ee5c](https://github.com/stacksjs/ts-cloud/commit/bb0ee5c)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.33...v0.5.34)

### 🐛 Bug Fixes

- **app-services**: run Stacks daemons/scheduler with a bare ExecStart + systemd Environment= (no /bin/sh -lc wrapper) so systemctl restart over SSH doesn't hang the deploy ([0c2d59a](https://github.com/stacksjs/ts-cloud/commit/0c2d59a)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.34 ([2c29114](https://github.com/stacksjs/ts-cloud/commit/2c29114)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.32...v0.5.33)

### 🐛 Bug Fixes

- **compute**: reconcile scheduler/queues/daemons for non-PHP (Stacks) sites too, and run the Stacks scheduler as an always-on daemon (schedule:run is long-lived) instead of cron ([38da395](https://github.com/stacksjs/ts-cloud/commit/38da395)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.33 ([142e96b](https://github.com/stacksjs/ts-cloud/commit/142e96b)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.31...v0.5.32)

### 🚀 Features

- **app-services**: driver-based, Stacks-first background services — run buddy schedule:run/queue:work for Stacks apps, Laravel (php artisan) becomes an opt-in driver (site.framework, php `type` implies laravel) ([91041c9](https://github.com/stacksjs/ts-cloud/commit/91041c9)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.32 ([443c1e3](https://github.com/stacksjs/ts-cloud/commit/443c1e3)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.30...v0.5.31)

### 🐛 Bug Fixes

- **hetzner**: adopt an existing ts-cloud app server on project-slug change instead of provisioning a duplicate (findExistingServer + findComputeTargets) ([37e1515](https://github.com/stacksjs/ts-cloud/commit/37e1515)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.31 ([434086a](https://github.com/stacksjs/ts-cloud/commit/434086a)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.29...v0.5.30)

### 🐛 Bug Fixes

- label redirect-only sites as redirect in the dashboard ([ab3e474](https://github.com/stacksjs/ts-cloud/commit/ab3e474)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.30 ([2a93718](https://github.com/stacksjs/ts-cloud/commit/2a93718)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.28...v0.5.29)

### 🚀 Features

- **ui**: inline SVG favicon in the dashboard head ([8450780](https://github.com/stacksjs/ts-cloud/commit/8450780)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- AWSClient honors an explicit profile; S3Client uses it ([15fd973](https://github.com/stacksjs/ts-cloud/commit/15fd973)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.29 ([a733785](https://github.com/stacksjs/ts-cloud/commit/a733785)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.27...v0.5.28)

### 🐛 Bug Fixes

- live dashboard build is best-effort, falls back to prebuilt UI ([1896722](https://github.com/stacksjs/ts-cloud/commit/1896722)) _(by Chris <chrisbreuer93@gmail.com>)_
- read CloudFront DistributionConfig from the /config response body ([36934b5](https://github.com/stacksjs/ts-cloud/commit/36934b5)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.28 ([500f376](https://github.com/stacksjs/ts-cloud/commit/500f376)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.26...v0.5.27)

### 🚀 Features

- per-app gateway registry so independent app deploys compose ([6b31957](https://github.com/stacksjs/ts-cloud/commit/6b31957)) _(by Chris <chrisbreuer93@gmail.com>)_
- zero-downtime atomic releases for server-app + server-static ([652fbb4](https://github.com/stacksjs/ts-cloud/commit/652fbb4)) _(by Chris <chrisbreuer93@gmail.com>)_
- managed TLS for the rpx gateway (issue on deploy + daily renewal) ([e6ffa3b](https://github.com/stacksjs/ts-cloud/commit/e6ffa3b)) _(by Chris <chrisbreuer93@gmail.com>)_
- redirect-only sites in the rpx gateway ([35564b1](https://github.com/stacksjs/ts-cloud/commit/35564b1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: seed reactive pages from build-time data via stx bridge ([a453b4f](https://github.com/stacksjs/ts-cloud/commit/a453b4f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: full logs — all server units + serverless logs, reactive ([8c83541](https://github.com/stacksjs/ts-cloud/commit/8c83541)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: mode-aware nav — hide serverless views on a server deploy ([4db785f](https://github.com/stacksjs/ts-cloud/commit/4db785f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: on-box backend — live dashboard runs as a service on the server ([f53939a](https://github.com/stacksjs/ts-cloud/commit/f53939a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: serverless view + multi-environment switcher ([e2e9897](https://github.com/stacksjs/ts-cloud/commit/e2e9897)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: database & user management ([ff20596](https://github.com/stacksjs/ts-cloud/commit/ff20596)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: live auto-refresh of the at-a-glance metrics ([385d4a9](https://github.com/stacksjs/ts-cloud/commit/385d4a9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: full site management (remove, edit, per-site deploy) ([3d4dfc5](https://github.com/stacksjs/ts-cloud/commit/3d4dfc5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: full server operations (lifecycle, rollback, backups, workers) ([583f4a7](https://github.com/stacksjs/ts-cloud/commit/583f4a7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: render live data from the local cockpit in any project ([73c91f8](https://github.com/stacksjs/ts-cloud/commit/73c91f8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: protect rpx-served sites with Basic auth ([f73e580](https://github.com/stacksjs/ts-cloud/commit/f73e580)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: auto-deploy the management dashboard from the shared compute path ([fe8d605](https://github.com/stacksjs/ts-cloud/commit/fe8d605)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: expand server management cockpit ([c8d3a89](https://github.com/stacksjs/ts-cloud/commit/c8d3a89)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: add server logs view ([17fe383](https://github.com/stacksjs/ts-cloud/commit/17fe383)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: add live metrics charts and ssh key management ([f36d8fa](https://github.com/stacksjs/ts-cloud/commit/f36d8fa)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: serve live local cloud UI ([7f50f01](https://github.com/stacksjs/ts-cloud/commit/7f50f01)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **dashboard**: restore SSH key management in the browser ([dccedc2](https://github.com/stacksjs/ts-cloud/commit/dccedc2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: stop dashboard config edits from corrupting cloud.config.ts ([edb0c75](https://github.com/stacksjs/ts-cloud/commit/edb0c75)) _(by Chris <chrisbreuer93@gmail.com>)_
- install rpx gateway from isolated project ([6977dd7](https://github.com/stacksjs/ts-cloud/commit/6977dd7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: label server sites by route kind and runtime ([eaf5b4e](https://github.com/stacksjs/ts-cloud/commit/eaf5b4e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: render config server data locally ([f28a40e](https://github.com/stacksjs/ts-cloud/commit/f28a40e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: avoid package self import ([17c437e](https://github.com/stacksjs/ts-cloud/commit/17c437e)) _(by Chris <chrisbreuer93@gmail.com>)_

### ♻️ Code Refactoring

- **dashboard**: make all interactivity reactive (stx signals + directives) ([066b703](https://github.com/stacksjs/ts-cloud/commit/066b703)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🤖 Continuous Integration

- gate pantry commit publishing ([16d7bc9](https://github.com/stacksjs/ts-cloud/commit/16d7bc9)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.27 ([bf410dc](https://github.com/stacksjs/ts-cloud/commit/bf410dc)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: upgrade @stacksjs/stx to 0.2.73 ([456cbf6](https://github.com/stacksjs/ts-cloud/commit/456cbf6)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.25...v0.5.26)

### 🐛 Bug Fixes

- **deploy**: prefer rpx without nginx fallback ([c671b6d](https://github.com/stacksjs/ts-cloud/commit/c671b6d)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.26 ([058879b](https://github.com/stacksjs/ts-cloud/commit/058879b)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.24...v0.5.25)

### 🐛 Bug Fixes

- **deploy**: isolate rpx global install ([538dc31](https://github.com/stacksjs/ts-cloud/commit/538dc31)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.25 ([0a74b91](https://github.com/stacksjs/ts-cloud/commit/0a74b91)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.23...v0.5.24)

### 🐛 Bug Fixes

- **deploy**: fallback to system nginx ([61dd550](https://github.com/stacksjs/ts-cloud/commit/61dd550)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.24 ([630e23e](https://github.com/stacksjs/ts-cloud/commit/630e23e)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.22...v0.5.23)

### 🐛 Bug Fixes

- **deploy**: install pantry nginx for vhosts ([906226f](https://github.com/stacksjs/ts-cloud/commit/906226f)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.23 ([44bc44b](https://github.com/stacksjs/ts-cloud/commit/44bc44b)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.21...v0.5.22)

### 🐛 Bug Fixes

- **deploy**: provision nginx before vhosts ([be10c3f](https://github.com/stacksjs/ts-cloud/commit/be10c3f)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.22 ([b256568](https://github.com/stacksjs/ts-cloud/commit/b256568)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.20...v0.5.21)

### 🐛 Bug Fixes

- **deploy**: ensure nginx vhost directories ([49aa5b9](https://github.com/stacksjs/ts-cloud/commit/49aa5b9)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.21 ([ff1e44f](https://github.com/stacksjs/ts-cloud/commit/ff1e44f)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.19...v0.5.20)

### 🚀 Features

- **cli**: add site config command ([67b5c29](https://github.com/stacksjs/ts-cloud/commit/67b5c29)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.20 ([249e701](https://github.com/stacksjs/ts-cloud/commit/249e701)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.18...v0.5.19)

### 🚀 Features

- **ui**: redesign server health view and move dashboard into workspace ([5aa583d](https://github.com/stacksjs/ts-cloud/commit/5aa583d)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.19 ([6374152](https://github.com/stacksjs/ts-cloud/commit/6374152)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.16...v0.5.17)

### 🐛 Bug Fixes

- **serverless**: WAF cannot attach to HTTP API v2; correct dashboard data sources ([32e0d3c](https://github.com/stacksjs/ts-cloud/commit/32e0d3c)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.17 ([0a7e0ec](https://github.com/stacksjs/ts-cloud/commit/0a7e0ec)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.15...v0.5.16)

### 🚀 Features

- **dashboard**: close the live-data long tail (every field now gathered) ([f169e78](https://github.com/stacksjs/ts-cloud/commit/f169e78)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧪 Tests

- **dashboard**: unit-test the server-metrics probe parser ([20ac41d](https://github.com/stacksjs/ts-cloud/commit/20ac41d)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.16 ([a618f70](https://github.com/stacksjs/ts-cloud/commit/a618f70)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.14...v0.5.15)

### 🚀 Features

- **dashboard**: wire every drill-down page to live data with sample fallback ([e026479](https://github.com/stacksjs/ts-cloud/commit/e026479)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: comprehensive live-data resolvers for every panel ([68dd033](https://github.com/stacksjs/ts-cloud/commit/68dd033)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **dashboard**: dashboard:build runs build only (no bun install) ([0ba8a41](https://github.com/stacksjs/ts-cloud/commit/0ba8a41)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.15 ([1ecf92b](https://github.com/stacksjs/ts-cloud/commit/1ecf92b)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.13...v0.5.14)

### 🚀 Features

- **ui**: server dashboard parity — partials + drill-down pages ([331a976](https://github.com/stacksjs/ts-cloud/commit/331a976)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.14 ([91736eb](https://github.com/stacksjs/ts-cloud/commit/91736eb)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.12...v0.5.13)

### 🚀 Features

- **serverless**: live dashboard data via cloud dashboard:build ([5ec733c](https://github.com/stacksjs/ts-cloud/commit/5ec733c)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **serverless**: db-restore adds a writer instance; honest dashboard actions ([801a0fc](https://github.com/stacksjs/ts-cloud/commit/801a0fc)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.13 ([35d7060](https://github.com/stacksjs/ts-cloud/commit/35d7060)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.11...v0.5.12)

### 🚀 Features

- **ui**: serverless cost analysis drill-down page ([ab8c5a2](https://github.com/stacksjs/ts-cloud/commit/ab8c5a2)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.12 ([0042082](https://github.com/stacksjs/ts-cloud/commit/0042082)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.10...v0.5.11)

### 🚀 Features

- **ui**: drill-down pages for every serverless dashboard card ([3c3a55d](https://github.com/stacksjs/ts-cloud/commit/3c3a55d)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.11 ([dc76bc1](https://github.com/stacksjs/ts-cloud/commit/dc76bc1)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.9...v0.5.10)

### 🚀 Features

- **serverless**: serverless:info, PC-aware env:push, Laravel example guide ([849e815](https://github.com/stacksjs/ts-cloud/commit/849e815)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.10 ([0fd1e95](https://github.com/stacksjs/ts-cloud/commit/0fd1e95)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.8...v0.5.9)

### 🚀 Features

- **serverless**: real provisioned-concurrency warming via alias/version model ([a3123cf](https://github.com/stacksjs/ts-cloud/commit/a3123cf)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.9 ([9b2da10](https://github.com/stacksjs/ts-cloud/commit/9b2da10)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.7...v0.5.8)

### 🚀 Features

- **serverless**: command history, configurable warmer scope, secret-collision guard ([fcc1166](https://github.com/stacksjs/ts-cloud/commit/fcc1166)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.8 ([c3f0e4c](https://github.com/stacksjs/ts-cloud/commit/c3f0e4c)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.6...v0.5.7)

### 🚀 Features

- **serverless**: real logs/metrics/env/aurora commands; remove fake stubs ([08b72d7](https://github.com/stacksjs/ts-cloud/commit/08b72d7)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.7 ([29e74bd](https://github.com/stacksjs/ts-cloud/commit/29e74bd)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.5...v0.5.6)

### 🐛 Bug Fixes

- **serverless**: correctness fixes from a Vapor-parity audit ([25bab13](https://github.com/stacksjs/ts-cloud/commit/25bab13)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.6 ([7f59972](https://github.com/stacksjs/ts-cloud/commit/7f59972)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.4...v0.5.5)

### 🚀 Features

- **serverless**: auto-issue the custom asset-domain ACM cert from hostedZoneId ([2633bcd](https://github.com/stacksjs/ts-cloud/commit/2633bcd)) _(by Chris <chrisbreuer93@gmail.com>)_

### 📚 Documentation

- **laravel**: document Forge-parity features + add dashboard screenshots ([3bb6978](https://github.com/stacksjs/ts-cloud/commit/3bb6978)) _(by Chris <chrisbreuer93@gmail.com>)_
- embed management dashboard screenshots (Server + Serverless views) ([516a5f2](https://github.com/stacksjs/ts-cloud/commit/516a5f2)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.5 ([812ef72](https://github.com/stacksjs/ts-cloud/commit/812ef72)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.3...v0.5.4)

### 🐛 Bug Fixes

- **serverless**: make container-image + data-stack deploys work (live-verified) ([f66cef2](https://github.com/stacksjs/ts-cloud/commit/f66cef2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: pin mysql.com install to the published 8.0.43 ([3afb0d5](https://github.com/stacksjs/ts-cloud/commit/3afb0d5)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.4 ([bdc4faa](https://github.com/stacksjs/ts-cloud/commit/bdc4faa)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.2...v0.5.3)

### 🐛 Bug Fixes

- **serverless**: make Node/Bun deploys work from the published package ([f900163](https://github.com/stacksjs/ts-cloud/commit/f900163)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.3 ([d4f9b59](https://github.com/stacksjs/ts-cloud/commit/d4f9b59)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.1...v0.5.2)

### 🚀 Features

- **serverless**: EFS mounts, custom asset CDN host, and private-DB shell ([3171f0c](https://github.com/stacksjs/ts-cloud/commit/3171f0c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **forge**: rollback, deploy:history, and recipe CLI commands ([f9bda58](https://github.com/stacksjs/ts-cloud/commit/f9bda58)) _(by Chris <chrisbreuer93@gmail.com>)_
- **forge**: scheduler heartbeat monitoring ([663317d](https://github.com/stacksjs/ts-cloud/commit/663317d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **forge**: deployment history + per-deploy output capture ([6c939a7](https://github.com/stacksjs/ts-cloud/commit/6c939a7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **forge**: reusable nginx templates + per-site config snippets ([2fcaff6](https://github.com/stacksjs/ts-cloud/commit/2fcaff6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **forge**: production PHP/OPcache tuning (Optimize for Production) ([85cd17e](https://github.com/stacksjs/ts-cloud/commit/85cd17e)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.2 ([8060304](https://github.com/stacksjs/ts-cloud/commit/8060304)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.5.0...v0.5.1)

### 🚀 Features

- **serverless**: close Vapor gaps — custom domains, per-fn tmp, sub-minute, signed uploads ([c9068e8](https://github.com/stacksjs/ts-cloud/commit/c9068e8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **forge**: wildcard SSL + DNS-01 certbot validation ([a0479b3](https://github.com/stacksjs/ts-cloud/commit/a0479b3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **forge**: server recipes (run reusable bash across servers) ([9e973c8](https://github.com/stacksjs/ts-cloud/commit/9e973c8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **forge**: rollback, catch-all 444, composer/npm credentials ([2432c47](https://github.com/stacksjs/ts-cloud/commit/2432c47)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.1 ([41fb076](https://github.com/stacksjs/ts-cloud/commit/41fb076)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.4.2...v0.5.0)

### 🚀 Features

- **deploy**: auto-deploy the management dashboard on every server ([6497b86](https://github.com/stacksjs/ts-cloud/commit/6497b86)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **provision**: create app DB via root unix socket + grant %/localhost ([f0357bb](https://github.com/stacksjs/ts-cloud/commit/f0357bb)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.5.0 ([b101177](https://github.com/stacksjs/ts-cloud/commit/b101177)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.4.1...v0.4.2)

### 🐛 Bug Fixes

- **serverless**: make the PHP runtime layer actually build + load on Lambda ([24fa0bf](https://github.com/stacksjs/ts-cloud/commit/24fa0bf)) _(by Chris <chrisbreuer93@gmail.com>)_

### 📚 Documentation

- **serverless**: note the official bun-lambda layer as an HTTP-only alternative ([0202874](https://github.com/stacksjs/ts-cloud/commit/0202874)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.4.2 ([1a00f0b](https://github.com/stacksjs/ts-cloud/commit/1a00f0b)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.4.0...v0.4.1)

### 🐛 Bug Fixes

- **serverless**: correct Bun "latest" layer download URL ([7d2ee94](https://github.com/stacksjs/ts-cloud/commit/7d2ee94)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.4.1 ([2ac845a](https://github.com/stacksjs/ts-cloud/commit/2ac845a)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.3.1...v0.4.0)

### 🚀 Features

- **serverless**: wire runtime resolution into deploy + add node/bun layer commands ([35b4e94](https://github.com/stacksjs/ts-cloud/commit/35b4e94)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: unified provided.al2023 runtimes for Node (any version) + Bun ([8cb4e7a](https://github.com/stacksjs/ts-cloud/commit/8cb4e7a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: wait for DB readiness before app-DB setup ([45c0214](https://github.com/stacksjs/ts-cloud/commit/45c0214)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **provision**: map mariadb to mariadb.com/server (has a linux build) ([0a72676](https://github.com/stacksjs/ts-cloud/commit/0a72676)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: correct Postgres DB-setup SQL (identifiers vs literals) ([7086b5a](https://github.com/stacksjs/ts-cloud/commit/7086b5a)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.4.0 ([d0cea60](https://github.com/stacksjs/ts-cloud/commit/d0cea60)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.3.0...v0.3.1)

### 🚀 Features

- **serverless**: export the serverless deploy orchestrator from the public API ([e02c127](https://github.com/stacksjs/ts-cloud/commit/e02c127)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.3.1 ([15d1954](https://github.com/stacksjs/ts-cloud/commit/15d1954)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.27...v0.3.0)

### 🚀 Features

- **ui**: add Vapor-style serverless dashboard ([4fd6124](https://github.com/stacksjs/ts-cloud/commit/4fd6124)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: deploy orchestrator, container build/push, and CLI commands ([bf69c6d](https://github.com/stacksjs/ts-cloud/commit/bf69c6d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: add serverless-node + serverless-laravel presets ([6f648a1](https://github.com/stacksjs/ts-cloud/commit/6f648a1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: add tscloud/serverless PHP queue bridge package ([5c48e03](https://github.com/stacksjs/ts-cloud/commit/5c48e03)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: PHP/Laravel-on-Lambda custom runtime + layer builder ([deaeb64](https://github.com/stacksjs/ts-cloud/commit/deaeb64)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: Node/Bun packaging, runtime adapter, and CFN composer ([7fb7284](https://github.com/stacksjs/ts-cloud/commit/7fb7284)) _(by Chris <chrisbreuer93@gmail.com>)_
- **serverless**: add serverless application config + stack naming ([b85b011](https://github.com/stacksjs/ts-cloud/commit/b85b011)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: ts-cloud-managed nginx on the pantry nginx binary ([6b28353](https://github.com/stacksjs/ts-cloud/commit/6b28353)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: migrate Forge-style provisioning + deploy to pantry ([44e5c78](https://github.com/stacksjs/ts-cloud/commit/44e5c78)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: add pantry package-manager abstraction ([bcd43a4](https://github.com/stacksjs/ts-cloud/commit/bcd43a4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **backups**: use ts-backups native S3 destination (drop aws-cli sync) ([ec05859](https://github.com/stacksjs/ts-cloud/commit/ec05859)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **provision**: start pantry services before enabling them ([e51f325](https://github.com/stacksjs/ts-cloud/commit/e51f325)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: write /etc/nginx/fastcgi_params for pantry nginx ([e279bf6](https://github.com/stacksjs/ts-cloud/commit/e279bf6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **provision**: align pantry abstraction with live CLI behavior ([eae414e](https://github.com/stacksjs/ts-cloud/commit/eae414e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet/backups**: harden from review pass ([681c78b](https://github.com/stacksjs/ts-cloud/commit/681c78b)) _(by Chris <chrisbreuer93@gmail.com>)_

### ♻️ Code Refactoring

- **types**: narrow PHP version + drop any casts ([a58101f](https://github.com/stacksjs/ts-cloud/commit/a58101f)) _(by Chris <chrisbreuer93@gmail.com>)_

### 📚 Documentation

- **serverless**: add serverless guide, examples, and sidebar entry ([22e8319](https://github.com/stacksjs/ts-cloud/commit/22e8319)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.3.0 ([dc111d8](https://github.com/stacksjs/ts-cloud/commit/dc111d8)) _(by Chris <chrisbreuer93@gmail.com>)_
- add release:minor script ([7dd1876](https://github.com/stacksjs/ts-cloud/commit/7dd1876)) _(by Chris <chrisbreuer93@gmail.com>)_

### 📄 Miscellaneous

- '8.2' ([- Add a](https://github.com/stacksjs/ts-cloud/commit/- Add a)) _(by '8.3' <'8.4'>)_

### Contributors

- _'8.3' <'8.4'>_
- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.26...v0.2.27)

### 🚀 Features

- **fleet**: Hetzner load-balanced fleet provisioning + teardown ([0257090](https://github.com/stacksjs/ts-cloud/commit/0257090)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: topology resolution + services-host env wiring ([5ef5c87](https://github.com/stacksjs/ts-cloud/commit/5ef5c87)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cli**: 'cloud destroy' command to tear down single-server compute ([574fec9](https://github.com/stacksjs/ts-cloud/commit/574fec9)) _(by Chris <chrisbreuer93@gmail.com>)_
- AWS server deploys via CLI + driver teardown (destroyCompute) ([b6160be](https://github.com/stacksjs/ts-cloud/commit/b6160be)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws**: lightweight Ubuntu EC2 boot path (Forge parity on AWS) ([897cce9](https://github.com/stacksjs/ts-cloud/commit/897cce9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **image**: golden image support — bake recipe, Packer, size optimization ([e5ede13](https://github.com/stacksjs/ts-cloud/commit/e5ede13)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ssh**: declarative SSH key management + fix type conflicts ([cc87663](https://github.com/stacksjs/ts-cloud/commit/cc87663)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: deploy static sites (incl. the dashboard) behind nginx + htpasswd ([1c9ed3a](https://github.com/stacksjs/ts-cloud/commit/1c9ed3a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: ts-cloud dashboard (stx) with SSH key management ([42c2e18](https://github.com/stacksjs/ts-cloud/commit/42c2e18)) _(by Chris <chrisbreuer93@gmail.com>)_
- **nginx**: HTTP Basic auth (htpasswd) for sites ([64237b4](https://github.com/stacksjs/ts-cloud/commit/64237b4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **preset**: Laravel preset + docs ([402635e](https://github.com/stacksjs/ts-cloud/commit/402635e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **notify**: Slack/Discord/Telegram/email/webhook notifications ([51faa0a](https://github.com/stacksjs/ts-cloud/commit/51faa0a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ops**: UFW firewall, auto-updates, monitoring, scheduled backups ([3e2ccd7](https://github.com/stacksjs/ts-cloud/commit/3e2ccd7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ssl**: Let's Encrypt via certbot + custom certs, auto-renew ([bc0af72](https://github.com/stacksjs/ts-cloud/commit/bc0af72)) _(by Chris <chrisbreuer93@gmail.com>)_
- **db**: on-box database + cache/search provisioning ([5a2b284](https://github.com/stacksjs/ts-cloud/commit/5a2b284)) _(by Chris <chrisbreuer93@gmail.com>)_
- **laravel**: queue workers, scheduler, and daemons ([9557430](https://github.com/stacksjs/ts-cloud/commit/9557430)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: git tag-based deploy strategy ([4009c58](https://github.com/stacksjs/ts-cloud/commit/4009c58)) _(by Chris <chrisbreuer93@gmail.com>)_
- **laravel**: end-to-end git deploy path for PHP/Laravel sites ([a4d63d2](https://github.com/stacksjs/ts-cloud/commit/a4d63d2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: atomic zero-downtime releases + git-clone deploy ([c38fc09](https://github.com/stacksjs/ts-cloud/commit/c38fc09)) _(by Chris <chrisbreuer93@gmail.com>)_
- **nginx**: generate per-site nginx vhosts for Laravel/PHP/static/SPA ([a82c885](https://github.com/stacksjs/ts-cloud/commit/a82c885)) _(by Chris <chrisbreuer93@gmail.com>)_
- **php**: provision nginx + php-fpm + Composer on the box ([db25aec](https://github.com/stacksjs/ts-cloud/commit/db25aec)) _(by Chris <chrisbreuer93@gmail.com>)_
- **types**: add Laravel/PHP site + compute config model ([a757144](https://github.com/stacksjs/ts-cloud/commit/a757144)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **core,deploy**: resolve post-pull merge conflict and skip empty env stack ([d6318ce](https://github.com/stacksjs/ts-cloud/commit/d6318ce)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **fleet**: force MySQL bind-address override (conf.d load order) ([2167d38](https://github.com/stacksjs/ts-cloud/commit/2167d38)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: bind services to the private network so app servers can connect ([d7ca8e9](https://github.com/stacksjs/ts-cloud/commit/d7ca8e9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: don't pin SSH host keys for ephemeral cloud servers ([681a0ed](https://github.com/stacksjs/ts-cloud/commit/681a0ed)) _(by Chris <chrisbreuer93@gmail.com>)_
- **fleet**: wait for all boxes' cloud-init before deploy; surface services IP ([ad40b56](https://github.com/stacksjs/ts-cloud/commit/ad40b56)) _(by Chris <chrisbreuer93@gmail.com>)_
- harden deploy/provision from review (quoting, idempotency, robustness) ([3e1db84](https://github.com/stacksjs/ts-cloud/commit/3e1db84)) _(by Chris <chrisbreuer93@gmail.com>)_
- **aws**: make live EC2 Laravel deploys actually work end-to-end ([323eb89](https://github.com/stacksjs/ts-cloud/commit/323eb89)) _(by Chris <chrisbreuer93@gmail.com>)_

### ♻️ Code Refactoring

- extract shared Ubuntu bootstrap recipe + baked flag ([0c72640](https://github.com/stacksjs/ts-cloud/commit/0c72640)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧪 Tests

- **laravel**: end-to-end Forge-parity verification ([f6617c6](https://github.com/stacksjs/ts-cloud/commit/f6617c6)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.27 ([bbe8feb](https://github.com/stacksjs/ts-cloud/commit/bbe8feb)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- untrack + gitignore *.tsbuildinfo ([7924869](https://github.com/stacksjs/ts-cloud/commit/7924869)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([306bd92](https://github.com/stacksjs/ts-cloud/commit/306bd92)) _(by Chris <chrisbreuer93@gmail.com>)_

### Merge

- Laravel Forge parity (Hetzner + AWS), golden images, stx UI ([2487985](https://github.com/stacksjs/ts-cloud/commit/2487985)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.25...v0.2.26)

### 🚀 Features

- codify CDN-in-front-of-Hetzner-origin pattern ([c39aa3a](https://github.com/stacksjs/ts-cloud/commit/c39aa3a)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.26 ([1c900ba](https://github.com/stacksjs/ts-cloud/commit/1c900ba)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.24...v0.2.25)

### 🚀 Features

- **hetzner**: provision rpx gateway + reload routes after deploy ([85ce308](https://github.com/stacksjs/ts-cloud/commit/85ce308)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: generate rpx gateway config from the sites model ([1470b0c](https://github.com/stacksjs/ts-cloud/commit/1470b0c)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.25 ([d058678](https://github.com/stacksjs/ts-cloud/commit/d058678)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.23...v0.2.24)

### 🧹 Chores

- release v0.2.24 ([27d7fee](https://github.com/stacksjs/ts-cloud/commit/27d7fee)) _(by Chris <chrisbreuer93@gmail.com>)_

### ⏪ Reverts

- **hetzner**: drop ts-cloud's own Caddy reverse-proxy generation ([7ede40a](https://github.com/stacksjs/ts-cloud/commit/7ede40a)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.22...v0.2.23)

### 🚀 Features

- **cli**: migrate:storage command ([79cecd6](https://github.com/stacksjs/ts-cloud/commit/79cecd6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **migrate**: cross-provider object-storage migration ([254df7f](https://github.com/stacksjs/ts-cloud/commit/254df7f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **s3**: binary-safe getObjectBytes ([b45b865](https://github.com/stacksjs/ts-cloud/commit/b45b865)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧪 Tests

- **migrate**: cross-provider migration tests + docs ([267b038](https://github.com/stacksjs/ts-cloud/commit/267b038)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.23 ([005f57c](https://github.com/stacksjs/ts-cloud/commit/005f57c)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.21...v0.2.22)

### 🚀 Features

- **deploy**: explicit per-site bucket vs server deploy target ([ecdc855](https://github.com/stacksjs/ts-cloud/commit/ecdc855)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: reverse proxy + auto TLS + multi-app consolidation ([0017858](https://github.com/stacksjs/ts-cloud/commit/0017858)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.22 ([2388e14](https://github.com/stacksjs/ts-cloud/commit/2388e14)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.20...v0.2.21)

### 🚀 Features

- **compute**: add site.preStart hook to install/build on the server ([bb4d807](https://github.com/stacksjs/ts-cloud/commit/bb4d807)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- **hetzner**: raise SSH/SCP maxBuffer for release deploys ([c09423d](https://github.com/stacksjs/ts-cloud/commit/c09423d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: map instance sizes to non-deprecated server types ([799788e](https://github.com/stacksjs/ts-cloud/commit/799788e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: run cloud-init bootstrap under bash ([f8ceb36](https://github.com/stacksjs/ts-cloud/commit/f8ceb36)) _(by Chris <chrisbreuer93@gmail.com>)_
- **hetzner**: type fetchImpl with a minimal signature to satisfy tsc ([2ab44b3](https://github.com/stacksjs/ts-cloud/commit/2ab44b3)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.21 ([9aae8f1](https://github.com/stacksjs/ts-cloud/commit/9aae8f1)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.19...v0.2.20)

### 🚀 Features

- **hetzner**: register SSH key on provision and deploy app end-to-end ([bb68f4b](https://github.com/stacksjs/ts-cloud/commit/bb68f4b)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.20 ([c5c20f6](https://github.com/stacksjs/ts-cloud/commit/c5c20f6)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.18...v0.2.19)

### 🐛 Bug Fixes

- **s3**: encode object keys on the string-body upload + get/delete paths too ([5faedb2](https://github.com/stacksjs/ts-cloud/commit/5faedb2)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.19 ([dce8279](https://github.com/stacksjs/ts-cloud/commit/dce8279)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.17...v0.2.18)

### 🐛 Bug Fixes

- **s3**: URI-encode object keys in binary upload + presigned URL signing ([e288505](https://github.com/stacksjs/ts-cloud/commit/e288505)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.18 ([989cf26](https://github.com/stacksjs/ts-cloud/commit/989cf26)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.16...v0.2.17)

### 🧹 Chores

- release v0.2.17 ([b18d362](https://github.com/stacksjs/ts-cloud/commit/b18d362)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.15...v0.2.16)

### 🚀 Features

- add Backblaze B2 and Hetzner object storage support ([efb61c2](https://github.com/stacksjs/ts-cloud/commit/efb61c2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: route compute deploys through cloud drivers ([e449496](https://github.com/stacksjs/ts-cloud/commit/e449496)) _(by Chris <chrisbreuer93@gmail.com>)_
- **drivers**: add AWS and Hetzner cloud driver implementations ([8be9f54](https://github.com/stacksjs/ts-cloud/commit/8be9f54)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: add site stack migration and canonical bucket naming ([cf437f2](https://github.com/stacksjs/ts-cloud/commit/cf437f2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: align stack naming and site stacks with compute origins ([683e379](https://github.com/stacksjs/ts-cloud/commit/683e379)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: add --yes flag and sync CloudFront POST for compute sites ([ebe15c8](https://github.com/stacksjs/ts-cloud/commit/ebe15c8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ses**: accept explicit credentials in SESClient constructor ([fb34d76](https://github.com/stacksjs/ts-cloud/commit/fb34d76)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🐛 Bug Fixes

- **deploy**: redirect GET / to install.sh on compute-backed sites ([aabd301](https://github.com/stacksjs/ts-cloud/commit/aabd301)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: route install.sh and root paths to S3 on compute-origin sites ([8672525](https://github.com/stacksjs/ts-cloud/commit/8672525)) _(by Chris <chrisbreuer93@gmail.com>)_
- **core**: refine CloudDriver types and provider resolution ([a298041](https://github.com/stacksjs/ts-cloud/commit/a298041)) _(by Chris <chrisbreuer93@gmail.com>)_
- **infrastructure**: forward auth and API POST paths to compute via CloudFront ([69e67f9](https://github.com/stacksjs/ts-cloud/commit/69e67f9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **scripts**: stop double-generating CHANGELOG on release ([8e06894](https://github.com/stacksjs/ts-cloud/commit/8e06894)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_

### 🤖 Continuous Integration

- **buddy-bot**: add daily cleanup cron to workflow ([964020d](https://github.com/stacksjs/ts-cloud/commit/964020d)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_
- **buddy-bot**: regenerate workflow from current template ([65bb82d](https://github.com/stacksjs/ts-cloud/commit/65bb82d)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_

### 🧹 Chores

- release v0.2.16 ([7e23874](https://github.com/stacksjs/ts-cloud/commit/7e23874)) _(by Chris <chrisbreuer93@gmail.com>)_
- caddy support ([7f5c19a](https://github.com/stacksjs/ts-cloud/commit/7f5c19a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: bump better-dx to ^0.2.15 ([ce4353a](https://github.com/stacksjs/ts-cloud/commit/ce4353a)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Glenn Michael Torregosa <gtorregosa@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.14...v0.2.15)

### 🧹 Chores

- release v0.2.15 ([f23c0fb](https://github.com/stacksjs/ts-cloud/commit/f23c0fb)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.13...v0.2.14)

### 🧹 Chores

- release v0.2.14 ([123a11c](https://github.com/stacksjs/ts-cloud/commit/123a11c)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.12...v0.2.13)

### 🧹 Chores

- release v0.2.13 ([0b6c15f](https://github.com/stacksjs/ts-cloud/commit/0b6c15f)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.11...v0.2.12)

### 🧹 Chores

- release v0.2.12 ([b6e3ee1](https://github.com/stacksjs/ts-cloud/commit/b6e3ee1)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.10...v0.2.11)

### 🚀 Features

- **cost**: cache Cost Explorer responses on disk to skip $0.01/req billing ([76316e2](https://github.com/stacksjs/ts-cloud/commit/76316e2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **cost**: add --output flag to cost:analyze (writes ./aws.md) ([d8783dc](https://github.com/stacksjs/ts-cloud/commit/d8783dc)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **cli**: wire --profile into cost:analyze, fix clapp colon-command routing ([b4c4f0a](https://github.com/stacksjs/ts-cloud/commit/b4c4f0a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **cost**: add cost:analyze command ([32364cc](https://github.com/stacksjs/ts-cloud/commit/32364cc)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🐛 Bug Fixes

- route api origin to app port ([d827687](https://github.com/stacksjs/ts-cloud/commit/d827687)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cost**: replace mock-data stubs with 'not implemented' warnings ([88191b8](https://github.com/stacksjs/ts-cloud/commit/88191b8)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **s3**: unwrap XML root so list/listBuckets actually return results ([fd6a213](https://github.com/stacksjs/ts-cloud/commit/fd6a213)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **s3**: respect configured profile in all credential paths ([6dbdc50](https://github.com/stacksjs/ts-cloud/commit/6dbdc50)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 📚 Documentation

- **cost**: add features/cost.md covering cost:analyze + cache + status ([7211d73](https://github.com/stacksjs/ts-cloud/commit/7211d73)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🤖 Continuous Integration

- build workspace before running tests ([8d4f1f8](https://github.com/stacksjs/ts-cloud/commit/8d4f1f8)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🧹 Chores

- release v0.2.11 ([6989d4f](https://github.com/stacksjs/ts-cloud/commit/6989d4f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: bump @stacksjs/clapp to 0.2.8 + drop colon-command shim ([84ab03f](https://github.com/stacksjs/ts-cloud/commit/84ab03f)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- refresh bun.lock to pick up bun-plugin-dtsx@0.9.18 ([afb6d51](https://github.com/stacksjs/ts-cloud/commit/afb6d51)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.9...v0.2.10)

### 🐛 Bug Fixes

- **deploy**: re-export deploySite + helper types from package root ([192168d](https://github.com/stacksjs/ts-cloud/commit/192168d)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.10 ([7584605](https://github.com/stacksjs/ts-cloud/commit/7584605)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.8...v0.2.9)

### 🚀 Features

- **deploy**: add deploySite — opinionated wrapper for static sites ([9ed6452](https://github.com/stacksjs/ts-cloud/commit/9ed6452)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.9 ([617b6e9](https://github.com/stacksjs/ts-cloud/commit/617b6e9)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.7...v0.2.8)

### 🚀 Features

- **deploy**: add singlePageApp option for static site CloudFront ([4846af1](https://github.com/stacksjs/ts-cloud/commit/4846af1)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.8 ([398c571](https://github.com/stacksjs/ts-cloud/commit/398c571)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.6...v0.2.7)

### 🧹 Chores

- release v0.2.7 ([b754a46](https://github.com/stacksjs/ts-cloud/commit/b754a46)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.5...v0.2.6)

### 🐛 Bug Fixes

- build core for node builtins ([9349974](https://github.com/stacksjs/ts-cloud/commit/9349974)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.6 ([38a16f5](https://github.com/stacksjs/ts-cloud/commit/38a16f5)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.4...v0.2.5)

### 🐛 Bug Fixes

- slim ts-cloud package publish ([17b6447](https://github.com/stacksjs/ts-cloud/commit/17b6447)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🧹 Chores

- release v0.2.5 ([4b0b08e](https://github.com/stacksjs/ts-cloud/commit/4b0b08e)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.3...v0.2.4)

### 🚀 Features

- SSR site deploys to EC2 via SSM Run Command ([d6bf506](https://github.com/stacksjs/ts-cloud/commit/d6bf506)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🐛 Bug Fixes

- publish ts-cloud core declarations ([e7dc34b](https://github.com/stacksjs/ts-cloud/commit/e7dc34b)) _(by Chris <chrisbreuer93@gmail.com>)_
- add setup-bun to publish-commit job ([ea2b90b](https://github.com/stacksjs/ts-cloud/commit/ea2b90b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **security**: close port 22 by default; add compute.allowSsh opt-in ([0ebaa0c](https://github.com/stacksjs/ts-cloud/commit/0ebaa0c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- Route53 deploy path, auto-upload, and SPA/SSG handling ([5c3e598](https://github.com/stacksjs/ts-cloud/commit/5c3e598)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### ♻️ Code Refactoring

- use compute presence as deploy-mode discriminator ([d368bff](https://github.com/stacksjs/ts-cloud/commit/d368bff)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🧪 Tests

- cover SSR EC2 deploy feature ([6d1c62d](https://github.com/stacksjs/ts-cloud/commit/6d1c62d)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🤖 Continuous Integration

- drop redundant setup-bun (pantry installs bun via deps.yaml) ([9737bea](https://github.com/stacksjs/ts-cloud/commit/9737bea)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🧹 Chores

- release v0.2.4 ([5bafd23](https://github.com/stacksjs/ts-cloud/commit/5bafd23)) _(by Chris <chrisbreuer93@gmail.com>)_
- refresh bun.lock and apply pickier --fix ([e90ed59](https://github.com/stacksjs/ts-cloud/commit/e90ed59)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- refresh bun.lock ([d4b8e15](https://github.com/stacksjs/ts-cloud/commit/d4b8e15)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fresh install to pick up dtsx 0.9.14 and bunfig 0.15.9 ([9f0e322](https://github.com/stacksjs/ts-cloud/commit/9f0e322)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fix lint errors ([f334ca9](https://github.com/stacksjs/ts-cloud/commit/f334ca9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fresh install to pick up pickier 0.1.21 ([951d7ad](https://github.com/stacksjs/ts-cloud/commit/951d7ad)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fix lint errors ([29e7f80](https://github.com/stacksjs/ts-cloud/commit/29e7f80)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- gitignore pantry directory ([dc8a352](https://github.com/stacksjs/ts-cloud/commit/dc8a352)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fix lint errors ([a34c6d7](https://github.com/stacksjs/ts-cloud/commit/a34c6d7)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update all non-major dependencies (rebased) (#97) ([8eff742](https://github.com/stacksjs/ts-cloud/commit/8eff742)) _(by [github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>](https://github.com/github-actions[bot]))_ ([#97](https://github.com/stacksjs/ts-cloud/issues/97), [#97](https://github.com/stacksjs/ts-cloud/issues/97))
- fix lint errors ([a1c2743](https://github.com/stacksjs/ts-cloud/commit/a1c2743)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- repo cleanup and modernization ([c77b8f8](https://github.com/stacksjs/ts-cloud/commit/c77b8f8)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- remove redundant docs/.vitepress ([44c7927](https://github.com/stacksjs/ts-cloud/commit/44c7927)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- use Pantry action for publish-commit and add job dependencies ([339461e](https://github.com/stacksjs/ts-cloud/commit/339461e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update all non-major dependencies (rebased) (#94) ([9231f79](https://github.com/stacksjs/ts-cloud/commit/9231f79)) _(by [github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>](https://github.com/github-actions[bot]))_ ([#94](https://github.com/stacksjs/ts-cloud/issues/94), [#94](https://github.com/stacksjs/ts-cloud/issues/94))
- wip ([183dd58](https://github.com/stacksjs/ts-cloud/commit/183dd58)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- remove file ignores from pickier config ([298e533](https://github.com/stacksjs/ts-cloud/commit/298e533)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- add CLAUDE.md and CHANGELOG.md to pickier ignores ([42334b2](https://github.com/stacksjs/ts-cloud/commit/42334b2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fix lint warnings ([8b40527](https://github.com/stacksjs/ts-cloud/commit/8b40527)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.2.3

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.2...v0.2.3)

### 🧹 Chores

- release v0.2.3 ([e0033f6](https://github.com/stacksjs/ts-cloud/commit/e0033f6)) _(by Chris <chrisbreuer93@gmail.com>)_
- more ci log enhancements ([7ee2112](https://github.com/stacksjs/ts-cloud/commit/7ee2112)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([f265d66](https://github.com/stacksjs/ts-cloud/commit/f265d66)) _(by Chris <chrisbreuer93@gmail.com>)_
- enrich CLAUDE.md with detailed project context from README ([eddba32](https://github.com/stacksjs/ts-cloud/commit/eddba32)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- update CLAUDE.md with project context and crosswind details ([670aa1c](https://github.com/stacksjs/ts-cloud/commit/670aa1c)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.2.2...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.2...HEAD)

### 🧹 Chores

- more ci log enhancements ([7ee2112](https://github.com/stacksjs/ts-cloud/commit/7ee2112)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([f265d66](https://github.com/stacksjs/ts-cloud/commit/f265d66)) _(by Chris <chrisbreuer93@gmail.com>)_
- enrich CLAUDE.md with detailed project context from README ([eddba32](https://github.com/stacksjs/ts-cloud/commit/eddba32)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- update CLAUDE.md with project context and crosswind details ([670aa1c](https://github.com/stacksjs/ts-cloud/commit/670aa1c)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.2.2

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.1...v0.2.2)

### 🐛 Bug Fixes

- update imports from ts-cloud to @stacksjs/ts-cloud and add @stacksjs/ts-xml dep ([538ee9f](https://github.com/stacksjs/ts-cloud/commit/538ee9f)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- replace stale ts-xml workspace link with @stacksjs/ts-xml ([d1f1a49](https://github.com/stacksjs/ts-cloud/commit/d1f1a49)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🧹 Chores

- release v0.2.2 ([b905c33](https://github.com/stacksjs/ts-cloud/commit/b905c33)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ff077db](https://github.com/stacksjs/ts-cloud/commit/ff077db)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- add proper claude code guidelines ([cf5e3ce](https://github.com/stacksjs/ts-cloud/commit/cf5e3ce)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([2669f41](https://github.com/stacksjs/ts-cloud/commit/2669f41)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- use pantry monorepo action instead of pantry-setup ([71f6a6a](https://github.com/stacksjs/ts-cloud/commit/71f6a6a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- minor updates ([ed3695d](https://github.com/stacksjs/ts-cloud/commit/ed3695d)) _(by Chris <chrisbreuer93@gmail.com>)_
- use `ts-xml` ([a49daf3](https://github.com/stacksjs/ts-cloud/commit/a49daf3)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.2.1...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.1...HEAD)

### 🐛 Bug Fixes

- update imports from ts-cloud to @stacksjs/ts-cloud and add @stacksjs/ts-xml dep ([538ee9f](https://github.com/stacksjs/ts-cloud/commit/538ee9f)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- replace stale ts-xml workspace link with @stacksjs/ts-xml ([d1f1a49](https://github.com/stacksjs/ts-cloud/commit/d1f1a49)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🧹 Chores

- wip ([ff077db](https://github.com/stacksjs/ts-cloud/commit/ff077db)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- add proper claude code guidelines ([cf5e3ce](https://github.com/stacksjs/ts-cloud/commit/cf5e3ce)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([2669f41](https://github.com/stacksjs/ts-cloud/commit/2669f41)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- use pantry monorepo action instead of pantry-setup ([71f6a6a](https://github.com/stacksjs/ts-cloud/commit/71f6a6a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- minor updates ([ed3695d](https://github.com/stacksjs/ts-cloud/commit/ed3695d)) _(by Chris <chrisbreuer93@gmail.com>)_
- use `ts-xml` ([a49daf3](https://github.com/stacksjs/ts-cloud/commit/a49daf3)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.2.1

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.0...v0.2.1)

### 🧹 Chores

- release v0.2.1 ([88fa496](https://github.com/stacksjs/ts-cloud/commit/88fa496)) _(by Chris <chrisbreuer93@gmail.com>)_
- minor adjustments ([7a3bee2](https://github.com/stacksjs/ts-cloud/commit/7a3bee2)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

## v0.2.0...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.2.0...HEAD)

### 🧹 Chores

- minor adjustments ([7a3bee2](https://github.com/stacksjs/ts-cloud/commit/7a3bee2)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

## v0.2.0

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.14...v0.2.0)

### 🚀 Features

- add installScript support for curl  ([09a4206](https://github.com/stacksjs/ts-cloud/commit/09a4206)) _(by  bash deployments <Chris>)_
- support custom S3 bucket name in site config ([8099501](https://github.com/stacksjs/ts-cloud/commit/8099501)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- move restoreEnv declaration outside try block for scope access ([4432da6](https://github.com/stacksjs/ts-cloud/commit/4432da6)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🧹 Chores

- release v0.2.0 ([8e6832b](https://github.com/stacksjs/ts-cloud/commit/8e6832b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([755e39b](https://github.com/stacksjs/ts-cloud/commit/755e39b)) _(by Chris <chrisbreuer93@gmail.com>)_
- ignore claude config in linter ([d0ef83a](https://github.com/stacksjs/ts-cloud/commit/d0ef83a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- add claude code guidelines ([3575c67](https://github.com/stacksjs/ts-cloud/commit/3575c67)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fix lint errors ([218ef49](https://github.com/stacksjs/ts-cloud/commit/218ef49)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update all non-major dependencies (updated) (#91) ([8da4c91](https://github.com/stacksjs/ts-cloud/commit/8da4c91)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#91](https://github.com/stacksjs/ts-cloud/issues/91), [#91](https://github.com/stacksjs/ts-cloud/issues/91))
- **deps**: update github actions (#93) ([cafc2af](https://github.com/stacksjs/ts-cloud/commit/cafc2af)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#93](https://github.com/stacksjs/ts-cloud/issues/93), [#93](https://github.com/stacksjs/ts-cloud/issues/93))

### Contributors

- _ bash deployments <Chris>_
- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.14...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.14...HEAD)

### 🚀 Features

- add installScript support for curl  ([09a4206](https://github.com/stacksjs/ts-cloud/commit/09a4206)) _(by  bash deployments <Chris>)_
- support custom S3 bucket name in site config ([8099501](https://github.com/stacksjs/ts-cloud/commit/8099501)) _(by Chris <chrisbreuer93@gmail.com>)_

### 🐛 Bug Fixes

- move restoreEnv declaration outside try block for scope access ([4432da6](https://github.com/stacksjs/ts-cloud/commit/4432da6)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 🧹 Chores

- wip ([755e39b](https://github.com/stacksjs/ts-cloud/commit/755e39b)) _(by Chris <chrisbreuer93@gmail.com>)_
- ignore claude config in linter ([d0ef83a](https://github.com/stacksjs/ts-cloud/commit/d0ef83a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- add claude code guidelines ([3575c67](https://github.com/stacksjs/ts-cloud/commit/3575c67)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fix lint errors ([218ef49](https://github.com/stacksjs/ts-cloud/commit/218ef49)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update all non-major dependencies (updated) (#91) ([8da4c91](https://github.com/stacksjs/ts-cloud/commit/8da4c91)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#91](https://github.com/stacksjs/ts-cloud/issues/91), [#91](https://github.com/stacksjs/ts-cloud/issues/91))
- **deps**: update github actions (#93) ([cafc2af](https://github.com/stacksjs/ts-cloud/commit/cafc2af)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#93](https://github.com/stacksjs/ts-cloud/issues/93), [#93](https://github.com/stacksjs/ts-cloud/issues/93))

### Contributors

- _ bash deployments <Chris>_
- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.14

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.13...v0.1.14)

### 🧹 Chores

- release v0.1.14 ([f38d027](https://github.com/stacksjs/ts-cloud/commit/f38d027)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([922c6e2](https://github.com/stacksjs/ts-cloud/commit/922c6e2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([5ab2ee4](https://github.com/stacksjs/ts-cloud/commit/5ab2ee4)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.13...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.13...HEAD)

### 🧹 Chores

- wip ([922c6e2](https://github.com/stacksjs/ts-cloud/commit/922c6e2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([5ab2ee4](https://github.com/stacksjs/ts-cloud/commit/5ab2ee4)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.13

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.12...v0.1.13)

### 🧹 Chores

- release v0.1.13 ([3b8f7a9](https://github.com/stacksjs/ts-cloud/commit/3b8f7a9)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([f33d832](https://github.com/stacksjs/ts-cloud/commit/f33d832)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update github actions (rebased) (#90) ([cf5b58a](https://github.com/stacksjs/ts-cloud/commit/cf5b58a)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#90](https://github.com/stacksjs/ts-cloud/issues/90), [#90](https://github.com/stacksjs/ts-cloud/issues/90))
- add 15min timeout to publish-commit job ([de6f1da](https://github.com/stacksjs/ts-cloud/commit/de6f1da)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update github actions (rebased) (#88) ([416c4da](https://github.com/stacksjs/ts-cloud/commit/416c4da)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#88](https://github.com/stacksjs/ts-cloud/issues/88), [#88](https://github.com/stacksjs/ts-cloud/issues/88))
- **deps**: update all non-major dependencies (rebased) (#89) ([a49e117](https://github.com/stacksjs/ts-cloud/commit/a49e117)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#89](https://github.com/stacksjs/ts-cloud/issues/89), [#89](https://github.com/stacksjs/ts-cloud/issues/89))
- wip ([2ab9475](https://github.com/stacksjs/ts-cloud/commit/2ab9475)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([57ae088](https://github.com/stacksjs/ts-cloud/commit/57ae088)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ae1b283](https://github.com/stacksjs/ts-cloud/commit/ae1b283)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([9ce462b](https://github.com/stacksjs/ts-cloud/commit/9ce462b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([57eb972](https://github.com/stacksjs/ts-cloud/commit/57eb972)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([419bf2c](https://github.com/stacksjs/ts-cloud/commit/419bf2c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([926225f](https://github.com/stacksjs/ts-cloud/commit/926225f)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.12...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.12...HEAD)

### 🧹 Chores

- wip ([f33d832](https://github.com/stacksjs/ts-cloud/commit/f33d832)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update github actions (rebased) (#90) ([cf5b58a](https://github.com/stacksjs/ts-cloud/commit/cf5b58a)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#90](https://github.com/stacksjs/ts-cloud/issues/90), [#90](https://github.com/stacksjs/ts-cloud/issues/90))
- add 15min timeout to publish-commit job ([de6f1da](https://github.com/stacksjs/ts-cloud/commit/de6f1da)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update github actions (rebased) (#88) ([416c4da](https://github.com/stacksjs/ts-cloud/commit/416c4da)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#88](https://github.com/stacksjs/ts-cloud/issues/88), [#88](https://github.com/stacksjs/ts-cloud/issues/88))
- **deps**: update all non-major dependencies (rebased) (#89) ([a49e117](https://github.com/stacksjs/ts-cloud/commit/a49e117)) _(by [github-actions`[bot]` <41898282+github-actions`[bot]`@users.noreply.github.com>](https://github.com/github-actions`[bot]`))_ ([#89](https://github.com/stacksjs/ts-cloud/issues/89), [#89](https://github.com/stacksjs/ts-cloud/issues/89))
- wip ([2ab9475](https://github.com/stacksjs/ts-cloud/commit/2ab9475)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([57ae088](https://github.com/stacksjs/ts-cloud/commit/57ae088)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ae1b283](https://github.com/stacksjs/ts-cloud/commit/ae1b283)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([9ce462b](https://github.com/stacksjs/ts-cloud/commit/9ce462b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([57eb972](https://github.com/stacksjs/ts-cloud/commit/57eb972)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([419bf2c](https://github.com/stacksjs/ts-cloud/commit/419bf2c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([926225f](https://github.com/stacksjs/ts-cloud/commit/926225f)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.12

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.11...v0.1.12)

### 🧹 Chores

- release v0.1.12 ([aada86a](https://github.com/stacksjs/ts-cloud/commit/aada86a)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([5ff6f73](https://github.com/stacksjs/ts-cloud/commit/5ff6f73)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([243935e](https://github.com/stacksjs/ts-cloud/commit/243935e)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([dfb1281](https://github.com/stacksjs/ts-cloud/commit/dfb1281)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update all non-major dependencies (#64) ([3e1148d](https://github.com/stacksjs/ts-cloud/commit/3e1148d)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#64](https://github.com/stacksjs/ts-cloud/issues/64), [#64](https://github.com/stacksjs/ts-cloud/issues/64))
- wip ([5c4585b](https://github.com/stacksjs/ts-cloud/commit/5c4585b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([e67078c](https://github.com/stacksjs/ts-cloud/commit/e67078c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([8b585b2](https://github.com/stacksjs/ts-cloud/commit/8b585b2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([775b7b9](https://github.com/stacksjs/ts-cloud/commit/775b7b9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ac577c7](https://github.com/stacksjs/ts-cloud/commit/ac577c7)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([b309fca](https://github.com/stacksjs/ts-cloud/commit/b309fca)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([350892e](https://github.com/stacksjs/ts-cloud/commit/350892e)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([c6baf7a](https://github.com/stacksjs/ts-cloud/commit/c6baf7a)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([09ec287](https://github.com/stacksjs/ts-cloud/commit/09ec287)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.11...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.11...HEAD)

### 🧹 Chores

- wip ([5ff6f73](https://github.com/stacksjs/ts-cloud/commit/5ff6f73)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([243935e](https://github.com/stacksjs/ts-cloud/commit/243935e)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([dfb1281](https://github.com/stacksjs/ts-cloud/commit/dfb1281)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update all non-major dependencies (#64) ([3e1148d](https://github.com/stacksjs/ts-cloud/commit/3e1148d)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#64](https://github.com/stacksjs/ts-cloud/issues/64), [#64](https://github.com/stacksjs/ts-cloud/issues/64))
- wip ([5c4585b](https://github.com/stacksjs/ts-cloud/commit/5c4585b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([e67078c](https://github.com/stacksjs/ts-cloud/commit/e67078c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([8b585b2](https://github.com/stacksjs/ts-cloud/commit/8b585b2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([775b7b9](https://github.com/stacksjs/ts-cloud/commit/775b7b9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ac577c7](https://github.com/stacksjs/ts-cloud/commit/ac577c7)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([b309fca](https://github.com/stacksjs/ts-cloud/commit/b309fca)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([350892e](https://github.com/stacksjs/ts-cloud/commit/350892e)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([c6baf7a](https://github.com/stacksjs/ts-cloud/commit/c6baf7a)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([09ec287](https://github.com/stacksjs/ts-cloud/commit/09ec287)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.11

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.10...v0.1.11)

### 🧹 Chores

- release v0.1.11 ([9b67be7](https://github.com/stacksjs/ts-cloud/commit/9b67be7)) _(by Chris <chrisbreuer93@gmail.com>)_
- use `@stacksjs` prefix ([2374934](https://github.com/stacksjs/ts-cloud/commit/2374934)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

## v0.1.10...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.10...HEAD)

### 🧹 Chores

- use `@stacksjs` prefix ([2374934](https://github.com/stacksjs/ts-cloud/commit/2374934)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

## v0.1.10

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.9...v0.1.10)

### 🧹 Chores

- release v0.1.10 ([0d12779](https://github.com/stacksjs/ts-cloud/commit/0d12779)) _(by Chris <chrisbreuer93@gmail.com>)_
- update cover image ([1486d39](https://github.com/stacksjs/ts-cloud/commit/1486d39)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([729c504](https://github.com/stacksjs/ts-cloud/commit/729c504)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1fe6c1d](https://github.com/stacksjs/ts-cloud/commit/1fe6c1d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([5e9056b](https://github.com/stacksjs/ts-cloud/commit/5e9056b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([eab497d](https://github.com/stacksjs/ts-cloud/commit/eab497d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([658d92f](https://github.com/stacksjs/ts-cloud/commit/658d92f)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([a8271c5](https://github.com/stacksjs/ts-cloud/commit/a8271c5)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([33044d6](https://github.com/stacksjs/ts-cloud/commit/33044d6)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

## v0.1.9...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.9...HEAD)

### 🧹 Chores

- update cover image ([1486d39](https://github.com/stacksjs/ts-cloud/commit/1486d39)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([729c504](https://github.com/stacksjs/ts-cloud/commit/729c504)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1fe6c1d](https://github.com/stacksjs/ts-cloud/commit/1fe6c1d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([5e9056b](https://github.com/stacksjs/ts-cloud/commit/5e9056b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([eab497d](https://github.com/stacksjs/ts-cloud/commit/eab497d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([658d92f](https://github.com/stacksjs/ts-cloud/commit/658d92f)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([a8271c5](https://github.com/stacksjs/ts-cloud/commit/a8271c5)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([33044d6](https://github.com/stacksjs/ts-cloud/commit/33044d6)) _(by Chris <chrisbreuer93@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_

## v0.1.9

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.8...v0.1.9)

### 🧹 Chores

- release v0.1.9 ([b0bec0b](https://github.com/stacksjs/ts-cloud/commit/b0bec0b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([92a306f](https://github.com/stacksjs/ts-cloud/commit/92a306f)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([0ba5fb4](https://github.com/stacksjs/ts-cloud/commit/0ba5fb4)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.8...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.8...HEAD)

### 🧹 Chores

- wip ([92a306f](https://github.com/stacksjs/ts-cloud/commit/92a306f)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([0ba5fb4](https://github.com/stacksjs/ts-cloud/commit/0ba5fb4)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.8

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.7...v0.1.8)

### 🧹 Chores

- release v0.1.8 ([ff5996b](https://github.com/stacksjs/ts-cloud/commit/ff5996b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([f241058](https://github.com/stacksjs/ts-cloud/commit/f241058)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([65ce87c](https://github.com/stacksjs/ts-cloud/commit/65ce87c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ab4097c](https://github.com/stacksjs/ts-cloud/commit/ab4097c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([1230c95](https://github.com/stacksjs/ts-cloud/commit/1230c95)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([6245192](https://github.com/stacksjs/ts-cloud/commit/6245192)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([4a9ba01](https://github.com/stacksjs/ts-cloud/commit/4a9ba01)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([b2ff8c1](https://github.com/stacksjs/ts-cloud/commit/b2ff8c1)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([cf0cfd4](https://github.com/stacksjs/ts-cloud/commit/cf0cfd4)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 📄 Miscellaneous

- Revert "chore: wip" ([ba20e29](https://github.com/stacksjs/ts-cloud/commit/ba20e29)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.7...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.7...HEAD)

### 🧹 Chores

- wip ([f241058](https://github.com/stacksjs/ts-cloud/commit/f241058)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([65ce87c](https://github.com/stacksjs/ts-cloud/commit/65ce87c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ab4097c](https://github.com/stacksjs/ts-cloud/commit/ab4097c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([1230c95](https://github.com/stacksjs/ts-cloud/commit/1230c95)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([6245192](https://github.com/stacksjs/ts-cloud/commit/6245192)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([4a9ba01](https://github.com/stacksjs/ts-cloud/commit/4a9ba01)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([b2ff8c1](https://github.com/stacksjs/ts-cloud/commit/b2ff8c1)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([cf0cfd4](https://github.com/stacksjs/ts-cloud/commit/cf0cfd4)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### 📄 Miscellaneous

- Revert "chore: wip" ([ba20e29](https://github.com/stacksjs/ts-cloud/commit/ba20e29)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.7

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.6...v0.1.7)

### 🧹 Chores

- release v0.1.7 ([957bfe6](https://github.com/stacksjs/ts-cloud/commit/957bfe6)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([79a991b](https://github.com/stacksjs/ts-cloud/commit/79a991b)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.6...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.6...HEAD)

### 🧹 Chores

- wip ([79a991b](https://github.com/stacksjs/ts-cloud/commit/79a991b)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.6

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.5...v0.1.6)

### 🧹 Chores

- release v0.1.6 ([3c48309](https://github.com/stacksjs/ts-cloud/commit/3c48309)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([2647c13](https://github.com/stacksjs/ts-cloud/commit/2647c13)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.5...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.5...HEAD)

### 🧹 Chores

- wip ([2647c13](https://github.com/stacksjs/ts-cloud/commit/2647c13)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.5

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.4...v0.1.5)

### 🧹 Chores

- release v0.1.5 ([aa12a21](https://github.com/stacksjs/ts-cloud/commit/aa12a21)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([f865143](https://github.com/stacksjs/ts-cloud/commit/f865143)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.4...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.4...HEAD)

### 🧹 Chores

- wip ([f865143](https://github.com/stacksjs/ts-cloud/commit/f865143)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.4

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.3...v0.1.4)

### 🧹 Chores

- release v0.1.4 ([5bd4619](https://github.com/stacksjs/ts-cloud/commit/5bd4619)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([0fe5a0b](https://github.com/stacksjs/ts-cloud/commit/0fe5a0b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- release v0.1.4 ([1e03ed0](https://github.com/stacksjs/ts-cloud/commit/1e03ed0)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([7783ce9](https://github.com/stacksjs/ts-cloud/commit/7783ce9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([f9ab648](https://github.com/stacksjs/ts-cloud/commit/f9ab648)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([b9eafaf](https://github.com/stacksjs/ts-cloud/commit/b9eafaf)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([340bfb3](https://github.com/stacksjs/ts-cloud/commit/340bfb3)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update all non-major dependencies (#30) ([0625943](https://github.com/stacksjs/ts-cloud/commit/0625943)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#30](https://github.com/stacksjs/ts-cloud/issues/30), [#30](https://github.com/stacksjs/ts-cloud/issues/30))
- wip ([048326b](https://github.com/stacksjs/ts-cloud/commit/048326b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([2dd6100](https://github.com/stacksjs/ts-cloud/commit/2dd6100)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([f67abe2](https://github.com/stacksjs/ts-cloud/commit/f67abe2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([a79efb4](https://github.com/stacksjs/ts-cloud/commit/a79efb4)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ed62622](https://github.com/stacksjs/ts-cloud/commit/ed62622)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([2bdf2b8](https://github.com/stacksjs/ts-cloud/commit/2bdf2b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([2595a73](https://github.com/stacksjs/ts-cloud/commit/2595a73)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([bfd9de2](https://github.com/stacksjs/ts-cloud/commit/bfd9de2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([63651e6](https://github.com/stacksjs/ts-cloud/commit/63651e6)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([dac53c7](https://github.com/stacksjs/ts-cloud/commit/dac53c7)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([cdaba9d](https://github.com/stacksjs/ts-cloud/commit/cdaba9d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([255f5a6](https://github.com/stacksjs/ts-cloud/commit/255f5a6)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1233450](https://github.com/stacksjs/ts-cloud/commit/1233450)) _(by Chris <chrisbreuer93@gmail.com>)_

### 📄 Miscellaneous

- Revert "chore: release v0.1.4" ([2b685aa](https://github.com/stacksjs/ts-cloud/commit/2b685aa)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- Revert "chore: wip" ([f68c382](https://github.com/stacksjs/ts-cloud/commit/f68c382)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _[renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`)_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.3...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.3...HEAD)

### 🧹 Chores

- wip ([0fe5a0b](https://github.com/stacksjs/ts-cloud/commit/0fe5a0b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- release v0.1.4 ([1e03ed0](https://github.com/stacksjs/ts-cloud/commit/1e03ed0)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([7783ce9](https://github.com/stacksjs/ts-cloud/commit/7783ce9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([f9ab648](https://github.com/stacksjs/ts-cloud/commit/f9ab648)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([b9eafaf](https://github.com/stacksjs/ts-cloud/commit/b9eafaf)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([340bfb3](https://github.com/stacksjs/ts-cloud/commit/340bfb3)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update all non-major dependencies (#30) ([0625943](https://github.com/stacksjs/ts-cloud/commit/0625943)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#30](https://github.com/stacksjs/ts-cloud/issues/30), [#30](https://github.com/stacksjs/ts-cloud/issues/30))
- wip ([048326b](https://github.com/stacksjs/ts-cloud/commit/048326b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([2dd6100](https://github.com/stacksjs/ts-cloud/commit/2dd6100)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([f67abe2](https://github.com/stacksjs/ts-cloud/commit/f67abe2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([a79efb4](https://github.com/stacksjs/ts-cloud/commit/a79efb4)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([ed62622](https://github.com/stacksjs/ts-cloud/commit/ed62622)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([2bdf2b8](https://github.com/stacksjs/ts-cloud/commit/2bdf2b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([2595a73](https://github.com/stacksjs/ts-cloud/commit/2595a73)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([bfd9de2](https://github.com/stacksjs/ts-cloud/commit/bfd9de2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([63651e6](https://github.com/stacksjs/ts-cloud/commit/63651e6)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([dac53c7](https://github.com/stacksjs/ts-cloud/commit/dac53c7)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([cdaba9d](https://github.com/stacksjs/ts-cloud/commit/cdaba9d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([255f5a6](https://github.com/stacksjs/ts-cloud/commit/255f5a6)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1233450](https://github.com/stacksjs/ts-cloud/commit/1233450)) _(by Chris <chrisbreuer93@gmail.com>)_

### 📄 Miscellaneous

- Revert "chore: release v0.1.4" ([2b685aa](https://github.com/stacksjs/ts-cloud/commit/2b685aa)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- Revert "chore: wip" ([f68c382](https://github.com/stacksjs/ts-cloud/commit/f68c382)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _[renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`)_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.1

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.0...v0.1.1)

### 🧹 Chores

- release v0.1.1 ([eb0da80](https://github.com/stacksjs/ts-cloud/commit/eb0da80)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([35385cd](https://github.com/stacksjs/ts-cloud/commit/35385cd)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([d13f771](https://github.com/stacksjs/ts-cloud/commit/d13f771)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([dc90d49](https://github.com/stacksjs/ts-cloud/commit/dc90d49)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update actions/checkout action to v6 (#25) ([6b7e021](https://github.com/stacksjs/ts-cloud/commit/6b7e021)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#25](https://github.com/stacksjs/ts-cloud/issues/25), [#25](https://github.com/stacksjs/ts-cloud/issues/25))
- **deps**: update all non-major dependencies (#24) ([1f39b55](https://github.com/stacksjs/ts-cloud/commit/1f39b55)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#24](https://github.com/stacksjs/ts-cloud/issues/24), [#24](https://github.com/stacksjs/ts-cloud/issues/24))
- **deps**: update dependency actions/setup-node to v6.2.0 (#28) ([fadbdb4](https://github.com/stacksjs/ts-cloud/commit/fadbdb4)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#28](https://github.com/stacksjs/ts-cloud/issues/28), [#28](https://github.com/stacksjs/ts-cloud/issues/28))
- wip ([7624f04](https://github.com/stacksjs/ts-cloud/commit/7624f04)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([e8c552b](https://github.com/stacksjs/ts-cloud/commit/e8c552b)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _[renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`)_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.1.0...HEAD

[Compare changes](https://github.com/stacksjs/ts-cloud/compare/v0.1.0...HEAD)

### 🧹 Chores

- wip ([35385cd](https://github.com/stacksjs/ts-cloud/commit/35385cd)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([d13f771](https://github.com/stacksjs/ts-cloud/commit/d13f771)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([dc90d49](https://github.com/stacksjs/ts-cloud/commit/dc90d49)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update actions/checkout action to v6 (#25) ([6b7e021](https://github.com/stacksjs/ts-cloud/commit/6b7e021)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#25](https://github.com/stacksjs/ts-cloud/issues/25), [#25](https://github.com/stacksjs/ts-cloud/issues/25))
- **deps**: update all non-major dependencies (#24) ([1f39b55](https://github.com/stacksjs/ts-cloud/commit/1f39b55)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#24](https://github.com/stacksjs/ts-cloud/issues/24), [#24](https://github.com/stacksjs/ts-cloud/issues/24))
- **deps**: update dependency actions/setup-node to v6.2.0 (#28) ([fadbdb4](https://github.com/stacksjs/ts-cloud/commit/fadbdb4)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#28](https://github.com/stacksjs/ts-cloud/issues/28), [#28](https://github.com/stacksjs/ts-cloud/issues/28))
- wip ([7624f04](https://github.com/stacksjs/ts-cloud/commit/7624f04)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([e8c552b](https://github.com/stacksjs/ts-cloud/commit/e8c552b)) _(by glennmichael123 <gtorregosa@gmail.com>)_

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _[renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`)_
- _glennmichael123 <gtorregosa@gmail.com>_

## v0.0.1

### 🧹 Chores

- wip ([4009e11](https://github.com/stacksjs/ts-cloud/commit/4009e11)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: update all non-major dependencies (#22) ([a03cd5c](https://github.com/stacksjs/ts-cloud/commit/a03cd5c)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#22](https://github.com/stacksjs/ts-cloud/issues/22), [#22](https://github.com/stacksjs/ts-cloud/issues/22))
- wip ([39160b8](https://github.com/stacksjs/ts-cloud/commit/39160b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([ade7ba9](https://github.com/stacksjs/ts-cloud/commit/ade7ba9)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([3fe4d2d](https://github.com/stacksjs/ts-cloud/commit/3fe4d2d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([6f64b1a](https://github.com/stacksjs/ts-cloud/commit/6f64b1a)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([c96ac8a](https://github.com/stacksjs/ts-cloud/commit/c96ac8a)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1115083](https://github.com/stacksjs/ts-cloud/commit/1115083)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update all non-major dependencies (#19) ([445b6e0](https://github.com/stacksjs/ts-cloud/commit/445b6e0)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#19](https://github.com/stacksjs/ts-cloud/issues/19), [#19](https://github.com/stacksjs/ts-cloud/issues/19))
- **deps**: update all non-major dependencies (#20) ([303cb04](https://github.com/stacksjs/ts-cloud/commit/303cb04)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#20](https://github.com/stacksjs/ts-cloud/issues/20), [#20](https://github.com/stacksjs/ts-cloud/issues/20))
- wip ([a6cf95b](https://github.com/stacksjs/ts-cloud/commit/a6cf95b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([eb20531](https://github.com/stacksjs/ts-cloud/commit/eb20531)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([9a184f0](https://github.com/stacksjs/ts-cloud/commit/9a184f0)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([2356702](https://github.com/stacksjs/ts-cloud/commit/2356702)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update dependency actions/cache to v5.0.2 (#17) ([5c176ac](https://github.com/stacksjs/ts-cloud/commit/5c176ac)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#17](https://github.com/stacksjs/ts-cloud/issues/17), [#17](https://github.com/stacksjs/ts-cloud/issues/17))
- **deps**: update all non-major dependencies (#18) ([f6568aa](https://github.com/stacksjs/ts-cloud/commit/f6568aa)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#18](https://github.com/stacksjs/ts-cloud/issues/18), [#18](https://github.com/stacksjs/ts-cloud/issues/18))
- wip ([9e68cdf](https://github.com/stacksjs/ts-cloud/commit/9e68cdf)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([0eae050](https://github.com/stacksjs/ts-cloud/commit/0eae050)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([55dc5b8](https://github.com/stacksjs/ts-cloud/commit/55dc5b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([4923394](https://github.com/stacksjs/ts-cloud/commit/4923394)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update actions/checkout action to v6 (#12) ([2e63bbb](https://github.com/stacksjs/ts-cloud/commit/2e63bbb)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#12](https://github.com/stacksjs/ts-cloud/issues/12), [#12](https://github.com/stacksjs/ts-cloud/issues/12))
- **deps**: update postgres docker tag to v18 (#10) ([c99afbe](https://github.com/stacksjs/ts-cloud/commit/c99afbe)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#10](https://github.com/stacksjs/ts-cloud/issues/10), [#10](https://github.com/stacksjs/ts-cloud/issues/10))
- **deps**: update all non-major dependencies (#7) ([2b1e0dd](https://github.com/stacksjs/ts-cloud/commit/2b1e0dd)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#7](https://github.com/stacksjs/ts-cloud/issues/7), [#7](https://github.com/stacksjs/ts-cloud/issues/7))
- **deps**: update dependency actions/cache to v5.0.2 (#13) ([80130c9](https://github.com/stacksjs/ts-cloud/commit/80130c9)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#13](https://github.com/stacksjs/ts-cloud/issues/13), [#13](https://github.com/stacksjs/ts-cloud/issues/13))
- wip ([ed174d9](https://github.com/stacksjs/ts-cloud/commit/ed174d9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([2d94064](https://github.com/stacksjs/ts-cloud/commit/2d94064)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([6c2dea8](https://github.com/stacksjs/ts-cloud/commit/6c2dea8)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([b6b5257](https://github.com/stacksjs/ts-cloud/commit/b6b5257)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([8169bcd](https://github.com/stacksjs/ts-cloud/commit/8169bcd)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([3f59ed9](https://github.com/stacksjs/ts-cloud/commit/3f59ed9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([6c64b21](https://github.com/stacksjs/ts-cloud/commit/6c64b21)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([b0502dc](https://github.com/stacksjs/ts-cloud/commit/b0502dc)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([cbdedce](https://github.com/stacksjs/ts-cloud/commit/cbdedce)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([d599fa7](https://github.com/stacksjs/ts-cloud/commit/d599fa7)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([e0aaa6a](https://github.com/stacksjs/ts-cloud/commit/e0aaa6a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([339e501](https://github.com/stacksjs/ts-cloud/commit/339e501)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([18f14d0](https://github.com/stacksjs/ts-cloud/commit/18f14d0)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([425e94a](https://github.com/stacksjs/ts-cloud/commit/425e94a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([d3e0c76](https://github.com/stacksjs/ts-cloud/commit/d3e0c76)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([734dab7](https://github.com/stacksjs/ts-cloud/commit/734dab7)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([ca44ddf](https://github.com/stacksjs/ts-cloud/commit/ca44ddf)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([52de366](https://github.com/stacksjs/ts-cloud/commit/52de366)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([6c75dbc](https://github.com/stacksjs/ts-cloud/commit/6c75dbc)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1e473ea](https://github.com/stacksjs/ts-cloud/commit/1e473ea)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([530b39b](https://github.com/stacksjs/ts-cloud/commit/530b39b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([787985e](https://github.com/stacksjs/ts-cloud/commit/787985e)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([eeac99e](https://github.com/stacksjs/ts-cloud/commit/eeac99e)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1b415fa](https://github.com/stacksjs/ts-cloud/commit/1b415fa)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([d57928f](https://github.com/stacksjs/ts-cloud/commit/d57928f)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([caa4a97](https://github.com/stacksjs/ts-cloud/commit/caa4a97)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([dd05fdd](https://github.com/stacksjs/ts-cloud/commit/dd05fdd)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([212e477](https://github.com/stacksjs/ts-cloud/commit/212e477)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([b2fca68](https://github.com/stacksjs/ts-cloud/commit/b2fca68)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([4cb7b69](https://github.com/stacksjs/ts-cloud/commit/4cb7b69)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([0a3590f](https://github.com/stacksjs/ts-cloud/commit/0a3590f)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1fae9ba](https://github.com/stacksjs/ts-cloud/commit/1fae9ba)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([5dea211](https://github.com/stacksjs/ts-cloud/commit/5dea211)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([705327c](https://github.com/stacksjs/ts-cloud/commit/705327c)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([4bff3fb](https://github.com/stacksjs/ts-cloud/commit/4bff3fb)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([4dbfa53](https://github.com/stacksjs/ts-cloud/commit/4dbfa53)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([8929f87](https://github.com/stacksjs/ts-cloud/commit/8929f87)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([4bbaf09](https://github.com/stacksjs/ts-cloud/commit/4bbaf09)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([21095cb](https://github.com/stacksjs/ts-cloud/commit/21095cb)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([efc2e92](https://github.com/stacksjs/ts-cloud/commit/efc2e92)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([60f19b9](https://github.com/stacksjs/ts-cloud/commit/60f19b9)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([3004d78](https://github.com/stacksjs/ts-cloud/commit/3004d78)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([37337e1](https://github.com/stacksjs/ts-cloud/commit/37337e1)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([2f9d256](https://github.com/stacksjs/ts-cloud/commit/2f9d256)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([23dce80](https://github.com/stacksjs/ts-cloud/commit/23dce80)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([d68c6af](https://github.com/stacksjs/ts-cloud/commit/d68c6af)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([c3071cd](https://github.com/stacksjs/ts-cloud/commit/c3071cd)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([19d0d84](https://github.com/stacksjs/ts-cloud/commit/19d0d84)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([7085e96](https://github.com/stacksjs/ts-cloud/commit/7085e96)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([32eee2d](https://github.com/stacksjs/ts-cloud/commit/32eee2d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([194c404](https://github.com/stacksjs/ts-cloud/commit/194c404)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([4eea543](https://github.com/stacksjs/ts-cloud/commit/4eea543)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([df308f1](https://github.com/stacksjs/ts-cloud/commit/df308f1)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([ff1f58f](https://github.com/stacksjs/ts-cloud/commit/ff1f58f)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([a3f905d](https://github.com/stacksjs/ts-cloud/commit/a3f905d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([04df772](https://github.com/stacksjs/ts-cloud/commit/04df772)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([f724c92](https://github.com/stacksjs/ts-cloud/commit/f724c92)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([758a3ca](https://github.com/stacksjs/ts-cloud/commit/758a3ca)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([5fdcdcc](https://github.com/stacksjs/ts-cloud/commit/5fdcdcc)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([c8b0e87](https://github.com/stacksjs/ts-cloud/commit/c8b0e87)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([c8c0679](https://github.com/stacksjs/ts-cloud/commit/c8c0679)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([461296b](https://github.com/stacksjs/ts-cloud/commit/461296b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([6fb9d3f](https://github.com/stacksjs/ts-cloud/commit/6fb9d3f)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([ed2030b](https://github.com/stacksjs/ts-cloud/commit/ed2030b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([80b07d4](https://github.com/stacksjs/ts-cloud/commit/80b07d4)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([aa58d9c](https://github.com/stacksjs/ts-cloud/commit/aa58d9c)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1aa2a4a](https://github.com/stacksjs/ts-cloud/commit/1aa2a4a)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([03d8770](https://github.com/stacksjs/ts-cloud/commit/03d8770)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([5284145](https://github.com/stacksjs/ts-cloud/commit/5284145)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([ea5b8aa](https://github.com/stacksjs/ts-cloud/commit/ea5b8aa)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([de382e0](https://github.com/stacksjs/ts-cloud/commit/de382e0)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([87e6bdd](https://github.com/stacksjs/ts-cloud/commit/87e6bdd)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([4a0c5f1](https://github.com/stacksjs/ts-cloud/commit/4a0c5f1)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([872ca3d](https://github.com/stacksjs/ts-cloud/commit/872ca3d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([4254dac](https://github.com/stacksjs/ts-cloud/commit/4254dac)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([9e25b96](https://github.com/stacksjs/ts-cloud/commit/9e25b96)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([f299071](https://github.com/stacksjs/ts-cloud/commit/f299071)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([b919a3d](https://github.com/stacksjs/ts-cloud/commit/b919a3d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([d758c53](https://github.com/stacksjs/ts-cloud/commit/d758c53)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([48d1b7c](https://github.com/stacksjs/ts-cloud/commit/48d1b7c)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([72e6c4b](https://github.com/stacksjs/ts-cloud/commit/72e6c4b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([585e0ca](https://github.com/stacksjs/ts-cloud/commit/585e0ca)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([17ef490](https://github.com/stacksjs/ts-cloud/commit/17ef490)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([f069122](https://github.com/stacksjs/ts-cloud/commit/f069122)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([7820246](https://github.com/stacksjs/ts-cloud/commit/7820246)) _(by Chris <chrisbreuer93@gmail.com>)_
- initial commit ([0fb3446](https://github.com/stacksjs/ts-cloud/commit/0fb3446)) _(by Chris <chrisbreuer93@gmail.com>)_

### 📄 Miscellaneous

- Merge pull request #11 from stacksjs/renovate/redis-8.x ([63cbb35](https://github.com/stacksjs/ts-cloud/commit/63cbb35)) _(by [renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`))_ ([#11](https://github.com/stacksjs/ts-cloud/issues/11), [#11](https://github.com/stacksjs/ts-cloud/issues/11))

### Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _[renovate`[bot]` <29139614+renovate`[bot]`@users.noreply.github.com>](https://github.com/renovate`[bot]`)_
- _glennmichael123 <gtorregosa@gmail.com>_
