import { afterAll, describe, expect, it } from 'bun:test'
import { resolve } from 'node:path'
import { config, installRequestContext } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'

/**
 * The home page's live demo (#115) as the server renders it: the
 * illustration until a demo key is configured, then the demo, in the page's
 * language, with its code loaded only on demand.
 */

const demo = config.mapshq.demo as { key: string }
const originalKey = demo.key
const DEMO_KEY = 'mapshq_pk_demo_page_test'

async function render(locale: string, options: Record<string, unknown> = {}): Promise<string> {
  installRequestContext(() => ({ locale, path: locale === 'en' ? '/' : `/${locale}/` }))
  return renderTemplate(resolve('resources/views/index.stx'), {
    options: { ...await loadStxConfig(), ...options } as never,
    context: { __stx_strict_hydration: true },
  })
}

afterAll(() => {
  demo.key = originalKey
})

describe('home page demo (#115)', () => {
  it('shows the illustration while no demo key is configured', async () => {
    demo.key = ''
    const html = await render('en')
    expect(html).not.toContain('data-home-demo')
    expect(html).toContain('Illustration, using the example result from the API reference.')
    // No key at all reaches the page (the API sample's `mapshq_pk_...` is a placeholder).
    expect(html).not.toContain('data-key=')
    expect(html).not.toMatch(/mapshq_(pk|sk)_[A-Za-z0-9]/)
  }, 120_000)

  it('shows the live demo once one is, with its field, filters, result and map', async () => {
    demo.key = DEMO_KEY
    const html = await render('en')
    expect(html).toContain('data-home-demo')
    expect(html).not.toContain('Illustration, using the example result from the API reference.')
    expect(html).toContain(`data-key="${DEMO_KEY}"`)
    expect(html).toMatch(/<label for="home-demo-address"[^>]*>Search for an address<\/label>/)
    expect(html).toMatch(/<input[^>]*id="home-demo-address"[^>]*autocomplete="off"/)
    expect(html).toContain('<option value="">All countries</option>')
    expect(html).toContain('<option value="US">United States</option>')
    expect(html).toContain('<option value="DE">Germany</option>')
    expect(html).toContain('data-tiles="https://tiles.mapshq.org"')
    expect(html).toContain('role="status"')
    expect(html).toContain('Live, on the production API, with a key that works only on this site.')
    // The publishable demo key is the only key on the page.
    expect(html).not.toMatch(/mapshq_sk_[A-Za-z0-9]/)
  }, 120_000)

  it('speaks the page\'s language', async () => {
    demo.key = DEMO_KEY
    const html = await render('de')
    expect(html).toMatch(/<label for="home-demo-address"[^>]*>Nach einer Adresse suchen<\/label>/)
    expect(html).toContain('<option value="">Alle Länder</option>')
    expect(html).toContain('<option value="US">Vereinigte Staaten</option>')
    // The words the browser writes later travel with the page, in German too.
    expect(html).toContain('Letzte Anfrage: {ms} ms')
    expect(html).not.toContain('Last request: {ms} ms')
  }, 120_000)

  it('loads the address field and the map only when they are used', async () => {
    demo.key = DEMO_KEY
    const served = await render('en', { buildMode: 'serve' })
    const loader = served.match(/<script[^>]*data-stx-lazy-modules[^>]*>([\s\S]*?)<\/script>/)
    expect(loader).not.toBeNull()
    const pageModules = served.match(/<script[^>]*data-stx-modules[^>]*src="([^"]+)"/)?.[1]
    for (const specifier of ['ts-maps/autocomplete', 'ts-maps/services', 'ts-maps']) {
      const src = loader![1]!.match(new RegExp(`s\\["npm:${specifier.replace('/', '\\/')}"\\]="([^"]+)"`))?.[1]
      expect(src, specifier).toMatch(/^\/_stx\/modules\.[0-9a-f]+\.js$/)
      expect(src).not.toBe(pageModules)
    }
    expect(served).toContain('data-stx-vendor="ts-maps/autocomplete.css"')
  }, 120_000)
})
