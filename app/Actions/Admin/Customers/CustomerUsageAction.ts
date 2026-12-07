import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { customerUsage } from '../../../Admin/customers'
import { idParam, noStore } from '../../../Admin/http'
import Team from '../../../Models/Team'

/**
 * `GET /api/admin/customers/{id}/usage?days=30` (#127): traffic by day, endpoint and key.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'CustomerUsageAction',
  description: 'Inspect the usage of a customer',
  method: 'GET',

  async handle(request) {
    const id = idParam(request)
    if (!await Team.find(id))
      throw new HttpError(404, 'No such account.')
    return noStore({ data: await customerUsage(id, Number(request.get('days') ?? 30)) })
  },
})
