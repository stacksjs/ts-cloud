/**
 * Scheduled EBS snapshots for declared volumes (`compute.volumes.<key>.snapshots`)
 * through Amazon Data Lifecycle Manager.
 *
 * One DLM policy per snapshotted volume, targeting the volume by its `Name`
 * tag, which is unique per project and environment by construction. DLM ORs
 * target tags, so a shared tag such as `Project` would sweep in every volume
 * of the project; the name targets exactly one. Policies carry the project,
 * environment and `ts-cloud:snapshot-of` tags, which is how a reconcile finds
 * its own among the account's policies. A policy whose volume no longer
 * declares snapshots is deleted; DLM keeps the snapshots it already made.
 */
import type { DlmPolicyDetails, DlmPolicyInput, DLMClient, DlmPolicySummary } from '../../aws/dlm'
import type { ResolvedComputeVolume } from '../shared/compute-storage'
import type { BoxIamApi } from './instance-profile'
import { resolveVolumeSnapshots } from '../shared/volume-snapshots'

export type AwsSnapshotPolicyApi = Pick<DLMClient, 'getLifecyclePolicies' | 'getLifecyclePolicy' | 'createLifecyclePolicy' | 'updateLifecyclePolicy' | 'deleteLifecyclePolicy'>
export type AwsSnapshotRoleApi = Pick<BoxIamApi, 'getRole' | 'createRole' | 'attachRolePolicy'>

/** Tag on policies and snapshots naming the volume they protect. */
export const AWS_SNAPSHOT_OF_TAG = 'ts-cloud:snapshot-of'
/** The role DLM assumes, the same one `aws dlm create-default-role` makes. */
export const AWS_DLM_DEFAULT_ROLE = 'AWSDataLifecycleManagerDefaultRole'
export const AWS_DLM_SERVICE_POLICY_ARN = 'arn:aws:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole'

/** The `PolicyDetails` DLM is given for one snapshotted volume. */
export function buildAwsSnapshotPolicyDetails(volume: ResolvedComputeVolume, slug: string, environment: string, extraTags: Record<string, string> = {}): DlmPolicyDetails {
  if (!volume.snapshots) throw new Error(`compute.volumes.${volume.key} declares no snapshots`)
  const { timing, retention } = resolveVolumeSnapshots(volume.key, volume.snapshots)
  return {
    PolicyType: 'EBS_SNAPSHOT_MANAGEMENT',
    ResourceTypes: ['VOLUME'],
    TargetTags: [{ Key: 'Name', Value: volume.name }],
    Schedules: [{
      Name: `${volume.key} snapshots`,
      // The volume's own tags (Project, Environment, ts-cloud:volume, Name).
      CopyTags: true,
      TagsToAdd: [
        { Key: 'Project', Value: slug },
        { Key: 'Environment', Value: environment },
        { Key: AWS_SNAPSHOT_OF_TAG, Value: volume.name },
        ...Object.entries(extraTags).map(([Key, Value]) => ({ Key, Value })),
      ],
      CreateRule: timing.kind === 'interval'
        ? { Interval: timing.everyHours, IntervalUnit: 'HOURS', Times: [timing.at] }
        : { CronExpression: `cron(${timing.expression})` },
      RetainRule: 'count' in retention ? { Count: retention.count } : { Interval: retention.days, IntervalUnit: 'DAYS' },
    }],
  }
}

export interface AwsSnapshotPolicyPlan {
  volume: string
  action: 'create' | 'update' | 'delete' | 'keep'
  policyId?: string
  details?: DlmPolicyDetails
}

function ours(summary: DlmPolicySummary, slug: string, environment: string): string | undefined {
  const tags = summary.Tags ?? {}
  return tags.Project === slug && tags.Environment === environment ? tags[AWS_SNAPSHOT_OF_TAG] : undefined
}

/** The fields this module sets, so DLM's own additions never read as drift. */
function projection(details: DlmPolicyDetails | undefined): string {
  const schedule = details?.Schedules?.[0]
  return JSON.stringify({
    targets: details?.TargetTags ?? [],
    create: schedule?.CreateRule ?? null,
    retain: schedule?.RetainRule ?? null,
    tags: schedule?.TagsToAdd ?? [],
    copy: schedule?.CopyTags ?? false,
  })
}

