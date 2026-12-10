import { Action } from '@stacksjs/actions/runtime'
import { optionalRequestUser } from '@stacksjs/auth/middleware'
import { getTraceId, response } from '@stacksjs/router'
import { problemResponse } from '../../Support/ApiError'
import { listGalleryThemes } from '../../Themes/catalog'

/** `GET /api/themes`: list built-in, Snazzy Maps, and community themes with live votes. */
export default new Action({
  name: 'ListThemesAction',
  description: 'List built-in, Snazzy Maps, and community map themes with vote counts',
  method: 'GET',

  async handle(request) {
    try {
      const url = new URL(request.url)
      const user = await optionalRequestUser(request as never).catch(() => null)
      const modeParam = url.searchParams.get('mode')
      const sortParam = url.searchParams.get('sort')
      const mineParam = url.searchParams.get('mine')
      const themes = await listGalleryThemes({
        currentUserId: user?.id ? Number(user.id) : null,
        mode: modeParam === 'light' || modeParam === 'dark' ? modeParam : undefined,
        category: url.searchParams.get('category') || undefined,
        source: url.searchParams.get('source') || undefined,
        mine: mineParam === '1' || mineParam === 'true',
        query: url.searchParams.get('q') || undefined,
        sort: sortParam === 'newest' || sortParam === 'name' ? sortParam : 'votes',
      })
      return response.json({
        data: themes,
        total: themes.length,
        viewer: user?.id
          ? {
              id: Number(user.id),
              name: String(user.name || user.email || ''),
            }
          : null,
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
