import { afterAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { installRequestContext } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { translatorFor } from '../../app/Support/i18n'
import appConfig from '../../config/app'
import { FEATURE_SLUGS, featureFamiliesFor, featuresFor } from '../../resources/data/features'
import { productFamiliesFor } from '../../resources/data/products'
import { socialCardPages } from '../../resources/data/social-cards'

/**
 * The feature pages: /features lists every feature by family, each feature
 * has its own page with the request that runs it and its docs, the header's
 * Features menu links to every one, and the sitemap and social cards know
 * them all. In German they show none of the English they replace.
 */

async function page(view: string, locale: string, params: Record<string, string> = {}): Promise<{ status: number, html: string }> {
  installRequestContext(() => ({ locale, path: locale === 'en' ? '/features' : `/${locale}/features` }))
  const context: Record<string, unknown> = { params }
  const html = await renderTemplate(resolve('resources/views', view), { options: await loadStxConfig(), context })
  return { status: Number(context.__stxResponseStatus ?? 200), html }
}

const en = translatorFor('en')
const de = translatorFor('de')

describe('feature pages', () => {
  afterAll(() => installRequestContext(() => ({ locale: 'en', path: '/' })))

  it('lists every feature once, in a family, with a docs page and a request', () => {
    const features = featuresFor(en)
    expect(features.map(f => f.slug)).toEqual([...FEATURE_SLUGS])
    expect(new Set(FEATURE_SLUGS).size).toBe(FEATURE_SLUGS.length)
    for (const feature of features) {
      expect(feature.slug).toMatch(/^[a-z0-9-]+$/)
      expect(feature.docs).toMatch(/^\//)
      expect(feature.request.length).toBeGreaterThan(10)
      expect(feature.points).toHaveLength(3)
    }
    expect(featureFamiliesFor(en).flatMap(f => f.features)).toHaveLength(features.length)
  })

  it('links every homepage product to a feature page that exists', () => {
    const hrefs = productFamiliesFor(en).flatMap(family => family.items.map(item => item.href))
    for (const href of hrefs)
      expect(FEATURE_SLUGS).toContain(href.replace('/features/', ''))
  })

  it('renders /features with every feature, and the header menu links to each', async () => {
    const { status, html } = await page('features/index.stx', 'en')
    expect(status).toBe(200)
    expect(html).toContain('<link rel="canonical" href="')
    expect(html).toContain(en.t('feature_pages.index_heading'))
    for (const slug of FEATURE_SLUGS)
      expect(html.split(`href="/features/${slug}"`).length - 1, slug).toBeGreaterThanOrEqual(2)
    expect(html).toContain('id="site-features-menu"')
  })

  it('renders each feature page with its request, docs link and the rest of its family', async () => {
    for (const feature of featuresFor(en)) {
      const { status, html } = await page('features/[feature].stx', 'en', { feature: feature.slug })
      expect(status, feature.slug).toBe(200)
      expect(html).toContain(`<h1 id="feature-title"`)
      expect(html).toContain(`>${feature.name}</h1>`)
      expect(html).toContain(`href="${feature.docs}"`)
      // An HTTP request has its method marked; the MCP example is a client's config.
      if (/^(?:GET|POST) /.test(feature.request))
        expect(html, feature.slug).toContain('class="feature-method"')
      expect(html).toMatch(new RegExp(`<link rel="canonical" href="[^"]*/features/${feature.slug}"`))
    }
  }, 60_000)

  it('answers 404 for a feature that does not exist', async () => {
    for (const slug of ['nope', '', '../index'])
      expect((await page('features/[feature].stx', 'en', { feature: slug })).status).toBe(404)
  })

  it('renders in German with the German words', async () => {
    const index = (await page('features/index.stx', 'de')).html
    expect(index).toContain(de.t('feature_pages.index_heading'))
    expect(index).not.toContain(en.t('feature_pages.index_lead'))
    const autocomplete = (await page('features/[feature].stx', 'de', { feature: 'autocomplete' })).html
    expect(autocomplete).toContain(de.t('feature_pages.items.autocomplete.tagline'))
    expect(autocomplete).not.toContain(en.t('feature_pages.items.autocomplete.body'))
    expect(autocomplete).not.toContain(en.t('feature_pages.points'))
  })

  it('puts every feature page in the sitemap and gives each a social card', () => {
    const entries = appConfig.seo.sitemap.entries()
    const cards = socialCardPages().map(card => card.path)
    for (const slug of FEATURE_SLUGS) {
      expect(entries).toContain(`/features/${slug}`)
      expect(cards).toContain(`/features/${slug}`)
    }
    expect(cards).toContain('/features')
  })

  it('opens the Features menu with CSS alone, by pointer and by keyboard', () => {
    const header = readFileSync(resolve('resources/components/SiteHeader.stx'), 'utf8')
    expect(header).toContain('.site-features:hover .site-features-menu')
    expect(header).toContain('.site-features:focus-within .site-features-menu')
  })
})
