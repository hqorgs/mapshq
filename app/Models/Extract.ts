import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const EXTRACT_STATUSES = ['queued', 'running', 'ready', 'failed', 'expired'] as const
export type ExtractStatus = typeof EXTRACT_STATUSES[number]

/**
 * Downloadable regional PMTiles basemap extract (#171).
 */
export default defineModel({
  name: 'Extract',
  table: 'extracts',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Project'],
  traits: {
    useUuid: true,
    useTimestamps: true,
  },
  indexes: [
    { name: 'extracts_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'extracts_team_status', columns: ['team_id', 'status'] },
  ],
  attributes: {
    publicId: {
      fillable: true,
      validation: { rule: schema.string().min(8).max(64) },
    },
    teamId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.number().min(1) },
    },
    region: {
      fillable: true,
      validation: { rule: schema.string().max(32).optional() },
    },
    bbox: {
      fillable: true,
      validation: { rule: schema.string().min(5).max(160) },
    },
    minZoom: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0).max(15) },
    },
    maxZoom: {
      fillable: true,
      default: 12,
      validation: { rule: schema.number().min(0).max(15) },
    },
    status: {
      fillable: true,
      default: 'queued',
      validation: { rule: schema.enum([...EXTRACT_STATUSES]) },
    },
    estimatedBytes: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    actualBytes: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    tileCount: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    storagePath: {
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    planetDate: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    expiresAt: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    prebuilt: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
    errorMessage: {
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
  },
})
