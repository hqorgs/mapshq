import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { renderBlogFeed } from '@stacksjs/actions/blog'
import { buildRobotsTxt, collectSitemapEntries } from '@stacksjs/actions/seo'
import { loadPosts } from '@stacksjs/cms/blog'
import { config } from '@stacksjs/config'
import { socialCardName } from '@stacksjs/image'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { refreshDatabase } from '@stacksjs/testing/database'
import matrix from '../../database/data/coverage-matrix.json'
import { clearCoverageReport } from '../../app/Coverage/report'
import { clearSocialImageCache, DEFAULT_SOCIAL_IMAGE, postTags, socialImageFor } from '../../app/Support/seo'
import { socialCardPages } from '../../resources/data/social-cards'

/**
 * Search and link previews for the public pages (#129): each page has its own
 * title, description, canonical URL and social card; the sitemap lists the
 * public pages (countries and posts included) and nothing signed-in; robots
 * keeps crawlers out of the dashboard, admin and API; posts carry Article
 * structured data; the blog has its feeds.
 */

async function page(view: string, params: Record<string, string> = {}): Promise<{ status: number, html: string }> {
  const context: Record<string, unknown> = { params, query: {} }
  const html = await renderTemplate(resolve('resources/views', view), { options: await loadStxConfig(), context })
  return { status: Number(context.__stxResponseStatus ?? 200), html }
}

function head(html: string): { title: string, description: string, canonical: string, image: string, type: string } {
  const pick = (re: RegExp) => html.match(re)?.[1] ?? ''
  return {
    title: pick(/<title>([^<]*)<\/title>/),
    description: pick(/<meta name="description" content="([^"]*)"/),
    canonical: pick(/<link rel="canonical" href="([^"]*)"/),
    image: pick(/<meta property="og:image" content="([^"]*)"/),
    type: pick(/<meta property="og:type" content="([^"]*)"/),
  }
}

const [post] = loadPosts()

/** Every public page: its view, its params and the path it is canonical at. */
const PUBLIC_PAGES: Array<{ view: string, params?: Record<string, string>, path: string }> = [
  { view: 'index.stx', path: '/' },
  { view: 'coverage/index.stx', path: '/coverage' },
  { view: 'coverage/[country].stx', params: { country: 'fr' }, path: '/coverage/fr' },
  { view: 'coverage/[country].stx', params: { country: 'us' }, path: '/coverage/us' },
  { view: 'attributions.stx', path: '/attributions' },
  { view: 'compare/mapbox.stx', path: '/compare/mapbox' },
  { view: 'compare/google.stx', path: '/compare/google' },
  { view: 'changelog.stx', path: '/changelog' },
  { view: 'download.stx', path: '/download' },
  { view: 'blog.stx', path: '/blog' },
  { view: 'blog/[slug].stx', params: { slug: post!.slug }, path: `/blog/${post!.slug}` },
  { view: 'legal/terms.stx', path: '/legal/terms' },
  { view: 'legal/privacy.stx', path: '/legal/privacy' },
  { view: 'legal/dpa.stx', path: '/legal/dpa' },
  { view: 'legal/acceptable-use.stx', path: '/legal/acceptable-use' },
  { view: 'legal/subprocessors.stx', path: '/legal/subprocessors' },
]

