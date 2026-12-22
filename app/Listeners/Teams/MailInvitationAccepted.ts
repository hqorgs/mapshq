import { defineListener } from '@stacksjs/events'
import { mailMembership } from '../../Support/team-mail'

/** `team:invitation-accepted` → an email to the team's managers (#105). */
export default defineListener({
  listensTo: 'team:invitation-accepted',
  async handle(event) {
    await mailMembership(event.teamId, event.userId, { kind: 'joined', role: event.role })
  },
})
