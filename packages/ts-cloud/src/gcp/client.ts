import type { GcpAuthOptions, GcpServiceAccountKey } from './auth'
import { GcpTokenProvider } from './auth'

export interface GcpClientOptions extends GcpAuthOptions {
  /** Default GCP project ID. Falls back to service account `project_id` or `GOOGLE_CLOUD_PROJECT`. */
  projectId?: string
  /** Max retries on 429/5xx responses. Default: 2. */
  maxRetries?: number
  /** Request timeout in ms. Default: 30_000. */
  timeoutMs?: number
}

export interface GcpRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
  headers?: Record<string, string>
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
  rawBody?: Uint8Array | string | ReadableStream<Uint8Array>
  timeoutMs?: number
}

export class GcpApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly details?: unknown

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message)
    this.name = 'GcpApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export class GcpClient {
  readonly auth: GcpTokenProvider
  private readonly explicitProjectId?: string
  private readonly maxRetries: number
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(options: GcpClientOptions = {}) {
    this.auth = new GcpTokenProvider(options)
    this.explicitProjectId = options.projectId
    this.maxRetries = options.maxRetries ?? 2
    this.timeoutMs = options.timeoutMs ?? 30_000
    this.fetchImpl = options.fetch ?? fetch
  }

  get projectId(): string {
    const id = this.explicitProjectId || this.auth.projectId
    if (!id) {
      throw new Error('GCP projectId is required. Pass projectId or include project_id in your service account key.')
    }
    return id
  }

  get optionalProjectId(): string | undefined {
    return this.explicitProjectId || this.auth.projectId
  }

  getServiceAccountKey(): GcpServiceAccountKey | null {
    return this.auth.getServiceAccountKey()
  }

  async requestRaw(url: string, options: GcpRequestOptions = {}): Promise<Response> {
    const method = options.method || 'GET'
    const target = new URL(url)
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) {
          target.searchParams.set(key, String(value))
        }
      }
    }

    let attempt = 0
    while (true) {
      const token = await this.auth.getAccessToken()
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      }

      let body: Uint8Array | string | ReadableStream<Uint8Array> | undefined
      if (options.rawBody !== undefined) {
        body = options.rawBody
      }
      else if (options.body !== undefined) {
        if (!headers['content-type'] && !headers['Content-Type']) {
          headers['content-type'] = 'application/json'
        }
        body = JSON.stringify(options.body)
      }

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs)

      try {
        const response = await this.fetchImpl(target.toString(), {
          method,
          headers,
          body,
          signal: controller.signal,
        })

        if (response.status === 401 && attempt === 0) {
          this.auth.invalidate()
          attempt++
          continue
        }

        if ((response.status === 429 || response.status >= 500) && attempt < this.maxRetries) {
          attempt++
          await new Promise(resolve => setTimeout(resolve, Math.min(250 * 2 ** attempt, 2500)))
          continue
        }

        if (!response.ok) {
          let message = `GCP API ${method} ${target.pathname} failed with ${response.status}`
          let code: string | undefined
          let details: unknown
          try {
            const text = await response.text()
            if (text) {
              const parsed = JSON.parse(text)
              if (parsed?.error?.message) {
                message = `GCP API (${response.status}): ${parsed.error.message}`
                code = parsed.error.status || String(parsed.error.code ?? response.status)
                details = parsed.error
              }
              else {
                message = `${message}: ${text}`
              }
            }
          }
          catch {
            // Keep default message
          }
          throw new GcpApiError(message, response.status, code, details)
        }

        return response
      }
      finally {
        clearTimeout(timer)
      }
    }
  }

  async requestJson<T>(url: string, options: GcpRequestOptions = {}): Promise<T> {
    const response = await this.requestRaw(url, options)
    if (response.status === 204) {
      return {} as T
    }
    const text = await response.text()
    if (!text) return {} as T
    return JSON.parse(text) as T
  }

  async paginate<T>(
    url: string,
    itemsKey: string,
    options: GcpRequestOptions = {},
    maxPages = 50,
  ): Promise<T[]> {
    const results: T[] = []
    let pageToken: string | undefined
    let pages = 0

    while (pages < maxPages) {
      const response = await this.requestJson<Record<string, unknown>>(url, {
        ...options,
        query: {
          ...(options.query || {}),
          ...(pageToken ? { pageToken } : {}),
        },
      })
      const items = response[itemsKey]
      if (Array.isArray(items)) {
        results.push(...(items as T[]))
      }
      pageToken = typeof response.nextPageToken === 'string' ? response.nextPageToken : undefined
      pages++
      if (!pageToken) break
    }

    return results
  }
}
