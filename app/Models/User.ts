import FrameworkUser from '@stacksjs/defaults/app/Models/User'
import { extendModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * The framework's User, plus whether mail to the address still arrives
 * (#104). CommsHQ refusing a recipient puts the address on the framework's
 * suppression list (`mail:suppressed`), and app/Listeners/Mail/ records it
 * here, so support sees why an account gets no mail; a new address clears it.
 * Inherits everything else, so fields upstream adds keep arriving.
 */
export default extendModel(FrameworkUser, {
  attributes: {
    // When mail to the address stopped being sent: written only by app/Listeners/Mail/.
    emailUndeliverableAt: {
      fillable: false,
      required: false,
      validation: {
        rule: schema.timestamp(),
      },
      factory: () => null,
    },

    // Why: a hard bounce, a spam complaint, or `manual` when the provider gives no reason.
    emailUndeliverableReason: {
      fillable: false,
      required: false,
      validation: {
        rule: schema.enum(['bounce', 'complaint', 'manual']),
      },
      factory: () => null,
    },
  },
})
