import { Action } from '@stacksjs/actions/runtime'
import { revokeCustomerKey } from '../../../Admin/support'
import { idParam, noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/customers/{id}/keys/{key}/revoke` (#127): revoke a key at the customer's request. Body: `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'RevokeCustomerKeyAction',
  description: 'Revoke a customer key',
  method: 'POST',

  async handle(request) {
    await revokeCustomerKey(await staffOf(request), idParam(request), String(request.getParam('key')), request.get('reason'))
    return noStore({ data: { revoked: true } })
  },
})
