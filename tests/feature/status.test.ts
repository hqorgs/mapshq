import { beforeEach, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import { clearStatusSummary } from '../../app/Status/summary'

describe('GET /api/status (#106)', () => {
  beforeEach(() => {
    clearStatusSummary()
  })

  it('answers publicly with the folded state and the status page, cacheable for a minute', async () => {
    const res = await http.get('/api/status')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=60')
    // StatusHQ is not connected in tests: the badge is told it does not know.
    expect(await res.json()).toMatchObject({ state: 'unknown', url: 'https://status.mapshq.org', monitors: 0, down: 0 })
  })
})
