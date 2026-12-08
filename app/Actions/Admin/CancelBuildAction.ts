import { Action } from '@stacksjs/actions/runtime'
import { cancelAdminBuild } from '../../Admin/builds'
import { idParam, noStore, staffOf } from '../../Admin/http'

/** `POST /api/admin/builds/{id}/cancel` (#126): stop a build before it reaches the bucket. */
export default new Action({
  name: 'CancelBuildAction',
  description: 'Cancel an index build from the admin area',
  method: 'POST',

  async handle(request) {
    const staff = await staffOf(request)
    const body = await request.json().catch(() => ({})) as { reason?: unknown }
    return noStore(await cancelAdminBuild(staff, idParam(request, 'build'), body?.reason))
  },
})
