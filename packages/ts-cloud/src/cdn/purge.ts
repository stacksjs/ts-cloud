import { CloudFrontClient } from '../aws/cloudfront'

export type CdnPurgeProvider = 'cloudflare' | 'cloudfront' | 'fastly' | 'bunny' | 'custom'

export interface CdnPurgeRequest {
  /** Specific absolute URLs to purge. */
  urls?: string[]
  /** Path prefixes to purge (e.g. `['/avatars/*', '/media/']`). */
  prefixes?: string[]
  /** Cache tags / surrogate keys to purge. */
  tags?: string[]
  /** Purge the entire zone/distribution. */
  purgeEverything?: boolean
}

export interface CdnPurgeResult {
  provider: CdnPurgeProvider
  ok: boolean
  id?: string
  purgedCount: number
  message?: string
}

export interface CdnPurgeConfig {
  provider: CdnPurgeProvider
  /** Cloudflare zone ID or Bunny pull-zone ID or CloudFront distribution ID or Fastly service ID. */
  targetId: string
  /** API token / key (Cloudflare Bearer, Fastly Fastly-Key, Bunny AccessKey, Custom Bearer). */
  apiToken?: string
  /** AWS region for CloudFront (default `us-east-1`). */
  region?: string
  /** Custom webhook URL for `provider: 'custom'`. */
  webhookUrl?: string
  /** Injectable fetch for testing. */
  fetch?: typeof fetch
}

export interface CdnPurgeAdapter {
  readonly provider: CdnPurgeProvider
  purge: (request: CdnPurgeRequest) => Promise<CdnPurgeResult>
}

export function createCdnPurgeAdapter(config: CdnPurgeConfig): CdnPurgeAdapter {
  const fetchImpl = config.fetch ?? fetch

  if (config.provider === 'cloudflare') {
    return {
      provider: 'cloudflare',
      async purge(request) {
        const body: Record<string, unknown> = request.purgeEverything
          ? { purge_everything: true }
          : {
              ...(request.urls?.length ? { files: request.urls } : {}),
              ...(request.prefixes?.length ? { prefixes: request.prefixes } : {}),
              ...(request.tags?.length ? { tags: request.tags } : {}),
            }

        const res = await fetchImpl(
          `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(config.targetId)}/purge_cache`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.apiToken || ''}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify(body),
          },
        )
        const data = await res.json() as { success?: boolean, result?: { id?: string }, errors?: Array<{ message: string }> }
        if (!res.ok || data.success === false) {
          throw new Error(`Cloudflare purge failed (${res.status}): ${data.errors?.map(e => e.message).join('; ') || res.statusText}`)
        }
        return {
          provider: 'cloudflare',
          ok: true,
          id: data.result?.id,
          purgedCount: request.purgeEverything ? -1 : (request.urls?.length ?? 0) + (request.prefixes?.length ?? 0) + (request.tags?.length ?? 0),
        }
      },
    }
  }

  if (config.provider === 'cloudfront') {
    return {
      provider: 'cloudfront',
      async purge(request) {
        const cf = new CloudFrontClient()
        const paths = request.purgeEverything
          ? ['/*']
          : [
              ...(request.prefixes || []).map(p => (p.startsWith('/') ? p : `/${p}`)),
              ...(request.urls || []).map((u) => {
                try {
                  return new URL(u).pathname
                }
                catch {
                  return u.startsWith('/') ? u : `/${u}`
                }
              }),
            ]
        const inv = await cf.createInvalidation({
          distributionId: config.targetId,
          paths: paths.length ? paths : ['/*'],
        })
        return {
          provider: 'cloudfront',
          ok: true,
          id: inv.Id,
          purgedCount: paths.length || 1,
        }
      },
    }
  }

  if (config.provider === 'fastly') {
    return {
      provider: 'fastly',
      async purge(request) {
        const headers: Record<string, string> = {
          'Fastly-Key': config.apiToken || '',
          Accept: 'application/json',
        }
        if (request.purgeEverything) {
          const res = await fetchImpl(
            `https://api.fastly.com/service/${encodeURIComponent(config.targetId)}/purge_all`,
            { method: 'POST', headers },
          )
          if (!res.ok) throw new Error(`Fastly purge_all failed (${res.status})`)
          return { provider: 'fastly', ok: true, purgedCount: -1 }
        }
        if (request.tags?.length) {
          const res = await fetchImpl(
            `https://api.fastly.com/service/${encodeURIComponent(config.targetId)}/purge`,
            {
              method: 'POST',
              headers: { ...headers, 'Surrogate-Key': request.tags.join(' ') },
            },
          )
          if (!res.ok) throw new Error(`Fastly surrogate-key purge failed (${res.status})`)
        }
        for (const url of request.urls || []) {
          const res = await fetchImpl(url, { method: 'PURGE', headers })
          if (!res.ok) throw new Error(`Fastly URL purge failed for ${url} (${res.status})`)
        }
        return {
          provider: 'fastly',
          ok: true,
          purgedCount: (request.urls?.length ?? 0) + (request.tags?.length ?? 0),
        }
      },
    }
  }

  if (config.provider === 'bunny') {
    return {
      provider: 'bunny',
      async purge(request) {
        const headers: Record<string, string> = {
          AccessKey: config.apiToken || '',
          Accept: 'application/json',
        }
        if (request.purgeEverything) {
          const res = await fetchImpl(
            `https://api.bunny.net/pullzone/${encodeURIComponent(config.targetId)}/purgeCache`,
            { method: 'POST', headers },
          )
          if (!res.ok) throw new Error(`Bunny pull-zone purge failed (${res.status})`)
          return { provider: 'bunny', ok: true, purgedCount: -1 }
        }
        for (const url of request.urls || []) {
          const res = await fetchImpl(
            `https://api.bunny.net/purge?url=${encodeURIComponent(url)}`,
            { method: 'POST', headers },
          )
          if (!res.ok) throw new Error(`Bunny URL purge failed for ${url} (${res.status})`)
        }
        return { provider: 'bunny', ok: true, purgedCount: request.urls?.length ?? 0 }
      },
    }
  }

  return {
    provider: 'custom',
    async purge(request) {
      if (!config.webhookUrl) {
        throw new Error('Custom CDN purge requires webhookUrl')
      }
      const res = await fetchImpl(config.webhookUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(config.apiToken ? { Authorization: `Bearer ${config.apiToken}` } : {}),
        },
        body: JSON.stringify({ targetId: config.targetId, ...request }),
      })
      if (!res.ok) {
        throw new Error(`Custom CDN purge webhook failed (${res.status})`)
      }
      return {
        provider: 'custom',
        ok: true,
        purgedCount: request.purgeEverything ? -1 : (request.urls?.length ?? 0) + (request.prefixes?.length ?? 0),
      }
    },
  }
}
