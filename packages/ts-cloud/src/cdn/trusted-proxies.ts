/**
 * Resolve `compute.proxy.cdn.trustedProxies` into rpx's route setting.
 *
 * rpx throws on an invalid range or header when it starts, and one gateway
 * serves every project on a shared box. The checks here are the ones rpx makes,
 * so a mistake stops the deploy that made it and never reaches the box.
 */
import type { CdnFrontConfig, CdnTrustedProxiesConfig } from '@ts-cloud/core'
import { BlockList, isIP } from 'node:net'
import { CLOUDFLARE_CLIENT_IP_HEADER, CLOUDFLARE_IP_RANGES } from './cloudflare-ips'

const FIELD = 'infrastructure.compute.proxy.cdn.trustedProxies'

/** An HTTP field name, which is what rpx accepts. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i

function isAddressOrRange(range: string): boolean {
  const [address, prefix, ...rest] = range.split('/')
  // `isIP` accepts a zone id (`fe80::1%eth0`), which rpx does not.
  const version = address.includes('%') ? 0 : isIP(address)
  if (version === 0 || rest.length > 0) return false
  if (prefix === undefined) return true
  if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128)) return false
  try {
    new BlockList().addSubnet(address, Number(prefix), version === 4 ? 'ipv4' : 'ipv6')
    return true
  }
  catch {
    return false
  }
}

/**
 * The header and ranges to trust. Behind Cloudflare that needs no setting: its
 * addresses are known, and only a connection from one of them can name the
 * visitor. `undefined` when it is turned off, or the CDN is one we know nothing
 * about. Throws, naming the field and the value, when the setting is invalid.
 */
export function resolveCdnTrustedProxies(cdn: CdnFrontConfig | undefined): CdnTrustedProxiesConfig | undefined {
  const setting = cdn?.trustedProxies ?? cdn?.provider === 'cloudflare'
  if (setting === false) return undefined

  if (setting === true) {
    if (cdn?.provider !== 'cloudflare') {
      throw new Error(
        `${FIELD}: true needs provider: 'cloudflare', the only CDN whose addresses ts-cloud knows. `
        + 'For another CDN, give { header, ranges }.',
      )
    }
    return { header: CLOUDFLARE_CLIENT_IP_HEADER, ranges: [...CLOUDFLARE_IP_RANGES] }
  }

  if (setting === null || typeof setting !== 'object')
    throw new Error(`${FIELD} must be true or { header, ranges }.`)

  const header = typeof setting.header === 'string' ? setting.header.trim() : ''
  if (!HEADER_NAME.test(header))
    throw new Error(`${FIELD}.header must name the request header that holds the visitor's address, got ${JSON.stringify(setting.header)}.`)

  if (!Array.isArray(setting.ranges) || setting.ranges.length === 0)
    throw new Error(`${FIELD}.ranges must list at least one IP address or CIDR range.`)

  const ranges = setting.ranges.map((range: unknown) => {
    const value = typeof range === 'string' ? range.trim() : ''
    if (!isAddressOrRange(value))
      throw new Error(`${FIELD}.ranges: ${JSON.stringify(range)} is not an IP address or CIDR range.`)
    return value
  })

  return { header, ranges }
}
