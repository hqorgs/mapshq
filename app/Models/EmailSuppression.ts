import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

export default defineModel({
  name: 'EmailSuppression',
  table: 'email_suppressions',
  primaryKey: 'id',
  autoIncrement: true,

  indexes: [
    {
      name: 'email_suppressions_email_type_unique',
      columns: ['email', 'type'],
      unique: true,
    },
  ],

  // An infrastructure table: rows are written by the system, not on behalf of a
  // caller, so no row has a per-caller owner to scope by. Writes are gated by
  // `middleware` instead. Declared rather than left silent (stacksjs/stacks#2375).
  ownership: false,

  traits: {
    gdpr: { subject: { email: 'email' }, erasure: 'keep', basis: 'legal_obligation', purpose: 'Honouring bounces and complaints, which needs the address it suppresses' },
    useTimestamps: true,
    // No HTTP API. The framework default serves index/show to any signed-in
    // caller, and every MapsHQ customer is one: that would list other people's
    // bounced and unsubscribed addresses. `@stacksjs/email` reads and writes the
    // table itself (bounces, complaints, unsubscribes), which is all MapsHQ needs.
  },

  attributes: {
    email: {
      personal: true,
      required: true,
      fillable: true,
      validation: {
        rule: schema.string().email().required().max(320),
      },
    },
    type: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.enum(['bounce', 'complaint', 'unsubscribe', 'manual']),
      },
    },
    reason: {
      required: false,
      fillable: true,
      validation: {
        rule: schema.string().max(2000),
      },
    },
  },

  dashboard: { enabled: false },
} as const)
