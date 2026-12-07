import { Action } from '@stacksjs/actions/runtime'
import { reinstateKey } from '../../../Admin/abuse'
import { noStore, staffOf } from '../../../Admin/http'

/**
 * `POST /api/admin/abuse/keys/{key}/reinstate` (#127): lift a suspension the review found mistaken; the account owners are emailed. Body: `reason`.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'ReinstateKeyAction',
  description: 'Reinstate a key the abuse detector suspended',
  method: 'POST',

  async handle(request) {
    await reinstateKey(await staffOf(request), String(request.getParam('key') ?? ''), request.get('reason'))
    return noStore({ data: { reinstated: true } })
  },
})
