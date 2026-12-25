#!/usr/bin/env bun
/**
 * Compares the Cloudflare ranges ts-cloud ships with the list Cloudflare
 * publishes, and fails when they differ.
 *
 * `proxy.cdn.trustedProxies: true` hands the shipped copy to the gateway. A
 * range Cloudflare adds makes some visitors look like Cloudflare to the
 * upstream; a range it gives up would let its next holder name any visitor.
 *
 * To fix a failure, edit `packages/ts-cloud/src/cdn/cloudflare-ips.ts` and
 * release: projects pick the new list up with their next deploy.
 */
import process from 'node:process'
import { CLOUDFLARE_IP_RANGES } from '../packages/ts-cloud/src/cdn/cloudflare-ips'

async function published(url: string): Promise<string[]> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  const ranges = (await response.text()).split('\n').map(line => line.trim()).filter(Boolean)
  // An error page would otherwise read as a long list of changes.
  if (ranges.length === 0 || !ranges.every(range => /^[0-9a-f.:]+\/\d+$/i.test(range)))
    throw new Error(`${url} did not answer with a list of ranges`)
  return ranges
}

async function main(): Promise<void> {
  const upstream = (await Promise.all([
    published('https://www.cloudflare.com/ips-v4'),
    published('https://www.cloudflare.com/ips-v6'),
  ])).flat()

  const added = upstream.filter(range => !CLOUDFLARE_IP_RANGES.includes(range))
  const removed = CLOUDFLARE_IP_RANGES.filter(range => !upstream.includes(range))

  if (added.length > 0 || removed.length > 0) {
    console.error('Cloudflare changed its published ranges. Update packages/ts-cloud/src/cdn/cloudflare-ips.ts:')
    for (const range of added) console.error(`  add     ${range}`)
    for (const range of removed) console.error(`  remove  ${range}`)
    process.exit(1)
  }

  console.log(`Cloudflare's ${upstream.length} published ranges match the shipped list.`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
