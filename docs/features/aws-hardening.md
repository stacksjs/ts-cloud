# AWS hardening

What ts-cloud sets on every AWS deploy without being asked, and the options that go with it. Compliance platforms test a live account against the CIS AWS Foundations benchmark, and these are the parts of it that the resources ts-cloud creates decide.

Nothing a deploy does here is behind a switch. Instance metadata, bucket transport and the app's roles are hardened on every deploy, and `permissions` is how a project widens a role that is too narrow for it. The two settings that belong to the account, not to a stack, are set once and on request: see [the account itself](#the-account-itself-password-policy-and-root-user-alarm).

## Instance metadata: IMDSv2 only

Every EC2 instance and launch template ts-cloud creates sets `MetadataOptions.HttpTokens: required`: the app server and every `infrastructure.servers` entry of a generated stack, the jump box, the lightweight box, worker groups and job machines. A request to the metadata service without a session token gets no credentials, which closes the usual route from a request-forgery bug to the instance's role.

Current AWS SDKs and the AWS CLI use IMDSv2 already. Code on an instance that still calls the metadata service without a token stops getting an answer.

## Buckets refuse plain HTTP

Every bucket in a generated stack carries this statement in its policy:

```json
{
  "Sid": "DenyInsecureTransport",
  "Effect": "Deny",
  "Principal": "*",
  "Action": "s3:*",
  "Resource": ["<bucket ARN>", "<bucket ARN>/*"],
  "Condition": { "Bool": { "aws:SecureTransport": "false" } }
}
```

So do the buckets of a static site's stack and of a serverless app's stack, and the buckets ts-cloud creates with direct S3 calls: the deploy staging bucket, failover replicas, the serverless artifact bucket, the inbound mail bucket, and an SMS inbox bucket it creates.

One kind of bucket cannot carry it. The S3 website endpoint speaks HTTP only, so a `website` bucket the public reads directly is left out. A website bucket behind CloudFront is read over HTTPS and does get the deny. `getTlsOnlyBuckets()` on the generator reports both lists after a build, by logical id:

```typescript
const generator = new InfrastructureGenerator({ config, environment: 'production' })
generator.generate()
generator.getTlsOnlyBuckets() // { secured: [...], websiteEndpoint: [...] }
```

For a bucket your own code creates, `ensureBucketRequiresTls(s3, bucket)` adds the statement to the policy the bucket has, and leaves the rest of it alone.

### The stack owns each bucket's policy

S3 keeps one policy per bucket, and CloudFormation will not create a policy for a bucket that already has one. A grant you would otherwise put on a stack's bucket by hand goes in the bucket's config instead:

```typescript
infrastructure: {
  storage: {
    exports: {
      policy: [{
        Sid: 'VendorRead',
        Effect: 'Allow',
        Principal: { AWS: 'arn:aws:iam::111122223333:root' },
        Action: 's3:GetObject',
        Resource: 'arn:aws:s3:::my-app-production-exports/*',
      }],
    },
  },
}
```

If a bucket of an existing stack has a policy that was written in the console or with the CLI, the first deploy on this version stops with CloudFormation's `The bucket policy already exists on bucket ...`. Move its statements into `policy`, delete the hand-written policy, and deploy again.

## Encryption under KMS, and buckets that outlive the stack

```typescript
infrastructure: {
  storage: {
    records: {
      encryption: 'kms',
      kmsKeyArn: 'arn:aws:kms:us-east-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab',
      retain: true,
    },
  },
}
```

- `encryption: true` is the default: SSE-S3, with keys S3 owns.
- `encryption: 'kms'` is SSE-KMS under the account's AWS managed key `aws/s3`, or under the customer managed key `kmsKeyArn` names. Give the key's ARN, not its id or an alias: the app's roles are granted the key by it.
- `retain: true` keeps the bucket, what it holds and its policy when the stack is deleted or an update would replace the bucket.

What `'kms'` cannot be used for. The build stops for the first two and says why; the third is AWS's rule, and nothing in a template shows it:

- A public bucket. Requests for KMS-encrypted objects have to be signed.
- A bucket served through CloudFront under the AWS managed key. That key's policy cannot be changed to admit CloudFront, so name a customer managed key whose policy lets `cloudfront.amazonaws.com` decrypt.
- A bucket that receives S3 server access logs or load balancer access logs. AWS delivers those to SSE-S3 buckets only.

## What the app's role may reach

