import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * A temporary quota increase (#127): staff add `amount` units of a billing
 * meter to a team's allowance until `expiresAt`, with the reason they gave.
 * Active grants are added in app/Billing/entitlements.ts, which every `/v1`
 * request reads, so a grant takes effect on the next request and stops on its
 * date without a job. A grant is ended early by setting `revokedAt`, never by
 * deleting it: the row is the record of what support did.
 */
export default defineModel({
  name: 'QuotaGrant',
  table: 'quota_grants',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'quota_grants_team_expiry', columns: ['team_id', 'expires_at'] },
  ],

  attributes: {
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    meter: { required: true, fillable: false, validation: { rule: schema.enum(['sessions', 'requests']) }, factory: () => 'requests' },
    /** Units added to the allowance of each billing period the grant covers. */
    amount: { required: true, fillable: false, validation: { rule: schema.number().min(1) }, factory: () => 10_000 },
    reason: { required: true, fillable: false, validation: { rule: schema.string().min(3).max(500) }, factory: () => 'Launch week traffic' },
    /** The staff member who granted it. */
    grantedBy: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    expiresAt: { required: true, fillable: false, validation: { rule: schema.timestamp() }, factory: () => new Date(Date.now() + 7 * 86_400_000).toISOString() },
    revokedAt: { required: false, fillable: false, validation: { rule: schema.timestamp() }, factory: () => null },
    revokedBy: { required: false, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => null },
  },
} as const)
