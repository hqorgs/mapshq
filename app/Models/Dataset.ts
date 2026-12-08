import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Customer-owned GeoJSON feature collection (#181).
 */
export default defineModel({
  name: 'Dataset',
  table: 'datasets',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Project'],
  traits: {
    useUuid: true,
    useTimestamps: true,
    useAudit: true,
  },
  indexes: [
    { name: 'datasets_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'datasets_project_idx', columns: ['project_id'] },
  ],
  attributes: {
    publicId: {
      fillable: true,
      validation: { rule: schema.string().min(6).max(64) },
    },
    teamId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.number().min(1) },
    },
    name: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    description: {
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    featureCount: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    byteSize: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
  },
})
