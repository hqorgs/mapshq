import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'
import mapshq from '../../config/mapshq'

export const ABUSE_ACTIONS = ['flagged', 'throttled', 'suspended'] as const
export type AbuseAction = typeof ABUSE_ACTIONS[number]

/**
 * A window in which a key's queries looked like enumeration (#67), with the
 * score, each signal's part and what was done about it. One row per key and
 * window, so the scan can run on every process without acting twice. Written
 * only by app/Security/abuse.ts; the counts behind it never held query text.
 */
export default defineModel({
  name: 'AbuseSignal',
  table: 'abuse_signals',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
    // Kept a year, then deleted by the framework's daily retention run
    // (`gdpr/prune`, #112, config/mapshq.ts privacy.retention.abuseSignalsDays).
    gdpr: {
      basis: 'legitimate_interests',
      purpose: 'Detecting and stopping scraping and enumeration (#67)',
      retention: { days: mapshq.privacy.retention.abuseSignalsDays, action: 'delete' },
    },
  },

  indexes: [
    { name: 'abuse_signals_once', columns: ['api_key_id', 'window_start'], unique: true },
  ],

  attributes: {
    // No foreign keys: the record outlives a revoked key or a deleted team.
    apiKeyId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    /** When the scored window began, ISO 8601 UTC. */
    windowStart: { required: true, fillable: false, validation: { rule: schema.string().max(32) }, factory: () => '2026-12-04T10:00:00.000Z' },
    requests: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 500 },
    /** 0 to 1. */
    // A double: `float()` alone is `real` on PostgreSQL, four bytes, so 0.93 read back as 0.9300000071525574.
    score: { type: 'double', required: true, fillable: false, default: 0, validation: { rule: schema.float().min(0).max(1) }, factory: () => 0.8 },
    /** Each signal's value before weighting, and the window's counters: `{ signals: {...}, counts: {...} }`. */
    breakdown: { required: true, fillable: false, validation: { rule: schema.json() }, factory: () => JSON.stringify({ signals: {}, counts: {} }) },
    action: { required: true, fillable: false, validation: { rule: schema.enum([...ABUSE_ACTIONS]) }, factory: () => 'flagged' },
  },
} as const)
