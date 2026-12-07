# AWS hardening

What ts-cloud sets on every AWS deploy without being asked, and the options that go with it. Compliance platforms test a live account against the CIS AWS Foundations benchmark, and these are the parts of it that the resources ts-cloud creates decide.

Nothing here is behind a switch. Instance metadata, bucket transport and the app's roles are hardened on every deploy, and `permissions` is how a project widens a role that is too narrow for it.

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

## What still allows every resource

Among the roles an app's servers and containers run as, two grants on `*` remain, and a test pins them so a third cannot arrive unnoticed:

- The ECS task execution role's image pull and log shipping. `ecr:GetAuthorizationToken` takes no resource, and AWS's managed policy on the same role allows the same.
- The realtime server's `elasticache:DescribeCacheClusters` and `elasticache:DescribeReplicationGroups`, which it uses to find Redis. They read descriptions, not data.

## What this does not cover

- Other roles a stack can contain, such as a function's or the serverless realtime handler's, are as they were.
- A template built with `CloudFormationBuilder` gets IMDSv2 and the agent's policy. Its buckets do not get the transport statement, and its server role carries no grant for the app.
- The role of a lightweight box that is already running, as described above.
