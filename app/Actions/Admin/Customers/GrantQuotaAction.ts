import { Action } from '@stacksjs/actions/runtime'
import { grantQuota } from '../../../Admin/support'
import { idParam, noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/customers/{id}/grants` (#127): add units of a meter to the allowance until a date. Body: `meter`, `amount`, `expires_at`, `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'GrantQuotaAction',
  description: 'Grant a temporary quota increase',
  method: 'POST',

  async handle(request) {
    const grant = await grantQuota(await staffOf(request), idParam(request), { meter: request.get('meter'), amount: request.get('amount'), expiresAt: request.get('expires_at'), reason: request.get('reason') })
    return noStore({ data: grant }, 201)
  },
})
