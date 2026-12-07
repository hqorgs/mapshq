import { Action } from '@stacksjs/actions/runtime'
import { liftThrottle } from '../../../Admin/abuse'
import { noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/abuse/keys/{key}/unthrottle` (#127): end a key's abuse throttle early. Body: `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'LiftThrottleAction',
  description: 'Lift the abuse throttle on a key',
  method: 'POST',

  async handle(request) {
    await liftThrottle(await staffOf(request), String(request.getParam('key') ?? ''), request.get('reason'))
    return noStore({ data: { unthrottled: true } })
  },
})