The role of a server in a generated stack names the app's own resources. It used to allow S3, SES, Route 53 and Parameter Store actions on every resource in the account.

| The role may | On | By default |
|---|---|---|
| `s3:ListBucket`, `s3:GetObject`, `s3:PutObject` | the buckets of `infrastructure.storage` | every entry |
| `kms:Decrypt`, `kms:GenerateDataKey`, through S3 only | the `kmsKeyArn` of those buckets | each one named |
| `ses:SendEmail`, `ses:SendRawEmail` | the mail domain, any address at it, and the stack's configuration set | the domain of `infrastructure.email` |
| `ssm:GetParameter`, `ssm:GetParameters`, `ssm:GetParametersByPath` | a Parameter Store path and everything under it | `/<slug>/<environment>` |
| list, read, write and delete backups | the prefix of `compute.backups` in its bucket | when backups use the server's own credentials |

A list that is empty grants nothing: with no `infrastructure.email`, the role cannot send mail at all.

Each `infrastructure.servers` entry and the task role of a container get the same, without the backup prefix. A container's role also writes to its own log group and no other.

### Widening it

`permissions` sits on `infrastructure.compute`, on an `infrastructure.servers` entry and on an `infrastructure.containers` entry:

```typescript
infrastructure: {
  compute: {
    permissions: {
      storage: ['uploads'],
      buckets: ['shared-reports'],
      emailIdentities: ['example.com', 'billing@other.example'],
      parameterPaths: ['/my-app/production', '/shared'],
      statements: [{
        Sid: 'Jobs',
        Effect: 'Allow',
        Action: ['sqs:SendMessage', 'sqs:ReceiveMessage', 'sqs:DeleteMessage'],
        Resource: 'arn:aws:sqs:us-east-1:111122223333:my-app-production-jobs',
      }],
    },
  },
}
```

| Key | Meaning |
|---|---|
| `storage` | Entries of `infrastructure.storage` the role reaches, in place of all of them. `[]` grants none. A name the stack does not declare stops the build. |
| `buckets` | Buckets the stack does not declare, by bucket name. Added. |
| `bucketKeyArns` | The customer managed keys of those other buckets. Added. |
| `emailIdentities` | Domains or addresses it sends from, in place of the default. |
| `emailConfigurationSets` | Configuration sets it may send with, in place of the stack's own. |
| `parameterPaths` | Parameter Store paths it reads, in place of the default. |
| `statements` | IAM statements added as written, for anything the lists do not cover. |

### What an upgraded stack loses

The next deploy of a stack built by an earlier version narrows its roles. Each of these needs a line in `permissions` if the app depends on it:

- Reading or writing a bucket the stack does not declare: `buckets`.
- Sending mail from an identity other than the stack's mail domain: `emailIdentities`.
- `ses:SendBulkEmail` and the SES identity verification actions: `statements`.
- Reading a parameter outside `/<slug>/<environment>`: `parameterPaths`.
- Route 53. The old grant was `ChangeResourceRecordSets`, `ListResourceRecordSets` and `GetHostedZone` on every zone: `statements`.

A container's task role had S3 reads and writes and log writes on every resource. It is narrowed the same way, and gains the mail and parameter grants above.

Deleting objects was never granted and still is not, outside the backup prefix. Add `s3:DeleteObject` through `statements` where the app needs it.

AWS notes that the restrictions of the SES sandbox keep some IAM policies for SES from working. If mail is refused with an authorization error in a sandbox account, look there before concluding the grant is wrong.

## The Systems Manager agent's policy

Where ts-cloud gives an instance's role a policy for the Systems Manager agent, it is `AmazonSSMManagedEC2InstanceDefaultPolicy`. The policy AWS documents for an instance profile, `AmazonSSMManagedInstanceCore`, is the same one with `ssm:GetParameter` and `ssm:GetParameters` on every parameter in the account added, and no inline statement beside it could take that back. Session Manager and Run Command work as before.

## The role of a lightweight box

A box built without a CloudFormation stack runs as the role `<slug>-<environment>-box`, which ts-cloud creates and removes with the box. It carries the agent's policy, read access to the project's release staging prefixes, and the backup prefix when `compute.backups` writes to S3 with the box's credentials. It reaches no other bucket, no parameter and no mail identity, and `permissions` does not apply to it.

