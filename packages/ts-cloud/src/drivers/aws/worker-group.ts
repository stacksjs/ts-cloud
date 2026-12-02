/**
 * AWS worker groups: EC2 capacity that grows with a queue and shrinks to zero.
 *
 * A worker group is an EC2 Auto Scaling group whose instances boot, set
 * themselves up with the same converge script a declared box gets, run one
 * long-lived worker process (a CI runner, a queue worker), and terminate
 * themselves - lowering the group's desired capacity - when that process exits.
 * Something outside (a scheduler) raises the desired capacity when work waits.
 *
 * Why that split: only the machine knows whether it is mid-task, so the machine
 * is the only thing that ever removes itself. The scaler only adds capacity,
 * plus reaping instances that never became workers at all (nothing can be
 * running on those), so a broken boot script does not bill for hours.
 *
 * Built on an Auto Scaling group with a mixed instances policy and
 * `price-capacity-optimized` spot allocation - not Spot Fleet, which AWS keeps
 * as a legacy API with no planned investment, and not EC2 Fleet's `instant`
 * mode, which would leave replacement and placement across pools to us.
 *
 * Every AWS call goes through a replaceable transport, so the exact parameters
 * are tested without an account.
 */

import type { BoxConfig } from '@ts-cloud/core'
import { isArmInstanceType } from '@ts-cloud/core'
import { readFileSync } from 'node:fs'
import { AWSClient, detectCredentialSource } from '../../aws/client'
import { buildBoxConvergeScript } from '../shared/box-converge'
import { EC2_USER_DATA_LIMIT } from '../shared/cloud-init-user-data'
import { ubuntuImageParameter } from './provision'

export interface AwsWorkerGroupConfig {
  /** The Auto Scaling group's name, and the prefix of everything it owns. */
  name: string
  region: string
  /** Types the mixed instances policy may launch, in preference order. */
  instanceTypes: string[]
  market: {
    spot: boolean
    /** Always-on-demand instances, before any spot. */
    onDemandBaseCapacity: number
    /** Of capacity above the base, the share that is on-demand (0-100). */
    onDemandPercentageAboveBase: number
  }
  min: number
  max: number
  diskGb: number
  /** An instance that has not become a worker after this long is reaped. */
  registrationGraceSeconds: number
  /**
   * How long a spot group runs on-demand after Spot last let it down - a
   * launch AWS could not fill, or an instance it took back. Defaults to 1800;
   * 0 keeps the group on its declared market whatever happens. See `planMarket`.
   */
  spotFallbackSeconds?: number
  /**
   * The longest the group waits between launches while its instances keep
   * ending without ever becoming workers. Defaults to 1800; 0 never backs
   * off. See `planLaunchBackoff`.
   */
  launchBackoffSeconds?: number
  /**
   * SSM public parameter naming the image. Defaults to Ubuntu 24.04 LTS of the
   * instance types' architecture: arm64 for Graviton types, amd64 otherwise.
   */
  imageParameter?: string
  /** Extra tags on every instance. */
  tags?: Record<string, string>
  /**
   * Where the instances run.
   *
   * - `'default'` (the default): every default subnet of the region's default VPC.
   * - `'dedicated'`: a network the group owns - a VPC, an internet gateway and
   *   one public subnet per availability zone, found by tag and created once.
   *   For an account whose default VPC is gone, and for keeping workers out of
   *   a network that also holds production.
   * - `{ subnetIds }`: subnets you already have, which must give instances a
   *   route out.
   */
  network?: 'default' | 'dedicated' | { subnetIds: string[] }
  /** The dedicated network's address range. Defaults to 10.88.0.0/16, split into /20s. */
  networkCidr?: string
}

export const UBUNTU_2404_X86_IMAGE = '/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id'

/**
 * The image parameter a group's launch template boots. The mixed instances
 * policy launches any of `instanceTypes` from that one template, so they must
 * share an architecture: a group of Graviton types (m7g, r7g, t4g) gets the
 * arm64 Ubuntu image, an x86 group the amd64 one, and a group mixing them is
 * refused rather than left with types that can never launch.
 */
export function workerGroupImageParameter(config: Pick<AwsWorkerGroupConfig, 'name' | 'instanceTypes' | 'imageParameter'>): string {
  if (config.instanceTypes.length === 0)
    throw new Error(`Worker group ${config.name} declares no instance types`)
  const arm = config.instanceTypes.filter(type => isArmInstanceType(type))
  if (arm.length > 0 && arm.length < config.instanceTypes.length) {
    const x86 = config.instanceTypes.filter(type => !isArmInstanceType(type))
    throw new Error(`Worker group ${config.name} mixes arm64 (${arm.join(', ')}) and x86_64 (${x86.join(', ')}) instance types; one launch template boots one architecture, so split them into two groups`)
  }
  return config.imageParameter ?? ubuntuImageParameter(config.instanceTypes[0]!)
}

export { EC2_USER_DATA_LIMIT }

export interface AwsTransport {
  request: (options: { service: string, region: string, method: string, path: string, headers?: Record<string, string>, body?: string }) => Promise<any>
}

/** One instance as the group reports it, with when it launched. */
export interface WorkerInstance {
  id: string
  /** `Pending`, `InService`, `Terminating`, ... */
  lifecycle: string
  launchedAt: Date | null
}

/** One instance the group started, from the group's own record of what it did. */
export interface WorkerLaunch {
  id: string
  at: Date
}

/** A worker the queue knows about, named after the instance it runs on. */
export interface Worker {
  name: string
  /** Whether it is free to take work right now. */
  idle: boolean
}

/** Lists come back as `member` (Auto Scaling, IAM) or `item` (EC2), one or many. */
export function queryList<T = any>(value: any): T[] {
  const inner = value?.member ?? value?.item ?? value
  if (inner === undefined || inner === null || inner === '')
    return []
  return Array.isArray(inner) ? inner : [inner]
}

