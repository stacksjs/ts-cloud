/**
 * `account:apply`: converge the AWS account side of a project that does not
 * own its box (see src/drivers/aws/account.ts): buckets, alarms and budgets
 * every time, IAM identities with `--identities`.
 */
import type { CLI } from '@stacksjs/clapp'
import type { CloudConfig } from '@ts-cloud/core'
import type { AccountApi, AccountApplyResult } from '../../src/drivers/aws/account'
import { writeFileSync } from 'node:fs'
import process from 'node:process'
import * as output from '../../src/utils/cli'
import { AccountApplyError, applyAwsAccount, awsAccountApi, hasAccountDeclarations } from '../../src/drivers/aws/account'
import { loadValidatedConfig } from './shared'

export interface AccountApplyCommandOptions {
  env?: string
  host?: string
  identities?: boolean
  rotate?: string[]
  credentialsOut?: string
  dryRun?: boolean
  api?: () => Promise<AccountApi>
  log?: (line: string) => void
  warn?: (line: string) => void
  writeFile?: (path: string, body: string) => void
}

/** The address alarms find the instance by: `--host`, else the first `ssh.hosts` entry. */
export function accountHostAddress(config: CloudConfig, host?: string): string | undefined {
  if (host) return host
  const hosts = (config as { ssh?: { hosts?: Array<{ host?: string }> } }).ssh?.hosts
  return hosts?.[0]?.host
}

/**
 * Apply the declarations. A new access key's secret goes only to
 * `credentialsOut`, a file created with mode 0600 or `-` for stdout, as JSON
 * keyed by identity name. It is never logged.
 */
export async function accountApplyCommand(config: CloudConfig, options: AccountApplyCommandOptions = {}): Promise<AccountApplyResult | null> {
  const log = options.log ?? output.info
  const warn = options.warn ?? output.warn
  if (!hasAccountDeclarations(config, { identities: options.identities })) {
    log('Nothing to apply: no infrastructure.storage, budget(s), identities or compute.monitoring.alarms declared.')
    return null
  }
  let result: AccountApplyResult
  try {
    result = await applyAwsAccount(await (options.api ?? awsAccountApi)(), config, {
    environment: options.env ?? 'production',
    hostAddress: accountHostAddress(config, options.host),
    identities: options.identities,
    rotate: options.rotate,
    canStoreKeys: Boolean(options.credentialsOut),
    dryRun: options.dryRun,
    log: line => log(options.dryRun ? `would converge ${line}` : line),
    warn,
  })
  }
  catch (error) {
    // A key made before the failure has no other copy of its secret.
    if (error instanceof AccountApplyError && error.result.keys.length) storeKeys(error.result, options, log)
    throw error
  }
  storeKeys(result, options, log)
  return result
}

function storeKeys(result: AccountApplyResult, options: AccountApplyCommandOptions, log: (line: string) => void): void {
  if (result.keys.length && options.credentialsOut) {
    const body = `${JSON.stringify(Object.fromEntries(result.keys.map(k => [k.identity, { user: k.user, accessKeyId: k.accessKeyId, secretAccessKey: k.secretAccessKey }])), null, 2)}\n`
    if (options.credentialsOut === '-') {
      process.stdout.write(body)
    }
    else {
      const write = options.writeFile ?? ((path: string, text: string) => writeFileSync(path, text, { mode: 0o600, flag: 'wx' }))
      write(options.credentialsOut, body)
      log(`${result.keys.length} new access key(s) written to ${options.credentialsOut}; store them encrypted and delete the file`)
    }
  }
}

export function registerAccountCommands(app: CLI): void {
  app
    .command('account:apply', 'Converge buckets, budgets and alarms declared for a project that does not own its box; IAM identities with --identities')
    .option('--env <environment>', 'The environment alarms and buckets are for', { default: 'production' })
    .option('--host <address>', 'The SSH host whose EC2 instance alarms watch (default: the first ssh.hosts entry)')
    .option('--identities', 'Also converge infrastructure.identities (needs credentials allowed to manage IAM)')
    .option('--rotate <name>', 'Replace the access key of this identity (repeatable)')
    .option('--credentials-out <file>', 'Where new access keys go: a file created with mode 0600, or - for stdout')
    .option('--dry-run', 'Print what would change without changing anything')
    .action(async (options: { env?: string, host?: string, identities?: boolean, rotate?: string | string[], credentialsOut?: string, dryRun?: boolean }) => {
      try {
        // With `-`, stdout carries only the keys, so progress goes to stderr.
        const toStderr = options.credentialsOut === '-' ? (line: string) => { process.stderr.write(`${line}\n`) } : undefined
        await accountApplyCommand(await loadValidatedConfig(), {
          env: options.env,
          host: options.host,
          identities: options.identities,
          rotate: [options.rotate ?? []].flat().filter(Boolean),
          credentialsOut: options.credentialsOut,
          dryRun: options.dryRun,
          ...(toStderr ? { log: toStderr, warn: toStderr } : {}),
        })
      }
      catch (error) {
        output.error(error instanceof Error ? error.message : String(error))
        process.exitCode = 1
      }
    })
}
