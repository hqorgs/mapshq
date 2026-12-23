import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const ENDPOINT_METERS = [
  'suggest_sessions',
  'geocode_requests',
  'geocode_permanent',
  'reverse_requests',
  'verify_requests',
  'batch_rows',
  'postcode_requests',
  'timezone_requests',
  'boundary_requests',
  'tilequery_requests',
  'static_maps',
  'directions',
  'matrix_elements',
  'isochrone_contours',
  'match',
  'optimize_stops',
  'elevation',
  'navigation',
  'geofence_evaluations',
  'ip_requests',
] as const

/**
 * Where a unit was spent: a client calling `/v1` (`api`), or a team member in
 * the dashboard playground with one of the project's keys (`playground`,
 * #124). Both are billed alike; the label lets the usage breakdown tell them
 * apart.
 */
export const USAGE_SOURCES = ['api', 'playground'] as const
export type UsageSource = typeof USAGE_SOURCES[number]

/**
 * Billable units per API key, endpoint meter and UTC day (#75), for the
 * dashboard's breakdown. Written only by the daily counter in
 * app/Billing/meter.ts, through its buffered flush; never on the request path.
 * A day's rows for a team sum to what the team's monthly counters gained that
 * day. The team and project are the key's, copied so a team's breakdown is one
 * indexed read; a key never changes project and a project never changes team.
 * One row per source as well (`USAGE_SOURCES`).
 */
export default defineModel({
  name: 'UsageDaily',
  table: 'usage_daily',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'usage_daily_key_meter_day_source_unique', columns: ['api_key_id', 'meter', 'day', 'source'], unique: true },
    { name: 'usage_daily_team_day', columns: ['team_id', 'day'] },
  ],

  attributes: {
    // No foreign keys: usage is a billing record and outlives a deleted
    // project, and a unit buffered for one must still be writable.
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    projectId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    apiKeyId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    meter: { required: true, fillable: false, validation: { rule: schema.enum([...ENDPOINT_METERS]) }, factory: () => 'suggest_sessions' },
    /** `YYYY-MM-DD`, UTC. */
    day: { required: true, fillable: false, validation: { rule: schema.string().min(10).max(10) }, factory: () => '2026-12-01' },
    source: { required: true, fillable: false, default: 'api', validation: { rule: schema.enum([...USAGE_SOURCES]) }, factory: () => 'api' },
    count: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 0, max: 1000 }) },
  },
} as const)
