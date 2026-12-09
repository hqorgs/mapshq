/**
 * Search and link-preview helpers for the public pages (#129).
 *
 * - `socialImageFor`: a page's social card, found from its canonical path.
 *   The cards are drawn at deploy by `buddy generate:images` from
 *   config/images.ts and named by `socialCardName`, so a page needs no
 *   per-page image setting: it gets its own card when it has one, and the
 *   site's default image otherwise.
 * - `siteUrl`: the canonical origin, from APP_URL.
 * - `organizationData`, `softwareApplicationData`, `articleData`: the
 *   schema.org objects the pages hand to the head partial as JSON-LD.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { config } from '@stacksjs/config'
import { socialCardName } from '@stacksjs/image'

/** The image a page without a card of its own shares. */
export const DEFAULT_SOCIAL_IMAGE = '/images/og-default.png'

const EXTENSIONS: Record<string, string> = { jpeg: 'jpg', png: 'png', webp: 'webp', avif: 'avif' }

/** The canonical origin, `https://mapshq.org`; APP_URL may be a bare host. */
export function siteUrl(): string {
  const raw = String(config.app.url || '').replace(/\/+$/, '')
  return raw && !/^https?:\/\//.test(raw) ? `https://${raw}` : raw
}

const known = new Map<string, string>()

/**
 * The social card for `path`, as a site path: its generated card when the last
 * `buddy generate:images` drew one, otherwise {@link DEFAULT_SOCIAL_IMAGE}.
 * Remembered per path, since the cards change only with a deploy.
 */
export function socialImageFor(path: string, root: string = process.cwd()): string {
  const cached = known.get(path)
  if (cached)
    return cached
  const social = config.images?.social ?? {}
  const outputDir = social.outputDir ?? 'public/social'
  const publicPath = `/${(social.publicPath ?? '/social').replace(/^\/+|\/+$/g, '')}`
  const file = `${socialCardName(path)}.${EXTENSIONS[social.format ?? 'jpeg'] ?? 'jpg'}`
  const image = social.enabled === true && existsSync(join(root, outputDir, file)) ? `${publicPath}/${file}` : DEFAULT_SOCIAL_IMAGE
  known.set(path, image)
  return image
}

/** Forget the remembered cards (tests that draw or remove them). */
export function clearSocialImageCache(): void {
  known.clear()
}

/** MapsHQ as an organization, for the homepage. */
export function organizationData(): Record<string, unknown> {
  const url = siteUrl()
  return {
    '@type': 'Organization',
    'name': 'MapsHQ',
    'url': url,
    'logo': `${url}/favicon-512x512.png`,
    'email': config.mapshq?.support?.email ?? 'support@mapshq.org',
  }
}

/** The API as a product, with its free plan, for the homepage. */
export function softwareApplicationData(): Record<string, unknown> {
  return {
    '@type': 'SoftwareApplication',
    'name': 'MapsHQ',
    'applicationCategory': 'DeveloperApplication',
    'operatingSystem': 'Any',
    'description': 'Maps platform for North America and Europe: vector tiles and hosted styles, address autocomplete and geocoding, routing and location data, built on open data.',
    'url': siteUrl(),
    'offers': { '@type': 'Offer', 'price': '0', 'priceCurrency': 'USD', 'description': 'Free plan' },
  }
}

/** A post's `tags:` frontmatter (`Data, Search`, brackets and quotes allowed), in order, each once. */
export function postTags(raw: string | undefined): string[] {
  return [...new Set(String(raw ?? '').replace(/[[\]"']/g, '').split(',').map(t => t.trim()).filter(Boolean))]
}

export interface ArticleInput {
  title: string
  description: string
  path: string
  publishedTime: string
  modifiedTime?: string
  authors: string[]
  image: string
  tags?: string[]
}

/** A blog post or changelog entry as a schema.org Article. */
export function articleData(input: ArticleInput): Record<string, unknown> {
  const url = siteUrl()
  return {
    '@type': 'Article',
    'headline': input.title,
    'description': input.description,
    'url': `${url}${input.path}`,
    'mainEntityOfPage': `${url}${input.path}`,
    'datePublished': input.publishedTime,
    'dateModified': input.modifiedTime ?? input.publishedTime,
    'image': `${url}${input.image}`,
    'author': input.authors.map(name => ({ '@type': 'Person', name })),
    ...(input.tags?.length ? { keywords: input.tags.join(', ') } : {}),
    'publisher': { '@type': 'Organization', 'name': 'MapsHQ', 'url': url },
  }
}
