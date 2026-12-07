import { Action } from '@stacksjs/actions/runtime'
import { resetTeamFlag } from '../../../Admin/flags'
import { idParam, noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/flags/{flag}/teams/{id}/reset` (#127): drop a team's decision so the flag's rollout or definition applies again. Body: `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'ResetTeamFlagAction',
  description: 'Reset a feature flag to its default for one team',
  method: 'POST',

  async handle(request) {
    await resetTeamFlag(await staffOf(request), String(request.getParam('flag')), idParam(request), request.get('reason'))
    return noStore({ data: { reset: true } })
  },
})
