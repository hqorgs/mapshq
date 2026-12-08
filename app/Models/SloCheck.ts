import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * One SLO evaluation per five-minute window (#111, app/Slo/slo.ts): whether
 * the API site said it was ready, which readiness probes failed if not, how
 * long the oldest runnable job had waited, and the alerts firing after it.
 * A window with no row was not evaluated, which the SLO counts as down: the
 * scheduler and the box it runs on were not there to look.
 */
export default defineModel({
  name: 'SloCheck',
  table: 'slo_checks',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'slo_checks_window_unique', columns: ['window_start'], unique: true },
  ],

  attributes: {
    /** The window's first minute, UTC: `YYYY-MM-DDTHH:MM`, on a five-minute boundary. */
    windowStart: { required: true, fillable: true, validation: { rule: schema.string().min(16).max(16) }, factory: () => '2026-12-01T00:00' },
    ready: { required: true, fillable: true, default: false, validation: { rule: schema.boolean() }, factory: () => true },
    /** The failing readiness probes, comma separated, or `unreachable` / `timeout` when the API did not answer. */
    failing: { fillable: true, validation: { rule: schema.string().max(500).optional() }, factory: () => '' },
    /** Minutes the oldest runnable job had waited; 0 when none was waiting. */
    queueWaitMinutes: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 },
    /** The alerts firing after this evaluation, comma separated. */
    firing: { fillable: true, validation: { rule: schema.string().max(500).optional() }, factory: () => '' },
  },
} as const)
