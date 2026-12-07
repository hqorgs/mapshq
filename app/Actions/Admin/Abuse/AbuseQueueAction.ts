import { Action } from '@stacksjs/actions/runtime'
import { abuseQueue } from '../../../Admin/abuse'
import { noStore } from '../../../Admin/http'

/**
 * `GET /api/admin/abuse` (#127): the keys the enumeration detector suspended, recent scored windows across every account, and recent review decisions.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'AbuseQueueAction',
  description: 'List suspended keys and recent abuse signals for review',
  method: 'GET',

  async handle() {
    return noStore({ data: await abuseQueue() })
  },
})
