import { Action } from '@stacksjs/actions/runtime'
import { noStore } from '../../Admin/http'
import { listCorrections } from '../../Data/Corrections'

/** `GET /api/admin/corrections` (#152): list address corrections for moderation. */
export default new Action({
  name: 'ListCorrectionsAction',
  description: 'List submitted address corrections for staff moderation',
  method: 'GET',

  async handle(request) {
    const status = String(request.get('status') ?? '').trim() || undefined
    const country = String(request.get('country') ?? '').trim() || undefined
    const kind = String(request.get('kind') ?? '').trim() || undefined
    const flagged = ['1', 'true', 'yes'].includes(String(request.get('flagged') ?? '').toLowerCase())
    const limitRaw = request.get('limit')
    const limit = limitRaw ? Number(limitRaw) : undefined
    const corrections = await listCorrections({
      ...(status ? { status } : {}),
      ...(country ? { country } : {}),
      ...(kind ? { kind } : {}),
      ...(flagged ? { flagged: true } : {}),
      ...(limit ? { limit } : {}),
    })
    return noStore({ corrections })
  },
})
