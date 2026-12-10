import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Administrative & postcode boundary metadata and GeoJSON polygons (#184).
 */
export default defineModel({
  name: 'Boundary',
  table: 'boundaries',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useTimestamps: true,
  },
  indexes: [
    { name: 'boundaries_boundary_id_unique', columns: ['boundary_id'], unique: true },
    { name: 'boundaries_country_level_idx', columns: ['country', 'level'] },
  ],
  attributes: {
    boundaryId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.string().min(3).max(128) },
    },
    level: {
      fillable: true,
      validation: { rule: schema.string().min(2).max(40) },
    },
    name: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(200) },
    },
    isoCode: {
      fillable: true,
      validation: { rule: schema.string().max(32).optional() },
    },
    parentId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.string().max(128).optional() },
    },
    country: {
      fillable: true,
      validation: { rule: schema.string().min(2).max(2) },
    },
    sourceSlug: {
      fillable: true,
      validation: { rule: schema.string().min(2).max(80) },
    },
    licenseName: {
      fillable: true,
      validation: { rule: schema.string().min(2).max(120) },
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
    geometry: {
      fillable: true,
      validation: { rule: schema.string().min(2) },
    },
  },
})
