#!/usr/bin/env bun
/**
 * Delete everything in a live-check ledger, in dependency order. Idempotent:
 * anything already gone counts as done, so it can be re-run until it reports
 * nothing left.
 *
 * It deletes only what the ledger lists AND what proves it belongs to the run:
 * the run tag (`ts-cloud-livecheck=<run-id>`) on the resource itself; for an
 * access key, on its user; for resources that carry no tag of ours (an ENI an
 * instance made, an alarm or topic name), a name containing the project or an
 * attachment to a ledger instance. Anything else is refused and reported.
 *
 *   AWS_PROFILE=stacks bun --no-env-file scripts/livecheck/teardown.ts <ledger.jsonl> --run <run-id> --project <project> [--dry-run]
 */
import type { LedgerEntry } from './lib'
import { aws, guard, hasRunTag, isGone, Ledger, readLedger, scanIntoLedger, sleep, tagValue, TAG_KEY } from './lib'

const args = process.argv.slice(2)
const ledgerPath = args[0] && !args[0].startsWith('--') ? args[0] : undefined
const option = (name: string): string | undefined => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined }
const runId = option('--run')
const project = option('--project')
const dryRun = args.includes('--dry-run')
if (!ledgerPath || !runId || !project) {
  console.error('usage: AWS_PROFILE=stacks bun --no-env-file scripts/livecheck/teardown.ts <ledger.jsonl> --run <run-id> --project <project> [--dry-run]')
  process.exit(2)
}
guard()

// Resources AWS made on the run's behalf after the runner's last scan (snapshots
// a lifecycle policy took, for instance) carry the run tag but are not in the
// ledger. Record them first, so teardown removes them too. Only run-tagged
// items (and the untaggable project-named types scanIntoLedger allows) are
// added; the ownership checks below still apply to every entry.
if (!dryRun) {
  const added = scanIntoLedger(new Ledger(ledgerPath), runId, project)
  if (added) console.log(`  recorded ${added} run-tagged resource(s) missing from the ledger`)
}

const entries = readLedger(ledgerPath)
const byType = (type: LedgerEntry['type']): LedgerEntry[] => entries.filter(entry => entry.type === type)
const ledgerInstances = new Set(byType('instance').map(entry => entry.id))
const refused: string[] = []
const failed: string[] = []
const done: string[] = []

function refuse(entry: LedgerEntry, why: string): void {
  refused.push(`${entry.type} ${entry.id}: ${why}`)
}

