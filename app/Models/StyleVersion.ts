import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Immutable version snapshot of a built-in or custom map style (#162, #169).
 */
export default defineModel({
  name: 'StyleVersion',
  table: 'style_versions',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useTimestamps: true,
  },
  belongsTo: ['Style'],
  attributes: {
    version: {
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    document: {
      fillable: true,
      validation: { rule: schema.string().min(2) },
    },
    contentHash: {
      fillable: true,
      validation: { rule: schema.string().min(8).max(128) },
    },
    tsMapsVersion: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    note: {
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
  },
})