/** `FooResponse.FooResult`, or EC2's shape, which has no Result layer. */
export function queryResult(answer: any, action: string): any {
  const response = answer?.[`${action}Response`] ?? answer
  return response?.[`${action}Result`] ?? response
}

/** Flatten a structure into Query parameters: `Name.member.1` (Auto Scaling, IAM) or `Name.1` (EC2). */
export function flattenQuery(value: unknown, style: 'member' | 'ec2', prefix = '', into: Record<string, string> = {}): Record<string, string> {
  if (value === undefined || value === null)
    return into
  if (Array.isArray(value)) {
    value.forEach((item, index) => flattenQuery(item, style, `${prefix}${style === 'member' ? '.member' : ''}.${index + 1}`, into))
    return into
  }
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>))
      flattenQuery(item, style, prefix ? `${prefix}.${key}` : key, into)
    return into
  }
  into[prefix] = String(value)
  return into
}

const VERSIONS: Record<string, string> = { autoscaling: '2011-01-01', ec2: '2016-11-15', iam: '2010-05-08', sts: '2011-06-15' }

export class AwsWorkerGroupApi {
  constructor(private readonly transport: AwsTransport, readonly region: string) {}

  async query(service: 'autoscaling' | 'ec2' | 'iam' | 'sts', action: string, params: Record<string, unknown> = {}): Promise<any> {
    const answer = await this.transport.request({
      service,
      // IAM is global and signs in us-east-1.
      region: service === 'iam' ? 'us-east-1' : this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ Action: action, Version: VERSIONS[service]!, ...flattenQuery(params, service === 'ec2' ? 'ec2' : 'member') }).toString(),
    })
    return queryResult(answer, action)
  }

  async accountId(): Promise<string> {
    return String((await this.query('sts', 'GetCallerIdentity')).Account ?? '')
  }

  async image(parameter: string = UBUNTU_2404_X86_IMAGE): Promise<string> {
    const answer = await this.transport.request({
      service: 'ssm',
      region: this.region,
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AmazonSSM.GetParameter' },
      body: JSON.stringify({ Name: parameter }),
    })
    const image = String(answer?.Parameter?.Value ?? '')
    if (!/^ami-[0-9a-f]+$/.test(image))
      throw new Error(`Could not resolve an image from ${parameter} in ${this.region}`)
    return image
  }

  async describeGroup(name: string): Promise<{ desired: number, min: number, max: number, instances: WorkerInstance[], onDemandPercentage: number | null } | null> {
    const group = queryList((await this.query('autoscaling', 'DescribeAutoScalingGroups', { AutoScalingGroupNames: [name] }))?.AutoScalingGroups)[0]
    if (!group)
      return null
    const instances: WorkerInstance[] = queryList(group.Instances).map((instance: any) => ({ id: String(instance.InstanceId), lifecycle: String(instance.LifecycleState), launchedAt: null }))
    const times = await this.launchTimes(instances.map(instance => instance.id))
    const share = group.MixedInstancesPolicy?.InstancesDistribution?.OnDemandPercentageAboveBaseCapacity
    return {
      desired: Number(group.DesiredCapacity ?? 0),
      min: Number(group.MinSize ?? 0),
      max: Number(group.MaxSize ?? 0),
      instances: instances.map(instance => ({ ...instance, launchedAt: times.get(instance.id) ?? null })),
      // Null for a group with no mixed instances policy, which has no share to move.
      onDemandPercentage: share === undefined || share === null || share === '' ? null : Number(share),
    }
  }

  /** Launch times, which the group's own description does not carry. */
  async launchTimes(ids: string[]): Promise<Map<string, Date>> {
    const times = new Map<string, Date>()
    if (ids.length === 0)
      return times
    for (const reservation of queryList((await this.query('ec2', 'DescribeInstances', { InstanceId: ids }))?.reservationSet)) {
      for (const instance of queryList(reservation?.instancesSet)) {
        const at = Date.parse(String(instance.launchTime ?? ''))
        if (Number.isFinite(at))
          times.set(String(instance.instanceId), new Date(at))
      }
    }
    return times
  }

  async setDesired(name: string, desired: number): Promise<void> {
    await this.query('autoscaling', 'SetDesiredCapacity', { AutoScalingGroupName: name, DesiredCapacity: desired, HonorCooldown: false })
  }

  async terminate(instanceId: string): Promise<void> {
    await this.query('autoscaling', 'TerminateInstanceInAutoScalingGroup', { InstanceId: instanceId, ShouldDecrementDesiredCapacity: true })
  }

  /**
   * Of the capacity above the on-demand base, the share AWS launches on-demand.
   *
   * Only the distribution is sent: the launch template and its instance types
   * stay exactly as `convergeAwsWorkerGroup` wrote them. Running instances keep
   * their market; the share decides what the next launch is.
   */
  async setOnDemandShare(name: string, percent: number): Promise<void> {
    const share = Math.min(100, Math.max(0, Math.round(percent)))
    await this.query('autoscaling', 'UpdateAutoScalingGroup', { AutoScalingGroupName: name, MixedInstancesPolicy: { InstancesDistribution: { OnDemandPercentageAboveBaseCapacity: share } } })
  }

  /**
   * What the Spot market has done to a group since `since`: the launches AWS
   * refused for want of capacity, and the instances it took back.
   *
   * Both come from AWS's own record rather than from anything the workers
   * report, because an interrupted worker gets two minutes' notice at best and
   * a refused launch never had a worker at all. Terminated instances stay
   * visible to DescribeInstances for about an hour, which is longer than any
   * window this is asked about.
   */
  async spotTrouble(name: string, since: Date): Promise<SpotTrouble> {
    const refused: Date[] = []
    const activities = queryList((await this.query('autoscaling', 'DescribeScalingActivities', { AutoScalingGroupName: name, MaxRecords: 100 }))?.Activities)
    for (const activity of activities) {
      const at = Date.parse(String(activity.StartTime ?? ''))
      if (Number.isFinite(at) && at >= since.getTime() && spotLaunchRefused(activity))
        refused.push(new Date(at))
    }

    const interrupted = new Map<string, Date>()
    const filters = [
      { Name: 'tag:ts-cloud:worker-group', Value: [name] },
      { Name: 'instance-state-name', Value: ['shutting-down', 'terminated', 'stopping', 'stopped'] },
    ]
    for (const [id, at] of await this.interruptions(filters)) {
      if (at === null || at.getTime() >= since.getTime())
        interrupted.set(id, at ?? since)
    }
    return { refused, interrupted }
  }

  /**
   * The instances the group started most recently, newest first.
   *
   * From the group's scaling activities, which AWS keeps for six weeks - long
   * after the instances themselves are gone, and an instance that died two
   * minutes into its boot is exactly the one nothing else remembers. One page
   * (the latest hundred activities, a launch and a termination each for an
   * instance that came and went) is enough to tell a group whose launches are
   * all ending the same way from one that is working. A launch AWS could not
   * make names no instance and is not in the answer.
   */
  async launches(name: string): Promise<WorkerLaunch[]> {
    const launches: WorkerLaunch[] = []
    const activities = queryList((await this.query('autoscaling', 'DescribeScalingActivities', { AutoScalingGroupName: name, MaxRecords: 100 }))?.Activities)
    for (const activity of activities) {
      const id = launchedInstance(activity)
      const at = Date.parse(String(activity.StartTime ?? ''))
      if (id && Number.isFinite(at) && !launches.some(launch => launch.id === id))
        launches.push({ id, at: new Date(at) })
    }
    return launches.sort((a, b) => b.at.getTime() - a.at.getTime())
  }

  /**
   * Which of these instances the Spot market took back. Ids that are not EC2
   * instances, or that AWS no longer lists, are simply not in the answer - a
   * worker named after something else was never a spot instance.
   */
  async interrupted(ids: string[]): Promise<Set<string>> {
    const instances = ids.filter(id => /^i-[0-9a-f]{8,}$/.test(id))
    if (instances.length === 0)
      return new Set()
    // A filter rather than InstanceId, which fails the whole call on one id AWS has forgotten.
    return new Set((await this.interruptions([{ Name: 'instance-id', Value: instances }])).keys())
  }

  private async interruptions(filters: Array<{ Name: string, Value: string[] }>): Promise<Map<string, Date | null>> {
    const found = new Map<string, Date | null>()
    for (const reservation of queryList((await this.query('ec2', 'DescribeInstances', { Filter: filters }))?.reservationSet)) {
      for (const instance of queryList(reservation?.instancesSet)) {
        if (spotReclaimed(instance))
          found.set(String(instance.instanceId), transitionTime(String(instance.reason ?? '')))
      }
    }
    return found
  }
}

