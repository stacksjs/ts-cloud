import * as crypto from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface GcpServiceAccountKey {
  type?: string
  project_id?: string
  private_key_id?: string
  private_key: string
  client_email: string
  client_id?: string
  auth_uri?: string
  token_uri?: string
}

export interface GcpAuthOptions {
  /** Parsed service account JSON object or raw JSON string. */
  credentials?: GcpServiceAccountKey | string
  /** Path to service account JSON file. Falls back to GOOGLE_APPLICATION_CREDENTIALS. */
  keyFile?: string
  /** Static OAuth2 access token (useful for user tokens or tests). */
  accessToken?: string
  /** OAuth2 scopes. Defaults to `https://www.googleapis.com/auth/cloud-platform`. */
  scopes?: string[]
  /** Override token endpoint (defaults to service account `token_uri` or Google OAuth2 endpoint). */
  tokenUri?: string
  /** Injectable fetch implementation for testing. */
  fetch?: typeof fetch
}

export interface GcpAccessToken {
  token: string
  expiresAt: number
}

const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token'
const DEFAULT_SCOPES = ['https://www.googleapis.com/auth/cloud-platform']
const METADATA_TOKEN_URI = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token'

function base64Url(input: string | Uint8Array | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

export function parseServiceAccountKey(input: GcpServiceAccountKey | string): GcpServiceAccountKey {
  const parsed = typeof input === 'string' ? JSON.parse(input) : input
  if (!parsed || typeof parsed !== 'object' || !parsed.client_email || !parsed.private_key) {
    throw new Error('Invalid GCP service account key: expected client_email and private_key')
  }
  return {
    ...parsed,
    private_key: String(parsed.private_key).replace(/\\n/g, '\n'),
  }
}

/**
 * Resolve GCP service account credentials from explicit options, environment
 * (`GOOGLE_APPLICATION_CREDENTIALS` or `GCP_SERVICE_ACCOUNT_JSON`), or ADC file.
 */
export function resolveGcpServiceAccount(options: GcpAuthOptions = {}): GcpServiceAccountKey | null {
  if (options.credentials) {
    return parseServiceAccountKey(options.credentials)
  }

  const inlineJson = process.env.GCP_SERVICE_ACCOUNT_JSON?.trim()
  if (inlineJson) {
    return parseServiceAccountKey(inlineJson)
  }

  const keyFile = options.keyFile || process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
  if (keyFile && existsSync(keyFile)) {
    const content = readFileSync(keyFile, 'utf8')
    const parsed = JSON.parse(content)
    if (parsed.client_email && parsed.private_key) {
      return parseServiceAccountKey(parsed)
    }
  }

  return null
}

/**
 * Read Google Cloud Application Default Credentials (user OAuth refresh token)
 * from `~/.config/gcloud/application_default_credentials.json`.
 */
export function readGcloudAdcRefreshCredentials(adcPath?: string): {
  client_id: string
  client_secret: string
  refresh_token: string
  quota_project_id?: string
} | null {
  const target = adcPath || join(homedir(), '.config', 'gcloud', 'application_default_credentials.json')
  if (!existsSync(target)) return null
  try {
    const parsed = JSON.parse(readFileSync(target, 'utf8'))
    if (parsed.type === 'authorized_user' && parsed.client_id && parsed.client_secret && parsed.refresh_token) {
      return parsed
    }
    return null
  }
  catch {
    return null
  }
}

/**
 * Create an RS256-signed JWT assertion for Google OAuth2 service account exchange.
 */
export function createServiceAccountJwt(
  key: GcpServiceAccountKey,
  options: { scopes?: string[], tokenUri?: string, nowSeconds?: number, ttlSeconds?: number } = {},
): string {
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000)
  const ttl = Math.min(Math.max(options.ttlSeconds ?? 3600, 60), 3600)
  const aud = options.tokenUri || key.token_uri || DEFAULT_TOKEN_URI
  const scopes = options.scopes && options.scopes.length > 0 ? options.scopes : DEFAULT_SCOPES

  const header = {
    alg: 'RS256',
    typ: 'JWT',
    ...(key.private_key_id ? { kid: key.private_key_id } : {}),
  }
  const claimSet = {
    iss: key.client_email,
    scope: scopes.join(' '),
    aud,
    exp: now + ttl,
    iat: now,
  }

  const unsigned = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(claimSet))}`
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(unsigned)
  signer.end()
  const signature = signer.sign(key.private_key)
  return `${unsigned}.${base64Url(signature)}`
}

export class GcpTokenProvider {
  private cached: GcpAccessToken | null = null
  private inFlight: Promise<GcpAccessToken> | null = null
  private readonly options: GcpAuthOptions
  private readonly serviceAccount: GcpServiceAccountKey | null

  constructor(options: GcpAuthOptions = {}) {
    this.options = options
    this.serviceAccount = resolveGcpServiceAccount(options)
  }

  get projectId(): string | undefined {
    return (
      this.serviceAccount?.project_id
      || process.env.GOOGLE_CLOUD_PROJECT
      || process.env.GCLOUD_PROJECT
      || process.env.GCP_PROJECT_ID
      || readGcloudAdcRefreshCredentials()?.quota_project_id
    )
  }

  get clientEmail(): string | undefined {
    return this.serviceAccount?.client_email
  }

  getServiceAccountKey(): GcpServiceAccountKey | null {
    return this.serviceAccount
  }

  async getAccessToken(): Promise<string> {
    if (this.options.accessToken) {
      return this.options.accessToken
    }

    const now = Date.now()
    if (this.cached && this.cached.expiresAt - 60_000 > now) {
      return this.cached.token
    }

    if (!this.inFlight) {
      this.inFlight = this.fetchToken().finally(() => {
        this.inFlight = null
      })
    }

    const resolved = await this.inFlight
    this.cached = resolved
    return resolved.token
  }

  invalidate(): void {
    this.cached = null
  }

  private async fetchToken(): Promise<GcpAccessToken> {
    const fetchImpl = this.options.fetch ?? fetch

    if (this.serviceAccount) {
      const tokenUri = this.options.tokenUri || this.serviceAccount.token_uri || DEFAULT_TOKEN_URI
      const assertion = createServiceAccountJwt(this.serviceAccount, {
        scopes: this.options.scopes,
        tokenUri,
      })

      const res = await fetchImpl(tokenUri, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
      })

      if (!res.ok) {
        const text = await res.text()
        throw new Error(`GCP OAuth2 token exchange failed (${res.status}): ${text}`)
      }

      const data = await res.json() as { access_token: string, expires_in?: number }
      return {
        token: data.access_token,
        expiresAt: Date.now() + ((data.expires_in ?? 3600) * 1000),
      }
    }

    const adc = readGcloudAdcRefreshCredentials()
    if (adc) {
      const res = await fetchImpl(this.options.tokenUri || DEFAULT_TOKEN_URI, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: adc.client_id,
          client_secret: adc.client_secret,
          refresh_token: adc.refresh_token,
          grant_type: 'refresh_token',
        }).toString(),
      })

      if (!res.ok) {
        const text = await res.text()
        throw new Error(`GCP ADC refresh failed (${res.status}): ${text}`)
      }

      const data = await res.json() as { access_token: string, expires_in?: number }
      return {
        token: data.access_token,
        expiresAt: Date.now() + ((data.expires_in ?? 3600) * 1000),
      }
    }

    // GCE / Cloud Run metadata server fallback
    try {
      const res = await fetchImpl(METADATA_TOKEN_URI, {
        headers: { 'Metadata-Flavor': 'Google' },
      })
      if (res.ok) {
        const data = await res.json() as { access_token: string, expires_in?: number }
        return {
          token: data.access_token,
          expiresAt: Date.now() + ((data.expires_in ?? 3600) * 1000),
        }
      }
    }
    catch {
      // Not running on GCP metadata network
    }

    throw new Error(
      'Unable to resolve GCP credentials. Provide service account JSON via credentials/keyFile, set GOOGLE_APPLICATION_CREDENTIALS or GCP_SERVICE_ACCOUNT_JSON, or run `gcloud auth application-default login`.',
    )
  }
}

export interface GcsV4SignedUrlOptions {
  bucket: string
  object: string
  method?: 'GET' | 'PUT' | 'HEAD' | 'DELETE'
  expiresInSeconds?: number
  contentType?: string
  queryParams?: Record<string, string>
  credentials: GcpServiceAccountKey | string
  now?: Date
}

function rfc3986Encode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/**
 * Generate a Google Cloud Storage V4 Signed URL (GOOG4-RSA-SHA256) with zero dependencies.
 */
export function createGcsV4SignedUrl(options: GcsV4SignedUrlOptions): string {
  const key = parseServiceAccountKey(options.credentials)
  const method = (options.method || 'GET').toUpperCase()
  const expires = Math.min(Math.max(Math.floor(options.expiresInSeconds ?? 3600), 1), 604800)
  const now = options.now ?? new Date()
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = iso.slice(0, 8)
  const host = 'storage.googleapis.com'
  const credentialScope = `${dateStamp}/auto/storage/goog4_request`
  const credential = `${key.client_email}/${credentialScope}`

  const headers: Record<string, string> = { host }
  if (options.contentType) {
    headers['content-type'] = options.contentType
  }
  const sortedHeaderKeys = Object.keys(headers).sort()
  const signedHeaders = sortedHeaderKeys.join(';')
  const canonicalHeaders = sortedHeaderKeys.map(k => `${k}:${headers[k].trim()}\n`).join('')

  const queryEntries: Record<string, string> = {
    ...(options.queryParams || {}),
    'X-Goog-Algorithm': 'GOOG4-RSA-SHA256',
    'X-Goog-Credential': credential,
    'X-Goog-Date': iso,
    'X-Goog-Expires': String(expires),
    'X-Goog-SignedHeaders': signedHeaders,
  }
  const canonicalQuery = Object.keys(queryEntries)
    .sort()
    .map(k => `${rfc3986Encode(k)}=${rfc3986Encode(queryEntries[k])}`)
    .join('&')

  const encodedObject = options.object
    .replace(/^\/+/, '')
    .split('/')
    .map(seg => rfc3986Encode(seg))
    .join('/')
  const canonicalUri = `/${rfc3986Encode(options.bucket)}/${encodedObject}`

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n')

  const hashedCanonicalRequest = crypto.createHash('sha256').update(canonicalRequest).digest('hex')
  const stringToSign = [
    'GOOG4-RSA-SHA256',
    iso,
    credentialScope,
    hashedCanonicalRequest,
  ].join('\n')

  const signer = crypto.createSign('RSA-SHA256')
  signer.update(stringToSign)
  signer.end()
  const signature = signer.sign(key.private_key).toString('hex')

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Goog-Signature=${signature}`
}