A role made by an earlier version is moved when a box is next launched under it, a first box or a replacement: the new agent policy goes on, then the former one comes off. The deploying credentials need `iam:DetachRolePolicy` for that, and the launch stops and says so when they lack it.

A deploy to a box that is already running does not touch its role, so that box keeps the former policy until it is replaced. To move it without replacing the box:

```sh
aws iam attach-role-policy --role-name my-app-production-box \
  --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedEC2InstanceDefaultPolicy
aws iam detach-role-policy --role-name my-app-production-box \
  --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
```

An app on a box that calls AWS with the box's own credentials names an instance profile of its own:

```typescript
infrastructure: {
  compute: {
    server: { iamInstanceProfile: 'my-app-production' },
  },
}
```

The comment on `compute.server.iamInstanceProfile` lists what that profile has to grant for deploys and backups to keep working.

## The jump box

The jump box's role carries the agent's policy and nothing else, so a shell on it cannot read the account's parameters. `mountEfs` adds an NFS client's permissions on the one file system it mounts.

## Databases

A Postgres or MySQL entry in `infrastructure.databases` becomes an RDS instance set up the same way every time:

- **No password in the template.** Secrets Manager generates the master password and the instance reads it through a dynamic reference, so the template, the stack's history and the console never hold it. A `password` in the config is refused. The `<name>DatabaseSecretArn` output names the secret, which also records the host, port and database once the instance exists.
- **Private.** The instance sits in two private subnets in two availability zones, whose route table has no route out of the VPC. It is not publicly accessible, and its security group admits only the stack's own compute (its container services, instances and functions) on the engine's port.
- **Backed up.** RDS keeps 7 days of automated backups, or `backupRetentionDays`, which takes 7 to 35. Deleting the stack takes a final snapshot and keeps the secret, because the snapshot restores with that password.
- **Encrypted.** Storage, backups and snapshots are encrypted with a KMS key: the account's AWS managed key for RDS, or the key whose ARN `kmsKeyId` gives. Set it before the first deploy, because CloudFormation replaces the instance when the key changes.
- **Kept current.** Minor versions upgrade in the maintenance window.

`multiAZ: true` adds a standby in a second availability zone that RDS fails over to. It about doubles what the instance costs, so it is off unless asked for.

```typescript
infrastructure: {
  databases: {
    main: {
      engine: 'postgres',
      multiAZ: true,
      backupRetentionDays: 14,
      kmsKeyId: 'arn:aws:kms:us-east-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab',
    },
  },
}
```

When the stack has one such database and a container service, the containers get `DB_CONNECTION`, `DB_HOST`, `DB_PORT`, `DB_DATABASE` and `DB_SSL=true` in their environment, and ECS reads `DB_USERNAME` and `DB_PASSWORD` from the secret with the task execution role when a task starts. With several databases nothing is injected, and the app takes the one it uses from the outputs.

## The account itself: password policy and root-user alarm

Two things the benchmark asks for belong to the AWS account and to no stack, so no deploy sets them. They are done once per account, by asking: `planAccountHardening` looks, and `applyAccountHardening` makes the changes a plan lists.

```typescript
import { applyAccountHardening, awsAccountHardeningApi, planAccountHardening } from '@stacksjs/ts-cloud'

const aws = awsAccountHardeningApi()
const plan = await planAccountHardening(aws, { region: 'us-east-1', alarmEmail: 'security@example.com' })

plan.inPlace // what already meets the baseline, one line each
plan.changes // what applying changes, in the order it happens
plan.remaining // what applying leaves undone, and what would finish it

const result = await applyAccountHardening(aws, plan) // { applied, failed, skipped }
```

Planning only reads. Neither call creates, changes or deletes a credential: no password, access key or MFA device, for the root user or anyone else. A change that AWS refuses is reported with AWS's reason, the changes that build on it are skipped, and the rest still happen.

### The IAM password policy

The policy is brought up to 14 characters, with an uppercase letter, a lowercase letter, a number and a symbol, and the last 24 passwords refused.

- AWS replaces the whole policy on every write, and a setting left out goes back to its default. So the account's policy is read first and carried over: a longer minimum stays, and so do an expiry and whether users may change their own password.
- A policy that cannot be read is never taken for one that is not there. Planning stops and names the call it could not make.
- Expiry is not set. The benchmark stopped asking for it, and AWS enforces a new expiry at once: every password older than the period stops working the moment the policy is written.
- Passwords people have now keep working. The length and character rules apply the next time a password is changed.
- The policy covers IAM users' console passwords. It does not apply to the root user's password or to access keys.

