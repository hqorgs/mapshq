import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const TILESET_STATUSES = ['queued', 'building', 'ready', 'failed'] as const
export type TilesetStatus = typeof TILESET_STATUSES[number]

/**
 * Customer vector tileset built from a Dataset into a hosted PMTiles archive (#182).
 */
export default defineModel({
  name: 'Tileset',
  table: 'tilesets',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Project', 'Dataset'],
  traits: {
    useUuid: true,
    useTimestamps: true,
  },
  indexes: [
    { name: 'tilesets_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'tilesets_project_idx', columns: ['project_id'] },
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
    status: {
      fillable: true,
      default: 'queued',
      validation: { rule: schema.enum([...TILESET_STATUSES]) },
    },
    minZoom: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0).max(16) },
    },
    maxZoom: {
      fillable: true,
      default: 12,
      validation: { rule: schema.number().min(0).max(16) },
    },
    version: {
      fillable: true,
      default: 1,
      validation: { rule: schema.number().min(1) },
    },
    tileCount: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    byteSize: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    checksum: {
      fillable: true,
      validation: { rule: schema.string().max(128).optional() },
    },
    storagePath: {
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    bounds: {
      fillable: true,
      validation: { rule: schema.string().max(160).optional() },
    },
    errorMessage: {
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    rebuildsToday: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    lastRebuildDay: {
      fillable: true,
      validation: { rule: schema.string().max(16).optional() },
    },
  },
})