/** What the Spot market did to a group: launches refused, instances reclaimed (id → when). */
export interface SpotTrouble {
  refused: Date[]
  interrupted: Map<string, Date>
}

/** A failed launch AWS blamed on Spot capacity, not on the request being wrong. */
export function spotLaunchRefused(activity: { StatusCode?: unknown, StatusMessage?: unknown, Description?: unknown }): boolean {
  if (String(activity.StatusCode ?? '') !== 'Failed')
    return false
  const text = `${activity.StatusMessage ?? ''} ${activity.Description ?? ''}`
  return /spot/i.test(text) && /InsufficientInstanceCapacity|UnfulfillableCapacity|capacity-not-available|MaxSpotInstanceCountExceeded|SpotMaxPriceTooLow/i.test(text)
}

/** An instance EC2 stopped or terminated because Spot wanted it back. */
export function spotReclaimed(instance: any): boolean {
  const code = String(instance?.stateReason?.code ?? '')
  return code === 'Server.SpotInstanceTermination' || code === 'Server.SpotInstanceShutdown'
}

/** EC2's `reason` carries the time as "Service initiated (2026-11-10 19:49:07 GMT)". */
export function transitionTime(reason: string): Date | null {
  const match = reason.match(/\((\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) GMT\)/)
  if (!match)
    return null
  const at = Date.parse(`${match[1]}T${match[2]}Z`)
  return Number.isFinite(at) ? new Date(at) : null
}

/** The instance a scaling activity started, or null for any other activity. */
export function launchedInstance(activity: { Description?: unknown }): string | null {
  return String(activity.Description ?? '').match(/Launching a new EC2 instance[^:]*:\s*(i-[0-9a-f]{8,})/)?.[1] ?? null
}

export const DEFAULT_SPOT_FALLBACK_SECONDS = 1800
export const DEFAULT_LAUNCH_BACKOFF_SECONDS = 1800
/** This many launches in a row ending without a worker is a pattern, not bad luck. */
export const LAUNCH_BACKOFF_AFTER = 3
/** The first wait, doubled with every further launch that ends the same way. */
export const LAUNCH_BACKOFF_BASE_SECONDS = 120

/** What a group's recent launches say about whether launching again is worth it. */
export interface LaunchBackoff {
  /** Whether the group is holding its launches back. */
  backingOff: boolean
  /** How many launches in a row, newest first, ended without becoming a worker. */
  died: number
  /** When the oldest launch of that run started. */
  since: Date | null
  /** The newest instance of that run: the one whose console output is still there to read. */
  example: string | null
  /** A probe that has not yet registered or run out of time, if one is up. */
  probing: string | null
  /** When the next probe may launch. Null when not backing off. */
  nextProbeAt: Date | null
  /** How many instances may be asked for now: null for no limit, else 0 or 1. */
  allow: number | null
  reason: string | null
}

