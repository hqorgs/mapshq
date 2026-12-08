import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import GeofenceState from '../Models/GeofenceState'

/** Purge geofence subject state older than the privacy retention period (#183). */
export async function pruneExpiredGeofenceStates(now = new Date()): Promise<{ pruned: number }> {
  const retentionDays = Number(config.mapshq.geofences.stateRetentionDays || 30)
  const cutoffMs = now.getTime() - retentionDays * 86_400_000
  const rows = await GeofenceState.all()
  let pruned = 0
  for (const row of rows) {
    const ts = Date.parse(String(row.lastSeenAt ?? ''))
    if (Number.isFinite(ts) && ts < cutoffMs) {
      await GeofenceState.where('id', row.id).delete()
      pruned++
    }
  }
  if (pruned > 0)
    log.info(`[geofences] pruned ${pruned} expired subject state row(s)`)
  return { pruned }
}

export default new Job({
  name: 'PruneGeofenceStateJob',
  description: 'Remove geofence subject states past the privacy retention window (#183)',
  queue: 'default',
  tries: 1,
  async handle() {
    return await pruneExpiredGeofenceStates()
  },
})
