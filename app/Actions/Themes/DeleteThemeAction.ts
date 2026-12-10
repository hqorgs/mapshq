import { Action } from '@stacksjs/actions/runtime'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { getTraceId, response } from '@stacksjs/router'
import MapTheme from '../../Models/MapTheme'
import MapThemeVote from '../../Models/MapThemeVote'
import { ApiError, problemResponse } from '../../Support/ApiError'

/** `DELETE /api/themes/{slug}`: delete a community-submitted theme owned by the requester. */
export default new Action({
  name: 'DeleteThemeAction',
  description: 'Delete a community map theme submitted by the current user',
  method: 'DELETE',

  async handle(request) {
    try {
      const user = await authenticatedUser(request as never)
      if (!user?.id)
        return response.json({ message: 'Unauthorized' }, { status: 401 })

      const slug = String((request as any).params?.slug ?? '').trim().toLowerCase()
      const row = await MapTheme.where('slug', slug).first()
      if (!row)
        throw new ApiError('not_found', `Theme "${slug}" not found`)

      const ownerId = Number((row as any).userId ?? (row as any).user_id)
      if (ownerId !== Number(user.id))
        return response.json({ message: 'You can only delete themes you submitted' }, { status: 403 })

      const votes = await MapThemeVote.where('theme_slug', slug).get()
      for (const vote of votes)
        await vote.delete()
      await row.delete()

      return response.json({ data: { slug, deleted: true } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
