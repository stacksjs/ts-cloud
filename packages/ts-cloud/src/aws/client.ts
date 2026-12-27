/**
 * AWS API Client - Direct API calls without AWS CLI
 * Implements AWS Signature Version 4 for authentication
 */
import * as crypto from 'node:crypto'
import { existsSync } from 'node:fs'
import { XMLParser } from '@stacksjs/ts-xml'
import {
  loadProfileCredentials,
  loadStaticProfileCredentials,
  profileCredentialProcess,
  resolveProfileName,
  sharedConfigPath,
  sharedCredentialsPath,
} from '@ts-cloud/core'

export interface AWSCredentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

export interface AWSRequestOptions {
  service: string
  region: string
  method: string
  path: string
  queryParams?: Record<string, string>
  headers?: Record<string, string>
  body?: string | Uint8Array
  credentials?: AWSCredentials
  retries?: number
  /** Per-attempt network deadline, including request upload. */
  timeoutMs?: number
  cacheKey?: string
  cacheTTL?: number
  returnHeaders?: boolean
  rawResponse?: boolean
  /**
   * Resolve with the `Response` itself, body unread, once its status is known
   * to be a success. For bodies consumed incrementally, such as an event
   * stream; an error status still throws the same parsed error as any request.
   */
  streamResponse?: boolean
  /** S3 bucket name for virtual-hosted style URLs */
  bucket?: string
}

export interface AWSClientConfig {
  maxRetries?: number
  retryDelay?: number
  cacheEnabled?: boolean
  defaultCacheTTL?: number
  /**
   * Named profile in `~/.aws/credentials` to load static keys from. Falls back
   * to `AWS_PROFILE` then `default`. Pass this instead of pre-resolving creds —
   * the resolver is async, so handing the client a Promise silently breaks
   * signing.
   */
  profile?: string
  /**
   * Override the S3 endpoint host for S3-compatible providers (Backblaze B2,
   * Hetzner Object Storage). Host only, no scheme — e.g.
   * `s3.us-west-004.backblazeb2.com` or `fsn1.your-objectstorage.com`.
   * When omitted, the standard AWS S3 endpoint is used.
   */
  endpoint?: string
  /**
   * Force path-style addressing (bucket in the path) instead of
   * virtual-hosted style (bucket in the host). Defaults to virtual-hosted,
   * which AWS, Backblaze B2 and Hetzner all support.
   */
  forcePathStyle?: boolean
}

/**
 * Resolve the S3 (or S3-compatible) host and canonical request path.
 *
 * Supports AWS S3 plus S3-compatible providers (Backblaze B2, Hetzner Object
 * Storage) by allowing an endpoint override and path- vs virtual-hosted-style
 * addressing. With no `endpoint` and no `forcePathStyle` the AWS host and path
 * are preserved while the default HTTPS transport is made explicit.
 *
 * The returned `path` is used for BOTH the request URL and the SigV4 canonical
 * URI, so the signature always matches the wire request.
 */
export function resolveS3Endpoint(options: {
  region: string
  /** Original request path, e.g. '/key', '/bucket/key' or '/'. */
  path: string
  /** Bucket name when the request is bucket-scoped (virtual-hosted eligible). */
  bucket?: string
  /** Endpoint host override, e.g. 's3.us-west-004.backblazeb2.com'. */
  endpoint?: string
  /** Force path-style addressing (bucket in path) instead of virtual-hosted. */
  forcePathStyle?: boolean
}): { protocol: 'http' | 'https'; host: string; path: string } {
  const rawEndpoint = options.endpoint || `s3.${options.region}.amazonaws.com`
  const parsed = new URL(/^https?:\/\//i.test(rawEndpoint) ? rawEndpoint : `https://${rawEndpoint}`)
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    (parsed.pathname !== '/' && parsed.pathname !== '') ||
    parsed.search ||
    parsed.hash ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error('S3 endpoint must be an HTTP(S) origin without a path')
  }
  const protocol = parsed.protocol.slice(0, -1) as 'http' | 'https'
  const base = parsed.host

  // No bucket scope: ListBuckets, or the bucket is already encoded in the path.
  if (!options.bucket) {
    return { protocol, host: base, path: options.path }
  }

  if (options.forcePathStyle) {
    const path = options.path === '/' ? `/${options.bucket}` : `/${options.bucket}${options.path}`
    return { protocol, host: base, path }
  }

  // Virtual-hosted style — the AWS default, also supported by B2 and Hetzner.
  return { protocol, host: `${options.bucket}.${base}`, path: options.path }
}