/** What each declared, or formerly declared, volume's policy needs. */
export async function planAwsSnapshotPolicies(dlm: AwsSnapshotPolicyApi, slug: string, environment: string, volumes: ResolvedComputeVolume[], extraTags: Record<string, string> = {}): Promise<AwsSnapshotPolicyPlan[]> {
  const existing = new Map<string, DlmPolicySummary>()
  for (const summary of await dlm.getLifecyclePolicies()) {
    const volume = ours(summary, slug, environment)
    if (!volume) continue
    if (existing.has(volume)) throw new Error(`More than one snapshot policy protects volume ${volume} (${existing.get(volume)!.PolicyId}, ${summary.PolicyId}); delete the extra one`)
    existing.set(volume, summary)
  }
  const plans: AwsSnapshotPolicyPlan[] = []
  for (const volume of volumes.filter(volume => volume.snapshots)) {
    const details = buildAwsSnapshotPolicyDetails(volume, slug, environment, extraTags)
    const current = existing.get(volume.name)
    existing.delete(volume.name)
    if (!current) {
      plans.push({ volume: volume.name, action: 'create', details })
      continue
    }
    const policy = await dlm.getLifecyclePolicy(current.PolicyId)
    const drifted = projection(policy.PolicyDetails) !== projection(details) || policy.State !== 'ENABLED'
    plans.push({ volume: volume.name, action: drifted ? 'update' : 'keep', policyId: current.PolicyId, details })
  }
  for (const [volume, summary] of existing) plans.push({ volume, action: 'delete', policyId: summary.PolicyId })
  return plans
}

/** One line per policy change, for a compute change plan. */
export function describeAwsSnapshotPolicyPlan(plan: AwsSnapshotPolicyPlan): string {
  if (plan.action === 'delete') return 'Delete the snapshot policy; existing snapshots are kept'
  const schedule = plan.details!.Schedules[0]!
  const when = schedule.CreateRule.CronExpression ?? `every ${schedule.CreateRule.Interval}h from ${schedule.CreateRule.Times![0]} UTC`
  const keep = schedule.RetainRule.Count !== undefined ? `keep ${schedule.RetainRule.Count}` : `keep ${schedule.RetainRule.Interval} days`
  return `Snapshot ${when}, ${keep}`
}

/** The role DLM runs as, created with AWS's managed service policy when missing. */
export async function ensureAwsDlmRole(iam: AwsSnapshotRoleApi, extraTags: Record<string, string> = {}): Promise<string> {
  try {
    const role = await iam.getRole({ RoleName: AWS_DLM_DEFAULT_ROLE })
    if (role.Arn) return role.Arn
  }
  catch (error) {
    if (!/NoSuchEntity/i.test(error instanceof Error ? error.message : String(error))) throw error
  }
  const role = await iam.createRole({
    RoleName: AWS_DLM_DEFAULT_ROLE,
    AssumeRolePolicyDocument: JSON.stringify({
      Version: '2012-10-17',
      Statement: [{ Effect: 'Allow', Principal: { Service: 'dlm.amazonaws.com' }, Action: 'sts:AssumeRole' }],
    }),
    Description: 'Lets Amazon Data Lifecycle Manager create and prune EBS snapshots (created by ts-cloud)',
    Tags: [{ Key: 'ManagedBy', Value: 'ts-cloud' }, ...Object.entries(extraTags).map(([Key, Value]) => ({ Key, Value }))],
  })
  await iam.attachRolePolicy({ RoleName: AWS_DLM_DEFAULT_ROLE, PolicyArn: AWS_DLM_SERVICE_POLICY_ARN })
  return role.Arn
}

/** Apply a plan from {@link planAwsSnapshotPolicies}. Deleting a policy never deletes snapshots. */
export async function applyAwsSnapshotPolicies(dlm: AwsSnapshotPolicyApi, iam: AwsSnapshotRoleApi, slug: string, environment: string, plans: AwsSnapshotPolicyPlan[], extraTags: Record<string, string> = {}): Promise<void> {
  const writes = plans.filter(plan => plan.action === 'create' || plan.action === 'update')
  const roleArn = writes.length ? await ensureAwsDlmRole(iam, extraTags) : ''
  for (const plan of plans) {
    if (plan.action === 'delete') {
      await dlm.deleteLifecyclePolicy(plan.policyId!)
      continue
    }
    if (plan.action === 'keep') continue
    const input: DlmPolicyInput = {
      Description: `ts-cloud snapshots of ${plan.volume}`.slice(0, 500),
      State: 'ENABLED',
      ExecutionRoleArn: roleArn,
      PolicyDetails: plan.details!,
    }
    if (plan.action === 'create')
      await dlm.createLifecyclePolicy({ ...input, Tags: { ...extraTags, Project: slug, Environment: environment, [AWS_SNAPSHOT_OF_TAG]: plan.volume } })
    else
      await dlm.updateLifecyclePolicy(plan.policyId!, input)
  }
}