describe('seo (#129)', () => {
  const urlBefore = config.app.url
  const socialBefore = { ...config.images.social }
  const cards = mkdtempSync(join(tmpdir(), 'seo-cards-'))

  beforeAll(async () => {
    await refreshDatabase()
    config.app.url = 'https://mapshq.org'
    clearCoverageReport()
    // Every public page has a drawn card, as after `buddy generate:images` at deploy.
    mkdirSync(join(cards, 'public/social'), { recursive: true })
    for (const { path } of socialCardPages())
      writeFileSync(join(cards, 'public/social', `${socialCardName(path)}.jpg`), 'jpg')
  }, 120_000)

  afterAll(() => {
    config.app.url = urlBefore
    Object.assign(config.images.social, socialBefore)
    clearSocialImageCache()
  })

  describe('social cards', () => {
    it('draws one card per public page, every country and every post, each path once', () => {
      const paths = socialCardPages().map(p => p.path)
      expect(new Set(paths).size).toBe(paths.length)
      for (const { path } of PUBLIC_PAGES)
        expect(paths).toContain(path)
      for (const country of matrix.countries)
        expect(paths).toContain(`/coverage/${country.code.toLowerCase()}`)
      for (const p of loadPosts())
        expect(paths).toContain(`/blog/${p.slug}`)
    })

    it('finds a page\'s card from its path, and falls back to the default image', () => {
      clearSocialImageCache()
      expect(socialImageFor('/coverage/fr', cards)).toBe('/social/coverage-fr.jpg')
      expect(socialImageFor('/', cards)).toBe('/social/og.jpg')
      expect(socialImageFor('/no-such-page', cards)).toBe(DEFAULT_SOCIAL_IMAGE)
      config.images.social.enabled = false
      clearSocialImageCache()
      expect(socialImageFor('/coverage/fr', cards)).toBe(DEFAULT_SOCIAL_IMAGE)
      Object.assign(config.images.social, socialBefore)
      clearSocialImageCache()
    })
  })

  describe('public pages', () => {
    const heads = new Map<string, ReturnType<typeof head>>()

    beforeAll(async () => {
      for (const p of PUBLIC_PAGES) {
        const { status, html } = await page(p.view, p.params)
        expect(status).toBe(200)
        heads.set(p.path, head(html))
      }
    }, 120_000)

    it('each have a title, a description, a canonical URL and an image', () => {
      for (const { path } of PUBLIC_PAGES) {
        const h = heads.get(path)!
        expect(h.title.length, path).toBeGreaterThan(5)
        expect(h.description.length, path).toBeGreaterThan(40)
        // Search engines cut off what is longer.
        expect(h.description.length, path).toBeLessThanOrEqual(165)
        expect(h.canonical, path).toBe(`https://mapshq.org${path}`)
        expect(h.image, path).toMatch(/^https:\/\/mapshq\.org\//)
      }
    })

    it('never share a title, description or canonical URL', () => {
      for (const field of ['title', 'description', 'canonical'] as const) {
        const values = [...heads.values()].map(h => h[field])
        expect(new Set(values).size, field).toBe(values.length)
      }
    })

    it('describe the organization and the product on the home page', async () => {
      const { html } = await page('index.stx')
      const ld = JSON.parse(html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/)![1]!)
      const types = (Array.isArray(ld) ? ld : ld['@graph'] ?? [ld]).map((d: { '@type': string }) => d['@type'])
      expect(types).toEqual(expect.arrayContaining(['Organization', 'SoftwareApplication']))
    })

    it('mark a post as an article, with its date and Article data', async () => {
      const { html } = await page('blog/[slug].stx', { slug: post!.slug })
      expect(head(html).type).toBe('article')
      expect(html).toContain(`<meta property="article:published_time" content="${post!.date}">`)
      const ld = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/)![1]!
      expect(ld).toContain('"@type":"Article"')
      expect(ld).toContain(`"headline":${JSON.stringify(post!.title)}`)
      expect(ld).toContain('"@context":"https://schema.org"')
      // Its tags: on the page, as article:tag, and as keywords.
      const tags = postTags(post!.frontmatter.tags)
      expect(tags.length).toBeGreaterThan(0)
      for (const tag of tags) {
        expect(html).toContain(`data-tag="${tag}"`)
        expect(html).toContain(`<meta property="article:tag" content="${tag}">`)
      }
      expect(ld).toContain(`"keywords":${JSON.stringify(tags.join(', '))}`)
    })

    it('reads post tags in any spelling, each once', () => {
      expect(postTags('[Data, "Search", Data]')).toEqual(['Data', 'Search'])
      expect(postTags(undefined)).toEqual([])
    })

    it('answer an unknown or unsafe post slug with 404', async () => {
      expect((await page('blog/[slug].stx', { slug: 'no-such-post' })).status).toBe(404)
      expect((await page('blog/[slug].stx', { slug: '../../package' })).status).toBe(404)
    })

    it('link the changelog and blog feeds from every page', async () => {
      const { html } = await page('coverage/index.stx')
      expect(html).toContain('<link rel="alternate" type="application/rss+xml" title="MapsHQ changelog" href="https://mapshq.org/changelog/feed.xml">')
      expect(html).toContain('href="https://mapshq.org/blog/feed.xml"')
    })
  })

  describe('sitemap and robots', () => {
    it('list the public pages, countries and posts, and nothing signed-in or internal', async () => {
      const entries = await collectSitemapEntries({ root: process.cwd(), seo: config.app.seo, origin: 'https://mapshq.org' })
      const paths = entries.map(e => new URL(e.loc, 'https://mapshq.org').pathname)
      for (const p of ['/', '/coverage', '/coverage/fr', '/coverage/de', '/attributions', '/changelog', '/blog', `/blog/${post!.slug}`, '/legal/terms'])
        expect(paths).toContain(p)
      for (const country of matrix.countries)
        expect(paths).toContain(`/coverage/${country.code.toLowerCase()}`)
      expect(paths.filter(p => /^\/(?:dashboard|admin|styleguide|api|v1)(?:\/|$)/.test(p))).toEqual([])
      expect(paths).not.toContain('/legal/accept')
    })

    it('keep crawlers out of the dashboard, admin and API, and point at the sitemap', () => {
      const robots = buildRobotsTxt({ seo: config.app.seo, origin: 'https://mapshq.org' })
      for (const path of ['/api/', '/dashboard/', '/admin/', '/v1/'])
        expect(robots).toContain(`Disallow: ${path}`)
      expect(robots).toContain('Sitemap: https://mapshq.org/sitemap.xml')
    })
  })

  describe('blog feeds', () => {
    it('serve the published posts as RSS and JSON Feed', async () => {
      const rss = await renderBlogFeed(new Request('http://localhost/blog/feed.xml'))
      expect(rss?.headers.get('content-type')).toContain('application/rss+xml')
      const xml = await rss!.text()
      expect(xml).toContain('<title>MapsHQ blog</title>')
      expect(xml).toContain(`/blog/${post!.slug}`)
      const json = await (await renderBlogFeed(new Request('http://localhost/blog/feed.json')))!.json() as { items: Array<{ url: string }> }
      expect(json.items.map(i => i.url)).toContain(`${new URL(json.items[0]!.url).origin}/blog/${post!.slug}`)
    })
  })
})
