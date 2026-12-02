/**
 * Wrap a bash bootstrap as cloud-init user data that fits a provider's limit.
 *
 * Shared by every driver that boots a box from user data (Hetzner, the
 * lightweight AWS path). The script is written to disk via `write_files` and
 * then executed through an explicit `bash` invocation in `runcmd`. cloud-init
 * runs bare `runcmd` entries with `/bin/sh` (dash on Ubuntu), which chokes on
 * bash-only syntax like `set -o pipefail` and aborts the whole bootstrap — so
 * embedding the script inline under `runcmd:` silently breaks the install.
 * Writing the file (shebang preserved) and running `bash <file>` guarantees a
 * bash shell.
 *
 * A box that gets its gateway, database and search at first boot carries a
 * script past the providers' limits (an app with rpx, Postgres and Typesense
 * was 42 KB), so a script that does not fit plainly is compressed:
 *
 * - `text` providers (Hetzner) take user data as a string: the script travels
 *   as `gz+b64` content inside the YAML, which cloud-init unpacks itself.
 * - `binary` providers (EC2) take raw bytes: the whole cloud-config document
 *   is gzipped, which cloud-init detects and inflates. That avoids paying
 *   base64's third on top of a limit that is already tight.
 */
import { gzipSync } from 'node:zlib'

/**
 * The most user data EC2 accepts: 16 KB, measured on the raw data before
 * base64 encoding (AWS EC2 User Guide, "Run commands when you launch an EC2
 * instance with user data input").
 */
export const EC2_USER_DATA_LIMIT: number = 16_384

export interface CloudInitUserDataExtras {
  /** Where the script is written on the box. @default '/var/lib/cloud/ts-cloud-bootstrap.sh' */
  scriptPath?: string
  /** File mode of the written script. @default '0755' */
  permissions?: string
  /**
   * Top-level cloud-config YAML emitted before `write_files:` (hostname,
   * users, packages, ...). Complete lines, already at top-level indentation.
   */
  before?: string
  /** Top-level cloud-config YAML emitted after `runcmd:`. */
  after?: string
}

export interface PackUserDataOptions {
  /** The most bytes the provider accepts, measured as it measures them. */
  limit: number
  /** `binary`: the provider accepts raw bytes (EC2). `text`: a string (Hetzner). */
  encoding: 'text' | 'binary'
  /** How the error names the limit: `'<accepts> at most <limit>'`, e.g. `'EC2 accepts'`. */
  accepts: string
}

/** A first-boot script that does not fit even compressed. Carries the sizes. */
export class UserDataTooLargeError extends Error {
  constructor(readonly scriptBytes: number, readonly compressedBytes: number, readonly limit: number, accepts: string) {
    super(
      `The first-boot script is ${scriptBytes} bytes, ${compressedBytes} compressed, and ${accepts} at most ${limit}. `
      + 'Provision fewer services at first boot, or bake them into an image (compute.bakedImage).',
    )
    this.name = 'UserDataTooLargeError'
  }
}

function yamlBlock(value: string | undefined): string {
  if (!value) return ''
  return value.endsWith('\n') ? value : `${value}\n`
}

function cloudConfig(content: string, extras: CloudInitUserDataExtras, encoding?: string): string {
  const scriptPath = extras.scriptPath ?? '/var/lib/cloud/ts-cloud-bootstrap.sh'
  const permissions = extras.permissions ?? '0755'
  return `#cloud-config
${yamlBlock(extras.before)}write_files:
  - path: ${scriptPath}
    permissions: '${permissions}'
    owner: root:root
${encoding ? `    encoding: ${encoding}\n` : ''}    content: |
${content.split('\n').map(line => `      ${line}`).join('\n')}
runcmd:
  - [ bash, ${scriptPath} ]
${yamlBlock(extras.after)}`
}

/**
 * The bootstrap as cloud-init user data within `options.limit`: plain when it
 * fits, compressed when only that fits, else a {@link UserDataTooLargeError}
 * stating the script size, the compressed size and the limit.
 */
export function packCloudInitUserData(bootstrapScript: string, options: PackUserDataOptions, extras: CloudInitUserDataExtras = {}): string | Buffer {
  const plain = cloudConfig(bootstrapScript, extras)
  const plainBytes = Buffer.byteLength(plain)
  if (plainBytes <= options.limit) return plain

  const compressed: string | Buffer = options.encoding === 'binary'
    ? gzipSync(plain, { level: 9 })
    // Lines of 76 keep the YAML block scalar readable in the provider's console.
    : cloudConfig(gzipSync(bootstrapScript).toString('base64').replace(/(.{76})/g, '$1\n').trimEnd(), extras, 'gz+b64')
  const size = typeof compressed === 'string' ? Buffer.byteLength(compressed) : compressed.length
  if (size > options.limit) throw new UserDataTooLargeError(plainBytes, size, options.limit, options.accepts)
  return compressed
}
