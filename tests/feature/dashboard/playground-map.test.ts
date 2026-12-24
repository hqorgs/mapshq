import { describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'

describe('playground map', () => {
  // The tile host refuses every request without a key, so a map without one is blank.
  it('gives the map the site\'s public key', async () => {
    const demo = config.mapshq.demo as { key: string }
    const before = demo.key
    try {
      demo.key = 'mapshq_pk_site'
      const html = await renderTemplate('resources/views/dashboard/playground.stx', { options: await loadStxConfig(), context: { query: {} } })
      expect(html).toContain('data-tiles="https://tiles.mapshq.org" data-key="mapshq_pk_site"')
    }
    finally {
      demo.key = before
    }
  }, 120_000)
})
