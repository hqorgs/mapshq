import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * A batch geocoding job (#142, `POST /v1/batch`, ADR 0004).
 *
 * The rows a customer submitted are written to `input_path` (NDJSON, one row
 * per line) before the job is queued, and app/Jobs/GeocodeBatchJob.ts appends
 * one result line per row to `result_path`, so a worker that dies part way
 * resumes from the last complete line instead of starting again, and nothing
 * holds a whole batch in memory.
 *
 * Every row is admitted against the team's monthly allowance up front, all or
 * none (`admission`, the counted part of the meter's admission, plain JSON):
 * a job that fails for good gives back the rows it never ran, and a job
 * cancelled while running gives back the rest. `billed_day` is the UTC day the
 * rows were recorded in the per-key daily breakdown, which gets the same
 * refund. Written only by app/Search/batch.ts.
 */
export default defineModel({
  name: 'GeocodeBatch',
  table: 'geocode_batches',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'geocode_batches_public_id', columns: ['public_id'], unique: true },
    { name: 'geocode_batches_team_status', columns: ['team_id', 'status'] },
  ],

  attributes: {
    /** `batch_` and 32 hex characters: the id the API shows. */
    publicId: { required: true, fillable: false, validation: { rule: schema.string().min(22).max(70) }, factory: () => 'batch_00000000000000000000000000000000' },
    // No foreign keys: a batch is pruned on its own schedule and its refund must work after a key is revoked.
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    projectId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    apiKeyId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    status: { required: true, fillable: false, default: 'queued', validation: { rule: schema.enum(['queued', 'running', 'completed', 'failed', 'cancelled']) }, factory: () => 'queued' },
    /** `search` geocodes each row like `/v1/search`; `verify` checks a structured address like `POST /v1/verify` (#142). */
    mode: { required: true, fillable: false, default: 'search', validation: { rule: schema.enum(['search', 'verify']) }, factory: () => 'search' },
    /** Whether the batch was submitted under the permanent geocoding tier (#144). */
    permanent: { required: false, fillable: false, default: false, validation: { rule: schema.boolean() }, factory: () => false },
    rows: { required: true, fillable: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    processed: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 },
    matched: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 },
    /** JSON array of upper-case ISO codes, or null for every covered country. */
    countries: { required: false, fillable: false, validation: { rule: schema.string().max(255) }, factory: () => null },
    language: { required: false, fillable: false, validation: { rule: schema.string().max(35) }, factory: () => null },
    inputPath: { required: true, fillable: false, validation: { rule: schema.string().max(1024) }, factory: () => '' },
    resultPath: { required: true, fillable: false, validation: { rule: schema.string().max(1024) }, factory: () => '' },
    /** The counted part of the quota admission (JSON), or null when the key is not billed. */
    admission: { required: false, fillable: false, validation: { rule: schema.string().max(2000) }, factory: () => null },
    /** `YYYY-MM-DD`, UTC: the day the rows were recorded under `batch_rows`. */
    billedDay: { required: false, fillable: false, validation: { rule: schema.string().min(10).max(10) }, factory: () => null },
    /** Rows already given back to the allowance. */
    refunded: { required: true, fillable: false, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 },
    error: { required: false, fillable: false, validation: { rule: schema.string().max(1000) }, factory: () => null },
    startedAt: { required: false, fillable: false, validation: { rule: schema.timestamp() }, factory: () => null },
    finishedAt: { required: false, fillable: false, validation: { rule: schema.timestamp() }, factory: () => null },
    /** Whether the end of the job is emailed and sent to webhooks (#143): `notify` on submit, else the project's defaults. */
    notifyEmail: { required: false, fillable: false, default: true, validation: { rule: schema.boolean() }, factory: () => true },
    notifyWebhook: { required: false, fillable: false, default: true, validation: { rule: schema.boolean() }, factory: () => true },
    /** The `X-Webhook-Id` its `batch.completed` or `batch.failed` went out under: the dashboard lists those deliveries beside it (#143). */
    webhookMessageId: { required: false, fillable: false, validation: { rule: schema.string().max(64) }, factory: () => null },
  },
} as const)
