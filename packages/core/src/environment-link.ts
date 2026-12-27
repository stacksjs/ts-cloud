import type { CloudConfig, EnvironmentLinkConfig } from './types'

/** The tunnel port when a link names none: WireGuard's own default. */
export const DEFAULT_LINK_PORT = 51820

/** The WireGuard interface every link uses on a box (at most 15 characters). */
export const LINK_INTERFACE = 'tscloud-link'

const LINK_SERVICES = new Set(['postgres', 'redis'])

/** A link between two environments, validated and given its tunnel addresses. */
export interface ResolvedEnvironmentLink {
  /** The environment that reaches the other one. */
  from: string
  /** The environment whose box is reached. */
  to: string
  services: Array<'postgres' | 'redis'>
  port: number
  /** The reached box's tunnel address. */
  toAddress: string
  /** The reaching box's tunnel address. */
  fromAddress: string
}

/** The tunnel's network. The box reached is always its first address. */
export const LINK_NETWORK_PREFIX = 16
const LINK_HUB_ADDRESS = '10.213.0.1'

/**
 * The tunnel addresses of a link: `10.213.0.1` on the box reached, and
 * `10.213.<n>.2` on the box reaching it, `n` fixed by the reaching
 * environment's name. A box is either reached or reaching (a link never leads
 * onward), so several environments can link to one box with nothing to
 * coordinate: it keeps one address and tells them apart by theirs.
 */
export function linkAddresses(from: string): { toAddress: string, fromAddress: string } {
  let hash = 0
  for (const char of from)
    hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
  const n = (hash % 250) + 1
  return { toAddress: LINK_HUB_ADDRESS, fromAddress: `10.213.${n}.2` }
}

function resolve(config: Pick<CloudConfig, 'environments'>, from: string, link: EnvironmentLinkConfig): ResolvedEnvironmentLink {
  const where = `environments.${from}.link`
  const environments = config.environments ?? {}
  if (!link.to || !(link.to in environments))
    throw new Error(`${where}.to names '${link.to}', which is not an environment of this config (environments: ${Object.keys(environments).join(', ')})`)
  if (link.to === from)
    throw new Error(`${where}.to names the environment itself`)
  const reachedBy = Object.entries(environments).find(([, env]) => env?.link?.to === from)
  if (reachedBy)
    throw new Error(`${where}: '${from}' is reached by '${reachedBy[0]}' and cannot link onward itself`)
  if (environments[link.to]?.link)
    throw new Error(`${where}.to names '${link.to}', which links onward to '${environments[link.to]!.link!.to}'; a link reaches a box that serves its own data`)
  const services = [...new Set(link.services ?? [])]
  if (services.length === 0)
    throw new Error(`${where}.services names nothing to reach: give 'postgres', 'redis' or both`)
  for (const service of services) {
    if (!LINK_SERVICES.has(service))
      throw new Error(`${where}.services: '${service}' cannot be linked; only 'postgres' and 'redis' can`)
  }
  const port = link.port ?? DEFAULT_LINK_PORT
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`${where}.port: ${port} is not a port`)
  // Two environments given one address would each receive the other's traffic; refuse instead.
  const { toAddress, fromAddress } = linkAddresses(from)
  for (const [other, environment] of Object.entries(environments)) {
    if (other !== from && environment?.link && linkAddresses(other).fromAddress === fromAddress)
      throw new Error(`${where}: '${from}' and '${other}' would share tunnel addresses; rename one of them`)
  }
  return { from, to: link.to, services: services as ResolvedEnvironmentLink['services'], port, toAddress, fromAddress }
}

/** The region an environment's box runs in: its own, else the project's. */
export function environmentRegion(config: Pick<CloudConfig, 'environments' | 'project'>, environment: string): string | undefined {
  return config.environments?.[environment]?.region ?? config.project?.region
}

/** The link `environment` declares, validated, or null when it declares none. */
export function resolveEnvironmentLink(config: Pick<CloudConfig, 'environments'>, environment?: string): ResolvedEnvironmentLink | null {
  const link = environment ? config.environments?.[environment]?.link : undefined
  return link && environment ? resolve(config, environment, link) : null
}

/** Every link that reaches `environment`'s box, validated. */
export function environmentsLinkingTo(config: Pick<CloudConfig, 'environments'>, environment?: string): ResolvedEnvironmentLink[] {
  if (!environment)
    return []
  return Object.entries(config.environments ?? {})
    .filter(([, env]) => env?.link?.to === environment)
    .map(([from, env]) => resolve(config, from, env!.link!))
}

/**
 * The UDP ports `environment`'s box opens for the links that reach it. Open
 * to every source: WireGuard answers nothing that is not from a key it was
 * given, so the port reveals nothing, and the reaching box's address is not
 * known when the reached box's firewall is planned.
 */
export function linkListenPorts(config: Pick<CloudConfig, 'environments'>, environment?: string): number[] {
  return [...new Set(environmentsLinkingTo(config, environment).map(link => link.port))]
}

/** What the reaching box's apps are told: the reached box's services, at its tunnel address. */
export function linkServicesEnv(link: ResolvedEnvironmentLink): Record<string, string> {
  const env: Record<string, string> = {}
  if (link.services.includes('postgres'))
    env.DB_HOST = link.toAddress
  if (link.services.includes('redis'))
    env.REDIS_HOST = link.toAddress
  return env
}
