import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

const bucket = { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 } as const

/**
 * Every `/v1` answer, per five-minute window and route (#111): how many,
 * how many were server errors, and their latency in the buckets of
 * `request_stats` (`LATENCY_BUCKETS_MS`). Burn-rate alerts and the monthly
 * SLA read these; `request_stats` is per day, too coarse to tell an outage
 * from a bad afternoon. No team, key or caller: an aggregate of the service.
 * Written by the buffered recorder in app/Billing/request-stats.ts.
 */
export default defineModel({
  name: 'RequestWindow',
  table: 'request_windows',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'request_windows_unique', columns: ['window_start', 'route'], unique: true },
  ],

  attributes: {
    /** The window's first minute, UTC: `YYYY-MM-DDTHH:MM`, on a five-minute boundary. */
    windowStart: { required: true, fillable: false, validation: { rule: schema.string().min(16).max(16) }, factory: () => '2026-12-01T00:00' },
    /** The route without any id after it: `/v1/suggest`, `/v1/retrieve`. */
    route: { required: true, fillable: false, validation: { rule: schema.string().min(1).max(64) }, factory: () => '/v1/suggest' },
    count: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 1 },
    /** Answers of 500 and above. */
    errors: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 },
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