/**
 * Whether a group should hold its launches back, and until when.
 *
 * A worker group whose instances cannot boot - a package that will not run on
 * the image, a registration token that was rotated, a control plane the
 * instances cannot reach - does not look broken from AWS: every launch
 * succeeds. The instance dies minutes later, lowers the desired capacity on
 * its way out, the queue is still waiting, and the scaler asks again. On
 * 2026-11-13 a group did that once a minute for twenty-one hours.
 *
 * So the launches are judged by what became of them. A launch ended badly when
 * its instance is gone, or older than the registration grace, and never became
 * a worker. `LAUNCH_BACKOFF_AFTER` of those in a row, with none registering in
 * between, and the group backs off: one probe instance at a time, with a gap
 * after each launch that starts at `LAUNCH_BACKOFF_BASE_SECONDS` and doubles
 * with every further death up to `launchBackoffSeconds`. The first launch that
 * registers ends it, at once and completely - the run is counted from the
 * newest launch back to the last one that worked.
 *
 * An instance Spot reclaimed before it registered is Spot's failure, not the
 * boot's (`planMarket` answers that), and one still inside its grace period
 * has not been decided; neither counts for or against.
 *
 * Derived from the launch record every time rather than kept in a counter, so
 * a scheduler that restarts picks up exactly where it was.
 */
export function planLaunchBackoff(input: {
  config: Pick<AwsWorkerGroupConfig, 'registrationGraceSeconds' | 'launchBackoffSeconds'>
  launches: WorkerLaunch[]
  /** The group's instances as it reports them now. */
  instances: WorkerInstance[]
  /** Every launch that ever became a worker, whether or not it still is one. */
  registered: Iterable<string>
  /** Launches the Spot market took back. */
  reclaimed?: Iterable<string>
  now?: Date
}): LaunchBackoff {
  const none: LaunchBackoff = { backingOff: false, died: 0, since: null, example: null, probing: null, nextProbeAt: null, allow: null, reason: null }
  const cap = input.config.launchBackoffSeconds ?? DEFAULT_LAUNCH_BACKOFF_SECONDS
  if (cap <= 0)
    return none

  const now = input.now ?? new Date()
  const registered = new Set(input.registered)
  const reclaimed = new Set(input.reclaimed ?? [])
  const live = new Set(input.instances.filter(instance => LIVE.has(instance.lifecycle)).map(instance => instance.id))
  const launches = [...input.launches].filter(launch => !reclaimed.has(launch.id)).sort((a, b) => b.at.getTime() - a.at.getTime())

  let died = 0
  let since: Date | null = null
  let example: string | null = null
  let probing: string | null = null
  for (const launch of launches) {
    if (registered.has(launch.id))
      break
    const age = (now.getTime() - launch.at.getTime()) / 1000
    if (live.has(launch.id) && age <= input.config.registrationGraceSeconds) {
      probing ??= launch.id
      continue
    }
    died++
    since = launch.at
    example ??= launch.id
  }
  if (died < LAUNCH_BACKOFF_AFTER)
    return { ...none, died, since, example, probing }

  const gap = Math.min(cap, LAUNCH_BACKOFF_BASE_SECONDS * 2 ** Math.min(30, died - LAUNCH_BACKOFF_AFTER))
  const nextProbeAt = new Date(launches[0]!.at.getTime() + gap * 1000)
  const allow = probing === null && now.getTime() >= nextProbeAt.getTime() ? 1 : 0
  const what = `${died} launch(es) in a row ended without a worker since ${stamp(since!)}`
  const reason = probing !== null
    ? `${what}: waiting to see whether probe ${probing} registers`
    : allow === 1
      ? `${what}: probing with one instance`
      : `${what}: backing off, next probe at ${stamp(nextProbeAt)}`
  return { backingOff: true, died, since, example, probing, nextProbeAt, allow, reason }
}

/** `2026-11-13T21:04:00Z`: to the second, in UTC, the way a log line is read. */
function stamp(at: Date): string {
  return `${at.toISOString().slice(0, 19)}Z`
}

/**
 * Which market a spot group should launch into next.
 *
 * A spot group is cheaper until Spot runs dry, and then it is worse than
 * useless: launches fail with InsufficientInstanceCapacity, and the instances
 * that do start are taken back minutes into their work, so a queue can wait
 * behind a group that keeps asking for machines it never keeps. Once Spot has
 * let the group down - a refused launch or a reclaimed instance - its next
 * launches are on-demand, and it goes back to its declared share when Spot has
 * been quiet for `spotFallbackSeconds`. Quiet is easy to read: an on-demand
 * group makes no spot launches, so the window starts at the last trouble.
 *
 * `percent` is null when nothing should change.
 */
export function planMarket(input: {
  config: Pick<AwsWorkerGroupConfig, 'market' | 'spotFallbackSeconds'>
  current: number | null
  trouble: SpotTrouble
  now?: Date
}): { percent: number | null, reason: string | null } {
  const { config, current } = input
  const hold = config.spotFallbackSeconds ?? DEFAULT_SPOT_FALLBACK_SECONDS
  if (!config.market.spot || current === null || hold <= 0)
    return { percent: null, reason: null }

  const now = input.now ?? new Date()
  const times = [...input.trouble.refused, ...input.trouble.interrupted.values()].map(at => at.getTime())
  const last = times.length > 0 ? Math.max(...times) : null
  const troubled = last !== null && now.getTime() - last < hold * 1000
  const declared = Math.min(100, Math.max(0, config.market.onDemandPercentageAboveBase))
  const wanted = troubled ? 100 : declared
  if (wanted === current)
    return { percent: null, reason: null }

  if (troubled) {
    const refused = input.trouble.refused.length
    const taken = input.trouble.interrupted.size
    const what = [refused ? `${refused} spot launch(es) refused` : '', taken ? `${taken} instance(s) reclaimed` : ''].filter(Boolean).join(', ')
    return { percent: 100, reason: `${what}: launching on-demand for ${Math.round(hold / 60)} min after the last` }
  }
  return { percent: declared, reason: `spot quiet for ${Math.round(hold / 60)} min: back to ${declared}% on-demand` }
}

