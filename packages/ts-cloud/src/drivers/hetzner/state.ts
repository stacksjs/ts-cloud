/**
 * Hetzner driver state.
 *
 * The file handling itself lives in `../shared/driver-state` (one reader and
 * writer for every SSH-style driver); this module keeps the Hetzner-typed
 * view of it so the driver, the dashboard and the CLI read `serverId` and
 * friends without a cast at every call site.
 */
import type { ReplaceDeployState } from '../shared/replace-deploy'
import type { DriverState } from '../shared/driver-state'
import { driverStatePath as sharedDriverStatePath, readDriverState as sharedReadDriverState, writeDriverState as sharedWriteDriverState } from '../shared/driver-state'

export { LEGACY_DRIVER_STATE_DIR } from '../shared/driver-state'

export interface HetznerDriverState {
  provider: 'hetzner'
  stackName: string
  /** Absent after teardown (destroyCompute clears it). */
  serverId?: number
  serverName?: string
  firewallId?: number
  publicIp?: string
  /**
   * The box's public IPv6 address, already narrowed from the routed /64 the
   * API reports to the address the interface actually holds. Recorded so a
   * deploy can publish AAAA records alongside the A records without having to
   * call the Hetzner API again — attach-mode tenants read this state and never
   * see the server object at all.
   */
  publicIpv6?: string
  deployStoragePath?: string
  sshUser?: string
  /** Fleet: network/LB ids + the services box private IP, for deploy + teardown. */
  networkId?: number
  loadBalancerId?: number
  servicesServerId?: number
  servicesPrivateIp?: string
  /**
   * Bun+rpx fleet (see `HetznerDriver`'s bun-fleet path): the dedicated rpx
   * load-balancer box (role `lb`) and the N app boxes (role `app`) it fronts.
   * Distinct from {@link loadBalancerId} (a Hetzner-native Load Balancer
   * resource, used by the PHP fleet path) — this is a real server running rpx.
   */
  lbServerId?: number
  appServerIds?: number[]
  /**
   * The Floating IPs DNS points at when `compute.deployStrategy` is `replace`:
   * a replace deploy moves them to the new box in one call each, which the
   * primary IP (movable only while its server is off) cannot do.
   */
  floatingIpv4?: string
  floatingIpv6?: string
  /** The last replace deploy, for rollback and finalize. */
  replace?: ReplaceDeployState
}

/**
 * The legacy, project-relative driver-state directory. Kept for callers that
 * spell the path by hand; new code should ask `driverStateDir()` instead,
 * which also honours a configured state directory.
 */
export const STATE_DIR: string = 'storage/cloud/state'

export function driverStatePath(stackName: string): string {
  return sharedDriverStatePath(stackName)
}

export async function readDriverState(stackName: string): Promise<HetznerDriverState | null> {
  return sharedReadDriverState<HetznerDriverState>(stackName)
}

export async function writeDriverState(stackName: string, state: DriverState): Promise<void> {
  await sharedWriteDriverState(stackName, state)
}
