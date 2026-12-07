import { Action } from '@stacksjs/actions/runtime'
import { clearRollout } from '../../../Admin/flags'
import { noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/flags/{flag}/rollout/clear` (#127): stop a flag's rollout. Body: `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'ClearRolloutAction',
  description: 'Stop a feature flag rollout',
  method: 'POST',

  async handle(request) {
    await clearRollout(await staffOf(request), String(request.getParam('flag')), request.get('reason'))
    return noStore({ data: { cleared: true } })
  },
})
