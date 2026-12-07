import { Action } from '@stacksjs/actions/runtime'
import { suspendAccount } from '../../../Admin/support'
import { idParam, noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/customers/{id}/suspend` (#127): refuse the account's API requests. Body: `reason` (staff), `public_reason` (shown to callers, optional).
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'SuspendCustomerAction',
  description: 'Suspend API access',
  method: 'POST',

  async handle(request) {
    await suspendAccount(await staffOf(request), idParam(request), { reason: request.get('reason'), publicReason: request.get('public_reason') })
    return noStore({ data: { suspended: true } })
  },
})