/** Run one deletion; gone counts as done, other failures are collected. */
async function attempt(entry: LedgerEntry, what: string, action: () => unknown | Promise<unknown>): Promise<boolean> {
  if (dryRun) { done.push(`would ${what} ${entry.type} ${entry.id}`); return true }
  try {
    await action()
    done.push(`${what} ${entry.type} ${entry.id}`)
    return true
  }
  catch (error) {
    if (isGone(error)) { done.push(`already gone: ${entry.type} ${entry.id}`); return true }
    failed.push(`${what} ${entry.type} ${entry.id}: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/** The resource's tags, `null` when it no longer exists. */
function ec2Tags(entry: LedgerEntry): Array<{ Key?: string, Value?: string }> | null {
  try {
    switch (entry.type) {
      case 'instance': {
        const instance = aws(['ec2', 'describe-instances', '--instance-ids', entry.id]).Reservations?.[0]?.Instances?.[0]
        return !instance || instance.State?.Name === 'terminated' ? null : instance.Tags ?? []
      }
      case 'volume': return aws(['ec2', 'describe-volumes', '--volume-ids', entry.id]).Volumes?.[0]?.Tags ?? []
      case 'snapshot': return aws(['ec2', 'describe-snapshots', '--snapshot-ids', entry.id]).Snapshots?.[0]?.Tags ?? []
      case 'ami': return aws(['ec2', 'describe-images', '--image-ids', entry.id]).Images?.[0]?.Tags ?? []
      case 'eip': return aws(['ec2', 'describe-addresses', '--allocation-ids', entry.id]).Addresses?.[0]?.Tags ?? []
      case 'security-group': return aws(['ec2', 'describe-security-groups', '--group-ids', entry.id]).SecurityGroups?.[0]?.Tags ?? []
      case 'key-pair': {
        const pair = aws(['ec2', 'describe-key-pairs', '--key-names', entry.id]).KeyPairs?.[0]
        return pair ? pair.Tags ?? [] : null
      }
      default: return []
    }
  }
  catch (error) {
    if (isGone(error)) return null
    throw error
  }
}

/** Tags proving ownership, or a refusal. Returns false to skip the entry. */
function owned(entry: LedgerEntry, tags: Array<{ Key?: string, Value?: string }> | null): boolean {
  if (tags === null) { done.push(`already gone: ${entry.type} ${entry.id}`); return false }
  if (!hasRunTag(tags, runId!)) { refuse(entry, `no ${TAG_KEY}=${runId} tag`); return false }
  return true
}

async function waitFor(check: () => boolean, what: string, timeoutMs = 15 * 60_000): Promise<boolean> {
  if (dryRun) return true
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (check()) return true
    await sleep(10_000)
  }
  failed.push(`timed out waiting for ${what}`)
  return false
}

// 1. Lifecycle policies first, so nothing takes a new snapshot mid-teardown.
for (const entry of byType('dlm-policy')) {
  let tags: Record<string, string> | null = null
  try { tags = aws(['dlm', 'get-lifecycle-policy', '--policy-id', entry.id]).Policy?.Tags ?? {} }
  catch (error) { if (!isGone(error)) throw error }
  if (tags === null) { done.push(`already gone: dlm-policy ${entry.id}`); continue }
  if (tags[TAG_KEY] !== runId) { refuse(entry, `no ${TAG_KEY}=${runId} tag`); continue }
  await attempt(entry, 'delete', () => aws(['dlm', 'delete-lifecycle-policy', '--policy-id', entry.id]))
}

// 2. Instances, then wait for them to be gone (their root volumes and ENIs go with them).
const terminating: string[] = []
for (const entry of byType('instance')) {
  if (!owned(entry, ec2Tags(entry))) continue
  // Termination protection would block us; ts-cloud never sets it, so a set flag means not ours.
  if (await attempt(entry, 'terminate', () => aws(['ec2', 'terminate-instances', '--instance-ids', entry.id]))) terminating.push(entry.id)
}
if (terminating.length) {
  await waitFor(() => terminating.every((id) => {
    try { return aws(['ec2', 'describe-instances', '--instance-ids', id]).Reservations?.[0]?.Instances?.[0]?.State?.Name === 'terminated' }
    catch (error) { return isGone(error) }
  }), `instances ${terminating.join(', ')} to terminate`)
}

// 3. Elastic IPs.
for (const entry of byType('eip')) {
  const tags = ec2Tags(entry)
  if (!owned(entry, tags)) continue
  const address = aws(['ec2', 'describe-addresses', '--allocation-ids', entry.id]).Addresses?.[0]
  if (address?.AssociationId) await attempt(entry, 'disassociate', () => aws(['ec2', 'disassociate-address', '--association-id', address.AssociationId]))
  await attempt(entry, 'release', () => aws(['ec2', 'release-address', '--allocation-id', entry.id]))
}

// 4. Volumes (detaching any still attached to a ledger instance), then snapshots and images.
for (const entry of byType('volume')) {
  if (!owned(entry, ec2Tags(entry))) continue
  const volume = aws(['ec2', 'describe-volumes', '--volume-ids', entry.id]).Volumes?.[0]
  for (const attachment of volume?.Attachments ?? []) {
    if (attachment.State === 'detached') continue
    if (!ledgerInstances.has(attachment.InstanceId)) { refuse(entry, `attached to ${attachment.InstanceId}, which is not in the ledger`); continue }
    await attempt(entry, 'detach', () => aws(['ec2', 'detach-volume', '--volume-id', entry.id, '--force']))
  }
  await waitFor(() => {
    try { return aws(['ec2', 'describe-volumes', '--volume-ids', entry.id]).Volumes?.[0]?.State === 'available' }
    catch (error) { return isGone(error) }
  }, `volume ${entry.id} to detach`, 5 * 60_000)
  await attempt(entry, 'delete', () => aws(['ec2', 'delete-volume', '--volume-id', entry.id]))
}
for (const entry of byType('ami')) {
  if (!owned(entry, ec2Tags(entry))) continue
  await attempt(entry, 'deregister', () => aws(['ec2', 'deregister-image', '--image-id', entry.id]))
}
for (const entry of byType('snapshot')) {
  if (!owned(entry, ec2Tags(entry))) continue
  await attempt(entry, 'delete', () => aws(['ec2', 'delete-snapshot', '--snapshot-id', entry.id]))
}

// 5. ENIs left behind (carry no tag of ours): only detached ones, attached to nothing or to a ledger instance.
for (const entry of byType('eni')) {
  let eni: any
  try { eni = aws(['ec2', 'describe-network-interfaces', '--network-interface-ids', entry.id]).NetworkInterfaces?.[0] }
  catch (error) { if (!isGone(error)) throw error }
  if (!eni) { done.push(`already gone: eni ${entry.id}`); continue }
  const attachedTo = eni.Attachment?.InstanceId
  if (attachedTo && !ledgerInstances.has(attachedTo)) { refuse(entry, `attached to ${attachedTo}, which is not in the ledger`); continue }
  if (!hasRunTag(eni.TagSet, runId) && !attachedTo && !(eni.Groups ?? []).some((group: any) => byType('security-group').some(sg => sg.id === group.GroupId))) {
    refuse(entry, 'no run tag, no ledger instance and no ledger security group')
    continue
  }
  if (eni.Status === 'available') await attempt(entry, 'delete', () => aws(['ec2', 'delete-network-interface', '--network-interface-id', entry.id]))
}

// 6. Security groups (a group frees up a little after its instances terminate) and key pairs.
for (const entry of byType('security-group')) {
  if (!owned(entry, ec2Tags(entry))) continue
  let deleted = false
  for (let tries = 0; tries < 12 && !deleted; tries++) {
    try {
      if (!dryRun) aws(['ec2', 'delete-security-group', '--group-id', entry.id])
      done.push(`${dryRun ? 'would delete' : 'delete'} security-group ${entry.id}`)
      deleted = true
    }
    catch (error) {
      if (isGone(error)) { done.push(`already gone: security-group ${entry.id}`); deleted = true }
      else if (tries === 11) failed.push(`delete security-group ${entry.id}: ${error instanceof Error ? error.message : String(error)}`)
      else await sleep(15_000)
    }
  }
}
for (const entry of byType('key-pair')) {
  if (!owned(entry, ec2Tags(entry))) continue
  await attempt(entry, 'delete', () => aws(['ec2', 'delete-key-pair', '--key-name', entry.id]))
}

// 7. Alarms and topics (tagged by ts-cloud with project.tags), parameters and stacks (project-named).
for (const entry of byType('alarm')) {
  let alarm: any
  try { alarm = aws(['cloudwatch', 'describe-alarms', '--alarm-names', entry.id]).MetricAlarms?.[0] }
  catch (error) { if (!isGone(error)) throw error }
  if (!alarm) { done.push(`already gone: alarm ${entry.id}`); continue }
  const tags = aws(['cloudwatch', 'list-tags-for-resource', '--resource-arn', alarm.AlarmArn]).Tags ?? []
  if (!hasRunTag(tags, runId)) { refuse(entry, `no ${TAG_KEY}=${runId} tag`); continue }
  await attempt(entry, 'delete', () => aws(['cloudwatch', 'delete-alarms', '--alarm-names', entry.id]))
}
for (const entry of byType('sns-topic')) {
  let tags: any[] | null = null
  try { tags = aws(['sns', 'list-tags-for-resource', '--resource-arn', entry.id]).Tags ?? [] }
  catch (error) { if (!isGone(error)) throw error }
  if (tags === null) { done.push(`already gone: sns-topic ${entry.id}`); continue }
  if (!hasRunTag(tags, runId)) { refuse(entry, `no ${TAG_KEY}=${runId} tag`); continue }
  await attempt(entry, 'delete', () => aws(['sns', 'delete-topic', '--topic-arn', entry.id]))
}
for (const entry of byType('ssm-parameter')) {
  if (!entry.id.includes(project)) { refuse(entry, 'not named after the project'); continue }
  await attempt(entry, 'delete', () => aws(['ssm', 'delete-parameter', '--name', entry.id]))
}
for (const entry of byType('cfn-stack')) {
  if (!entry.id.includes(project)) { refuse(entry, 'not named after the project'); continue }
  await attempt(entry, 'delete', () => aws(['cloudformation', 'delete-stack', '--stack-name', entry.id]))
}

// 8. IAM: instance profiles, roles, access keys, users.
const iamTags = (kind: 'role' | 'user' | 'instance-profile', name: string): any[] | null => {
  const flag = kind === 'instance-profile' ? '--instance-profile-name' : `--${kind}-name`
  try { return aws(['iam', `list-${kind}-tags`, flag, name]).Tags ?? [] }
  catch (error) { if (isGone(error)) return null; throw error }
}
for (const entry of byType('iam-instance-profile')) {
  if (!owned(entry, iamTags('instance-profile', entry.id))) continue
  const profile = aws(['iam', 'get-instance-profile', '--instance-profile-name', entry.id]).InstanceProfile
  for (const role of profile?.Roles ?? [])
    await attempt(entry, `remove role ${role.RoleName} from`, () => aws(['iam', 'remove-role-from-instance-profile', '--instance-profile-name', entry.id, '--role-name', role.RoleName]))
  await attempt(entry, 'delete', () => aws(['iam', 'delete-instance-profile', '--instance-profile-name', entry.id]))
}
for (const entry of byType('iam-role')) {
  if (!owned(entry, iamTags('role', entry.id))) continue
  for (const policy of aws(['iam', 'list-attached-role-policies', '--role-name', entry.id]).AttachedPolicies ?? [])
    await attempt(entry, `detach ${policy.PolicyArn} from`, () => aws(['iam', 'detach-role-policy', '--role-name', entry.id, '--policy-arn', policy.PolicyArn]))
  for (const name of aws(['iam', 'list-role-policies', '--role-name', entry.id]).PolicyNames ?? [])
    await attempt(entry, `delete inline policy ${name} of`, () => aws(['iam', 'delete-role-policy', '--role-name', entry.id, '--policy-name', name]))
  for (const profile of aws(['iam', 'list-instance-profiles-for-role', '--role-name', entry.id]).InstanceProfiles ?? [])
    await attempt(entry, `remove from profile ${profile.InstanceProfileName}`, () => aws(['iam', 'remove-role-from-instance-profile', '--instance-profile-name', profile.InstanceProfileName, '--role-name', entry.id]))
  await attempt(entry, 'delete', () => aws(['iam', 'delete-role', '--role-name', entry.id]))
}
for (const entry of byType('iam-access-key')) {
  if (!entry.owner) { refuse(entry, 'no owning user recorded'); continue }
  const tags = iamTags('user', entry.owner)
  if (tags === null) { done.push(`already gone: iam-access-key ${entry.id} (user gone)`); continue }
  if (!hasRunTag(tags, runId)) { refuse(entry, `its user ${entry.owner} has no ${TAG_KEY}=${runId} tag`); continue }
  await attempt(entry, 'delete', () => aws(['iam', 'delete-access-key', '--user-name', entry.owner!, '--access-key-id', entry.id]))
}
for (const entry of byType('iam-user')) {
  if (!owned(entry, iamTags('user', entry.id))) continue
  for (const name of aws(['iam', 'list-user-policies', '--user-name', entry.id]).PolicyNames ?? [])
    await attempt(entry, `delete inline policy ${name} of`, () => aws(['iam', 'delete-user-policy', '--user-name', entry.id, '--policy-name', name]))
  for (const policy of aws(['iam', 'list-attached-user-policies', '--user-name', entry.id]).AttachedPolicies ?? [])
    await attempt(entry, `detach ${policy.PolicyArn} from`, () => aws(['iam', 'detach-user-policy', '--user-name', entry.id, '--policy-arn', policy.PolicyArn]))
  for (const key of aws(['iam', 'list-access-keys', '--user-name', entry.id]).AccessKeyMetadata ?? [])
    await attempt(entry, `delete access key ${key.AccessKeyId} of`, () => aws(['iam', 'delete-access-key', '--user-name', entry.id, '--access-key-id', key.AccessKeyId]))
  await attempt(entry, 'delete', () => aws(['iam', 'delete-user', '--user-name', entry.id]))
}

// 9. Buckets: every object version, then the bucket.
for (const entry of byType('s3-bucket')) {
  let tags: any[] | null = null
  try { tags = aws(['s3api', 'get-bucket-tagging', '--bucket', entry.id]).TagSet ?? [] }
  catch (error) { if (isGone(error)) tags = null; else if (/NoSuchTagSet/.test(String(error))) tags = []; else throw error }
  if (tags === null) { done.push(`already gone: s3-bucket ${entry.id}`); continue }
  if (!hasRunTag(tags, runId) || tagValue(tags, TAG_KEY) === undefined) { refuse(entry, `no ${TAG_KEY}=${runId} tag`); continue }
  if (!dryRun) {
    for (;;) {
      const page = aws(['s3api', 'list-object-versions', '--bucket', entry.id, '--max-items', '500'])
      const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].map((item: any) => ({ Key: item.Key, VersionId: item.VersionId }))
      if (!objects.length) break
      aws(['s3api', 'delete-objects', '--bucket', entry.id, '--delete', JSON.stringify({ Objects: objects, Quiet: true })])
    }
  }
  await attempt(entry, 'delete', () => aws(['s3api', 'delete-bucket', '--bucket', entry.id]))
}

for (const line of done) console.log(`  ${line}`)
if (refused.length) {
  console.log(`refused ${refused.length} (not proven to belong to ${runId}):`)
  for (const line of refused) console.log(`  ${line}`)
}
if (failed.length) {
  console.log(`failed ${failed.length}; re-run to retry:`)
  for (const line of failed) console.log(`  ${line}`)
}
console.log(failed.length ? 'teardown incomplete' : `teardown ${dryRun ? 'plan' : 'done'}: ${entries.length} ledger entries processed`)
process.exit(failed.length ? 1 : 0)
