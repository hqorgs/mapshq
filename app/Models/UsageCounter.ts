import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Per-owner monthly billing usage counters for `@stacksjs/hq/meter`.
 * One row per (owner, meter, period); upserts converge on the unique index.
 */
export default defineModel({
  name: 'UsageCounter',
  table: 'usage_counters',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'usage_counters_owner_meter_period_unique', columns: ['owner', 'meter', 'period'], unique: true },
  ],

  attributes: {
    owner: { required: true, fillable: true, validation: { rule: schema.string().max(191) } },
    meter: { required: true, fillable: true, validation: { rule: schema.string().max(64) } },
    period: { required: true, fillable: true, validation: { rule: schema.string().max(16) } },
    used: { type: 'bigint', required: true, fillable: true, default: 0, validation: { rule: schema.number().integer() } },
  },
} as const)
