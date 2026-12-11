# The AWS account side of an SSH-deployed project

A project deployed over SSH (the `ssh` provider, including a tenant on a shared host with
`cloud.attachTo`) owns no box, so the AWS driver never runs for it: nothing creates its buckets,
reconciles its budget, puts alarms on its host or gives it credentials of its own. `cloud account:apply`
does, from the same `cloud.config.ts`.

```ts
infrastructure: {
  storage: {
    backups: {
      bucket: 'acme-backups',
      region: 'us-east-1',
      versioning: true,
      lifecycleRules: [
        { id: 'daily', prefix: 'postgres/daily/', expirationDays: 15, noncurrentVersionExpirationDays: 7 },
        { id: 'weekly', prefix: 'postgres/weekly/', expirationDays: 60, transitions: [{ days: 30, storageClass: 'GLACIER_IR' }] },
      ],
    },
  },
  compute: {
    monitoring: {
      alarms: {
        cpu: { threshold: 85, periodSeconds: 300, evaluationPeriods: 2 },
        // Bytes sent per hour, summed: a leak or a scrape before the bill.
        networkOut: { gigabytes: 20 },
        notify: { endpoints: ['https://acme.example/api/ops/alarms'] },
      },
    },
  },
  budget: { monthly: 120, thresholds: [80, { percent: 100, forecast: true }], notify: { alarmTopic: true } },
  budgets: {
    'build-region': { monthly: 30, regions: ['us-west-2'], thresholds: [{ percent: 100, forecast: true }], notify: { alarmTopic: true } },
  },
  identities: {
    box: { description: 'the app on its host', statements: [/* ... */] },
    deploy: { description: 'CI deploys', statements: [/* ... */] },
  },
}
```

```bash
cloud account:apply --dry-run                                # what would change
cloud account:apply                                          # buckets, alarms, budgets
cloud account:apply --identities --credentials-out keys.json # and IAM identities (admin credentials)
cloud account:apply --identities --rotate box --credentials-out keys.json
```

## What is converged

- **Buckets** (`infrastructure.storage`, S3 entries): created in `region` when missing, every
  public-access block on, SSE-S3 (or SSE-KMS with `encryption: 'kms'`), versioning and lifecycle rules
  as declared (rules can be limited to a `prefix`), requests without TLS refused, tagged `Project`,
  `Environment`. A bucket is never deleted.
- **Alarms** (`compute.monitoring.alarms`): the instance and system status checks and an optional CPU
  alarm, put on the EC2 instance behind the SSH host (found by its address, or `--host`), named
  `<slug>-<environment>-box-*`. A host the project does not own (its `Project` tag is another
  project's) never gets the recover action: moving a shared instance is its owner's call.
- **The alarm topic** `<slug>-<environment>-alarms`: email subscriptions, and HTTPS `endpoints`. An
  endpoint confirms its own subscription; see [Receiving notifications](#receiving-notifications).
- **Budgets**: `infrastructure.budget` as `ts-cloud-<slug>`, and each `infrastructure.budgets` entry as
  `ts-cloud-<slug>.<name>`, optionally limited to `regions`. `notify.alarmTopic` sends a budget to
  the alarm topic, whose policy then lets `budgets.amazonaws.com` publish. Budgets filter on the
  `Project` cost-allocation tag once it is active.
- **Identities**, only with `--identities`: an IAM user `<slug>-<name>` under the path
  `/ts-cloud/<slug>/` per entry, with one customer-managed policy, `ts-cloud-<slug>-<name>` (up to
  6,144 characters; IAM allows a user only 2,048 inline), holding exactly the declared statements.
  A changed declaration becomes the policy's new default version. Any other attached or inline
  policy is removed from the user. Budgets also count usage before credits unless
  `includeCredits: true`, so a credit-funded account still gets alerts. A user without a key gets one; `--rotate`
  replaces one. Keys are written only to `--credentials-out` (a new 0600 file, or `-` for stdout) as
  JSON by identity name. A user no longer declared is reported, not deleted. This run also activates
  the `Project` cost-allocation tag.

A deploy converges buckets, alarms and budgets (Stacks does it after the release is live, with the
deploy's own key); it never converges identities, so a deploy key cannot widen its own rights.

## Building least-privilege statements

```ts
import { accountReconcileStatements, jobLauncherStatements, resolveJobMachine, s3ReadStatements, s3ReadWriteStatements } from '@stacksjs/ts-cloud/drivers'

accountReconcileStatements(config)                  // what a deploy converges: these buckets, alarms, topic, budgets
s3ReadStatements('acme-artifacts')                  // list + get
s3ReadWriteStatements('acme-backups', 'postgres/')  // list the prefix, get/put/delete under it
jobLauncherStatements(resolveJobMachine(config, 'index-build')) // job:run and job:reap, tag-scoped
```

`accountReconcileStatements` is derived from the config itself, so declare it after the rest
(`config.infrastructure.identities.deploy = { statements: accountReconcileStatements(config) }`): a
bucket or budget added later is covered by the next `--identities` run, and nothing undeclared is.

`jobLauncherStatements` covers every EC2 and SSM call a job machine launcher makes, limited to the
job's region; whatever it creates must carry `Project=<slug>`, and it can only terminate, delete or
open SSH on resources with that tag.

## Receiving notifications

An alarm or budget message posted to an HTTPS endpoint is only believable once its signature is
checked. `verifySnsMessage` does that (certificate from an SNS host only, the topics you name only,
no message older than an hour), and `confirmSnsSubscription` answers the confirmation SNS sends when
the endpoint is subscribed:

```ts
import { confirmSnsSubscription, verifySnsMessage } from '@stacksjs/ts-cloud'

const message = await verifySnsMessage(await request.text(), { topicArns: ['arn:aws:sns:us-east-1:123456789012:acme-production-alarms'] })
if (message.Type === 'SubscriptionConfirmation') await confirmSnsSubscription(message)
else if (message.Type === 'Notification') { /* mail it, report it */ }
```
