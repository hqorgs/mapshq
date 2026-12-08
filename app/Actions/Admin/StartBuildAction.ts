import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { startAdminBuild } from '../../Admin/builds'
import { noStore, staffOf } from '../../Admin/http'

/** `POST /api/admin/builds` (#126): start a build of a release, with a reason for the audit log. */
export default new Action({
  name: 'StartBuildAction',
  description: 'Start an index build from the admin area',
  method: 'POST',

  async handle(request) {
    const staff = await staffOf(request)
    const raw = await request.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new HttpError(422, 'Body must be a JSON object with release, countries and reason.')
    const body = raw as Record<string, unknown>
    return noStore(await startAdminBuild(staff, { release: body.release, countries: body.countries, reason: body.reason }), 202)
  },
})
