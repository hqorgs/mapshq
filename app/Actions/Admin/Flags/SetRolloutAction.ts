import { Action } from '@stacksjs/actions/runtime'
import { setRollout } from '../../../Admin/flags'
import { noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/flags/{flag}/rollout` (#127): turn a flag on for a share of teams. Body: `percentage` (0-100), optional `expires_at`, `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'SetRolloutAction',
  description: 'Roll a feature flag out to a percentage of teams',
  method: 'POST',

  async handle(request) {
    const rollout = await setRollout(await staffOf(request), String(request.getParam('flag')), { percentage: request.get('percentage'), expiresAt: request.get('expires_at'), reason: request.get('reason') })
    return noStore({ data: rollout })
  },
})
