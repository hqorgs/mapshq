import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'
import { ENDPOINT_METERS, USAGE_SOURCES } from './UsageDaily'

/**
 * Upper bounds, in milliseconds, of the latency buckets a request is counted
 * in (#121). A request slower than the last bound is counted in `latencyOver`.
 * The overview's median is read from these counts, so it is exact to a bucket
 * and interpolated within it.
 */
export const LATENCY_BUCKETS_MS = [10, 25, 50, 100, 250, 500, 1000] as const

/** The column of each bucket, in the order of {@link LATENCY_BUCKETS_MS}, then the overflow. */
export const LATENCY_COLUMNS = ['latency_le10', 'latency_le25', 'latency_le50', 'latency_le100', 'latency_le250', 'latency_le500', 'latency_le1000', 'latency_over'] as const

/** `country` for a request whose country is not known. */
export const UNKNOWN_COUNTRY = 'XX'

const bucket = { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 } as const

/**
 * Requests per API key, endpoint, UTC day, response status, caller country and
 * source (#121): the overview's error rate, median latency and breakdowns by
 * status and country. Every answer a key's request got is counted, refusals
 * included, unlike `usage_daily`, which holds only billed units. Written by the
 * buffered recorder in app/Billing/request-stats.ts, never on the request path.
 * `country` is the `CF-IPCountry` Cloudflare sent, a label on the team's own
 * traffic and nothing more; `XX` when there was none.
 */
export default defineModel({
  name: 'RequestStat',
  table: 'request_stats',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'request_stats_unique', columns: ['api_key_id', 'endpoint', 'day', 'status', 'country', 'source'], unique: true },
    { name: 'request_stats_team_day', columns: ['team_id', 'day'] },
  ],

  attributes: {
    // No foreign keys, as for usage_daily: the record outlives a deleted
    // project, and a buffered count for one must still be writable.
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    projectId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    apiKeyId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    endpoint: { required: true, fillable: false, validation: { rule: schema.enum([...ENDPOINT_METERS]) }, factory: () => 'geocode_requests' },
    /** `YYYY-MM-DD`, UTC. */
    day: { required: true, fillable: false, validation: { rule: schema.string().min(10).max(10) }, factory: () => '2026-12-01' },
    status: { required: true, fillable: false, validation: { rule: schema.number().min(100).max(599) }, factory: () => 200 },
    /** ISO 3166-1 alpha-2, upper case, or `XX`. */
    country: { required: true, fillable: false, default: UNKNOWN_COUNTRY, validation: { rule: schema.string().min(2).max(2) }, factory: () => 'US' },
    source: { required: true, fillable: false, default: 'api', validation: { rule: schema.enum([...USAGE_SOURCES]) }, factory: () => 'api' },
    count: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 1 },
    /** Milliseconds, summed over `count` requests. */
    latencyTotalMs: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 20 },
    latencyLe10: bucket,
    latencyLe25: bucket,
    latencyLe50: bucket,
    latencyLe100: bucket,
    latencyLe250: bucket,
    latencyLe500: bucket,
    latencyLe1000: bucket,
    latencyOver: bucket,
  },
} as const)
