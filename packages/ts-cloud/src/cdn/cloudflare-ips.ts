/**
 * The address ranges Cloudflare connects to an origin from.
 *
 * Copied from https://www.cloudflare.com/ips/ (plain text at `/ips-v4` and
 * `/ips-v6`). It is a copy rather than a download so that a deploy never
 * depends on that page answering, and always writes what was reviewed here.
 * `scripts/check-cloudflare-ips.ts` compares the two every week, in the
 * `upstream-drift` workflow, and fails when Cloudflare has changed its list.
 *
 * Last compared: 2026-12-24.
 */
export const CLOUDFLARE_IP_RANGES: readonly string[] = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
]

/** The header Cloudflare puts the visitor's address in, overwriting any the visitor sent. */
export const CLOUDFLARE_CLIENT_IP_HEADER = 'CF-Connecting-IP'
