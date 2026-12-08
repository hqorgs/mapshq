import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const EXPORT_TYPES = ['usage_by_day', 'usage_by_key', 'invoices', 'batch_results'] as const
export type ExportType = typeof EXPORT_TYPES[number]

export const EXPORT_FORMATS = ['csv', 'json'] as const
export type ExportFormat = typeof EXPORT_FORMATS[number]

export const EXPORT_STATUSES = ['queued', 'running', 'ready', 'failed', 'expired'] as const
export type ExportStatus = typeof EXPORT_STATUSES[number]

/**
 * Customer usage, invoice, and batch result data export job record (#185).
 */
export default defineModel({
  name: 'Export',
  table: 'exports',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Project'],
  traits: {
    useUuid: true,
    useTimestamps: true,
  },
  indexes: [
    { name: 'exports_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'exports_project_status', columns: ['project_id', 'status'] },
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
    type: {
      fillable: true,
      validation: { rule: schema.enum([...EXPORT_TYPES]) },
    },
    format: {
      fillable: true,
      default: 'csv',
      validation: { rule: schema.enum([...EXPORT_FORMATS]) },
    },
    parameters: {
      fillable: true,
      default: '{}',
      validation: { rule: schema.string().min(2) },
    },
    status: {
      fillable: true,
      default: 'queued',
      validation: { rule: schema.enum([...EXPORT_STATUSES]) },
    },
    rowCount: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    byteSize: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    storagePath: {
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    expiresAt: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    errorMessage: {
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
  },
})
