import type { CLI } from '@stacksjs/clapp'
import type { EnvironmentType } from '@ts-cloud/core'
import process from 'node:process'
import { resolveProjectStackName } from '@ts-cloud/core'
import { createCloudDriver } from '../../src/drivers'
import { latestRpxVersion, upgradeRpxGateway } from '../../src/drivers/shared/compute-ops'
import * as cli from '../../src/utils/cli'
import { loadValidatedConfig } from './shared'

export function registerGatewayCommands(app: CLI): void {
  app
    .command('gateway:upgrade [version]', 'Upgrade the rpx gateway, and put the old one back if any site answers worse')
    .option('--env <env>', 'Environment', { default: 'production' })
    .option('--shared', 'Allow it on a server another project owns, for every site there')
    .option('--yes', 'Upgrade without prompting')
    .action(async (version?: string, options?: { env?: string, shared?: boolean, yes?: boolean, dryRun?: boolean }) => {
      try {
        const config = await loadValidatedConfig()
        const environment = (options?.env || 'production') as EnvironmentType
        const target = version ?? await latestRpxVersion()
        if (options?.dryRun) {
          cli.info(`Would upgrade the gateway for ${config.cloud?.attachTo ?? config.project.slug}/${environment} to rpx ${target}`)
          return
        }
        if (!options?.yes && !await cli.confirm(`Upgrade the gateway to rpx ${target}? Every site on the server is cut off for a moment.`, false)) return
        const result = await upgradeRpxGateway({
          driver: createCloudDriver({ config }),
          slug: config.project.slug,
          environment,
          attachTo: config.cloud?.attachTo,
          stackName: resolveProjectStackName(config, environment),
          region: config.project.region,
          logger: cli,
        }, { version: target, shared: options?.shared })
        if (!result.success) throw new Error(result.error || 'The gateway upgrade failed')
        cli.success(`The gateway runs rpx ${target}`)
      }
      catch (error) {
        cli.error(error instanceof Error ? error.message : String(error))
        process.exitCode = 1
      }
    })
}