export interface AWSError extends Error {
  code?: string
  statusCode?: number
  requestId?: string
  retryAfterMs?: number
  type?: string
}

interface CacheEntry {
  data: any
  expires: number
}

/**
 * AWS API Client - Makes authenticated requests to AWS services
 */
/**
 * Convert parsed XML text the way the parser's own option did, minus the
 * lossy cases: `true`/`false` become booleans, and text becomes a number only
 * when the number prints back as exactly the same text. So `16` and
 * `923076644019` are numbers, while `+18082188241` (a phone number), `7.0`
 * (an engine version), `1.50`, `0x1F`, `1e3` and a 20-digit ID stay strings.
 * Exported for tests.
 */
/**
 * Services whose SigV4 credential scope differs from the endpoint prefix the
 * request goes to. The pairs are AWS's own `endpointPrefix` / `signingName`
 * service metadata; a request signed with the endpoint prefix is refused with
 * 403 "Credential should be scoped to correct service".
 *
 * Every Bedrock runtime call - `invokeModel`, `converse` and the streaming
 * variants - and every Bedrock Agents and Personalize runtime call was signed
 * as its host prefix, so none of them had ever succeeded.
 */
const SIGNING_NAMES: Readonly<Record<string, string>> = {
  'email': 'ses',
  'bedrock-runtime': 'bedrock',
  'bedrock-agent': 'bedrock',
  'bedrock-agent-runtime': 'bedrock',
  'personalize-runtime': 'personalize',
  'personalize-events': 'personalize',
}

/**
 * The SigV4 signing name for a request sent to `<endpointPrefix>.<region>.amazonaws.com`.
 */
export function signingNameFor(endpointPrefix: string): string {
  return SIGNING_NAMES[endpointPrefix] ?? endpointPrefix
}

/**
 * The SigV4 canonical URI for `path`, the path exactly as it is sent.
 *
 * Every service but S3 canonicalises the path by URI-encoding each segment of
 * it again, so an already-encoded `%3A` is signed as `%253A`. Signing the path
 * verbatim failed every request whose path carried an encoded character - a
 * Bedrock model id such as `amazon.nova-lite-v1:0`, a Lambda function ARN -
 * with a signature mismatch. S3 signs the path as sent.
 */
