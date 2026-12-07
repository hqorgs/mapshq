import { Action } from '@stacksjs/actions/runtime'
import { unsuspendAccount } from '../../../Admin/support'
import { idParam, noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/customers/{id}/unsuspend` (#127): restore API access. Body: `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'UnsuspendCustomerAction',
  description: 'Restore API access',
  method: 'POST',

  async handle(request) {
    await unsuspendAccount(await staffOf(request), idParam(request), request.get('reason'))
    return noStore({ data: { suspended: false } })
  },
})
