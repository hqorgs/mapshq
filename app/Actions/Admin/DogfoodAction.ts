import { Action } from '@stacksjs/actions/runtime'
import { listDogfoodAccounts } from '../../Admin/dogfood'
import { noStore, staffOf } from '../../Admin/http'

/** `GET /api/admin/dogfood` (#113): internal apps running on MapsHQ and their 30-day usage and reliability. */
export default new Action({
  name: 'DogfoodAction',
  description: 'List internal dogfood apps and their 30-day MapsHQ usage (#113)',
  method: 'GET',

  async handle(request) {
    await staffOf(request)
    return noStore({ accounts: await listDogfoodAccounts() })
  },
})
