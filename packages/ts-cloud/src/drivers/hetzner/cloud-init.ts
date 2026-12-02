/**
 * Hetzner cloud-init: wraps the shared Ubuntu bootstrap as #cloud-config.
 *
 * The provisioning recipe itself lives in
 * {@link import('../shared/ubuntu-bootstrap')} (shared with the AWS path and
 * the golden-image bake). `generateUbuntuAppCloudInit` is kept as a back-compat
 * alias for the shared builder.
 */
import type { CloudInitUserDataExtras } from '../shared/cloud-init-user-data'
import { packCloudInitUserData } from '../shared/cloud-init-user-data'

export {
  buildUbuntuBootstrapScript as generateUbuntuAppCloudInit,
  type UbuntuBootstrapOptions,
} from '../shared/ubuntu-bootstrap'

export type { CloudInitUserDataExtras } from '../shared/cloud-init-user-data'

/**
 * The most user_data a Hetzner server may be created with. Hetzner refuses
 * more with `422 invalid input in field 'user_data'`, which names neither the
 * limit nor the size. (EC2's limit is different: 16 KB of raw data before
 * base64; see `EC2_USER_DATA_LIMIT`.)
 */
export const CLOUD_INIT_USER_DATA_LIMIT: number = 32 * 1024

/**
 * Wrap a bash bootstrap script as Hetzner cloud-init user_data
 * (#cloud-config), compressed as `gz+b64` content when only that fits. See
 * {@link packCloudInitUserData} for the shape and why.
 */
export function wrapCloudInitUserData(bootstrapScript: string, extras: CloudInitUserDataExtras = {}): string {
  // Hetzner takes user_data as text, so packing never returns bytes.
  return packCloudInitUserData(bootstrapScript, { limit: CLOUD_INIT_USER_DATA_LIMIT, encoding: 'text', accepts: 'a server can be created with' }, extras) as string
}
