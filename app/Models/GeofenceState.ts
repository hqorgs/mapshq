import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Per-subject server-side geofence crossing state with dwell debouncing (#183).
 */
export default defineModel({
  name: 'GeofenceState',
  table: 'geofence_states',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Geofence'],
  traits: {
    useTimestamps: true,
  },
  indexes: [
    { name: 'geofence_states_fence_subject_unique', columns: ['geofence_id', 'subject_id'], unique: true },
    { name: 'geofence_states_last_seen_idx', columns: ['last_seen_at'] },
  ],
  attributes: {
    teamId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.number().min(1) },
    },
    subjectId: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    inside: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
    pendingInside: {
      fillable: true,
      validation: { rule: schema.boolean().optional() },
    },
    pendingSince: {
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    lastSeenAt: {
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },
  },
})
