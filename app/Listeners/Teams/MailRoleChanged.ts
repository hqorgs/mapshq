import { defineListener } from '@stacksjs/events'
import { mailMember } from '../../Support/team-mail'

/** `team:member-role-changed` → an email to the member whose role it is, unless they changed it themself (#105). */
export default defineListener({
  listensTo: 'team:member-role-changed',
  async handle(event) {
    if (event.changedBy !== event.userId)
      await mailMember(event.teamId, event.userId, { kind: 'role_changed', from: event.from, to: event.to })
  },
})
