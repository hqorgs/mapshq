import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export const SSO_PROTOCOLS = ['saml', 'oidc'] as const
export type SsoProtocol = typeof SSO_PROTOCOLS[number]

/**
 * Enterprise SAML 2.0 / OIDC SSO connection owned by a team (#196).
 */
export default defineModel({
  name: 'SsoConnection',
  table: 'sso_connections',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useUuid: true,
    useTimestamps: true,
    useAudit: true,
  },
  indexes: [
    { name: 'sso_connections_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'sso_connections_team_idx', columns: ['team_id'] },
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
    protocol: {
      fillable: true,
      validation: { rule: schema.enum([...SSO_PROTOCOLS]) },
    },
    issuer: {
      fillable: true,
      validation: { rule: schema.string().min(3).max(255) },
    },
    ssoUrl: {
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    certificate: {
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
    clientId: {
      fillable: true,
      foreignKey: false,
      validation: { rule: schema.string().max(255).optional() },
    },
    clientSecret: {
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    /** JSON array of `{ domain, verified, token }` entries. */
    domains: {
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().min(2) },
    },
    defaultRole: {
      fillable: true,
      default: 'member',
      validation: { rule: schema.string().min(2).max(32) },
    },
    /** JSON map of IdP group/attribute values -> MapsHQ team role. */
    roleMapping: {
      fillable: true,
      default: '{}',
      validation: { rule: schema.string().min(2) },
    },
    enforced: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
    enabled: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
  },
})
