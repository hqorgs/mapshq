import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import Style from '../../Models/Style'
import StyleVersion from '../../Models/StyleVersion'
import { ApiError, problemResponse } from '../../Support/ApiError'
import { requireTeamId } from '../../Support/projects'

/** `DELETE /api/styles/{id}` (#169): delete a team-owned custom map style and its versions. */
export default new Action({
  name: 'DeleteCustomStyleAction',
  description: 'Delete a custom map style',
  method: 'DELETE',

  async handle(request) {
    try {
      const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
      const id = Number(request.getParam?.('id'))
      const style = await Style.where('id', id).where('team_id', teamId).first()
      if (!style)
        throw new ApiError('not_found', 'Style not found')

      await StyleVersion.where('style_id', style.id).delete()
      await Style.where('id', style.id).delete()
      return new Response(JSON.stringify({ deleted: true, id }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
