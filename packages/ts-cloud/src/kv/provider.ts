/**
 * Cloudflare Workers KV, through Cloudflare's account REST API.
 *
 * Two kinds of caller use this module:
 *
 *  - **The deploy**, which makes sure every KV namespace a Worker binds exists
 *    ({@link KvProvider.ensureNamespace}) before the Worker is uploaded with
 *    the namespace's id.
 *  - **An application at runtime** that publishes data for a Worker to read,
 *    for example the list of API keys a tile Worker accepts. It writes and
 *    deletes in bulk ({@link KvProvider.putMany}, {@link KvProvider.deleteMany})
 *    and reads back what is there ({@link KvProvider.listKeys}).
 *
 * The token needs `Workers KV Storage: Edit` on the account (`Read` is enough
 * for the list and get calls).
 *
 * Mirrors {@link R2Provider}: account-scoped, one thin authenticated request,
 * one method per API concern, and `ensure*` methods that read before they
 * write.
 */

const CLOUDFLARE_API_URL = 'https://api.cloudflare.com/client/v4'

/** The most pairs (or keys) Cloudflare accepts in one bulk write or delete. */
export const KV_BULK_LIMIT = 10_000

/** The longest key KV accepts, in bytes. */
export const KV_MAX_KEY_BYTES = 512

/** Cloudflare's code for "namespace not found". */
const NAMESPACE_NOT_FOUND_CODE = 10013

/** The namespace list's largest page. */
const NAMESPACE_PAGE_SIZE = 1000

/** The key list's largest page. */
const KEY_PAGE_SIZE = 1000

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

interface CloudflareApiResponse<T> {
  success: boolean
  errors: Array<{ code: number, message: string }>
  messages: unknown[]
  result: T
  result_info?: { cursor?: string, count?: number, page?: number, per_page?: number, total_count?: number }
}

/** A failed call to the KV API, with Cloudflare's error codes kept. */
export class KvApiError extends Error {
  readonly status: number
  readonly errors: Array<{ code: number, message: string }>

  constructor(message: string, status: number, errors: Array<{ code: number, message: string }> = []) {
    super(message)
    this.name = 'KvApiError'
    this.status = status
    this.errors = errors
  }

  /** Whether Cloudflare reported this error code. */
  hasCode(code: number): boolean {
    return this.errors.some(error => error.code === code)
  }
}

/** A KV namespace as the API returns it. */
export interface KvNamespace {
  id: string
  title: string
  supports_url_encoding?: boolean
}

/** One key from a key listing. */
export interface KvKey {
  name: string
  /** Unix seconds at which the key expires, when it has an expiry. */
  expiration?: number
  metadata?: unknown
}

/** One pair of a bulk write. */
export interface KvEntry {
  key: string
  /** The value. Objects are not serialized for you: pass a string. */
  value: string
  /** Unix seconds at which the pair expires. At least 60 seconds ahead. */
  expiration?: number
  /** Seconds from now until the pair expires. At least 60. */
  expirationTtl?: number
  /** Up to 1024 bytes of JSON, returned with the key in listings. */
  metadata?: unknown
  /** The value is base64 and is stored decoded (for binary values). */
  base64?: boolean
}

export interface KvProviderOptions {
  /** Account API token with `Workers KV Storage: Edit`. */
  apiToken: string
  /** Account the namespaces live under. */
  accountId: string
  /** Override `fetch`, for tests. */
  fetch?: FetchLike
}

/**
 * Cloudflare Workers KV management and bulk data access, scoped to one account.
 */
export class KvProvider {
  readonly name = 'cloudflare-kv'
  private readonly apiToken: string
  private readonly accountId: string
  private readonly fetchImpl: FetchLike

