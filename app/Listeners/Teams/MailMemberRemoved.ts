import { defineListener } from '@stacksjs/events'
import { mailMember, mailMembership } from '../../Support/team-mail'

/** `team:member-removed` → the managers hear that someone left; someone removed hears it themself (#105). */
export default defineListener({
  listensTo: 'team:member-removed',
  async handle(event) {
    if (event.left)
      await mailMembership(event.teamId, event.userId, { kind: 'left' })
    else
      await mailMember(event.teamId, event.userId, { kind: 'removed' })
  },
})
