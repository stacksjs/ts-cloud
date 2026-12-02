# Job machines

A job machine is a machine rented for one run of one script. It runs the
script, uploads what the script produced, and removes itself. Use it for
periodic heavy builds, such as a planet map, a search index or a routing
graph, that need a large machine for a few hours and nothing in between.
Worker groups cover long-lived, queue-driven capacity instead. AWS only for
now.

```typescript
jobMachines: {
  'index-build': {
    script: 'scripts/build-index.sh',
    instanceTypes: ['m7gd.16xlarge', 'm6gd.16xlarge', 'c7i.16xlarge'],
    market: 'spot',
    diskGb: 60,
    artifact: {
      bucket: 'mapshq-builds',
      prefix: 'index',
      accessKeyIdEnv: 'BUILD_AWS_ACCESS_KEY_ID',
      secretAccessKeyEnv: 'BUILD_AWS_SECRET_ACCESS_KEY',
    },
    maxAgeHours: 8,
    silenceMinutes: 60,
    env: { DATASET: 'openaddresses' },
  },
}
```

The script runs as root in `/root/ts-cloud-job` with:

- `$WORKDIR`: the instance-store drives, striped and mounted at `/mnt/work`,
  or a directory on the root disk when the machine has none.
- `$JOB_ARTIFACT_DIR`: everything left here is uploaded to
  `<bucket>/<prefix>/<run id>/` when the script succeeds.
- the job's `env`.

For an S3-compatible bucket such as Cloudflare R2, set `artifact.endpoint` to
the account endpoint; the signing region then defaults to `auto`.

## Commands

| Command | What it does |
|---|---|
| `cloud job:run <name> [--dry-run]` | Launch a run, or print what the launch would do |
| `cloud job:status <name> [--run <id>]` | The job's recent runs, newest first, or one run |
| `cloud job:logs <name> [--run <id>]` | The log tail the newest (or named) run last reported |
| `cloud job:reap [name]` | Terminate runs that are over, clean up leaks, notify outcomes |

`job:run` returns as soon as the script has started; nothing waits on the
machine. Run `job:reap` on a schedule (for example hourly from CI). It exits
non-zero when it reports a failed run, so the schedule goes red.

## Lifecycle

1. The launcher writes, reads back and deletes a preflight object in the
   artifact destination before it rents anything.
2. It creates a temporary key pair and a security group admitting SSH from the
   launcher's address only. It then tries each instance type in order, each
   with the Ubuntu image of its own architecture, on Spot or on-demand. A
   shutdown terminates the machine.
3. The writer's key pair and the job's environment go over that SSH session
   into a root-only file. Nothing is in user data and no instance profile is
   attached, so no credential is in instance metadata either. The key pair is
   deleted before `job:run` returns.
4. On the machine, a shutdown is scheduled at `maxAgeHours` as a backstop. A
   detached heartbeat writes `<prefix>/_runs/<run id>/status.json` (state,
   step, the last 40 log lines) every five minutes. When the script ends, the
   final state is written and the machine shuts itself down.
5. `job:reap` terminates machines that are DONE, FAILED, silent for longer
   than `silenceMinutes`, or older than `maxAgeHours`. It deletes leaked
   security groups and key pairs, and reports each run once from its status
   record. That is why a run that failed and removed itself between reaps is
   still reported.

## Notifications

`job:reap` sends outcomes to the project's `notifications` channels: event
`job` for a finished run, `job-failed` for a failed, silent, too-old or
vanished one, with the log tail. Use `notifications.events` to keep only
failures:

```typescript
notifications: {
  slack: { webhookUrl: 'https://hooks.slack.com/services/...' },
  events: ['deploy-failed', 'job-failed'],
}
```
