import { Action } from '@stacksjs/actions/runtime'
import { flagCatalog, flagHistory, internalKeys } from '../../../Admin/flags'
import { noStore } from '../../../Admin/http'

/**
 * `GET /api/admin/flags` (#127): every feature flag with its rollout and the teams it is decided for, recent flag changes, and the keys whose traffic is never metered.
 * Staff only: the route sits behind `auth` and the `access-admin` gate (#127).
 */
export default new Action({
  name: 'ListFlagsAction',
  description: 'List feature flags, their rollouts and team decisions',
  method: 'GET',

  async handle() {
    const [flags, history, keys] = await Promise.all([flagCatalog(), flagHistory(), internalKeys()])
    return noStore({ data: { flags, history, internalKeys: keys } })
  },
})
