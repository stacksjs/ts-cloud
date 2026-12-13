# Managed Typesense

Hetzner, SSH and lightweight AWS (single EC2 box) deployments can provision Typesense from the official Pantry
package on the application's own host:

```ts
infrastructure: {
  compute: {
    managedServices: {
      typesense: {
        version: '30.2',
        apiKey: process.env.TYPESENSE_API_KEY || '',
      },
    },
  },
}
```

Keep a stable random key in the deployment's encrypted environment. The key must
have 32-256 letters, digits, hyphens or underscores; an empty or development key
stops provisioning. Omitting `typesense`, or setting it to `false`, changes no
service.

The service binds its HTTP and peering ports to loopback by default. `port`
defaults to 8108, with peering on the adjacent lower port. A dedicated services
fleet must explicitly set `bindAddress` to its private IPv4 address; application
releases then use that host's private address. Explicit `site.env` values remain
authoritative.

Provisioning refuses ports owned by another process and never adopts an unknown
unit. The `ts-cloud-typesense.service` unit runs as its own system user, retains
data in `/var/lib/ts-cloud-typesense`, and loads its key from the root-only
`/etc/ts-cloud/typesense.env` file. The key appears in neither process arguments
nor the public unit environment. Replaying the same configuration preserves the
key and leaves an active service running. Changes to the binary, key or unit
restart this service only. Admission requires both a healthy engine and an
authenticated collection request.
Provisioning is serialized, and an applied-configuration record is saved only
after authentication succeeds, so a retry also repairs an interrupted key update.

## Data directory and limits

On a box Typesense shares with a database, a cache and the application, its
placement and limits matter: it keeps the whole index in memory and its raw
documents on disk.

```ts
typesense: {
  apiKey: process.env.TYPESENSE_API_KEY || '',
  dataDir: '/data/typesense', // on a compute.volumes mount
  memoryHigh: '8G',           // systemd MemoryHigh: reclaim starts here
  memoryMax: '9G',            // systemd MemoryMax: hard ceiling
  cpuQuota: '200%',           // systemd CPUQuota
  threadPoolSize: 8,          // --thread-pool-size
  cacheNumEntries: 2000,      // --cache-num-entries
  enableCors: false,          // --enable-cors
  flags: { 'snapshot-interval-seconds': 3600 },
}
```

`dataDir` must be an absolute data path (not under `/etc`, `/usr` and other
system directories). A directory outside the default is created for the service
user and added to the hardened unit's `ReadWritePaths`. When it lies on a
declared `compute.volumes` mount, a deployment refuses to start Typesense while
that volume is not mounted, so the index never lands on the root disk beneath
it. At first boot, before volumes are attached, Typesense waits and is installed
by the reconcile that runs once the volume is mounted.

`flags` passes other Typesense server flags through by name. Only known flags
are accepted; the ones ts-cloud sets itself (key, addresses, ports, data
directory) cannot be overridden.

A restart reloads the whole index from disk before Typesense answers healthy,
which takes minutes for millions of documents. A deployment waits
`readyTimeoutSeconds` for it (default 60, at most 7200) before it fails.

### On a host you attach to

Attach mode (`cloud.attachTo`) installs nothing on the owner's host. When this
project is the only one using a Typesense on that host, declare it
`tenantOwned: true` and the project's deployment installs and reconciles it as
an owned box's deployment would:

```ts
typesense: {
  apiKey: process.env.TYPESENSE_API_KEY || '',
  dataDir: '/data/typesense',
  readyTimeoutSeconds: 1200,
  tenantOwned: true,
}
```

The host records the project in `/etc/ts-cloud/typesense.owner`. A deployment
refuses a Typesense the host owner runs, one another project owns, and the
owner's own reconcile refuses one a tenant owns. A unit written by hand in
ts-cloud's shape before ownership was recorded, with the description
`ts-cloud managed Typesense` and the same `--data-dir`, is taken over.

### Moving the data directory

ts-cloud records the directory it last started Typesense with. If `dataDir`
changes on a box whose previous directory holds data while the new one is empty,
the deployment stops before touching the service and prints these steps:

```sh
systemctl stop ts-cloud-typesense
mkdir -p /data/typesense
rsync -a /var/lib/ts-cloud-typesense/ /data/typesense/
chown -R ts-cloud-typesense: /data/typesense
# then deploy again
```

To start with an empty index on purpose instead, create
`<dataDir>/.ts-cloud-start-empty` and deploy again.

## Backups

With `compute.backups` enabled, each scheduled run snapshots Typesense before
the database dump: the server writes a snapshot (through its
`/operations/snapshot` endpoint, authenticated with the root-only key) into
`<dataDir>/.ts-cloud-snapshot`, on the same filesystem as the data, and
ts-backups archives it as a `typesense` file source. It is encrypted with
`backups.encryptionKey`, uploaded to `backups.bucket` and expired with the same
schedule and retention as everything else. The staging directory is removed
when the run ends.

The run checks free space first: a snapshot needs about as much room as the
data directory. When it does not fit, the snapshot is skipped with a log line
in `/var/log/ts-cloud-backup.log` and a notification, and the rest of the
backup still runs.

### Restoring

The snapshot holds collections, documents, API keys, synonyms, overrides and
aliases. To restore on a box (a fresh one provisioned with the same config, or
the original):

1. Fetch and decrypt the `typesense` archive from the backup bucket with
   ts-backups, to a path on the box.
2. Run the script `buildTypesenseRestoreScript(typesense, '<path>')` generates
   as root. It stops `ts-cloud-typesense`, renames the current data directory to
   `<dataDir>.pre-restore-<time>` (nothing is deleted), unpacks the snapshot
   (a directory, `.tar` or `.tar.gz`) in its place, hands it to the service
   user, starts the service and waits for an authenticated `/collections`
   request.
3. Query through an alias to confirm, then remove the renamed directory.

## Reconciliation

Existing owned hosts reconcile the declared service on each deployment too.
An SSH bootstrap marker, or `TS_CLOUD_SSH_SKIP_BOOTSTRAP=1`, skips machine
bootstrap work while still applying service configuration and readiness checks.

The application receives matching `TYPESENSE_HOST`, `TYPESENSE_PORT`,
`TYPESENSE_PROTOCOL` and `TYPESENSE_API_KEY` settings. Dashboard responses redact
the key, and generic golden images exclude the authenticated instance. Attach
mode checks that the owner provides the declared engine and does not install it
on somebody else's server, unless the project declares it `tenantOwned`.

The optional real-host regression uses a Pantry-equipped Linux host reached as
root over SSH. It creates randomly named fixture resources, verifies real
authentication, data retention, private credentials and interrupted-update
recovery, then removes those resources:

```sh
TS_CLOUD_TYPESENSE_TEST_HOST=root@your-test-host \
TS_CLOUD_TYPESENSE_TEST_SSH_KEY=/path/to/existing/key \
bun test ./packages/ts-cloud/test/integration/typesense-host-e2e.test.ts
```

Existing application units and databases are never adopted. The Typesense
package remains installed through Pantry for subsequent deployments.
