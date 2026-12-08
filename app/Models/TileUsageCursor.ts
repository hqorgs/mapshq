import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * How far tile usage has been collected (#160, app/Tiles/usage.ts): one row
 * per source. `collectedUntil` is the start of the first hour not yet known
 * to be complete; every collection reads from there (or from its look-back,
 * whichever is earlier), so a collector that was down catches up, and the
 * hour still in progress is read again until it has closed.
 */
export default defineModel({
  name: 'TileUsageCursor',
  table: 'tile_usage_cursors',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'tile_usage_cursors_source_unique', columns: ['source'], unique: true },
  ],

  attributes: {
    /** Where the counts come from: `analytics_engine`. */
    source: { required: true, fillable: false, validation: { rule: schema.string().min(1).max(64) }, factory: () => 'analytics_engine' },
    /** ISO 8601, on the hour, UTC. */
    collectedUntil: { required: true, fillable: false, validation: { rule: schema.string().min(20).max(32) }, factory: () => '2026-12-01T00:00:00.000Z' },
  },
} as const)
