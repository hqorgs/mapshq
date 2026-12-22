import { defineListener } from '@stacksjs/events'
import { mailOwnershipTransfer } from '../../Support/team-mail'

/** `team:ownership-transferred` → an email to the new owner and to the one who handed it over (#105). */
export default defineListener({
  listensTo: 'team:ownership-transferred',
  async handle(event) {
    await mailOwnershipTransfer(event.teamId, event.from, event.to)
  },
})
