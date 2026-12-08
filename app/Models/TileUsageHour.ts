import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Tile traffic per API key and UTC hour (#160), collected from the
 * `MAPSHQ_TILE_USAGE` Analytics Engine dataset the tiles Worker writes to
 * (app/Tiles/usage.ts). Each row holds the whole hour's counts as last read,
 * and collecting an hour again replaces them rather than adding: a retried or
 * repeated collection never counts twice, and a late data point is picked up
 * the next time the hour is read.
 *
 * Counts are Analytics Engine's sampled estimates, `SUM(_sample_interval)`.
 * A request counts when the Worker served it (200, 204, 206 or 304); refusals
 * are never counted. The team and project are the key's, copied as in
 * `usage_daily`, and there are no foreign keys for the same reason.
 */
export default defineModel({
  name: 'TileUsageHour',
  table: 'tile_usage_hours',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'tile_usage_hours_key_hour_unique', columns: ['api_key_id', 'hour'], unique: true },
    { name: 'tile_usage_hours_team_hour', columns: ['team_id', 'hour'] },
  ],

  attributes: {
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    projectId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    apiKeyId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    /** The hour's start, `YYYY-MM-DDTHH`, UTC. */
    hour: { required: true, fillable: false, validation: { rule: schema.string().min(13).max(13) }, factory: () => '2026-12-01T00' },
    /** Vector tiles served, empty (204) ones included. */
    tiles: { type: 'bigint', required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 100 },
    /** TileJSON documents served. Counted, not billed. */
    tilejson: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 1 },
    /** Body bytes sent, as stored (compressed tiles count compressed). */
    bytes: { type: 'bigint', required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 50_000 },
  },
} as const)
