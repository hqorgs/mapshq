import { Action } from '@stacksjs/actions/runtime'
import { resumeAdminBuild } from '../../Admin/builds'
import { idParam, noStore, staffOf } from '../../Admin/http'

/** `POST /api/admin/builds/{id}/resume` (#126): run a failed build's unfinished countries again. */
export default new Action({
  name: 'ResumeBuildAction',
  description: 'Resume a failed or cancelled index build from the admin area',
  method: 'POST',

  async handle(request) {
    const staff = await staffOf(request)
    const body = await request.json().catch(() => ({})) as { reason?: unknown }
    return noStore(await resumeAdminBuild(staff, idParam(request, 'build'), body?.reason), 202)
  },
})
