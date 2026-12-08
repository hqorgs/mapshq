import { existsSync, rmSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Export from '../Models/Export'

/** Delete expired export files from storage and mark rows expired (#185). */
export async function pruneExpiredExports(now = new Date()): Promise<{ pruned: number }> {
  const rows = await Export.where('status', 'ready').get()
  let pruned = 0
  for (const row of rows) {
    if (!row.expiresAt) continue
    const expMs = Date.parse(row.expiresAt)
    if (!Number.isFinite(expMs) || expMs > now.getTime()) continue
    if (row.storagePath && existsSync(row.storagePath))
      rmSync(row.storagePath, { force: true })
    await Export.where('id', row.id).update({ status: 'expired', storagePath: undefined })
    pruned++
  }
  if (pruned > 0)
    log.info(`[exports] pruned ${pruned} expired export file(s)`)
  return { pruned }
}

export default new Job({
  name: 'PruneExportsJob',
  description: 'Remove expired customer export files from storage (#185)',
  queue: 'default',
  tries: 1,
  async handle() {
    return await pruneExpiredExports()
  },
})
