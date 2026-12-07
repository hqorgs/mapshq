import { Action } from '@stacksjs/actions/runtime'
import { accountsNeedingAttention } from '../../../Admin/customers'
import { noStore } from '../../../Admin/http'

/**
 * `GET /api/admin/attention` (#127): accounts at or over an allowance this period, failing to pay, or suspended.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'AttentionAction',
  description: 'Accounts that need attention',
  method: 'GET',

  async handle(request) {
    return noStore({ data: await accountsNeedingAttention() })
  },
})
