import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * A usage notice sent (#81): a team crossed `threshold` percent of a billing
 * meter's allowance in `period`. One row per team, meter, period and
 * threshold, so a notice goes out once however often the scan runs or how
 * many processes run it: the row is claimed before the mail is sent. A
 * threshold crossed together with a higher one is recorded without its own
 * mail. Written only by app/Jobs/SendUsageNoticesJob.ts.
 */
export default defineModel({
  name: 'UsageNotice',
  table: 'usage_notices',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'usage_notices_once', columns: ['team_id', 'meter', 'period', 'threshold'], unique: true },
  ],

  attributes: {
    // No foreign key: a notice is a record of what was sent and outlives the team.
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    meter: { required: true, fillable: false, validation: { rule: schema.enum(['sessions', 'requests']) }, factory: () => 'requests' },
    /** `YYYY-MM`, UTC: the period the allowance belongs to. */
    period: { required: true, fillable: false, validation: { rule: schema.string().min(7).max(7) }, factory: () => '2026-12' },
    /** Percent of the allowance: one of `quota.noticeThresholds`. */
    threshold: { required: true, fillable: false, validation: { rule: schema.number().min(1) }, factory: () => 80 },
    /** Units used when the scan saw the crossing. */
    used: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 },
    /** Whether this threshold got its own mail; false when a higher one crossed in the same scan. */
    mailed: { required: true, fillable: false, default: false, validation: { rule: schema.boolean() }, factory: () => true },
    /** When the mail reached someone. Empty on a mailed row: it reached nobody yet, and is tried again for a day. */
    sentAt: { required: false, fillable: false, validation: { rule: schema.timestamp() }, factory: () => null },
  },
} as const)
