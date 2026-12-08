import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * A project under a team (#69): what API keys belong to and usage is
 * reported by. Archiving keeps the row and its usage history; the keys it
 * owns are disabled (with the ApiKey model, stacksjs/stacks#3555).
 */
export default defineModel({
  name: 'Project',
  table: 'projects',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Team'],

  traits: {
    useUuid: true,
    useTimestamps: true,
    useSeeder: { count: 3 },
    // Who changed which project (#85). The old/new diff trail (`useAudit`) joins once the
    // framework creates its table (stacksjs/stacks#3591).
    useActivityLog: true,
  },

  indexes: [{ name: 'projects_team_slug_unique', columns: ['team_id', 'slug'], unique: true }],

  attributes: {
    name: { required: true, fillable: true, validation: { rule: schema.string().min(1).max(100) }, factory: faker => faker.commerce.productName() },
    slug: { required: true, fillable: true, validation: { rule: schema.string().min(1).max(100) }, factory: faker => faker.helpers.slugify(faker.lorem.words(2)).toLowerCase() },
    archivedAt: { required: false, fillable: true, validation: { rule: schema.timestamp() }, factory: () => null },
    // What a batch geocoding job of this project tells the team when it ends
    // (#143), unless the job's own `notify` says otherwise.
    batchEmail: { required: false, fillable: true, default: true, validation: { rule: schema.boolean() }, factory: () => true },
    batchWebhook: { required: false, fillable: true, default: true, validation: { rule: schema.boolean() }, factory: () => true },
    // Data residency region (#200): 'global' or 'eu' (eu.api.mapshq.org only).
    region: { required: false, fillable: true, default: 'global', validation: { rule: schema.string().min(2).max(16) }, factory: () => 'global' },
    // Optional dedicated instance binding (#198): keys of this project work only on this instance.
    dedicatedInstanceId: { required: false, fillable: true, foreignKey: false, validation: { rule: schema.string().max(64).optional() }, factory: () => null },
  },
} as const)