/**
 * The API for a region, signed with whatever credentials this process has
 * (environment, AWS_PROFILE or `profile`, or an instance role). Null when there
 * are none, so a scheduled job on a machine that has not configured AWS stays
 * quiet rather than failing every minute.
 */
/**
 * Whether this machine is an EC2 instance, read from the firmware rather than
 * the metadata service so it costs nothing and never hangs. Nitro instances
 * carry their instance id as the board asset tag; Xen ones a hypervisor uuid
 * that starts with "ec2".
 */
export function onEc2(read: (path: string) => string | null = readQuietly): boolean {
  const tag = read('/sys/devices/virtual/dmi/id/board_asset_tag')?.trim() ?? ''
  if (/^i-[0-9a-f]{8,}$/.test(tag))
    return true
  const uuid = read('/sys/hypervisor/uuid')?.trim().toLowerCase() ?? ''
  return uuid.startsWith('ec2')
}

function readQuietly(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  }
  catch {
    return null
  }
}

/**
 * An API for the group's region, or null when there is nothing to sign with.
 * The credential chain ends at the instance metadata service, which only an
 * EC2 instance has; anywhere else that would fail on every call, so a host
 * with no keys gets null and the caller can skip quietly.
 */
export function awsWorkerGroupApi(region: string, options: { profile?: string, onEc2?: () => boolean } = {}): AwsWorkerGroupApi | null {
  if (!options.profile) {
    const { source } = detectCredentialSource()
    if (source === 'none' || (source === 'ec2' && !(options.onEc2 ?? onEc2)()))
      return null
  }
  const client = new AWSClient(undefined, { profile: options.profile, maxRetries: 3 })
  return new AwsWorkerGroupApi({ request: request => client.request(request) }, region)
}

function sh(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

/**
 * User data for a worker instance: converge `box`, refuse `user` the metadata
 * service, run `command` as `user`, and when it exits terminate the instance
 * and lower the group's desired capacity.
 *
 * The metadata service hands anybody who asks the user data (and so any secret
 * passed to the worker through it) and the instance role's credentials. The
 * worker is told what it needs on its command line (`$INSTANCE_ID` and
 * `$REGION` are set), so it has no reason to ask; a task it runs has none
 * either. If the self-termination call fails the instance powers off instead.
 *
 * Everything it prints goes to `/var/log/ts-cloud-worker.log` and to the
 * serial console, each line prefixed `ts-cloud-worker:`. An instance that
 * fails and terminates itself takes the file with it; the console output is
 * what is left to read.
 */
export function buildWorkerUserData(options: { box: BoxConfig, user: string, command: string, env?: Record<string, string> }): string {
  if (!/^[a-z_][a-z0-9_-]*$/.test(options.user))
    throw new Error(`Not a user name: "${options.user}"`)
  const converge = Buffer.from(buildBoxConvergeScript(options.box)).toString('base64')
  const env = Object.entries(options.env ?? {}).map(([key, value]) => {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key))
      throw new Error(`Not an environment variable name: "${key}"`)
    return `${key}=${sh(value)}`
  }).join(' ')

  const script = [
    '#!/bin/bash',
    '# Written by ts-cloud buildWorkerUserData. Do not edit on the instance.',
    'set -uo pipefail',
    'umask 077',
    // The log file dies with the instance, which terminates itself; the serial
    // console outlives it, so `GetConsoleOutput` can still say why it quit.
    'exec > >(tee -a /var/log/ts-cloud-worker.log | sed -u "s/^/ts-cloud-worker: /" >/dev/console) 2>&1',
    'IMDS=$(curl -fsS -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 21600")',
    'meta() { curl -fsS -H "X-aws-ec2-metadata-token: $IMDS" "http://169.254.169.254/latest/meta-data/$1"; }',
    'INSTANCE_ID=$(meta instance-id)',
    'REGION=$(meta placement/region)',
    'finish() {',
    '  echo "worker exited; terminating $INSTANCE_ID"',
    '  aws autoscaling terminate-instance-in-auto-scaling-group --region "$REGION" --instance-id "$INSTANCE_ID" --should-decrement-desired-capacity || shutdown -h now',
    '}',
    'trap finish EXIT',
    'command -v aws >/dev/null || snap install aws-cli --classic',
    `echo ${sh(converge)} | base64 -d > /root/ts-cloud-converge.sh`,
    'bash /root/ts-cloud-converge.sh',
    `iptables -I OUTPUT -m owner --uid-owner ${options.user} -d 169.254.169.254/32 -j REJECT || exit 1`,
    `ip6tables -I OUTPUT -m owner --uid-owner ${options.user} -d fd00:ec2::254/128 -j REJECT 2>/dev/null || true`,
    `cd ~${options.user} && sudo -u ${options.user} -H env ${env} ${options.command}`,
    '',
  ].join('\n')

  if (script.length > EC2_USER_DATA_LIMIT)
    throw new Error(`User data is ${script.length} bytes; EC2 allows ${EC2_USER_DATA_LIMIT}`)
  return script
}

export interface WorkerGroupPlan {
  desired: number
  /** Instances to terminate, lowering desired capacity with each. */
  reap: string[]
  reasons: string[]
}

const LIVE = new Set(['Pending', 'Pending:Wait', 'Pending:Proceed', 'InService'])

/**
 * One scaling decision: how many instances the group should want, and which
 * never-registered instances to reap. Only ever raises the desired capacity.
 *
 * Instances already asked for but not yet workers are subtracted from the
 * waiting work before asking for more - otherwise every tick during a boot
 * asks again for the same tasks - and idle workers count as capacity.
 *
 * A group that is backing off (`planLaunchBackoff`) asks for no more than its
 * backoff allows: nothing between probes, one instance when a probe is due.
 */
