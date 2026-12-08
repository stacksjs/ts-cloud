/**
 * Cloudflare Workers Analytics Engine, read through its SQL API.
 *
 * A Worker writes data points into a dataset it binds
 * (`analyticsEngineDatasets` in its config); an application reads them back
 * with SQL, aggregated, for example tile requests per API key per hour. This
 * module is that read side: one authenticated `POST` of the query text, the
 * JSON answer parsed into typed rows.
 *
 * The token needs `Account Analytics: Read` on the account.
 *
 * Analytics Engine samples: every row carries `_sample_interval`, the number
 * of data points it stands for. Count with `SUM(_sample_interval)` and sum a
 * value with `SUM(_sample_interval * double1)`, never `COUNT()` or
 * `SUM(double1)`. Data is kept for three months.
 */

const CLOUDFLARE_API_URL = 'https://api.cloudflare.com/client/v4'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** A failed query: the HTTP status and what Cloudflare said. */
export class AnalyticsEngineApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'AnalyticsEngineApiError'
    this.status = status
  }
}

/** A result column: its name and ClickHouse type, as the API reports them. */
export interface AnalyticsEngineColumn {
  name: string
  type: string
}

/** A query's answer. Numeric columns are numbers, whatever the API sent. */
export interface AnalyticsEngineResult<Row = Record<string, unknown>> {
  meta: AnalyticsEngineColumn[]
  rows: Row[]
}

export interface AnalyticsEngineProviderOptions {
  /** Account API token with `Account Analytics: Read`. */
  apiToken: string
  /** Account the datasets belong to. */
  accountId: string
  /** Override `fetch`, for tests. */
  fetch?: FetchLike
}

/** ClickHouse types whose values are numbers. 64-bit ones may arrive as strings. */
const NUMERIC_TYPE = /^(?:Nullable\()?(?:U?Int(?:8|16|32|64|128|256)|Float(?:32|64)|Decimal.*)\)?$/

const IDENTIFIER = /^[A-Z_]\w*$/i

/**
 * A dataset or column name, checked so it can be written into a query. Names
 * cannot be passed as parameters, and the API takes none.
 *
 * @throws When the name is not a plain identifier
 */
export function sqlIdentifier(name: string): string {
  if (!IDENTIFIER.test(name))
    throw new Error(`"${name}" is not a plain identifier`)
  return name
}

/** A string literal, quoted and escaped. */
export function sqlString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, '\\\'')}'`
}

/** A point in time as `toDateTime('YYYY-MM-DD hh:mm:ss')`, in UTC (the API's zone). */
export function sqlDateTime(at: Date): string {
  if (Number.isNaN(at.getTime()))
    throw new Error('Invalid date')
  return `toDateTime('${at.toISOString().slice(0, 19).replace('T', ' ')}')`
}

/**
 * Read-only access to an account's Analytics Engine datasets.
 */
export class AnalyticsEngineProvider {
  readonly name = 'cloudflare-analytics-engine'
  private readonly apiToken: string
  private readonly accountId: string
  private readonly fetchImpl: FetchLike

  constructor(options: AnalyticsEngineProviderOptions) {
    if (!options.apiToken)
      throw new Error('Cloudflare Analytics Engine needs an API token')
    if (!options.accountId)
      throw new Error('Cloudflare Analytics Engine needs an account id')

    this.apiToken = options.apiToken
    this.accountId = options.accountId
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init))
  }

  /**
   * Run one query and parse its rows.
   *
   * The answer is the API's default JSON. A query that asks for another
   * format (`FORMAT TabSeparated`, `FORMAT JSONEachRow`) is refused, since
   * its answer could not be parsed here.
   *
   * @throws {AnalyticsEngineApiError} When Cloudflare refuses the query or the token
   */
  async query<Row = Record<string, unknown>>(sql: string): Promise<AnalyticsEngineResult<Row>> {
    const text = sql.trim()
    if (!text)
      throw new Error('An Analytics Engine query cannot be empty')
    const format = /\bFORMAT\s+(\w+)\s*;?\s*$/i.exec(text)?.[1]
    if (format && format.toUpperCase() !== 'JSON')
      throw new Error(`FORMAT ${format} is not supported here: leave the format out, or use FORMAT JSON`)

    const response = await this.fetchImpl(`${CLOUDFLARE_API_URL}/accounts/${this.accountId}/analytics_engine/sql`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${this.apiToken}`, 'Content-Type': 'text/plain' },
      body: text,
    })
    const body = await response.text()

    if (!response.ok) {
      // Errors come as plain text ("Authorization error") or Cloudflare's JSON envelope.
      let detail = body.trim().slice(0, 300)
      try {
        const envelope = JSON.parse(body) as { errors?: Array<{ code: number, message: string }> }
        if (envelope.errors?.length)
          detail = envelope.errors.map(error => `${error.code}: ${error.message}`).join(', ')
      }
      catch {}
      const hint = response.status === 401 || response.status === 403 ? ' (the token needs Account Analytics: Read)' : ''
      throw new AnalyticsEngineApiError(`Cloudflare Analytics Engine refused the query (${response.status})${hint}: ${detail}`, response.status)
    }

    let parsed: { meta?: AnalyticsEngineColumn[], data?: Array<Record<string, unknown>> }
    try {
      parsed = JSON.parse(body)
    }
    catch {
      throw new AnalyticsEngineApiError(`Cloudflare Analytics Engine answered with a non-JSON body: ${body.slice(0, 200)}`, response.status)
    }

    const meta = Array.isArray(parsed.meta) ? parsed.meta : []
    const numeric = new Set(meta.filter(column => NUMERIC_TYPE.test(column.type)).map(column => column.name))
    const rows = (Array.isArray(parsed.data) ? parsed.data : []).map((row) => {
      if (numeric.size === 0)
        return row as Row
      const out: Record<string, unknown> = { ...row }
      for (const name of numeric) {
        const value = out[name]
        if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
          out[name] = Number(value)
      }
      return out as Row
    })
    return { meta, rows }
  }
}
