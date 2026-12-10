import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const GEOFENCE_KINDS = ['polygon', 'circle'] as const
export type GeofenceKind = typeof GEOFENCE_KINDS[number]

/**
 * Customer polygon or circle geofence evaluated against reported positions (#183).
 */
export default defineModel({
  name: 'Geofence',
  table: 'geofences',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Project'],
  traits: {
    useUuid: true,
    useTimestamps: true,
  },
  indexes: [
    { name: 'geofences_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'geofences_project_active', columns: ['project_id', 'active'] },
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
    datasetId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.number().min(1).optional() },
    },
    name: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    kind: {
      fillable: true,
      default: 'polygon',
      validation: { rule: schema.enum([...GEOFENCE_KINDS]) },
    },
    /** Polygon/MultiPolygon GeoJSON geometry or `{ center: [lng, lat], radiusMeters }` for circle. */
    geometry: {
      fillable: true,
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
    dwellSeconds: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0).max(3600) },
    },
    metadata: {
      fillable: true,
      default: '{}',
      validation: { rule: schema.string().min(2) },
    },
    active: {
      fillable: true,
      default: true,
      validation: { rule: schema.boolean() },
    },
  },
})
