import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const CORRECTION_KINDS = ['wrong_position', 'wrong_details', 'missing', 'should_not_exist'] as const
export type CorrectionKind = typeof CORRECTION_KINDS[number]

export const CORRECTION_STATUSES = ['pending', 'accepted', 'rejected', 'needs_info'] as const
export type CorrectionStatus = typeof CORRECTION_STATUSES[number]

/**
 * Customer or end-user address correction report (#152).
 *
 * Submitted via `POST /v1/feedback`, reviewed in the admin moderation queue
 * (`resources/views/admin/corrections.stx`), and exported as the highest-priority
 * `mapshq-corrections` build overlay once accepted (`app/Jobs/ExportCorrectionsJob.ts`).
 */
export default defineModel({
  name: 'Correction',
  table: 'corrections',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Project'],

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'corrections_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'corrections_status_country', columns: ['status', 'country'] },
    { name: 'corrections_key_fingerprint', columns: ['api_key_id', 'fingerprint'] },
  ],

  attributes: {
    publicId: { required: true, fillable: false, validation: { rule: schema.string().min(10).max(64) }, factory: () => 'cor_0000000000000000' },
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    projectId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    apiKeyId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    featureId: { required: false, fillable: true, validation: { rule: schema.string().max(160) }, factory: () => null },
    kind: { required: true, fillable: true, validation: { rule: schema.enum([...CORRECTION_KINDS]) }, factory: () => 'wrong_position' },
    status: { required: true, fillable: false, default: 'pending', validation: { rule: schema.enum([...CORRECTION_STATUSES]) }, factory: () => 'pending' },
    country: { required: true, fillable: true, validation: { rule: schema.string().min(2).max(2) }, factory: () => 'US' },
    // Coordinates are doubles: `number()` is an integer column on PostgreSQL, which rounded every one to a whole degree.
    currentLat: { type: 'double', required: false, fillable: true, validation: { rule: schema.number().min(-90).max(90) }, factory: () => null },
    currentLng: { type: 'double', required: false, fillable: true, validation: { rule: schema.number().min(-180).max(180) }, factory: () => null },
    proposedLat: { type: 'double', required: false, fillable: true, validation: { rule: schema.number().min(-90).max(90) }, factory: () => null },
    proposedLng: { type: 'double', required: false, fillable: true, validation: { rule: schema.number().min(-180).max(180) }, factory: () => null },
    proposedHouseNumber: { required: false, fillable: true, validation: { rule: schema.string().max(32) }, factory: () => null },
    proposedStreet: { required: false, fillable: true, validation: { rule: schema.string().max(200) }, factory: () => null },
    proposedUnit: { required: false, fillable: true, validation: { rule: schema.string().max(64) }, factory: () => null },
    proposedCity: { required: false, fillable: true, validation: { rule: schema.string().max(120) }, factory: () => null },
    proposedRegion: { required: false, fillable: true, validation: { rule: schema.string().max(120) }, factory: () => null },
    proposedPostcode: { required: false, fillable: true, validation: { rule: schema.string().max(32) }, factory: () => null },
    note: { required: false, fillable: true, validation: { rule: schema.string().max(1000) }, factory: () => null },
    contactEmail: { required: false, fillable: true, validation: { rule: schema.string().max(255) }, factory: () => null },
    fingerprint: { required: true, fillable: false, validation: { rule: schema.string().min(16).max(64) }, factory: () => '0'.repeat(64) },
    flaggedAbuse: { required: true, fillable: false, default: false, validation: { rule: schema.boolean() }, factory: () => false },
    reviewerId: { required: false, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => null },
    decisionNote: { required: false, fillable: false, validation: { rule: schema.string().max(1000) }, factory: () => null },
    reviewedAt: { required: false, fillable: false, validation: { rule: schema.timestamp() }, factory: () => null },
    appliedRelease: { required: false, fillable: false, validation: { rule: schema.string().max(64) }, factory: () => null },
  },
} as const)
