import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const INSTANCE_STATUSES = ['provisioning', 'active', 'retiring', 'retired'] as const
export type InstanceStatus = typeof INSTANCE_STATUSES[number]

/**
 * Dedicated single-tenant MapsHQ search instance provisioned declaratively (#198).
 */
export default defineModel({
  name: 'DedicatedInstance',
  table: 'dedicated_instances',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useUuid: true,
    useTimestamps: true,
  },
  indexes: [
    { name: 'dedicated_instances_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'dedicated_instances_hostname_unique', columns: ['hostname'], unique: true },
  ],
  attributes: {
    publicId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.string().min(6).max(64) },
    },
    teamId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.number().min(1) },
    },
    region: {
      fillable: true,
      default: 'us-east-1',
      validation: { rule: schema.string().min(2).max(32) },
    },
    instanceType: {
      fillable: true,
      default: 'm7g.xlarge',
      validation: { rule: schema.string().min(2).max(32) },
    },
    hostname: {
      fillable: true,
      validation: { rule: schema.string().min(4).max(160) },
    },
    release: {
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    pinned: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
    status: {
      fillable: true,
      default: 'provisioning',
      validation: { rule: schema.enum([...INSTANCE_STATUSES]) },
    },
    originSecret: {
      fillable: true,
      validation: { rule: schema.string().min(16).max(128) },
    },
  },
})