export function canonicalUriFor(endpointPrefix: string, path: string): string {
  if (endpointPrefix === 's3')
    return path
  return path.split('/').map(segment => encodeURIComponent(segment).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/')
}

export function coerceXmlValues(node: any): any {
  if (typeof node === 'string') {
    if (node === 'true')
      return true
    if (node === 'false')
      return false
    const number = Number(node)
    if (node !== '' && Number.isFinite(number) && String(number) === node)
      return number
    return node
  }
  if (Array.isArray(node))
    return node.map(coerceXmlValues)
  if (node && typeof node === 'object') {
    const out: Record<string, any> = {}
    for (const [key, value] of Object.entries(node))
      out[key] = coerceXmlValues(value)
    return out
  }
  return node
}

/**
 * Error codes AWS returns when it refuses the credentials themselves, across
 * the query, JSON, REST-XML and EC2 protocols.
 */
const REJECTED_CREDENTIAL_CODES = new Set([
  'InvalidClientTokenId',
  'UnrecognizedClientException',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'IncompleteSignature',
  'ExpiredToken',
  'ExpiredTokenException',
  'InvalidToken',
  'AuthFailure',
])

/**
 * S3 refuses several writes without an integrity header (PutBucketTagging,
 * PutBucketLifecycleConfiguration, PutBucketCors, DeleteObjects…: "Missing
 * required header for this request: Content-MD5 OR x-amz-checksum-*"). Every
 * S3 PUT or POST with an in-memory body gets a Content-MD5 unless the caller
 * already sent one, so no individual call can forget it. It is added before
 * signing, so it is covered by the signature.
 */
export function withS3Checksum(options: AWSRequestOptions): AWSRequestOptions {
  if (options.service !== 's3' || options.body === undefined || (options.method !== 'PUT' && options.method !== 'POST'))
    return options
  const headers = options.headers ?? {}
  const has = Object.keys(headers).some(k => k.toLowerCase() === 'content-md5' || k.toLowerCase().startsWith('x-amz-checksum-'))
  if (has)
    return options
  const md5 = crypto.createHash('md5').update(options.body).digest('base64')
  return { ...options, headers: { ...headers, 'Content-MD5': md5 } }
}

export class AWSClient {
  private credentials?: AWSCredentials
  /**
   * Where the credentials came from, named in the error when AWS rejects them.
   * Several sources are tried in order and the first wins silently, so a stale
   * profile and a stale .env key both surfaced as a bare InvalidClientTokenId.
   */
  private credentialSource = 'no credentials'
  private config: AWSClientConfig
  private cache: Map<string, CacheEntry>
  private xmlParser: XMLParser

  constructor(credentials?: AWSCredentials, config?: AWSClientConfig) {
    // Config must be set before loadCredentials() so the file loader can honor
    // config.profile.
    this.config = {
      maxRetries: 3,
      retryDelay: 1000,
      cacheEnabled: true,
      defaultCacheTTL: 60000, // 1 minute
      ...config,
    }
    if (credentials)
      this.credentialSource = 'credentials passed to AWSClient'
    this.credentials = credentials || this.loadCredentials()
    this.cache = new Map()
    // Values are parsed as text and converted by coerceXmlValues, which only
    // makes a number of text that reads back the same. The parser's own
    // conversion turned `+18082188241` into 18082188241, `7.0` into 7 and a
    // 20-digit ID into a rounded float.
    this.xmlParser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      textNodeName: '#text',
      parseTagValue: false,
      parseAttributeValue: false,
      trimValues: true,
    })
  }

  /**
   * Load AWS credentials from environment variables, credentials file, or EC2 instance metadata
   */
  private loadCredentials(): AWSCredentials {
    // 1. Check environment variables first
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY
    const sessionToken = process.env.AWS_SESSION_TOKEN

    if (accessKeyId && secretAccessKey) {
      this.credentialSource = 'AWS_ACCESS_KEY_ID in the environment'
      return {
        accessKeyId,
        secretAccessKey,
        sessionToken,
      }
    }

    // 2. Try to load from ~/.aws/credentials file
    const fileCredentials = this.loadCredentialsFromFile()
    if (fileCredentials) {
      return fileCredentials
    }

    // Return placeholder - will be loaded async from EC2 metadata
    // The actual credentials will be fetched in getCredentials()
    return {
      accessKeyId: '',
      secretAccessKey: '',
    }
  }

  /**
   * Load static keys for the profile from ~/.aws/credentials (or the profile's
   * section of ~/.aws/config). Synchronous and never runs anything: a profile
   * that uses `credential_process` is resolved by getCredentials().
   */
  private loadCredentialsFromFile(): AWSCredentials | null {
    const profile = resolveProfileName(this.config?.profile)
    const keys = loadStaticProfileCredentials({ profile })
    if (!keys)
      return null

    this.credentialSource = `profile "${profile}" in ${sharedCredentialsPath()}`
    return { accessKeyId: keys.accessKeyId, secretAccessKey: keys.secretAccessKey, sessionToken: keys.sessionToken }
  }

  /**
   * Cache for EC2 instance metadata credentials
   */
  private ec2CredentialsCache?: {
    credentials: AWSCredentials
    expiration: number
  }

  /**
   * Get credentials, fetching from credentials file or EC2 metadata if needed
   */
  private async getCredentials(): Promise<AWSCredentials> {
    // 1. Check environment variables first
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY
    if (accessKeyId && secretAccessKey) {
      this.credentialSource = 'AWS_ACCESS_KEY_ID in the environment'
      return {
        accessKeyId,
        secretAccessKey,
        sessionToken: process.env.AWS_SESSION_TOKEN,
      }
    }

    // 2. Try to load from ~/.aws/credentials file
    const fileCredentials = this.loadCredentialsFromFile()
    if (fileCredentials) {
      return fileCredentials
    }

    // 3. The profile's credential_process (cached in memory, killed after 30s).
    // A profile that names one and fails is an error, not a reason to try EC2.
    const profile = resolveProfileName(this.config?.profile)
    if (profileCredentialProcess({ profile })) {
      const processCredentials = await loadProfileCredentials({ profile })
      if (processCredentials) {
        this.credentialSource = `credential_process of profile "${profile}" in ${sharedConfigPath()}`
        return {
          accessKeyId: processCredentials.accessKeyId,
          secretAccessKey: processCredentials.secretAccessKey,
          sessionToken: processCredentials.sessionToken,
        }
      }
    }

    // 4. Check if we have cached EC2 credentials that haven't expired
    if (this.ec2CredentialsCache) {
      const now = Date.now()
      // Refresh 5 minutes before expiration
      if (this.ec2CredentialsCache.expiration > now + 5 * 60 * 1000) {
        this.credentialSource = 'EC2 instance metadata'
        return this.ec2CredentialsCache.credentials
      }
    }

    // Fetch from EC2 instance metadata service (IMDSv2)
    try {
      // Get token for IMDSv2
      const tokenResponse = await fetch('http://169.254.169.254/latest/api/token', {
        method: 'PUT',
        headers: {
          'X-aws-ec2-metadata-token-ttl-seconds': '21600',
        },
        signal: AbortSignal.timeout(2000),
      })
      if (!tokenResponse.ok) throw new Error(`IMDSv2 token failed (${tokenResponse.status})`)
      const token = await tokenResponse.text()

      // Get IAM role name
      const roleResponse = await fetch('http://169.254.169.254/latest/meta-data/iam/security-credentials/', {
        headers: { 'X-aws-ec2-metadata-token': token },
        signal: AbortSignal.timeout(2000),
      })
      if (!roleResponse.ok) throw new Error(`IMDSv2 role failed (${roleResponse.status})`)
      const roleName = (await roleResponse.text()).trim()

      // Get credentials for the role
      const credsResponse = await fetch(
        `http://169.254.169.254/latest/meta-data/iam/security-credentials/${encodeURIComponent(roleName)}`,
        {
          headers: { 'X-aws-ec2-metadata-token': token },
          signal: AbortSignal.timeout(2000),
        },
      )
      if (!credsResponse.ok) throw new Error(`IMDSv2 credentials failed (${credsResponse.status})`)
      const credsData = (await credsResponse.json()) as {
        AccessKeyId: string
        SecretAccessKey: string
        Token: string
        Expiration: string
      }

      const credentials: AWSCredentials = {
        accessKeyId: credsData.AccessKeyId,
        secretAccessKey: credsData.SecretAccessKey,
        sessionToken: credsData.Token,
      }

      this.credentialSource = 'EC2 instance metadata'
      // Cache the credentials
      this.ec2CredentialsCache = {
        credentials,
        expiration: new Date(credsData.Expiration).getTime(),
      }

      return credentials
    } catch {
      const err = new Error(
        'AWS credentials not found. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY environment variables, or run on an EC2 instance with an IAM role.',
      ) as AWSError
      err.code = 'CredentialsMissing'
      throw err
    }
  }

  /**
   * Make a signed AWS API request with retry logic and caching
   */
  async request(options: AWSRequestOptions): Promise<any> {
    options = withS3Checksum(options)
    // Check cache first for GET requests
    if (options.method === 'GET' && this.config.cacheEnabled && options.cacheKey) {
      const cached = this.getFromCache(options.cacheKey)
      if (cached !== null) {
        return cached
      }
    }

    const maxRetries = options.retries ?? this.config.maxRetries ?? 3
    let lastError: Error | null = null

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const result = await this.makeRequest(options)

        // Cache successful GET requests
        if (options.method === 'GET' && this.config.cacheEnabled && options.cacheKey) {
          this.setInCache(options.cacheKey, result, options.cacheTTL ?? this.config.defaultCacheTTL ?? 60000)
        }

        return result
      } catch (error: any) {
        lastError = error

        // Check if error is retryable
        const isRetryable = this.shouldRetry(error)

        // Don't retry non-retryable errors
        if (!isRetryable) {
          throw error
        }

        // Last attempt
        if (attempt === maxRetries) {
          throw error
        }

        // Wait before retrying with exponential backoff
        const delay = Math.max(this.calculateRetryDelay(attempt), Number(error.retryAfterMs) || 0)
        await this.sleep(delay)
      }
    }

    throw lastError || new Error('Request failed after retries')
  }

  /**
   * Make the actual HTTP request
   */
  private async makeRequest(options: AWSRequestOptions): Promise<any> {
    const credentials =
      options.credentials || (this.credentials?.accessKeyId ? this.credentials : await this.getCredentials())
    if (!credentials || !credentials.accessKeyId || !credentials.secretAccessKey) {
      throw new Error('AWS credentials not provided')
    }

    const url = this.buildUrl(options)
    const headers = this.signRequest(options, credentials)

    const response = await fetch(url, {
      method: options.method,
      headers,
      body: options.body instanceof Uint8Array ? new Uint8Array(options.body) : options.body,
      ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
    })

    if (options.streamResponse && response.ok)
      return response

    const responseText = await response.text()

    if (!response.ok) {
      const error = this.parseError(responseText, response.status, response.headers)
      // JSON protocols may prefix the code with a namespace: `com.amazon.coral.service#..`.
      if (error.code && REJECTED_CREDENTIAL_CODES.has(String(error.code).split('#').pop()!)) {
        const source = options.credentials ? 'credentials passed with the request' : this.credentialSource
        error.message += ` (credentials from ${source})`
      }
      throw error
    }

    // Handle empty responses
    if (!responseText || responseText.trim() === '') {
      if (options.returnHeaders) {
        return { body: null, headers: this.headersToObject(response.headers) }
      }
      return null
    }

    // Return raw response if requested (useful for S3 getObject with non-XML content)
    if (options.rawResponse) {
      if (options.returnHeaders) {
        return { body: responseText, headers: this.headersToObject(response.headers) }
      }
      return responseText
    }

    // Parse XML or JSON response
    let body: any
    if (responseText.trimStart().startsWith('<')) {
      body = this.parseXmlResponse(responseText.trimStart())
    } else {
      try {
        body = JSON.parse(responseText)
      } catch {
        body = responseText
      }
    }

    // Return with headers if requested
    if (options.returnHeaders) {
      return { body, headers: this.headersToObject(response.headers) }
    }

    return body
  }

  /**
   * Convert Headers object to plain object
   */
  private headersToObject(headers: Headers): Record<string, string> {
    const result: Record<string, string> = {}
    headers.forEach((value, key) => {
      result[key] = value
    })
    return result
  }

  /**
   * Build the full URL for the request
   */
  private buildUrl(options: AWSRequestOptions): string {
    const { service, region, queryParams } = options
    let { path } = options

    let host: string
    let protocol: 'http' | 'https' = 'https'
    if (service === 's3') {
      // Virtual-hosted style by default; endpoint override + path-style for
      // S3-compatible providers (Backblaze B2, Hetzner). Reassigns `path` so the
      // URL matches the SigV4 canonical URI computed in signRequest.
      const resolved = resolveS3Endpoint({
        region,
        path,
        bucket: options.bucket,
        endpoint: this.config.endpoint,
        forcePathStyle: this.config.forcePathStyle,
      })
      protocol = resolved.protocol
      host = resolved.host
      path = resolved.path
    } else if (service === 'cloudfront') {
      host = 'cloudfront.amazonaws.com'
    } else if (service === 'iam') {
      // IAM is a global service - no region in the endpoint
      host = 'iam.amazonaws.com'
    } else if (service === 'route53') {
      // Route53 is a global service
      host = 'route53.amazonaws.com'
    } else if (service === 'route53domains') {
      // Route53 Domains is only available in us-east-1
      host = 'route53domains.us-east-1.amazonaws.com'
    } else if (service === 'budgets') {
      // AWS Budgets is a global service signed in us-east-1
      host = 'budgets.amazonaws.com'
    } else if (service === 'ecr') {
      // ECR uses api.ecr subdomain for the JSON API
      host = `api.ecr.${region}.amazonaws.com`
    } else if (service === 'ses') {
      // SES v1 API uses email subdomain
      host = `email.${region}.amazonaws.com`
    } else {
      host = `${service}.${region}.amazonaws.com`
    }

    const mergedParams: Record<string, string> = { ...(queryParams || {}) }
    let cleanPath = path
    const qIndex = cleanPath.indexOf('?')
    if (qIndex >= 0) {
      const embedded = new URLSearchParams(cleanPath.slice(qIndex + 1))
      cleanPath = cleanPath.slice(0, qIndex)
      embedded.forEach((value, key) => {
        if (!(key in mergedParams)) mergedParams[key] = value
      })
    }

    let url = `${protocol}://${host}${cleanPath}`

    if (Object.keys(mergedParams).length > 0) {
      const queryString = Object.keys(mergedParams)
        .map((k) => `${this.uriEncode(k)}=${this.uriEncode(mergedParams[k])}`)
        .join('&')
      url += `?${queryString}`
    }

    return url
  }

  /**
   * Sign the request using AWS Signature Version 4
   */
  private signRequest(options: AWSRequestOptions, credentials: AWSCredentials): Record<string, string> {
    const { service, region, method, body } = options
    // `path` may be rewritten for S3-compatible path-style addressing; the
    // rewritten value becomes the SigV4 canonical URI (see canonicalUri below).
    let { path } = options
    const queryParams: Record<string, string> = { ...(options.queryParams || {}) }
    const qIndex = path.indexOf('?')
    if (qIndex >= 0) {
      const embedded = new URLSearchParams(path.slice(qIndex + 1))
      path = path.slice(0, qIndex)
      embedded.forEach((value, key) => {
        if (!(key in queryParams)) queryParams[key] = value
      })
    }

    const now = new Date()
    const amzDate = this.getAmzDate(now)
    const dateStamp = this.getDateStamp(now)

    let host: string
    if (service === 's3') {
      const resolved = resolveS3Endpoint({
        region,
        path,
        bucket: options.bucket,
        endpoint: this.config.endpoint,
        forcePathStyle: this.config.forcePathStyle,
      })
      host = resolved.host
      path = resolved.path
    } else if (service === 'cloudfront') {
      host = 'cloudfront.amazonaws.com'
    } else if (service === 'iam') {
      // IAM is a global service - no region in the endpoint
      host = 'iam.amazonaws.com'
    } else if (service === 'route53') {
      // Route53 is a global service
      host = 'route53.amazonaws.com'
    } else if (service === 'route53domains') {
      // Route53 Domains is only available in us-east-1
      host = 'route53domains.us-east-1.amazonaws.com'
    } else if (service === 'budgets') {
      // AWS Budgets is a global service signed in us-east-1
      host = 'budgets.amazonaws.com'
    } else if (service === 'ecr') {
      // ECR uses api.ecr subdomain for the JSON API
      host = `api.ecr.${region}.amazonaws.com`
    } else if (service === 'ses') {
      // SES v1 API uses email subdomain
      host = `email.${region}.amazonaws.com`
    } else {
      host = `${service}.${region}.amazonaws.com`
    }

    // Build canonical headers
    const headers: Record<string, string> = {
      host: host,
      'x-amz-date': amzDate,
      ...(options.headers || {}),
    }

    if (credentials.sessionToken) {
      headers['x-amz-security-token'] = credentials.sessionToken
    }

    if (body) {
      // Don't override content-type if already set (case-insensitive check)
      const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')
      if (!hasContentType) {
        headers['content-type'] = 'application/x-www-form-urlencoded'
      }
      headers['content-length'] = Buffer.byteLength(body).toString()
    }

    // Create canonical request
    const payloadHash = this.sha256(body || '')
    headers['x-amz-content-sha256'] = payloadHash

    const canonicalUri = canonicalUriFor(service, path)
    const canonicalQueryString = Object.keys(queryParams).length > 0
      ? Object.keys(queryParams)
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
          .map((k) => `${this.uriEncode(k)}=${this.uriEncode(queryParams[k])}`)
          .join('&')
      : ''

    // Normalize and deduplicate headers by lowercase key name, then sort in ASCII code-point order (AWS SigV4 requirement)
    const normalizedHeaders = new Map<string, string>()
    for (const [key, value] of Object.entries(headers)) {
      normalizedHeaders.set(key.toLowerCase(), value.trim().replace(/\s+/g, ' '))
    }
    const sortedHeaderKeys = Array.from(normalizedHeaders.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

    const canonicalHeaders = sortedHeaderKeys.map((key) => `${key}:${normalizedHeaders.get(key)}\n`).join('')

    const signedHeaders = sortedHeaderKeys.join(';')

    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQueryString,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n')

    // Create string to sign
    const algorithm = 'AWS4-HMAC-SHA256'
    const signingService = signingNameFor(service)
    const signingRegion = ['iam', 'cloudfront', 'route53', 'route53domains', 'budgets'].includes(service) ? 'us-east-1' : region
    const credentialScope = `${dateStamp}/${signingRegion}/${signingService}/aws4_request`
    const stringToSign = [algorithm, amzDate, credentialScope, this.sha256(canonicalRequest)].join('\n')

    // Calculate signature
    const signingKey = this.getSignatureKey(credentials.secretAccessKey, dateStamp, signingRegion, signingService)
    const signature = this.hmac(signingKey, stringToSign)

    // Build authorization header
    const authorizationHeader = `${algorithm} Credential=${credentials.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    return {
      ...headers,
      Authorization: authorizationHeader,
    }
  }

  /**
   * Get AMZ date format (YYYYMMDDTHHMMSSZ)
   */
  private getAmzDate(date: Date): string {
    return date.toISOString().replace(/[:-]|\.\d{3}/g, '')
  }

  /**
   * Get date stamp (YYYYMMDD)
   */
  private getDateStamp(date: Date): string {
    return date.toISOString().slice(0, 10).replace(/-/g, '')
  }

  /**
   * URI-encode a string per RFC 3986
   */
  private uriEncode(str: string): string {
    return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  }

  /**
   * SHA256 hash
   */
  private sha256(data: string | Uint8Array): string {
    const hash = crypto.createHash('sha256')
    return (typeof data === 'string' ? hash.update(data, 'utf8') : hash.update(data)).digest('hex')
  }

  /**
   * HMAC SHA256
   */
  private hmac(key: Buffer | string, data: string): string {
    return crypto.createHmac('sha256', key).update(data, 'utf8').digest('hex')
  }

  /**
   * Get signature key
   */
  private getSignatureKey(key: string, dateStamp: string, region: string, service: string): Buffer {
    const kDate = crypto.createHmac('sha256', `AWS4${key}`).update(dateStamp).digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update(service).digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    return kSigning
  }

  /**
   * Parse XML response using ts-xml
   */
  private parseXmlResponse(xml: string): any {
    try {
      const parsed = coerceXmlValues(this.xmlParser.parse(xml))

      // Extract the main result from common AWS response wrappers
      // CompleteMultipartUpload may return an Error inside HTTP 200.
      // https://docs.aws.amazon.com/AmazonS3/latest/API/API_CompleteMultipartUpload.html
      if (parsed.ErrorResponse || parsed.Error) {
        throw this.createErrorFromXml(parsed.ErrorResponse?.Error ?? parsed.Error)
      }

      // Remove XML wrapper nodes to get to actual data
      const keys = Object.keys(parsed)
      if (keys.length === 1) {
        return parsed[keys[0]]
      }

      return parsed
    } catch (error: any) {
      // If parsing fails, return empty object
      if (error.code || error.statusCode) {
        throw error
      }
      return {}
    }
  }

  /**
   * Parse error response and create detailed error object
   */
  private parseError(responseText: string, statusCode: number, headers: Headers): AWSError {
    const error: AWSError = new Error() as AWSError
    error.statusCode = statusCode
    const retryAfter = headers.get('retry-after')
    if (retryAfter) {
      const seconds = Number(retryAfter)
      const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now()
      if (Number.isFinite(delay) && delay >= 0) error.retryAfterMs = delay
    }
    error.requestId = headers.get('x-amzn-requestid') || headers.get('x-amz-request-id') || undefined

    // Try to parse XML error
    if (responseText.trimStart().startsWith('<')) {
      try {
        const parsed = coerceXmlValues(this.xmlParser.parse(responseText))

        if (parsed.ErrorResponse?.Error) {
          const awsError = parsed.ErrorResponse.Error
          error.code = awsError.Code
          error.message = `AWS Error [${awsError.Code}]: ${awsError.Message || 'Unknown error'}`
          error.type = awsError.Type
          return error
        }

        if (parsed.Error) {
          error.code = parsed.Error.Code
          error.message = `AWS Error [${parsed.Error.Code}]: ${parsed.Error.Message || 'Unknown error'}`
          return error
        }
      } catch {
        // Fall through to generic error
      }
    }

    // Try to parse JSON error
    try {
      const json = JSON.parse(responseText)
      if (json.__type || json.code) {
        error.code = json.__type || json.code
        error.message = `AWS Error [${error.code}]: ${json.message || json.Message || 'Unknown error'}`
        return error
      }
    } catch {
      // Fall through to generic error
    }

    // Generic error
    error.message = `AWS API Error (${statusCode}): ${responseText}`
    return error
  }

  /**
   * Create error from XML error object
   */
  private createErrorFromXml(errorData: any): AWSError {
    const error: AWSError = new Error() as AWSError
    error.code = errorData.Code
    error.message = `AWS Error [${errorData.Code}]: ${errorData.Message || 'Unknown error'}`
    error.type = errorData.Type
    return error
  }

  /**
   * Check if error code is retryable
   */
  private isRetryableError(code: string): boolean {
    const retryableCodes = [
      // Timeout errors
      'RequestTimeout',
      'RequestTimeoutException',
      'PriorRequestNotComplete',
      'ConnectionError',
      // Throttling errors
      'ThrottlingException',
      'Throttling',
      'TooManyRequestsException',
      'ProvisionedThroughputExceededException',
      'RequestLimitExceeded',
      'BandwidthLimitExceeded',
      'SlowDown',
      // Service errors
      'ServiceUnavailable',
      'ServiceUnavailableException',
      'InternalError',
      'InternalFailure',
      'InternalServerError',
      'InternalServiceException',
      // Transient errors
      'TransientError',
      'TransientFailure',
      'IDPCommunicationErrorException',
      // Network errors
      'NetworkError',
      'ConnectionRefusedException',
      'EC2ThrottledException',
      // S3 specific
      '503 Slow Down',
      '500 InternalError',
    ]
    return retryableCodes.includes(code)
  }

  /**
   * Check if HTTP status code is retryable
   */
  private isRetryableStatusCode(statusCode: number): boolean {
    return statusCode >= 500 || statusCode === 429 // Server errors or Too Many Requests
  }

  /**
   * Determine if an error should be retried
   */
  private shouldRetry(error: any): boolean {
    // A credential_process that failed or missing credentials must not multiply waits.
    if (error?.code === 'CredentialProcessError' || error?.code === 'CredentialsMissing') {
      return false
    }

    // Network/fetch errors should be retried
    if (error.name === 'FetchError' || error.name === 'TypeError' || error.name === 'TimeoutError' || error.code === 'ECONNRESET') {
      return true
    }

    // Check by error code (strip JSON protocol namespace prefix like com.amazonaws.xyz#ThrottlingException)
    const normalizedCode = typeof error.code === 'string' ? error.code.split('#').pop()! : ''
    if (normalizedCode && this.isRetryableError(normalizedCode)) {
      return true
    }

    // Check by status code
    if (error.statusCode && this.isRetryableStatusCode(error.statusCode)) {
      return true
    }

    // Don't retry client errors (4xx) except 429
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 429) {
      return false
    }

    // Default: don't retry if we have a status code
    if (error.statusCode) {
      return false
    }

    // Unknown errors: retry once in case it's a transient issue
    return true
  }

  /**
   * Calculate retry delay with exponential backoff
   */
  private calculateRetryDelay(attempt: number): number {
    const baseDelay = this.config.retryDelay ?? 1000
    const maxDelay = 30000 // 30 seconds max
    const delay = Math.min(baseDelay * 2 ** attempt, maxDelay)
    // Add jitter to avoid thundering herd
    const jitter = Math.random() * 0.3 * delay
    return delay + jitter
  }

  /**
   * Sleep for specified milliseconds
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  /**
   * Get value from cache
   */
  private getFromCache(key: string): any | null {
    const entry = this.cache.get(key)
    if (!entry) {
      return null
    }

    // Check if expired
    if (Date.now() > entry.expires) {
      this.cache.delete(key)
      return null
    }

    return entry.data
  }

  /**
   * Set value in cache
   */
  private setInCache(key: string, data: any, ttl: number): void {
    this.cache.set(key, {
      data,
      expires: Date.now() + ttl,
    })
  }

  /**
   * Clear cache
   */
  clearCache(): void {
    this.cache.clear()
  }

  /**
   * Clear expired cache entries
   */
  clearExpiredCache(): void {
    const now = Date.now()
    for (const [key, entry] of this.cache.entries()) {
      if (now > entry.expires) {
        this.cache.delete(key)
      }
    }
  }
}

/**
 * Build query string for AWS API calls
 */
export function buildQueryParams(params: Record<string, any>): Record<string, string> {
  const result: Record<string, string> = {}

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) {
      continue
    }

    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        result[`${key}.${index + 1}`] = String(item)
      })
    } else if (typeof value === 'object') {
      for (const [subKey, subValue] of Object.entries(value)) {
        result[`${key}.${subKey}`] = String(subValue)
      }
    } else {
      result[key] = String(value)
    }
  }

  return result
}

/**
 * Describes where AWS credentials will be loaded from based on current env state.
 * Useful for diagnostics — surfaces which source the deploy will actually use
 * before any AWS calls happen.
 */
export interface CredentialSourceInfo {
  source: 'env' | 'file' | 'ec2' | 'none'
  /** Profile name when source is 'file' */
  profile?: string
  /** Empty AWS_ACCESS_KEY_ID env var was found — likely a misconfigured .env */
  emptyEnvKey?: boolean
  /** Empty AWS_SECRET_ACCESS_KEY env var was found */
  emptyEnvSecret?: boolean
  /** Human-readable description */
  description: string
}

export function detectCredentialSource(): CredentialSourceInfo {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY

  // Detect set-but-empty env vars (e.g., `AWS_ACCESS_KEY_ID=` in a .env file)
  const emptyEnvKey = accessKeyId === ''
  const emptyEnvSecret = secretAccessKey === ''

  if (accessKeyId && secretAccessKey) {
    return {
      source: 'env',
      emptyEnvKey,
      emptyEnvSecret,
      description: 'environment variables (AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY)',
    }
  }

  const profile = resolveProfileName()
  const usesProcess = profileCredentialProcess({ profile }) !== null

  if (usesProcess || existsSync(sharedCredentialsPath())) {
    return {
      source: 'file',
      profile,
      emptyEnvKey,
      emptyEnvSecret,
      description: usesProcess
        ? `credential_process of ~/.aws/config (profile: ${profile})`
        : `~/.aws/credentials (profile: ${profile})`,
    }
  }

  return {
    source: 'ec2',
    emptyEnvKey,
    emptyEnvSecret,
    description: 'EC2 instance metadata service (IMDSv2)',
  }
}