export function planWorkerGroup(input: {
  config: Pick<AwsWorkerGroupConfig, 'min' | 'max' | 'registrationGraceSeconds'>
  currentDesired: number
  instances: WorkerInstance[]
  workers: Worker[]
  waiting: number
  backoff?: Pick<LaunchBackoff, 'backingOff' | 'allow' | 'reason'>
  now?: Date
}): WorkerGroupPlan {
  const now = input.now ?? new Date()
  const reasons: string[] = []
  const live = input.instances.filter(instance => LIVE.has(instance.lifecycle))
  const registered = new Set(input.workers.map(worker => worker.name))

  const reap = live
    .filter(instance => !registered.has(instance.id))
    .filter(instance => instance.launchedAt !== null && (now.getTime() - instance.launchedAt.getTime()) / 1000 > input.config.registrationGraceSeconds)
    .map(instance => instance.id)
  for (const id of reap)
    reasons.push(`${id} never registered within ${input.config.registrationGraceSeconds}s; reaping it`)

  const base = input.currentDesired - reap.length
  const workersUp = live.filter(instance => registered.has(instance.id)).length
  const arriving = Math.max(0, base - workersUp)
  const idle = input.workers.filter(worker => worker.idle).length
  const wanted = Math.max(0, input.waiting - arriving - idle)
  const held = input.backoff?.backingOff === true
  const uncovered = held ? Math.min(wanted, Math.max(0, input.backoff?.allow ?? 0)) : wanted
  const desired = Math.min(input.config.max, Math.max(input.config.min, base, base + uncovered))

  // Said whenever work is waiting behind it, not only when a probe goes out:
  // a held group that printed nothing is how one waited a day unnoticed.
  if (held && wanted > 0 && input.backoff?.reason)
    reasons.push(input.backoff.reason)
  if (uncovered > 0)
    reasons.push(`${input.waiting} waiting, ${arriving} arriving, ${idle} idle: asking for ${desired - base} more`)
  if (base + uncovered > input.config.max)
    reasons.push(`capped at max ${input.config.max}`)

  return { desired, reap, reasons }
}

/**
 * Apply one plan: reap, then raise the desired capacity if the plan asks for more.
 */
export async function applyWorkerGroupPlan(api: AwsWorkerGroupApi, name: string, currentDesired: number, plan: WorkerGroupPlan): Promise<void> {
  for (const id of plan.reap)
    await api.terminate(id)
  if (plan.desired > currentDesired - plan.reap.length)
    await api.setDesired(name, plan.desired)
}

function missing(error: unknown, ...codes: string[]): boolean {
  const text = `${(error as any)?.code ?? ''} ${(error as any)?.name ?? ''} ${(error as any)?.message ?? ''}`
  return codes.some(code => text.includes(code))
}

/** Tags for a resource the group owns, in EC2's `TagSpecification` shape. */
function ownedTags(config: AwsWorkerGroupConfig, resourceType: string, name: string): Record<string, unknown> {
  return { TagSpecification: [{ ResourceType: resourceType, Tag: [{ Key: 'Name', Value: name }, { Key: 'ts-cloud:worker-group', Value: config.name }] }] }
}

/** The `index`th /20 of a /16, for one subnet per availability zone. */
export function subnetCidr(networkCidr: string, index: number): string {
  const [base] = networkCidr.split('/')
  const [a, b] = String(base).split('.')
  if (index < 0 || index > 15)
    throw new Error(`A /16 holds sixteen /20 subnets, not ${index + 1}`)
  return `${a}.${b}.${index * 16}.0/20`
}

/**
 * Where the group's instances run: the default VPC, subnets given, or a
 * network the group owns, created on first use and found by tag after.
 * Returns an empty VPC id only on a dry run that would create one.
 */
