import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const DEVICE_PLATFORMS = ['ios', 'android'] as const
export type DevicePlatform = typeof DEVICE_PLATFORMS[number]

/**
 * Registered iOS / Android companion app push device (#137).
 * Tokens belong to a user and active team so quota-threshold and StatusHQ
 * incident alerts deliver only to devices the user opted in.
 */
export default defineModel({
  name: 'Device',
  table: 'devices',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['User', 'Team'],

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'devices_platform_token_unique', columns: ['platform', 'token'], unique: true },
    { name: 'devices_user_team_index', columns: ['user_id', 'team_id'] },
  ],

  attributes: {
    userId: { required: true, fillable: true, validation: { rule: schema.number() } },
    teamId: { required: true, fillable: true, validation: { rule: schema.number() } },
    platform: { required: true, fillable: true, validation: { rule: schema.enum(['ios', 'android']) } },
    token: { required: true, fillable: true, validation: { rule: schema.string().min(16).max(512) } },
    appVersion: { required: false, fillable: true, validation: { rule: schema.string().max(40).optional() } },
    alertsQuota: { required: false, fillable: true, default: true, validation: { rule: schema.boolean() } },
    alertsIncidents: { required: false, fillable: true, default: true, validation: { rule: schema.boolean() } },
    lastSeenAt: { required: false, fillable: true, validation: { rule: schema.string().max(40).optional() } },
  },
} as const)
