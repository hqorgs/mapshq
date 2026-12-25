import { Action } from '@stacksjs/actions/runtime'
import { optionalRequestUser } from '@stacksjs/auth/middleware'
import { getTraceId, response } from '@stacksjs/router'
import { ApiError, problemResponse } from '../../Support/ApiError'
import { findGalleryTheme } from '../../Themes/catalog'
import { checkInput } from '../../Support/actionInput'

/** `GET /api/themes/{slug}`: fetch one built-in or community theme with its snippet. */
export default new Action({
  name: 'ShowThemeAction',
  description: 'Show a single map theme by slug',
  method: 'GET',

  async handle(request) {
    try {
      const input = await checkInput<{ slug: string }>({ slug: (request as any).params?.slug }, { slug: 'ThemeSlug' })
      if (!input.ok)
        throw new ApiError('not_found', input.message)
      const { slug } = input.value
      const user = await optionalRequestUser(request as never).catch(() => null)
      const theme = await findGalleryTheme(slug, user?.id ? Number(user.id) : null)
      if (!theme)
        throw new ApiError('not_found', `Theme "${slug}" not found`)
      return response.json({ data: theme })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