async function resolveNetwork(api: AwsWorkerGroupApi, config: AwsWorkerGroupConfig, dry: boolean, report: string[]): Promise<{ vpcId: string, subnets: string[] }> {
  const network = config.network ?? 'default'

  if (typeof network === 'object') {
    const found = queryList((await api.query('ec2', 'DescribeSubnets', { SubnetId: network.subnetIds }))?.subnetSet)
    if (found.length !== network.subnetIds.length)
      throw new Error(`Not every subnet exists: ${network.subnetIds.join(', ')}`)
    const vpcs = [...new Set(found.map((subnet: any) => String(subnet.vpcId)))]
    if (vpcs.length !== 1)
      throw new Error(`The subnets span ${vpcs.length} VPCs; a group's subnets share one`)
    report.push(`vpc ${vpcs[0]}, ${found.length} given subnets`)
    return { vpcId: vpcs[0]!, subnets: network.subnetIds }
  }

  if (network === 'default') {
    const vpc = queryList((await api.query('ec2', 'DescribeVpcs', { Filter: [{ Name: 'isDefault', Value: ['true'] }] }))?.vpcSet)[0]
    if (!vpc?.vpcId)
      throw new Error(`No default VPC in ${api.region}; set network: 'dedicated' for a network the group owns`)
    const subnets = queryList((await api.query('ec2', 'DescribeSubnets', { Filter: [{ Name: 'vpc-id', Value: [vpc.vpcId] }, { Name: 'default-for-az', Value: ['true'] }] }))?.subnetSet).map((subnet: any) => String(subnet.subnetId))
    if (subnets.length === 0)
      throw new Error(`The default VPC ${vpc.vpcId} has no default subnets`)
    report.push(`vpc ${vpc.vpcId}, ${subnets.length} subnets`)
    return { vpcId: String(vpc.vpcId), subnets }
  }

  // Dedicated: a VPC, an internet gateway, a public route table, and one
  // public subnet per zone - each found by the group's tag before it is made.
  const cidr = config.networkCidr ?? '10.88.0.0/16'
  const owned = [{ Name: 'tag:ts-cloud:worker-group', Value: [config.name] }]
  const zones = queryList((await api.query('ec2', 'DescribeAvailabilityZones', { Filter: [{ Name: 'state', Value: ['available'] }, { Name: 'zone-type', Value: ['availability-zone'] }] }))?.availabilityZoneInfo)
    .map((zone: any) => String(zone.zoneName))
    .sort()
    .slice(0, 16)

  let vpcId = String(queryList((await api.query('ec2', 'DescribeVpcs', { Filter: owned }))?.vpcSet)[0]?.vpcId ?? '')
  if (!vpcId) {
    report.push(`${dry ? 'would create' : 'created'} network ${config.name} (${cidr}, ${zones.length} public subnets)`)
    if (dry)
      return { vpcId: '', subnets: zones.map(zone => `(new subnet in ${zone})`) }
    vpcId = String((await api.query('ec2', 'CreateVpc', { CidrBlock: cidr, ...ownedTags(config, 'vpc', `${config.name}-vpc`) }))?.vpc?.vpcId ?? '')
    await api.query('ec2', 'ModifyVpcAttribute', { VpcId: vpcId, 'EnableDnsHostnames.Value': true })
  }
  else {
    report.push(`network ${vpcId}`)
  }

  let gateway = String(queryList((await api.query('ec2', 'DescribeInternetGateways', { Filter: [{ Name: 'attachment.vpc-id', Value: [vpcId] }] }))?.internetGatewaySet)[0]?.internetGatewayId ?? '')
  if (!gateway && !dry) {
    gateway = String((await api.query('ec2', 'CreateInternetGateway', ownedTags(config, 'internet-gateway', `${config.name}-igw`)))?.internetGateway?.internetGatewayId ?? '')
    await api.query('ec2', 'AttachInternetGateway', { InternetGatewayId: gateway, VpcId: vpcId })
    report.push(`attached internet gateway ${gateway}`)
  }

  let routeTable = String(queryList((await api.query('ec2', 'DescribeRouteTables', { Filter: [{ Name: 'vpc-id', Value: [vpcId] }, ...owned] }))?.routeTableSet)[0]?.routeTableId ?? '')
  if (!routeTable && !dry) {
    routeTable = String((await api.query('ec2', 'CreateRouteTable', { VpcId: vpcId, ...ownedTags(config, 'route-table', `${config.name}-public`) }))?.routeTable?.routeTableId ?? '')
    await api.query('ec2', 'CreateRoute', { RouteTableId: routeTable, DestinationCidrBlock: '0.0.0.0/0', GatewayId: gateway })
    report.push(`public route table ${routeTable}`)
  }

  const existing = queryList((await api.query('ec2', 'DescribeSubnets', { Filter: [{ Name: 'vpc-id', Value: [vpcId] }] }))?.subnetSet)
  const subnets: string[] = []
  for (const [index, zone] of zones.entries()) {
    const found = existing.find((subnet: any) => String(subnet.availabilityZone) === zone)
    if (found) {
      subnets.push(String(found.subnetId))
      continue
    }
    report.push(`${dry ? 'would create' : 'created'} subnet ${subnetCidr(cidr, index)} in ${zone}`)
    if (dry)
      continue
    const subnet = String((await api.query('ec2', 'CreateSubnet', { VpcId: vpcId, AvailabilityZone: zone, CidrBlock: subnetCidr(cidr, index), ...ownedTags(config, 'subnet', `${config.name}-${zone}`) }))?.subnet?.subnetId ?? '')
    await api.query('ec2', 'ModifySubnetAttribute', { SubnetId: subnet, 'MapPublicIpOnLaunch.Value': true })
    await api.query('ec2', 'AssociateRouteTable', { RouteTableId: routeTable, SubnetId: subnet })
    subnets.push(subnet)
  }
  report.push(`${subnets.length} public subnets`)
  return { vpcId, subnets }
}

/**
 * Bring a worker group's AWS resources to its declaration. Idempotent: found
 * by name, created when missing; a rerun writes a new launch template version
 * and the group's sizes, and never lowers a running group's desired capacity.
 *
 * Owns, all named after the group: a security group with no inbound rules; an
 * instance role whose one permission is terminating this group's instances; a
 * launch template (IMDSv2 only, gp3 root disk, the given user data); and the
 * group, spread across every default subnet of the default VPC with new
 * instances protected from scale-in.
 */
