import { Action } from '@stacksjs/actions/runtime'
import { decideTeamFlag } from '../../../Admin/flags'
import { idParam, noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/flags/{flag}/teams/{id}` (#127): turn a flag on or off for one team. Body: `value` (`on`/`off`), optional `expires_at`, `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'DecideTeamFlagAction',
  description: 'Turn a feature flag on or off for one team',
  method: 'POST',

  async handle(request) {
    const decision = await decideTeamFlag(await staffOf(request), String(request.getParam('flag')), idParam(request), { value: request.get('value'), expiresAt: request.get('expires_at'), reason: request.get('reason') })
    return noStore({ data: decision }, 201)
  },
})
