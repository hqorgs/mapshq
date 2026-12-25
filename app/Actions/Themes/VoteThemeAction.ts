import { Action } from '@stacksjs/actions/runtime'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { getTraceId, response } from '@stacksjs/router'
import { getTheme } from 'ts-maps'
import MapTheme from '../../Models/MapTheme'
import MapThemeVote from '../../Models/MapThemeVote'
import { ApiError, problemResponse } from '../../Support/ApiError'
import { checkInput } from '../../Support/actionInput'

/** `POST /api/themes/{slug}/vote`: toggle the signed-in user's upvote on any theme. */
export default new Action({
  name: 'VoteThemeAction',
  description: 'Toggle an upvote on a built-in, Snazzy Maps, or community theme',
  method: 'POST',

  async handle(request) {
    try {
      const user = await authenticatedUser(request as never)
      if (!user?.id)
        return response.json({ message: 'Unauthorized' }, { status: 401 })

      const input = await checkInput<{ slug: string }>({ slug: (request as any).params?.slug }, { slug: 'ThemeSlug' })
      if (!input.ok)
        throw new ApiError('not_found', input.message)
      const { slug } = input.value

      const builtin = getTheme(slug)
      const community = builtin ? null : await MapTheme.where('slug', slug).where('status', 'published').first()
      if (!builtin && !community)
        throw new ApiError('not_found', `Theme "${slug}" not found`)

      const userId = Number(user.id)
      const existing = await MapThemeVote.where('theme_slug', slug).where('user_id', userId).first()
      let voted: boolean

      if (existing) {
        await existing.delete()
        voted = false
      }
      else {
        await MapThemeVote.create({
          themeSlug: slug,
          ...(community ? { mapThemeId: Number(community.id) } : {}),
          userId,
        })
        voted = true
      }

      const votes = await MapThemeVote.where('theme_slug', slug).get()
      const votesCount = votes.length

      if (community)
        await community.update({ votesCount })

      return response.json({ data: { slug, voted, votesCount } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
