/**
 * A driver whose app-role target lookup answers with exactly the given boxes.
 *
 * Every deploy path finds where to ship through `findComputeTargets({ role:
 * 'app' })`. A replace deploy ships to a box that is deliberately not tagged
 * as the app box yet; pinning the lookup sends the whole, unchanged deploy
 * path there and nowhere else. Every other call reaches the driver itself.
 */
import type { CloudDriver, ComputeTarget } from '@ts-cloud/core'

export function withComputeTargets<T extends CloudDriver>(driver: T, targets: ComputeTarget[]): T {
  return new Proxy(driver, {
    get(object, property) {
      if (property === 'findComputeTargets')
        return async (options: Parameters<CloudDriver['findComputeTargets']>[0]) => (options.role ?? 'app') === 'app' ? targets : object.findComputeTargets(options)
      const value = Reflect.get(object, property, object)
      return typeof value === 'function' ? value.bind(object) : value
    },
  })
}