  constructor(options: KvProviderOptions) {
    if (!options.apiToken)
      throw new Error('Cloudflare KV needs an API token')
    if (!options.accountId)
      throw new Error('Cloudflare KV needs an account id')

    this.apiToken = options.apiToken
    this.accountId = options.accountId
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init))
  }

  /** Path below `/accounts/{id}/storage/kv`. */
  private url(endpoint: string): string {
    return `${CLOUDFLARE_API_URL}/accounts/${this.accountId}/storage/kv${endpoint}`
  }

  /** Cloudflare's error envelope as a {@link KvApiError}. */
  private failure(method: string, endpoint: string, status: number, text: string): KvApiError {
    let errors: Array<{ code: number, message: string }> = []
    try {
      errors = (JSON.parse(text) as CloudflareApiResponse<unknown>).errors ?? []
    }
    catch {}
    const detail = errors.map(error => `${error.code}: ${error.message}`).join(', ')
    return new KvApiError(
      `Cloudflare KV API error (${status}) on ${method} ${endpoint}: ${detail || text.slice(0, 200)}`,
      status,
      errors,
    )
  }

  /**
   * Make an authenticated JSON request against the account-scoped KV API.
   *
   * @returns The whole envelope, so list calls can read the cursor
   * @throws {KvApiError} When Cloudflare reports a failure
   */
  private async requestEnvelope<T>(method: string, endpoint: string, body?: unknown): Promise<CloudflareApiResponse<T>> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiToken}` }
    if (body !== undefined)
      headers['Content-Type'] = 'application/json'

    const response = await this.fetchImpl(this.url(endpoint), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })

    const text = await response.text()
    let data: CloudflareApiResponse<T>
    try {
      data = JSON.parse(text) as CloudflareApiResponse<T>
    }
    catch {
      throw new KvApiError(
        `Cloudflare KV API returned ${response.status} with a non-JSON body: ${text.slice(0, 200)}`,
        response.status,
      )
    }
    if (!data.success)
      throw this.failure(method, endpoint, response.status, text)
    return data
  }

  private async request<T>(method: string, endpoint: string, body?: unknown): Promise<T> {
    return (await this.requestEnvelope<T>(method, endpoint, body)).result
  }

  private namespacePath(namespaceId: string): string {
    return `/namespaces/${encodeURIComponent(namespaceId)}`
  }

  /** Every namespace in the account, across pages. */
  async listNamespaces(): Promise<KvNamespace[]> {
    const namespaces: KvNamespace[] = []
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({ page: String(page), per_page: String(NAMESPACE_PAGE_SIZE) })
      const batch = await this.request<KvNamespace[] | null>('GET', `/namespaces?${query}`) ?? []
      namespaces.push(...batch)
      if (batch.length < NAMESPACE_PAGE_SIZE)
        return namespaces
    }
  }

  /**
   * Look up a namespace by title. Titles are unique per account, so at most
   * one matches.
   */
  async findNamespace(title: string): Promise<KvNamespace | null> {
    return (await this.listNamespaces()).find(namespace => namespace.title === title) ?? null
  }

  /** Create a namespace. Fails if the title is taken. */
  async createNamespace(title: string): Promise<KvNamespace> {
    return this.request<KvNamespace>('POST', '/namespaces', { title })
  }

  /**
   * The namespace with this title, created when there is none.
   *
   * @param options.dryRun - Look only; `namespace` is null when it would be created
   */
  async ensureNamespace(title: string, options: { dryRun?: boolean } = {}): Promise<{ namespace: KvNamespace | null, created: boolean }> {
    const existing = await this.findNamespace(title)
    if (existing)
      return { namespace: existing, created: false }
    if (options.dryRun)
      return { namespace: null, created: true }
    return { namespace: await this.createNamespace(title), created: true }
  }

  /** Delete a namespace and everything in it. */
  async deleteNamespace(namespaceId: string): Promise<void> {
    await this.request<unknown>('DELETE', this.namespacePath(namespaceId))
  }

  /**
   * Every key in a namespace (with `prefix`, only those starting with it),
   * following the cursor across pages.
   */
  async listKeys(namespaceId: string, options: { prefix?: string } = {}): Promise<KvKey[]> {
    const keys: KvKey[] = []
    let cursor: string | undefined
    do {
      const query = new URLSearchParams({ limit: String(KEY_PAGE_SIZE) })
      if (options.prefix)
        query.set('prefix', options.prefix)
      if (cursor)
        query.set('cursor', cursor)
      const page = await this.requestEnvelope<KvKey[] | null>('GET', `${this.namespacePath(namespaceId)}/keys?${query}`)
      const batch = page.result ?? []
      keys.push(...batch)
      // The last page has an empty cursor; an empty page with a cursor would
      // loop forever, so either one ends the walk.
      cursor = batch.length > 0 ? page.result_info?.cursor || undefined : undefined
    } while (cursor)
    return keys
  }

  /**
   * One value, as text, or null when the key does not exist.
   *
   * The values endpoint answers with the raw value rather than the JSON
   * envelope, and with the envelope only on failure.
   */
  async getValue(namespaceId: string, key: string): Promise<string | null> {
    const endpoint = `${this.namespacePath(namespaceId)}/values/${encodeURIComponent(key)}`
    const response = await this.fetchImpl(this.url(endpoint), {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.apiToken}` },
    })
    const text = await response.text()
    if (response.ok)
      return text
    const error = this.failure('GET', endpoint, response.status, text)
    // A missing namespace is also a 404; only a missing key means "no value".
    if (response.status === 404 && !error.hasCode(NAMESPACE_NOT_FOUND_CODE))
      return null
    throw error
  }

  /** Write one pair. For more than a handful, use {@link putMany}. */
  async putValue(namespaceId: string, key: string, value: string, options: Omit<KvEntry, 'key' | 'value'> = {}): Promise<void> {
    await this.putMany(namespaceId, [{ ...options, key, value }])
  }

  /** Delete one key. Deleting a key that does not exist succeeds. */
  async deleteValue(namespaceId: string, key: string): Promise<void> {
    await this.deleteMany(namespaceId, [key])
  }

  /**
   * Write pairs in bulk, {@link KV_BULK_LIMIT} per request.
   *
   * Cloudflare can accept a bulk write and still refuse some of its pairs; that
   * throws, naming the refused keys, rather than reporting success.
   *
   * @returns How many pairs were written
   */
  async putMany(namespaceId: string, entries: KvEntry[]): Promise<number> {
    for (const entry of entries) checkKey(entry.key)
    let written = 0
    for (let start = 0; start < entries.length; start += KV_BULK_LIMIT) {
      const chunk = entries.slice(start, start + KV_BULK_LIMIT).map(entry => ({
        key: entry.key,
        value: entry.value,
        ...(entry.expiration !== undefined ? { expiration: entry.expiration } : {}),
        ...(entry.expirationTtl !== undefined ? { expiration_ttl: entry.expirationTtl } : {}),
        ...(entry.metadata !== undefined ? { metadata: entry.metadata } : {}),
        ...(entry.base64 ? { base64: true } : {}),
      }))
      const result = await this.request<{ successful_key_count?: number, unsuccessful_keys?: string[] } | null>(
        'PUT',
        `${this.namespacePath(namespaceId)}/bulk`,
        chunk,
      )
      const refused = result?.unsuccessful_keys ?? []
      if (refused.length > 0) {
        throw new KvApiError(
          `Cloudflare KV refused ${refused.length} of ${chunk.length} pairs: ${refused.slice(0, 10).join(', ')}${refused.length > 10 ? ', ...' : ''}`,
          200,
        )
      }
      written += result?.successful_key_count ?? chunk.length
    }
    return written
  }

  /**
   * Delete keys in bulk, {@link KV_BULK_LIMIT} per request. Keys that do not
   * exist are skipped by Cloudflare without an error.
   *
   * @returns How many keys were sent for deletion
   */
  async deleteMany(namespaceId: string, keys: string[]): Promise<number> {
    for (const key of keys) checkKey(key)
    for (let start = 0; start < keys.length; start += KV_BULK_LIMIT) {
      const chunk = keys.slice(start, start + KV_BULK_LIMIT)
      const result = await this.request<{ successful_key_count?: number, unsuccessful_keys?: string[] } | null>(
        'POST',
        `${this.namespacePath(namespaceId)}/bulk/delete`,
        chunk,
      )
      const refused = result?.unsuccessful_keys ?? []
      if (refused.length > 0) {
        throw new KvApiError(
          `Cloudflare KV could not delete ${refused.length} of ${chunk.length} keys: ${refused.slice(0, 10).join(', ')}${refused.length > 10 ? ', ...' : ''}`,
          200,
        )
      }
    }
    return keys.length
  }
}

/** KV's key rules, checked before a request so the error names the key. */
function checkKey(key: string): void {
  if (key === '' || key === '.' || key === '..')
    throw new KvApiError(`KV key ${JSON.stringify(key)} is not allowed`, 400)
  if (new TextEncoder().encode(key).length > KV_MAX_KEY_BYTES)
    throw new KvApiError(`KV key ${JSON.stringify(key.slice(0, 40))}... is longer than ${KV_MAX_KEY_BYTES} bytes`, 400)
}
