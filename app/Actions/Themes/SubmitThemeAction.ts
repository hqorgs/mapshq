import type { BuiltinThemeId, Palette } from 'ts-maps'
import { Action } from '@stacksjs/actions/runtime'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { getTraceId, response } from '@stacksjs/router'
import { defineTheme, getTheme } from 'ts-maps'
import MapTheme from '../../Models/MapTheme'
import MapThemeVote from '../../Models/MapThemeVote'
import { invalidParameter, problemResponse } from '../../Support/ApiError'
import { findGalleryTheme, parseSnazzyRules, sanitizePaletteInput, slugifyTheme } from '../../Themes/catalog'

type ThemeCategoryValue = 'default' | 'minimal' | 'dark' | 'vibrant' | 'retro' | 'nature' | 'snazzy' | 'community'
const ALLOWED_CATEGORIES = new Set<ThemeCategoryValue>(['default', 'minimal', 'dark', 'vibrant', 'retro', 'nature', 'snazzy', 'community'])

/** `POST /api/themes`: submit a custom or Snazzy-Maps-imported theme to the gallery. */
export default new Action({
  name: 'SubmitThemeAction',
  description: 'Submit a new community map theme to the MapsHQ Theme Gallery',
  method: 'POST',

  async handle(request) {
    try {
      const user = await authenticatedUser(request as never)
      if (!user?.id)
        return response.json({ message: 'Unauthorized' }, { status: 401 })

      const raw = await request.json().catch(() => null)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw invalidParameter('body', 'Request body must be a JSON object')
      const body = raw as Record<string, unknown>

      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : ''
      if (name.length < 2)
        throw invalidParameter('name', 'Theme name must be at least 2 characters')

      const description = typeof body.description === 'string' ? body.description.trim().slice(0, 400) : ''
      const baseThemeId = typeof body.baseTheme === 'string' && getTheme(body.baseTheme)
        ? getTheme(body.baseTheme)!.id
        : (body.mode === 'dark' ? 'dark' : 'light')
      const baseDef = getTheme(baseThemeId)!

      let mergedOverrides: Partial<Palette> = {}
      if (body.snazzyJson !== undefined && body.snazzyJson !== null && body.snazzyJson !== '') {
        const parsed = parseSnazzyRules(body.snazzyJson, baseDef.mode)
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

      if (Object.keys(mergedOverrides).length === 0)
        throw invalidParameter('palette', 'Provide at least one palette colour override or a Snazzy Maps JSON array')

      const requestedSlug = typeof body.slug === 'string' && /^[a-z0-9-]{2,64}$/.test(body.slug.trim())
        ? body.slug.trim()
        : slugifyTheme(name)

      let slug = requestedSlug
      if (getTheme(slug) || await MapTheme.where('slug', slug).first()) {
        const suffix = Math.random().toString(36).slice(2, 6)
        slug = `${requestedSlug.slice(0, 58)}-${suffix}`
      }

      const resolved = defineTheme({
        id: slug,
        name,
        description,
        extends: baseDef.id as BuiltinThemeId,
        mode: body.mode === 'dark' || body.mode === 'light' ? body.mode : undefined,
        palette: mergedOverrides,
      })

      const category: ThemeCategoryValue = typeof body.category === 'string' && ALLOWED_CATEGORIES.has(body.category as ThemeCategoryValue)
        ? (body.category as ThemeCategoryValue)
        : (body.snazzyJson ? 'snazzy' : 'community')

      const rawTags = Array.isArray(body.tags)
        ? body.tags
        : typeof body.tags === 'string'
          ? body.tags.split(',')
          : []
      const tags = [...new Set(
        rawTags
          .map(t => String(t).trim().toLowerCase().replace(/[^a-z0-9-]/g, ''))
          .filter(t => t.length >= 2 && t.length <= 24),
      )].slice(0, 5)
      if (!tags.includes(resolved.mode))
        tags.unshift(resolved.mode)

      let sourceUrl: string | undefined
      if (typeof body.sourceUrl === 'string' && body.sourceUrl.trim()) {
        const candidate = body.sourceUrl.trim().slice(0, 255)
        try {
          const parsedUrl = new URL(candidate)
          if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:')
            sourceUrl = parsedUrl.toString()
        }
        catch {
          throw invalidParameter('sourceUrl', 'Source URL must be a valid http(s) URL')
        }
      }

      const authorName = String(user.name || user.email || 'Community').trim().slice(0, 80)
      const created = await MapTheme.create({
        userId: Number(user.id),
        slug,
        name,
        description,
        authorName,
        mode: resolved.mode,
        category,
        baseTheme: baseDef.id,
        palette: JSON.stringify(resolved.palette),
        tags: JSON.stringify(tags),
        ...(sourceUrl ? { sourceUrl } : {}),
        votesCount: 1,
        status: 'published',
        featured: false,
      })

      // Automatically record the creator's own initial upvote.
      await MapThemeVote.create({
        themeSlug: slug,
        mapThemeId: Number(created.id),
        userId: Number(user.id),
      })

      const data = await findGalleryTheme(slug, Number(user.id))
      return response.json({ data }, { status: 201 })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
