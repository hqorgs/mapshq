import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Individual GeoJSON feature stored inside a customer Dataset (#181).
 */
export default defineModel({
  name: 'DatasetFeature',
  table: 'dataset_features',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Dataset'],
  traits: {
    useUuid: true,
    useTimestamps: true,
  },
  indexes: [
    { name: 'dataset_features_ds_fid_unique', columns: ['dataset_id', 'feature_id'], unique: true },
    { name: 'dataset_features_bbox_idx', columns: ['dataset_id', 'min_lng', 'max_lng', 'min_lat', 'max_lat'] },
  ],
  attributes: {
    teamId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.number().min(1) },
    },
    featureId: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    geometryType: {
      fillable: true,
      validation: { rule: schema.string().min(3).max(40) },
    },
    geometry: {
      fillable: true,
      validation: { rule: schema.string().min(2) },
    },
    properties: {
      fillable: true,
      default: '{}',
      validation: { rule: schema.string().min(2) },
    },
    // Coordinates are doubles: `number()` is an integer column on PostgreSQL, which rounded every one to a whole degree.
    minLng: {
      type: 'double',
      fillable: true,
      validation: { rule: schema.number().min(-180).max(180) },
    },
    minLat: {
      type: 'double',
      fillable: true,
      validation: { rule: schema.number().min(-90).max(90) },
    },
    maxLng: {
      type: 'double',
      fillable: true,
      validation: { rule: schema.number().min(-180).max(180) },
    },
    maxLat: {
      type: 'double',
      fillable: true,
      validation: { rule: schema.number().min(-90).max(90) },
    },
    byteSize: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
  },
})
