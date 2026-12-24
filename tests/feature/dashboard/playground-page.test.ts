import { beforeAll, describe, expect, it } from 'bun:test'
import path from 'node:path'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'

/**
 * The playground page (#124) as the server renders it: on the dashboard
 * layout, with every control, the map and the three panels, and nothing a key
 * could leak through. Rendered with the app's own stx config (config/ui.ts
 * and its component plugins), as `buddy dev` renders it; the `auth` page
 * middleware belongs to the serve path and is not exercised here.
 */

const page = path.resolve('resources/views/dashboard/playground.stx')

async function render(query: Record<string, string> = {}): Promise<string> {
  return renderTemplate(page, { options: await loadStxConfig(), context: { query } })
}

describe('playground page (#124)', () => {
  let html = ''

  beforeAll(async () => {
    html = await render({ q: '1600 pennsy', key: 'mapshq_pk_fromalink', project: 'someone-elses' })
  }, 120_000)

  it('renders on the dashboard layout with the Playground link active', () => {
    expect(html).toContain('<!-- stx-layout: dashboard -->')
    expect(html).toContain('<title>Playground · MapsHQ</title>')
    expect(html).toMatch(/href="\/dashboard\/playground"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/dashboard\/playground"/)
    expect(html).not.toContain('could not be resolved')
  })

  it('has the key chooser, the operations, every parameter and the map', () => {
    for (const marker of ['key', 'params', 'map', 'results', 'inspector', 'request', 'response', 'share'])
      expect(html).toContain(`data-playground="${marker}"`)
    for (const id of ['playground-project', 'playground-key', 'playground-q', 'playground-point', 'playground-line', 'playground-city', 'playground-postal', 'playground-region', 'playground-country', 'playground-countries', 'playground-proximity', 'playground-bbox', 'playground-language', 'playground-limit', 'playground-session'])
      expect(html).toContain(`id="${id}"`)
    for (const type of ['address', 'street', 'place', 'district', 'region', 'country', 'postcode'])
      expect(html).toContain(`value="${type}" x-model="types"`)
    for (const label of ['Suggest', 'Forward search', 'Reverse', 'Verify'])
      expect(html).toContain(label)
    expect(html).toContain('Limit (1 to 10)')
  })

  it('uses the stx combobox with an async source for suggest', () => {
    expect(html).toContain('data-stx-combobox')
    expect(html).toContain(':source="suggestSource"')
    expect(html).toMatch(/data-stx-combobox-input[\s\S]{0,300}value="1600 pennsy"/)
  })

  it('draws the map with ts-maps on the MapsHQ tile host', () => {
    expect(html).toContain('data-playground="map"')
    expect(html).toContain('data-tiles="https://tiles.mapshq.org"')
  })

  // stx bundles the stylesheets a signal script imports (0.2.1017).
  it('puts the ts-maps stylesheet the map imports on the page', () => {
    expect(html).toContain('data-stx-vendor="ts-maps/styles.css"')
  })

  // #130: the map's `await import('ts-maps')` is a registry of its own,
  // fetched when the map is first shown, so the page's first paint does not
  // wait for the map library (stacksjs/stx#2332, stx 0.2.1021).
  it('loads ts-maps only when the map asks for it', async () => {
    const served = await renderTemplate(page, { options: { ...await loadStxConfig(), buildMode: 'serve' } as never, context: { query: {} } })
    const loader = served.match(/<script[^>]*data-stx-lazy-modules[^>]*>([\s\S]*?)<\/script>/)
    expect(loader).not.toBeNull()
    const lazySrc = loader![1]!.match(/s\["npm:ts-maps"\]="([^"]+)"/)?.[1]
    expect(lazySrc).toMatch(/^\/_stx\/modules\.[0-9a-f]+\.js$/)
    const pageModules = served.match(/<script[^>]*data-stx-modules[^>]*src="([^"]+)"/)?.[1]
    expect(pageModules).toBeDefined()
    expect(pageModules).not.toBe(lazySrc)
  }, 120_000)

  it('never puts a key in the page, even one a link carried', () => {
    expect(html).not.toMatch(/mapshq_(sk|pk)_/)
    expect(html).not.toContain('someone-elses')
  })
})
