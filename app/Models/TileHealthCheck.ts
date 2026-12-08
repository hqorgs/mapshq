import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const TILE_HEALTH_STATUSES = ['ok', 'degraded', 'failed'] as const
export type TileHealthStatus = typeof TILE_HEALTH_STATUSES[number]

/**
 * History of scheduled tile freshness and validity checks (#170).
 */
export default defineModel({
  name: 'TileHealthCheck',
  table: 'tile_health_checks',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useTimestamps: true,
  },
  attributes: {
    status: {
      fillable: true,
      validation: { rule: schema.enum([...TILE_HEALTH_STATUSES]) },
    },
    planetDate: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    ageDays: {
      fillable: true,
      validation: { rule: schema.number().optional() },
    },
    tilejsonOk: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
    layersOk: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
    lowZoomBytes: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    highZoomBytes: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    buildStatus: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    reason: {
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    alertState: {
      fillable: true,
      default: 'none',
      validation: { rule: schema.enum(['none', 'raised', 'cleared']) },
    },
  },
})
