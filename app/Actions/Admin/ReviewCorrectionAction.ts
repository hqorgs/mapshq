import type { CorrectionDecision } from '../../Data/Corrections'
import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { noStore, staffOf } from '../../Admin/http'
import { reviewCorrection } from '../../Data/Corrections'

/** `POST /api/admin/corrections/{id}/review` (#152): accept, reject or request info on a correction. */
export default new Action({
  name: 'ReviewCorrectionAction',
  description: 'Review an address correction in the admin moderation queue',
  method: 'POST',

  async handle(request) {
    const staff = await staffOf(request)
    const id = String(request.getParam('id') ?? '').trim()
    if (!id)
      throw new HttpError(404, 'Correction not found.')
    const raw = await request.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new HttpError(422, 'Body must be a JSON object with decision and note.')
    const body = raw as Record<string, unknown>
    const correction = await reviewCorrection(staff, id, {
      decision: String(body.decision ?? '') as CorrectionDecision,
      note: String(body.note ?? ''),
    })
    return noStore({ correction })
  },
})
