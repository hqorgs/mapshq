import { Action } from '@stacksjs/actions/runtime'
import { searchCustomers } from '../../../Admin/customers'
import { noStore } from '../../../Admin/http'

/**
 * `GET /api/admin/customers?q=` (#127): accounts matching a team name, member email, API key (whole, hint or first characters), project id or request id.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'SearchCustomersAction',
  description: 'Find customer accounts',
  method: 'GET',

  async handle(request) {
    return noStore({ data: await searchCustomers(String(request.get('q') ?? '')) })
  },
})
