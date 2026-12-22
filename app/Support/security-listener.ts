import type { SecurityChange } from '../Notifications/SecurityChanged'
import { defineListener } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import { securityChanged } from '../Notifications/SecurityChanged'

/**
 * Emails the account holder whenever how they sign in changes (#72, #73): the
 * framework dispatches these after the change is stored. Sent whatever their
 * notification preferences, like a password reset: a change they did not make
 * is the one they must hear about.
 */
export function securityListener(event: `user:${SecurityChange}`, change: SecurityChange) {
  return defineListener({
    listensTo: event,
    async handle(payload) {
      if (!payload?.id || !payload.email)
        return
      const results = await notify({ userId: Number(payload.id), email: payload.email }, securityChanged(change, new Date(), 'provider' in payload ? payload.provider : undefined), ['email'], { ignorePreferences: true })
      if (!results.some(result => result.success))
        log.warn(`[security] the ${change} email to user ${payload.id} was not sent`)
    },
  })
}
