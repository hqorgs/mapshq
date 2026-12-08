import { existsSync, rmSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Extract from '../Models/Extract'

/** Remove expired custom PMTiles extract files from storage and mark rows expired (#171). */
export async function pruneExpiredExtracts(now = new Date()): Promise<{ pruned: number }> {
  const rows = await Extract.where('status', 'ready').get()
  let pruned = 0
  for (const row of rows) {
    if (row.prebuilt) continue
    if (!row.expiresAt) continue
    const expMs = Date.parse(row.expiresAt)
    if (!Number.isFinite(expMs) || expMs > now.getTime()) continue
    if (row.storagePath && existsSync(row.storagePath))
      rmSync(row.storagePath, { force: true })
    await Extract.where('id', row.id).update({ status: 'expired', storagePath: undefined })
    pruned++
  }
  if (pruned > 0)
    log.info(`[extracts] pruned ${pruned} expired custom extract(s)`)
  return { pruned }
}

export default new Job({
  name: 'PruneExtractsJob',
  description: 'Delete expired custom PMTiles extracts from storage (#171)',
  queue: 'default',
  tries: 1,
  async handle() {
    return await pruneExpiredExtracts()
  },
})
