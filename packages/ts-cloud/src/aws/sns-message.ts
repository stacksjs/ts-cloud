/**
 * Messages Amazon SNS delivers to an HTTPS endpoint: verifying that one is
 * genuine, and confirming the subscription it asks for.
 *
 * Anyone can POST to a public endpoint, so a route that acts on alarm or
 * budget notifications must check the signature before believing them. SNS
 * signs a canonical string of the message's fields with the key of an X.509
 * certificate it serves from `sns.<region>.amazonaws.com`. Verification here
 * refuses a certificate from anywhere else, a message from a topic the caller
 * did not expect, and a message older than an hour (a replay).
 *
 * @see https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html
 */
import { createPublicKey, createVerify } from 'node:crypto'

export type SnsMessageType = 'Notification' | 'SubscriptionConfirmation' | 'UnsubscribeConfirmation'

export interface SnsMessage {
  Type: SnsMessageType
  MessageId: string
  TopicArn: string
  Subject?: string
  Message: string
  Timestamp: string
  SignatureVersion: '1' | '2'
  Signature: string
  SigningCertURL: string
  /** SubscriptionConfirmation and UnsubscribeConfirmation only. */
  SubscribeURL?: string
  Token?: string
  UnsubscribeURL?: string
}

export class SnsMessageError extends Error {
  override name = 'SnsMessageError'
}

export interface VerifySnsMessageOptions {
  /** Topic ARNs the endpoint expects. Required: a message from any other topic is refused. */
  topicArns: readonly string[]
  /** Refuse a message whose Timestamp is older than this. @default 3_600_000 (one hour) */
  maxAgeMs?: number
  now?: () => number
  fetch?: (url: string) => Promise<{ ok: boolean, status: number, text: () => Promise<string> }>
}

const NOTIFICATION_FIELDS = ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'] as const
const CONFIRMATION_FIELDS = ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'] as const

/** An SNS host: `sns.<region>.amazonaws.com`, or the China partition's `.com.cn`. */
const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/

const certificates = new Map<string, string>()

/** Is this an https URL on an SNS host? Used for the signing certificate and the subscribe URL. */
export function isSnsUrl(value: string | undefined, path?: RegExp): boolean {
  if (!value) return false
  let url: URL
  try { url = new URL(value) }
  catch { return false }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && SNS_HOST.test(url.hostname) && (!path || path.test(url.pathname))
}

/** The string SNS signed: each present field as `name\nvalue\n`, in the documented order. */
export function snsStringToSign(message: SnsMessage): string {
  const fields = message.Type === 'Notification' ? NOTIFICATION_FIELDS : CONFIRMATION_FIELDS
  let text = ''
  for (const field of fields) {
    const value = message[field]
    // Subject is the one optional field; it is left out when absent.
    if (value === undefined || value === null) continue
    text += `${field}\n${value}\n`
  }
  return text
}

/** Parse a request body as an SNS message, or throw. Accepts the raw JSON text or an object. */
export function parseSnsMessage(body: unknown): SnsMessage {
  let value: unknown = body
  if (typeof body === 'string') {
    try { value = JSON.parse(body) }
    catch { throw new SnsMessageError('The body is not JSON') }
  }
  if (!value || typeof value !== 'object') throw new SnsMessageError('The body is not an SNS message')
  const m = value as Record<string, unknown>
  for (const field of ['Type', 'MessageId', 'TopicArn', 'Message', 'Timestamp', 'SignatureVersion', 'Signature', 'SigningCertURL']) {
    if (typeof m[field] !== 'string' || !m[field]) throw new SnsMessageError(`The SNS message has no ${field}`)
  }
  if (!['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'].includes(m.Type as string))
    throw new SnsMessageError(`Unknown SNS message type ${String(m.Type)}`)
  if (m.SignatureVersion !== '1' && m.SignatureVersion !== '2')
    throw new SnsMessageError(`Unsupported SNS signature version ${String(m.SignatureVersion)}`)
  if (m.Type !== 'Notification' && (typeof m.SubscribeURL !== 'string' || typeof m.Token !== 'string'))
    throw new SnsMessageError(`An SNS ${String(m.Type)} must carry SubscribeURL and Token`)
  return value as SnsMessage
}

/**
 * Verify an SNS message delivered to an HTTPS endpoint and return it parsed.
 * Throws {@link SnsMessageError} for anything that is not a genuine, recent
 * message from one of `topicArns`.
 */
export async function verifySnsMessage(body: unknown, options: VerifySnsMessageOptions): Promise<SnsMessage> {
  const message = parseSnsMessage(body)
  if (!options.topicArns.length) throw new SnsMessageError('verifySnsMessage needs the topic ARNs the endpoint accepts')
  if (!options.topicArns.includes(message.TopicArn)) throw new SnsMessageError(`Messages from ${message.TopicArn} are not accepted here`)

  const sent = Date.parse(message.Timestamp)
  const now = (options.now ?? Date.now)()
  if (!Number.isFinite(sent)) throw new SnsMessageError('The SNS message has an unreadable Timestamp')
  if (now - sent > (options.maxAgeMs ?? 3_600_000)) throw new SnsMessageError(`The SNS message is from ${message.Timestamp}, too old to accept`)

  if (!isSnsUrl(message.SigningCertURL, /\.pem$/)) throw new SnsMessageError(`The signing certificate ${message.SigningCertURL} is not served by SNS`)
  let pem = certificates.get(message.SigningCertURL)
  if (!pem) {
    const fetcher = options.fetch ?? (url => fetch(url, { redirect: 'error' }))
    const response = await fetcher(message.SigningCertURL)
    if (!response.ok) throw new SnsMessageError(`Fetching the SNS signing certificate failed with ${response.status}`)
    pem = await response.text()
    if (!/-----BEGIN (?:CERTIFICATE|PUBLIC KEY)-----/.test(pem)) throw new SnsMessageError('The SNS signing certificate is not a PEM certificate')
    certificates.set(message.SigningCertURL, pem)
  }

  const verifier = createVerify(message.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1')
  verifier.update(snsStringToSign(message), 'utf8')
  let valid = false
  try { valid = verifier.verify(createPublicKey(pem), message.Signature, 'base64') }
  catch (error) { throw new SnsMessageError(`The SNS signature could not be checked: ${(error as Error).message}`) }
  if (!valid) throw new SnsMessageError('The SNS signature does not match the message')
  return message
}

/**
 * Confirm the subscription a verified `SubscriptionConfirmation` asks for, by
 * fetching its SubscribeURL. Only an SNS URL is fetched.
 */
export async function confirmSnsSubscription(message: SnsMessage, options: { fetch?: (url: string) => Promise<{ ok: boolean, status: number }> } = {}): Promise<void> {
  if (message.Type !== 'SubscriptionConfirmation') throw new SnsMessageError(`Only a SubscriptionConfirmation is confirmed, not a ${message.Type}`)
  if (!isSnsUrl(message.SubscribeURL)) throw new SnsMessageError(`The SubscribeURL ${message.SubscribeURL} is not an SNS URL`)
  const fetcher = options.fetch ?? (url => fetch(url, { redirect: 'error' }))
  const response = await fetcher(message.SubscribeURL!)
  if (!response.ok) throw new SnsMessageError(`Confirming the SNS subscription failed with ${response.status}`)
}

/** For tests: forget cached signing certificates. */
export function clearSnsCertificateCache(): void {
  certificates.clear()
}
