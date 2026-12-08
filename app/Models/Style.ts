import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Hosted and team-owned map styles (#162, #169).
 *
 * Built-in styles (`owner: 'builtin'`, `slug: 'light' | 'dark'`) are generated
 * from ts-maps by `buddy maps:styles:build`; custom styles belong to a team,
 * carry draft and published documents, and keep immutable snapshots in
 * `StyleVersion`.
 */
export default defineModel({
  name: 'Style',
  table: 'styles',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useUuid: true,
    useTimestamps: true,
  },
  belongsTo: ['Team'],
  attributes: {
    owner: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(80) },
    },
    slug: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(80) },
    },
    name: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    baseStyle: {
      fillable: true,
      default: 'light',
      validation: { rule: schema.enum(['light', 'dark', 'custom']) },
    },
    version: {
      fillable: true,
      default: 1,
      validation: { rule: schema.number().min(1) },
    },
    visibility: {
      fillable: true,
      default: 'private',
      validation: { rule: schema.enum(['public', 'private']) },
    },
    status: {
      fillable: true,
      default: 'draft',
      validation: { rule: schema.enum(['draft', 'published']) },
    },
    document: {
      fillable: true,
      validation: { rule: schema.string().min(2) },
    },
    publishedDocument: {
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
    contentHash: {
      fillable: true,
      validation: { rule: schema.string().min(8).max(128) },
    },
    tsMapsVersion: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    storagePath: {
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
  },
})
