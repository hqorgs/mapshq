import { Action } from '@stacksjs/actions/runtime'
import { revokeGrant } from '../../../Admin/support'
import { idParam, noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/customers/{id}/grants/{grant}/revoke` (#127): end a grant early. Body: `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'RevokeGrantAction',
  description: 'End a quota grant early',
  method: 'POST',

  async handle(request) {
    await revokeGrant(await staffOf(request), idParam(request), idParam(request, 'grant'), request.get('reason'))
    return noStore({ data: { revoked: true } })
  },
})
