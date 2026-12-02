/**
 * Provider-neutral reading of `compute.volumes.<key>.snapshots`: the schedule
 * and retention a volume's snapshots follow, validated once so every provider
 * sees the same answer. See `ComputeVolumeSnapshotConfig`.
 */
import type { ComputeVolumeSnapshotConfig } from '@ts-cloud/core'

/** A snapshot schedule reduced to one of the two forms providers take. */
export type VolumeSnapshotTiming =
  | { kind: 'interval', everyHours: 1 | 2 | 3 | 4 | 6 | 8 | 12 | 24, at: string }
  | { kind: 'cron', expression: string }

export type VolumeSnapshotRetention = { count: number } | { days: number }

export interface ResolvedVolumeSnapshots {
  timing: VolumeSnapshotTiming
  retention: VolumeSnapshotRetention
}

const INTERVAL_HOURS = new Set([1, 2, 3, 4, 6, 8, 12, 24])
const TIME_OF_DAY = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const CRON_FIELD = /^[0-9A-Za-z*?,/#L-]+$/

/** Validate and normalize one volume's snapshot declaration. */
export function resolveVolumeSnapshots(key: string, snapshots: ComputeVolumeSnapshotConfig): ResolvedVolumeSnapshots {
  const where = `compute.volumes.${key}.snapshots`
  if (!snapshots || typeof snapshots !== 'object') throw new Error(`${where} must be an object with schedule and retention`)
  const at = snapshots.at ?? '03:00'
  if (typeof at !== 'string' || !TIME_OF_DAY.test(at)) throw new Error(`${where}.at must be a UTC time as HH:MM, got ${JSON.stringify(at)}`)
  const [hour, minute] = at.split(':').map(Number) as [number, number]

  let timing: VolumeSnapshotTiming
  const schedule = snapshots.schedule
  if (schedule === 'hourly') timing = { kind: 'interval', everyHours: 1, at }
  else if (schedule === 'daily') timing = { kind: 'interval', everyHours: 24, at }
  else if (schedule === 'weekly') timing = { kind: 'cron', expression: `${minute} ${hour} ? * SUN *` }
  else if (schedule && typeof schedule === 'object' && 'everyHours' in schedule) {
    if (!INTERVAL_HOURS.has(schedule.everyHours)) throw new Error(`${where}.schedule.everyHours must be one of 1, 2, 3, 4, 6, 8, 12 or 24`)
    timing = { kind: 'interval', everyHours: schedule.everyHours, at }
  }
  else if (schedule && typeof schedule === 'object' && 'cron' in schedule) {
    const fields = typeof schedule.cron === 'string' ? schedule.cron.trim().split(/\s+/) : []
    if (fields.length !== 6 || !fields.every(field => CRON_FIELD.test(field)))
      throw new Error(`${where}.schedule.cron must be a six-field AWS cron body such as '0 3 ? * MON-FRI *'`)
    timing = { kind: 'cron', expression: fields.join(' ') }
  }
  else throw new Error(`${where}.schedule must be 'hourly', 'daily', 'weekly', { everyHours } or { cron }`)

  const retention = snapshots.retention as { count?: unknown, days?: unknown } | undefined
  const hasCount = retention?.count !== undefined
  const hasDays = retention?.days !== undefined
  if (!retention || hasCount === hasDays) throw new Error(`${where}.retention must give exactly one of count or days`)
  if (hasCount) {
    if (!Number.isInteger(retention.count) || (retention.count as number) < 1 || (retention.count as number) > 1000)
      throw new Error(`${where}.retention.count must be a whole number from 1 to 1000`)
    return { timing, retention: { count: retention.count as number } }
  }
  if (!Number.isInteger(retention.days) || (retention.days as number) < 1 || (retention.days as number) > 36500)
    throw new Error(`${where}.retention.days must be a whole number of days from 1 to 36500`)
  return { timing, retention: { days: retention.days as number } }
}
