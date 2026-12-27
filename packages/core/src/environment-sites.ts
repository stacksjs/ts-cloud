import type { CloudConfig, EnvironmentSiteOverride, SiteConfig } from './types'

/**
 * The sites as `environment` deploys them: each site with that environment's
 * `sites` override applied (`env` merged over the site's, `preStart`,
 * `queues`, `scheduler` and `daemons` replaced). Sites the environment does
 * not name are the configured ones, unchanged. An override for a site that is
 * not configured is an error rather than silently nothing: it is a typo, and
 * the replica it was meant for would otherwise run the primary's processes.
 */
export function sitesForEnvironment(config: Pick<CloudConfig, 'sites' | 'environments'>, environment?: string): Record<string, SiteConfig> {
  const sites = config.sites ?? {}
  const overrides = (environment ? config.environments?.[environment]?.sites : undefined) ?? {}
  const unknown = Object.keys(overrides).filter(name => !(name in sites))
  if (unknown.length > 0)
    throw new Error(`environments.${environment}.sites names ${unknown.map(name => `'${name}'`).join(', ')}, which ${unknown.length === 1 ? 'is not a configured site' : 'are not configured sites'} (sites: ${Object.keys(sites).join(', ') || 'none'})`)
  if (Object.keys(overrides).length === 0)
    return sites
  return Object.fromEntries(Object.entries(sites).map(([name, site]) => {
    const override: EnvironmentSiteOverride | undefined = overrides[name]
    if (!site || !override)
      return [name, site]
    const { env, ...processes } = override
    const merged: SiteConfig = { ...site, ...processes }
    if (env)
      merged.env = { ...site.env, ...env }
    return [name, merged]
  }))
}
