import { db } from '@stacksjs/database'
import { defineListener } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { recordTermsAcceptance } from '../../Legal/terms'

/**
 * Signing up agrees to the terms (#87, config/auth.ts `registration.terms`):
 * RegisterAction refuses a sign-up that did not, and `user:registered` says
 * which version was agreed to and when. Terms are accepted per team, so this
 * records it on the personal team created with the user. A user who already
 * owned a team when this runs is not a sign-up, so only the one team counts.
 */
export default defineListener({
  listensTo: 'user:registered',
  async handle(event) {
    if (!event.id || !event.termsVersion)
      return
    const owned = await db.selectFrom('team_members')
      .select(['team_id'])
      .where('user_id', '=', Number(event.id))
      .where('role', '=', 'owner')
      .execute() as Array<{ team_id: number }>
    if (owned.length !== 1) {
      log.warn(`[terms] user ${event.id} signed up owning ${owned.length} teams; the terms acceptance was not recorded`)
      return
    }
    await recordTermsAcceptance(Number(owned[0]!.team_id), event.termsVersion, event.termsAcceptedAt ? new Date(event.termsAcceptedAt) : new Date())
  },
})
