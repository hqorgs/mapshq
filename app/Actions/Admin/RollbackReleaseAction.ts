import { Action } from '@stacksjs/actions/runtime'
import { rollbackAdminRelease } from '../../Admin/builds'
import { noStore, staffOf } from '../../Admin/http'

/** `POST /api/admin/release/rollback` (#126): roll back to the previous live release through #41's swap path. */
export default new Action({
  name: 'RollbackReleaseAction',
  description: 'Roll back the live index release from the admin area',
  method: 'POST',

  async handle(request) {
    const staff = await staffOf(request)
    const body = await request.json().catch(() => ({})) as { reason?: unknown }
    return noStore(await rollbackAdminRelease(staff, body?.reason))
  },
})