### The alarm on use of the root user

The benchmark tests a chain: a trail that applies to all Regions and delivers to CloudWatch Logs, a metric filter on its log group with one exact pattern, an alarm on that filter's metric, and a topic the alarm notifies that has a subscriber. The plan walks the chain and creates the links that are missing:

| Link | Created as | Notes |
|---|---|---|
| Metric filter | `root-account-usage`, publishing `LogMetrics/RootAccountUsage` | The benchmark's pattern, written exactly as AWS Security Hub gives it. Security Hub fails a filter that adds a term. |
| Topic | `account-security-alarms` | Not encrypted with KMS. |
| Subscription | the `alarmEmail` address | AWS sends it a confirmation link. |
| Alarm | `root-account-usage` | One or more uses of the root user in five minutes. |

All four live in the Region of the trail's log group, wherever the plan looked from. `names` in the options changes any of the names.

A filter, alarm or topic that already does the job is used under the name it has, and nothing is created beside it. Nothing of yours is written over: a filter or an alarm that holds one of the names above and does something else is left alone and reported.

**It needs a trail, and does not create one.** AWS has no other source for these events: an EventBridge rule on root activity also needs a trail that is logging. When the account has no trail that can carry the alarm, the plan says so, and says of each trail it found why not. Trails made in the CloudTrail console apply to all Regions; turning on CloudWatch Logs for one, with a new log group and a new role, is what the alarm needs. One copy of management events to S3 is free. AWS charges for delivery to CloudWatch Logs.

`plan.remaining` holds what a run cannot finish, each with a `kind`:

| Kind | Meaning |
|---|---|
| `trail` | No trail can carry the alarm, so none of it was planned. |
| `conflict` | A filter or alarm of the name to create exists and does something else. |
| `subscriber` | The alarm reaches nobody and no address was given. |
| `delivery` | CloudTrail reports an error delivering the trail to CloudWatch Logs, so the alarm cannot fire. |
| `confirmation` | An address is subscribed and has not opened its confirmation link. Only its owner can. |

Two things an auditor's tooling may still say:

- Security Hub's SNS.1 reports a topic that is not encrypted with KMS. The topic carries the alarm's notification and nothing else. Encrypting it takes a customer managed key whose policy lets CloudWatch use it.
- Security Hub evaluates this control in the Region the trail lives in, and reports no data for a trail that belongs to another account, such as an organization's. The plan says the same of such a trail: its alarm belongs in the account that owns the log group.

The credentials need `sts:GetCallerIdentity`, `iam:GetAccountPasswordPolicy`, `cloudtrail:DescribeTrails`, `cloudtrail:GetTrailStatus`, `cloudtrail:GetEventSelectors`, `logs:DescribeMetricFilters`, `cloudwatch:DescribeAlarms`, `cloudwatch:DescribeAlarmsForMetric` and `sns:ListSubscriptionsByTopic` to plan, and `iam:UpdateAccountPasswordPolicy`, `logs:PutMetricFilter`, `sns:CreateTopic`, `sns:Subscribe` and `cloudwatch:PutMetricAlarm` to apply.

A read that fails stops the plan: `planAccountHardening` throws an error that says what could not be read and names the call, with AWS's own error as its `cause`. When no credentials are found at all, it throws the client's error instead, whose `code` is `CredentialsMissing`.

## What still allows every resource

Among the roles an app's servers and containers run as, two grants on `*` remain, and a test pins them so a third cannot arrive unnoticed:

- The ECS task execution role's image pull and log shipping. `ecr:GetAuthorizationToken` takes no resource, and AWS's managed policy on the same role allows the same.
- The realtime server's `elasticache:DescribeCacheClusters` and `elasticache:DescribeReplicationGroups`, which it uses to find Redis. They read descriptions, not data.

## What this does not cover

- A database's master password is not rotated. It stays what Secrets Manager generated until someone changes it.
- `parameters` on a database is not applied, so RDS for MySQL, which accepts connections without TLS by default, cannot be made to refuse them from the config. RDS for Postgres refuses them by default from version 15.
- Other roles a stack can contain, such as a function's or the serverless realtime handler's, are as they were.
- A template built with `CloudFormationBuilder` gets IMDSv2 and the agent's policy. Its buckets do not get the transport statement, and its server role carries no grant for the app.
- The role of a lightweight box that is already running, as described above.
