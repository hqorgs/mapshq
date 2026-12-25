import type { BuiltinThemeId, Palette } from 'ts-maps'
import type { GalleryCategory } from '../../Themes/catalog'
import { Action } from '@stacksjs/actions/runtime'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { getTraceId, response } from '@stacksjs/router'
import { defineTheme, getTheme } from 'ts-maps'
import MapTheme from '../../Models/MapTheme'
import { ApiError, invalidParameter, problemResponse } from '../../Support/ApiError'
import {
  ALLOWED_THEME_CATEGORIES,
  findGalleryTheme,
  normalizeThemeTags,
  parseSnazzyRules,
  sanitizePaletteInput,
} from '../../Themes/catalog'
import { checkInput } from '../../Support/actionInput'

/** `PATCH /api/themes/{slug}`: update a community-submitted theme owned by the requester. */
export default new Action({
  name: 'UpdateThemeAction',
  description: 'Update an existing community map theme owned by the current user',
  method: 'PATCH',

  async handle(request) {
    try {
      const user = await authenticatedUser(request as never)
      if (!user?.id)
        return response.json({ message: 'Unauthorized' }, { status: 401 })

      const input = await checkInput<{ slug: string }>({ slug: (request as any).params?.slug }, { slug: 'ThemeSlug' })
      if (!input.ok)
        throw new ApiError('not_found', input.message)
      const { slug } = input.value

      const row = await MapTheme.where('slug', slug).first()
      if (!row)
        throw new ApiError('not_found', `Theme "${slug}" not found`)

      const ownerId = Number((row as any).userId ?? (row as any).user_id)
      if (ownerId !== Number(user.id))
        return response.json({ message: 'You can only edit themes you submitted' }, { status: 403 })

      const raw = await request.json().catch(() => null)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw invalidParameter('body', 'Request body must be a JSON object')
      const body = raw as Record<string, unknown>

      const existingName = String((row as any).name ?? '')
      const name = body.name !== undefined
        ? (typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '')
        : existingName
      if (name.length < 2)
        throw invalidParameter('name', 'Theme name must be at least 2 characters')

      const existingDesc = String((row as any).description ?? '')
      const description = body.description !== undefined
        ? (typeof body.description === 'string' ? body.description.trim().slice(0, 400) : '')
        : existingDesc

      const existingBase = String((row as any).baseTheme ?? (row as any).base_theme ?? 'dark')
      const requestedBase = typeof body.baseTheme === 'string' && getTheme(body.baseTheme)
        ? getTheme(body.baseTheme)!.id
        : existingBase
      const baseDef = getTheme(requestedBase) ?? getTheme('dark')!

      const existingMode: 'light' | 'dark' = (row as any).mode === 'dark' ? 'dark' : 'light'
      const nextMode: 'light' | 'dark' = body.mode === 'dark' || body.mode === 'light'
        ? body.mode
        : existingMode

      // Start from existing persisted palette unless switching base preset explicitly.
      let existingPalette: Partial<Palette> = {}
      if (requestedBase === existingBase && typeof (row as any).palette === 'string') {
        try {
          existingPalette = JSON.parse((row as any).palette) as Partial<Palette>
        }
        catch {
          existingPalette = {}
        }
      }

      let mergedOverrides: Partial<Palette> = { ...existingPalette }
      if (body.snazzyJson !== undefined && body.snazzyJson !== null && body.snazzyJson !== '') {
        const parsed = parseSnazzyRules(body.snazzyJson, nextMode)
        if (parsed.error)
          throw invalidParameter('snazzyJson', parsed.error)
        mergedOverrides = { ...mergedOverrides, ...parsed.palette }
      }

      if (body.palette !== undefined && body.palette !== null) {
        const { palette, errors } = sanitizePaletteInput(body.palette)
        if (errors.length > 0)
          throw invalidParameter('palette', errors[0]!)
        mergedOverrides = { ...mergedOverrides, ...palette }
      }

      const resolved = defineTheme({
        id: slug,
        name,
        description,
        extends: baseDef.id as BuiltinThemeId,
        mode: nextMode,
        palette: mergedOverrides,
      })

      const existingCategory = String((row as any).category ?? 'community') as GalleryCategory
      const category: GalleryCategory = typeof body.category === 'string' && ALLOWED_THEME_CATEGORIES.has(body.category as GalleryCategory)
        ? (body.category as GalleryCategory)
        : existingCategory

      let tagsJson = String((row as any).tags ?? '[]')
      if (body.tags !== undefined) {
        tagsJson = JSON.stringify(normalizeThemeTags(body.tags, resolved.mode))
      }

      let sourceUrl: string | null = (row as any).sourceUrl ?? (row as any).source_url ?? null
      if (body.sourceUrl !== undefined) {
        if (body.sourceUrl === null || body.sourceUrl === '') {
          sourceUrl = null
        }
        else if (typeof body.sourceUrl === 'string') {
          const candidate = body.sourceUrl.trim().slice(0, 255)
          try {
            const parsedUrl = new URL(candidate)
            if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:')
              throw new Error('protocol')
            sourceUrl = parsedUrl.toString()
          }
          catch {
            throw invalidParameter('sourceUrl', 'Source URL must be a valid http(s) URL')
          }
        }
      }

      await row.update({
        name,
        description,
        mode: resolved.mode,
        category,
        baseTheme: baseDef.id,
        palette: JSON.stringify(resolved.palette),
        tags: tagsJson,
        sourceUrl: sourceUrl ?? '',
      })

      const data = await findGalleryTheme(slug, Number(user.id))
      return response.json({ data })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
