#!/usr/bin/env bun
/**
 * Automatically scaffold a Stacks Buddy command (`app/Commands/EphemeralEnv.ts`)
 * that creates, lists, and deletes ephemeral environments (`stage`, `staging`,
 * `dev`, `development`) for any Stacks application.
 *
 * Usage:
 *   bun scripts/create-buddy-env-command.ts <path-to-stacks-app> [--slug <slug>] [--domain <domain>] [--type cx23] [--location nbg1] [--force]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import process from 'node:process'
import { renderBuddyEphemeralEnvCommand } from '../packages/ts-cloud/src/deploy/ephemeral-env'

function parseArgs(argv: string[]) {
  const args = argv.slice(2)
  const opts: Record<string, string | boolean> = {}
  let targetDir = process.cwd()
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--force') {
      opts.force = true
    }
    else if (a.startsWith('--') && i + 1 < args.length) {
      opts[a.slice(2)] = args[++i]
    }
    else if (!a.startsWith('-')) {
      targetDir = a
    }
  }
  return { targetDir: resolve(targetDir), opts }
}

function inferFromCloudConfig(appDir: string): { slug?: string, domain?: string } {
  const cloudConfigPath = join(appDir, 'config', 'cloud.ts')
  if (!existsSync(cloudConfigPath))
    return {}
  const src = readFileSync(cloudConfigPath, 'utf8')
  const domainMatch = src.match(/APP_DOMAIN\s*\|\|\s*['"]([a-z0-9.-]+\.[a-z]{2,})['"]/i)
    || src.match(/domain\s*:\s*['"]([a-z0-9.-]+\.[a-z]{2,})['"]/i)
  const slugMatch = src.match(/namespace\s*=\s*`([a-z0-9-]+)\$/i)
    || src.match(/slug\s*:\s*['"]([a-z0-9-]+)['"]/i)
  return {
    slug: slugMatch?.[1],
    domain: domainMatch?.[1],
  }
}

const { targetDir, opts } = parseArgs(process.argv)
const inferred = inferFromCloudConfig(targetDir)
const appSlug = String(opts.slug || inferred.slug || basename(targetDir).replace(/\./g, '-'))
const baseDomain = String(opts.domain || inferred.domain || `${appSlug}.org`)
const serverType = String(opts.type || 'cx23')
const location = String(opts.location || 'nbg1')

const commandsDir = join(targetDir, 'app', 'Commands')
const outPath = join(commandsDir, 'EphemeralEnv.ts')

if (existsSync(outPath) && !opts.force) {
  console.error(`Command already exists at ${outPath}. Re-run with --force to overwrite.`)
  process.exit(1)
}

mkdirSync(commandsDir, { recursive: true })
const content = renderBuddyEphemeralEnvCommand({
  appSlug,
  baseDomain,
  serverType,
  location,
})
writeFileSync(outPath, content, 'utf8')

console.log(`✓ Generated Buddy ephemeral environment command: ${outPath}`)
console.log(`  App slug: ${appSlug}`)
console.log(`  Domain:   ${baseDomain}`)
console.log(`  Commands: buddy env:up <stage|staging|dev|development>`)
console.log(`            buddy env:down <stage|staging|dev|development>`)
console.log(`            buddy env:list`)
