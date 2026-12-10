import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Monthly SLA attainment measurement and credit record per team (#197).
 */
export default defineModel({
  name: 'SlaPeriod',
  table: 'sla_periods',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useTimestamps: true,
  },
  indexes: [
    { name: 'sla_periods_team_month_unique', columns: ['team_id', 'month'], unique: true },
  ],
  attributes: {
    teamId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.number().min(1) },
    },
    /** `YYYY-MM` */
    month: {
      fillable: true,
      validation: { rule: schema.string().min(7).max(7) },
    },
    tier: {
      fillable: true,
      validation: { rule: schema.string().min(2).max(32) },
    },
    // Doubles: `float()` alone is `real` on PostgreSQL, four bytes, which
    // cannot hold 99.95 exactly and would shift the credit boundaries.
    targetAvailability: {
      type: 'double',
      fillable: true,
      validation: { rule: schema.float().min(0).max(100) },
    },
    measuredAvailability: {
      type: 'double',
      fillable: true,
      validation: { rule: schema.float().min(0).max(100) },
    },
    // The month's suggest p95 (#111); unset when no suggest request was measured.
    p95LatencyMs: {
      fillable: true,
      validation: { rule: schema.number().min(0).optional() },
    },
    creditPercent: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0).max(100) },
    },
    creditCents: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    appliedAt: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    // What reached the team's Stripe balance for this month, and the last balance transaction (#197).
    appliedCents: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    creditReference: {
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
  },
})
