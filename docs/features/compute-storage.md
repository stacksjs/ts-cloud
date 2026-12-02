# Persistent compute storage

The Hetzner compute owner can declare block volumes and deployment placement in
`config/cloud.ts`. Attached projects inherit the host policy when they deploy.
Existing volumes are adopted by exact name and are never reformatted or shrunk.

```typescript
compute: {
  size: 'xlarge', // CX53
  resize: { whenUnavailable: 'keep-current', upgradeDisk: true },
  volumes: {
    deployments: {
      size: 250,
      mountPath: '/var/lib/deployments',
      deleteProtection: true,
    },
  },
  deploymentStorage: {
    volume: 'deployments',
    migrateExisting: true,
    includeBackups: true,
  },
  monitoring: {
    filesystems: ['/', { path: '/var/lib/deployments', requiredMount: true }],
  },
}
```

Preview with `buddy cloud:apply --dry-run`; apply with
`buddy cloud:apply --yes`. The ts-cloud CLI exposes the same operation as
`cloud apply`. An unavailable server type remains pending while storage is
applied. A server resize requires a restart; volume placement copies online,
verifies under deployment locks, and keeps running processes on their current
release. Shared databases stay at their existing paths.

Mounts persist by filesystem UUID. Bind mounts preserve `/var/www` release and
backup paths, and systemd dependencies prevent applications from starting on
unmounted storage. Every minute, the storage check verifies volume identity and
deployment mounts; the metrics collector reports each configured filesystem.
Inactive root copies are reclaimed hourly, preserving active and current code.
Reclamation defers to the next timer run when a deployment, backup, or configured
writer lock is busy. It releases acquired locks immediately instead of blocking
deployments behind a backup. Applying an unchanged, verified placement also
avoids backup locks; copying and activating new placement still requires them.
The dashboard exposes filesystem usage and mount health. Declare additional
writer locks in `deploymentStorage.locks` and systemd consumers in
`deploymentStorage.dependentUnits`; the owner configuration keeps these
host-specific integrations alongside the volume declaration.

Keep webhook secrets on the host with a typed reference:

```typescript
notifications: {
  discord: {
    webhookUrl: { envFile: '/etc/myapp/notifications.env', variable: 'DISCORD_WEBHOOK_URL' },
  },
}
```

The notifier reads assignments as data and retries failed deliveries through
monitoring's persisted state. Storage policy lives at
`/etc/ts-cloud/compute-storage.json`; reports and migration health comparisons
live under `/var/lib/ts-cloud`. The runtime is TypeScript executed by Bun.

## Scheduled volume snapshots (AWS)

A volume can declare snapshots on a schedule, with a retention by count or by
age:

```typescript
volumes: {
  data: {
    size: 100,
    mountPath: '/data',
    snapshots: { schedule: 'daily', at: '03:00', retention: { count: 7 } },
  },
}
```

`schedule` is `'hourly'`, `'daily'`, `'weekly'` (Sundays), `{ everyHours: 6 }`
(1, 2, 3, 4, 6, 8, 12 or 24) or an AWS six-field cron body such as
`{ cron: '0 3 ? * MON-FRI *' }`. Times are UTC; `at` defaults to `03:00`.
`retention` is exactly one of `{ count }` (1 to 1000) or `{ days }`.

On AWS each snapshotted volume gets an Amazon Data Lifecycle Manager policy
that targets it by its `Name` tag, reconciled whenever compute changes are
applied (`cloud apply`, and provisioning an existing box). The first policy
creates `AWSDataLifecycleManagerDefaultRole` if the account lacks it. Snapshots
copy the volume's tags and add `Project`, `Environment` and
`ts-cloud:snapshot-of=<volume name>`. Removing `snapshots` from a volume
deletes its policy; the snapshots already taken are kept and expire only when
you delete them.

Hetzner Cloud has no volume snapshot API (server images leave volumes out),
and the ssh provider has no provider snapshots, so declaring `snapshots` there
stops the deploy instead of leaving the volume unprotected.

### Restoring a volume from a snapshot

1. Find the snapshot:
   `aws ec2 describe-snapshots --owner-ids self --filters Name=tag:ts-cloud:snapshot-of,Values=<project>-<environment>-<key>`
2. Stop the services writing to the volume and unmount it on the box
   (`systemctl stop <units>`, `umount <mountPath>`).
3. Detach the live volume and keep it until the restore is verified:
   `aws ec2 detach-volume --volume-id <live volume>`. Rename it (its `Name`
   tag) so the next apply does not adopt it again.
4. Create a volume from the snapshot in the instance's availability zone,
   tagged like the original so ts-cloud adopts it by name:
   `aws ec2 create-volume --snapshot-id <snap> --availability-zone <az> --volume-type gp3 --tag-specifications 'ResourceType=volume,Tags=[{Key=Name,Value=<project>-<environment>-<key>},{Key=Project,Value=<project>},{Key=Environment,Value=<environment>},{Key=ts-cloud:volume,Value=<key>}]'`
5. Run `cloud apply`: it attaches the restored volume, and the storage agent
   mounts it by its filesystem UUID (the restored filesystem keeps the
   original's UUID) without reformatting it.
6. Check the data (for example a checksum of a known file), start the
   services, and delete the old volume once you are satisfied.

## Linux mount integration check

The storage agent keeps its root recovery view private before binding releases.
Cleanup also verifies the original directory is on the root filesystem and is a
different inode from the deployment destination. This prevents shared mount
propagation from redirecting cleanup onto the volume.

An opt-in Linux test runs the actual agent in an isolated mount namespace with
fixture configuration, locks and services. It needs root and an existing ext4
volume, and removes only its uniquely named temporary fixture directory:

```sh
TS_CLOUD_TEST_VOLUME_PATH=/var/lib/stacks-deployments \
TS_CLOUD_TEST_VOLUME_DEVICE=/dev/disk/by-id/scsi-0HC_Volume_ID \
bun test packages/ts-cloud/test/integration/compute-storage-mounts.test.ts
```