export async function convergeAwsWorkerGroup(api: AwsWorkerGroupApi, config: AwsWorkerGroupConfig, options: { userData: string, dryRun?: boolean, sleep?: (ms: number) => Promise<void> }): Promise<string[]> {
  const report: string[] = []
  const dry = Boolean(options.dryRun)
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  if (options.userData.length > EC2_USER_DATA_LIMIT)
    throw new Error(`User data is ${options.userData.length} bytes; EC2 allows ${EC2_USER_DATA_LIMIT}`)
  // Before any resource exists: a group mixing architectures cannot launch.
  const imageParameter = workerGroupImageParameter(config)

  const account = await api.accountId()
  report.push(`account ${account}, region ${api.region}`)

  const { vpcId, subnets } = await resolveNetwork(api, config, dry, report)

  let securityGroup = vpcId
    ? String(queryList((await api.query('ec2', 'DescribeSecurityGroups', { Filter: [{ Name: 'group-name', Value: [config.name] }, { Name: 'vpc-id', Value: [vpcId] }] }))?.securityGroupInfo)[0]?.groupId ?? '')
    : ''
  if (securityGroup) {
    report.push(`security group ${securityGroup}`)
  }
  else {
    report.push(`${dry ? 'would create' : 'created'} security group ${config.name}`)
    if (!dry)
      securityGroup = String((await api.query('ec2', 'CreateSecurityGroup', { GroupName: config.name, GroupDescription: 'ts-cloud worker group: outbound only', VpcId: vpcId }))?.groupId ?? '')
  }

  const role = `${config.name}-instance`
  const groupArn = `arn:aws:autoscaling:${api.region}:${account}:autoScalingGroup:*:autoScalingGroupName/${config.name}`
  try {
    await api.query('iam', 'GetRole', { RoleName: role })
    report.push(`role ${role}`)
  }
  catch (error) {
    if (!missing(error, 'NoSuchEntity'))
      throw error
    report.push(`${dry ? 'would create' : 'created'} role ${role}`)
    if (!dry) {
      await api.query('iam', 'CreateRole', {
        RoleName: role,
        Description: `Instances of the ${config.name} worker group`,
        AssumeRolePolicyDocument: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' }] }),
      })
    }
  }
  if (!dry) {
    await api.query('iam', 'PutRolePolicy', {
      RoleName: role,
      PolicyName: 'terminate-self',
      PolicyDocument: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'autoscaling:TerminateInstanceInAutoScalingGroup', Resource: groupArn }] }),
    })
  }
  let createdProfile = false
  try {
    const profile = await api.query('iam', 'GetInstanceProfile', { InstanceProfileName: role })
    if (queryList(profile?.InstanceProfile?.Roles).length === 0 && !dry)
      await api.query('iam', 'AddRoleToInstanceProfile', { InstanceProfileName: role, RoleName: role })
  }
  catch (error) {
    if (!missing(error, 'NoSuchEntity'))
      throw error
    report.push(`${dry ? 'would create' : 'created'} instance profile ${role}`)
    if (!dry) {
      await api.query('iam', 'CreateInstanceProfile', { InstanceProfileName: role })
      await api.query('iam', 'AddRoleToInstanceProfile', { InstanceProfileName: role, RoleName: role })
      createdProfile = true
    }
  }
  // IAM is eventually consistent: a launch template naming a profile seconds
  // old is accepted, and the first instance it launches is refused.
  if (createdProfile)
    await sleep(15_000)

  const image = await api.image(imageParameter)
  const tags = { Name: config.name, 'ts-cloud:worker-group': config.name, ...config.tags }
  const data: Record<string, unknown> = {
    'LaunchTemplateData.ImageId': image,
    'LaunchTemplateData.UserData': Buffer.from(options.userData).toString('base64'),
    'LaunchTemplateData.IamInstanceProfile.Name': role,
    'LaunchTemplateData.SecurityGroupId.1': securityGroup,
    'LaunchTemplateData.BlockDeviceMapping.1.DeviceName': '/dev/sda1',
    'LaunchTemplateData.BlockDeviceMapping.1.Ebs.VolumeSize': config.diskGb,
    'LaunchTemplateData.BlockDeviceMapping.1.Ebs.VolumeType': 'gp3',
    'LaunchTemplateData.BlockDeviceMapping.1.Ebs.DeleteOnTermination': true,
    'LaunchTemplateData.MetadataOptions.HttpTokens': 'required',
    'LaunchTemplateData.MetadataOptions.HttpPutResponseHopLimit': 1,
    'LaunchTemplateData.TagSpecification.1.ResourceType': 'instance',
  }
  Object.entries(tags).forEach(([key, value], index) => {
    data[`LaunchTemplateData.TagSpecification.1.Tag.${index + 1}.Key`] = key
    data[`LaunchTemplateData.TagSpecification.1.Tag.${index + 1}.Value`] = value
  })

  let template: any = null
  try {
    template = queryList((await api.query('ec2', 'DescribeLaunchTemplates', { LaunchTemplateName: [config.name] }))?.launchTemplates)[0] ?? null
  }
  catch (error) {
    if (!missing(error, 'NotFound', 'InvalidLaunchTemplateName'))
      throw error
  }
  if (template) {
    report.push(`launch template ${config.name}: new version on ${image}`)
    if (!dry)
      await api.query('ec2', 'CreateLaunchTemplateVersion', { LaunchTemplateName: config.name, VersionDescription: 'ts-cloud worker group', ...data })
  }
  else {
    report.push(`${dry ? 'would create' : 'created'} launch template ${config.name} on ${image}`)
    if (!dry)
      await api.query('ec2', 'CreateLaunchTemplate', { LaunchTemplateName: config.name, VersionDescription: 'ts-cloud worker group', ...data })
  }

  const sizes = {
    AutoScalingGroupName: config.name,
    MinSize: config.min,
    MaxSize: config.max,
    VPCZoneIdentifier: subnets.join(','),
    NewInstancesProtectedFromScaleIn: true,
    MixedInstancesPolicy: {
      LaunchTemplate: {
        LaunchTemplateSpecification: { LaunchTemplateName: config.name, Version: '$Latest' },
        Overrides: config.instanceTypes.map(type => ({ InstanceType: type })),
      },
      InstancesDistribution: {
        OnDemandAllocationStrategy: 'prioritized',
        OnDemandBaseCapacity: config.market.onDemandBaseCapacity,
        OnDemandPercentageAboveBaseCapacity: config.market.spot ? config.market.onDemandPercentageAboveBase : 100,
        SpotAllocationStrategy: 'price-capacity-optimized',
      },
    },
  }
  const existing = await api.describeGroup(config.name)
  if (existing) {
    report.push(`group ${config.name}: min ${config.min}, max ${config.max}, desired stays ${existing.desired}`)
    if (!dry)
      await api.query('autoscaling', 'UpdateAutoScalingGroup', sizes)
  }
  else {
    report.push(`${dry ? 'would create' : 'created'} group ${config.name}: ${config.instanceTypes.join(', ')}, ${config.market.spot ? 'spot' : 'on-demand'}, min ${config.min}, max ${config.max}`)
    if (!dry)
      await api.query('autoscaling', 'CreateAutoScalingGroup', { ...sizes, DesiredCapacity: 0, Tags: [{ Key: 'ts-cloud:worker-group', Value: config.name, PropagateAtLaunch: true }] })
  }

  return report
}
