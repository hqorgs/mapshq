import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { installRequestContext } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { translator } from '../../app/Support/i18n'
import { escapeHtml, highlight, highlightCli, highlightDiff, highlightJson } from '../../resources/data/highlight'
import {
  apiExplorerTabsFor,
  corePillarsFor,
  dxPrimitivesFor,
  faqPageData,
  heroSceneFor,
  homeFaqsFor,
  webSiteData,
  workflowHighlightsFor,
} from '../../resources/data/home'
import { homeBootScript } from '../../resources/data/theme'

const HOME_CSS = readFileSync(resolve('resources/assets/styles/home.css'), 'utf8')
const INDEX_STX = readFileSync(resolve('resources/views/index.stx'), 'utf8')

describe('Rex cinema-bento marketing homepage', () => {
  it('escapes HTML entities and tokenizes TypeScript, JSON, CLI, and diffs on the server', () => {
    expect(escapeHtml('<script>&</script>')).toBe('&lt;script&gt;&amp;&lt;/script&gt;')

    const tsHtml = highlight(`const hit = await geocode('1600 Pennsylvania Ave') // rooftop`)
    expect(tsHtml).toContain('<span class="tok-key">const</span>')
    expect(tsHtml).toContain('<span class="tok-fn">geocode</span>')
    expect(tsHtml).toContain('<span class="tok-str">\'1600 Pennsylvania Ave\'</span>')
    expect(tsHtml).toContain('<span class="tok-com">// rooftop</span>')

    const jsonHtml = highlightJson(`{"confidence":"rooftop","ok":true,"ms":11}`)
    expect(jsonHtml).toContain('<span class="tok-prop">"confidence"</span>')
    expect(jsonHtml).toContain('<span class="tok-str">"rooftop"</span>')
    expect(jsonHtml).toContain('<span class="tok-bool">true</span>')
    expect(jsonHtml).toContain('<span class="tok-bool">11</span>')

    const cliHtml = highlightCli(`curl 'https://api.mapshq.org/v1/suggest' -H 'X-MapsHQ-Key: mapshq_pk_...'`)
    expect(cliHtml).toContain('<span class="tok-cmd">curl</span>')
    expect(cliHtml).toContain('<span class="tok-flag">-H</span>')
    expect(cliHtml).toContain('<span class="tok-str">\'https://api.mapshq.org/v1/suggest\'</span>')

    const diffHtml = highlightDiff([
      { kind: 'del', lineNumber: '2', code: `const s = 'old'` },
      { kind: 'add', lineNumber: '2', code: `const s = 'new'` },
    ])
    expect(diffHtml).toContain('diff-row--del')
    expect(diffHtml).toContain('diff-row--add')
  })

  it('enforces hero desktop line-width budgets (<= 44 left / <= 28 right) and scene structure', async () => {
    const tr = await translator('en')
    const scene = heroSceneFor(tr)

    expect(scene.leftLines.length).toBeGreaterThanOrEqual(8)
    for (const line of scene.leftLines)
      expect(line.text.length, `left pane line too wide: ${line.text}`).toBeLessThanOrEqual(44)

    for (const row of scene.geojsonLines)
      expect(row.text.length, `right geojson line too wide: ${row.text}`).toBeLessThanOrEqual(28)

    for (const row of scene.tileLines)
      expect(row.text.length, `right tiles line too wide: ${row.text}`).toBeLessThanOrEqual(28)

    expect(scene.phoneSteps).toHaveLength(3)
  })

  it('provides 5 API explorer tabs, 3 workflow highlights, 6 accordion steps, 8 pillars, and synced FAQs', async () => {
    for (const locale of ['en', 'de'] as const) {
      const tr = await translator(locale)
      const tabs = apiExplorerTabsFor(tr)
      const highlights = workflowHighlightsFor(tr)
      const steps = dxPrimitivesFor(tr)
      const pillars = corePillarsFor(tr)
      const faqs = homeFaqsFor(tr)

      expect(tabs).toHaveLength(5)
      expect(highlights).toHaveLength(3)
      expect(steps).toHaveLength(6)
      expect(pillars).toHaveLength(8)
      expect(faqs.length).toBeGreaterThanOrEqual(5)

      const faqLd = faqPageData(faqs)
      expect(faqLd['@type']).toBe('FAQPage')
      expect((faqLd.mainEntity as unknown[]).length).toBe(faqs.length)
      expect(webSiteData()['@type']).toBe('WebSite')

      // Zero em-dashes (U+2014) or en-dashes (U+2013) anywhere in visible strings.
      const serialized = JSON.stringify({
        scene: heroSceneFor(tr),
        tabs,
        highlights,
        steps,
        pillars,
        faqs,
      })
      expect(/[\u2013\u2014]/.test(serialized), `dash found in ${locale} data`).toBe(false)
    }
  })

  it('ships guarded IntersectionObserver nav, URL theme override, and copy delegation in theme boot script', () => {
    expect(homeBootScript).toContain('IntersectionObserver')
    expect(homeBootScript).toContain('data-home-nav')
    expect(homeBootScript).toContain('data-home-bento')
    expect(homeBootScript).toContain('mapshq-color-mode')
    expect(homeBootScript).toContain('data-copy')
    expect(homeBootScript).toContain('data-subscribed')
  })

  it('enforces dual-theme tokens, 6px seams, Play/Pause, floating nav focus-within, and reduced-motion rules in home.css', () => {
    expect(HOME_CSS).toContain(':root.dark')
    expect(HOME_CSS).toContain('--hb-seam: 6px')
    expect(HOME_CSS).toContain('#hero-pause:checked')
    expect(HOME_CSS).toContain('animation-play-state: paused')
    expect(HOME_CSS).toContain('.site-header:focus-within')
    expect(HOME_CSS).toContain('@media (prefers-reduced-motion: reduce)')
    expect(HOME_CSS).toContain('clip-path: none !important')
    expect(/[\u2013\u2014]/.test(HOME_CSS)).toBe(false)
  })

  it('keeps index.stx free of client scripts and em/en dashes while preserving routes, FAQPage JSON-LD, and zero-JS controls', async () => {
    expect(INDEX_STX).not.toMatch(/<script\s+client\b/)
    expect(/[\u2013\u2014]/.test(INDEX_STX)).toBe(false)

    installRequestContext(() => ({ locale: 'en', path: '/' }))
    const html = await renderTemplate(resolve('resources/views/index.stx'), {
      options: await loadStxConfig(),
      context: { __stx_strict_hydration: true },
    })

    expect(html).toContain('data-home-bento="true"')
    expect(html).toContain('href="/assets/styles/home.css"')
    expect(html).toContain('id="hero-pause"')
    expect(html).toContain('id="api-tab-1"')
    expect(html).toContain('id="api-tab-5"')
    expect(html).toContain('id="dx-step-1"')
    expect(html).toContain('id="dx-step-6"')
    expect(html).toContain('name="home-faq"')

    // Preserved MapsHQ routes
    for (const href of ['/features', '/coverage', '/pricing', '/docs', '/register', '/compare/mapbox', '/compare/google'])
      expect(html, `missing link to ${href}`).toContain(`href="${href}"`)
    // A development-only page answers 404 to everyone else (app/Middleware/DevelopmentOnly.ts).
    expect(html).not.toContain('href="/styleguide')

    // Structured data includes Organization, SoftwareApplication, WebSite, and FAQPage
    const ldBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    const types = ldBlocks.flatMap((m) => {
      const parsed = JSON.parse(m[1]!)
      if (Array.isArray(parsed))
        return parsed.map((node: Record<string, unknown>) => node['@type'])
      if (Array.isArray(parsed['@graph']))
        return parsed['@graph'].map((node: Record<string, unknown>) => node['@type'])
      return [parsed['@type']]
    })
    expect(types).toEqual(expect.arrayContaining(['Organization', 'SoftwareApplication', 'WebSite', 'FAQPage']))
  }, 60_000)
})
