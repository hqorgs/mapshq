import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { http } from '@stacksjs/testing'
import { clearStatusSummary } from '../../app/Status/summary'

describe('GET /api/status (#106)', () => {
  const services = config.services as { statushq?: { readKey?: string } }
  const saved = services.statushq

  beforeEach(() => {
    // A developer's .env may hold the live key, which would ask StatusHQ itself.
    services.statushq = { ...saved, readKey: undefined }
    clearStatusSummary()
  })

  afterAll(() => {
    services.statushq = saved
  })

  it('answers publicly with the folded state and the status page, cacheable for a minute', async () => {
    const res = await http.get('/api/status')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=60')
    // StatusHQ is not connected here: the badge is told it does not know.
    expect(await res.json()).toMatchObject({ state: 'unknown', url: 'https://status.mapshq.org', monitors: 0, down: 0 })
  })
})
