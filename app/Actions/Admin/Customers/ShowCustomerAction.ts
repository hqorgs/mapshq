import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { customerAccount } from '../../../Admin/customers'
import { idParam, noStore } from '../../../Admin/http'

/**
 * `GET /api/admin/customers/{id}` (#127): one account with members, plan, usage against limits, grants, projects and key labels, abuse flags and the support history. Never a secret.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'ShowCustomerAction',
  description: 'One customer account',
  method: 'GET',

  async handle(request) {
    const account = await customerAccount(idParam(request))
    if (!account)
      throw new HttpError(404, 'No such account.')
    return noStore({ data: account })
  },
})
