import { Action } from '@stacksjs/actions/runtime'
import { extendTrial } from '../../../Admin/support'
import { idParam, noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/customers/{id}/trial` (#127): move the subscription's trial end. Body: `until`, `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'ExtendTrialAction',
  description: 'Extend a trial',
  method: 'POST',

  async handle(request) {
    return noStore({ data: await extendTrial(await staffOf(request), idParam(request), { until: request.get('until'), reason: request.get('reason') }) })
  },
})
