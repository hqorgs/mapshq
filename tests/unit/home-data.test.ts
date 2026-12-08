import { describe, expect, it } from 'bun:test'
import matrix from '../../database/data/coverage-matrix.json'
import plans from '../../docs/adr/0005-plans.json'
import { coverageLevels, coverageMap, coverageTotals, endpoints, homePlans, samples } from '../../resources/data/home'

// The homepage (#115) may not type a figure in: each one is read from the file that decides it.
describe('homepage data', () => {
  it('shows every plan of ADR 0005 with its own price and allowance', () => {
    expect(homePlans.map(plan => plan.name)).toEqual(plans.plans.map(plan => plan.productName.replace(/^MapsHQ /, '')))
    for (const [i, plan] of plans.plans.entries()) {
      const monthly = plan.pricing.find(price => price.interval === 'month')
      const shown = homePlans[i]!
      expect(shown.price).toBe(`$${((monthly?.price ?? 0) / 100).toLocaleString('en-US')}`)
      expect(shown.sessions).toBe(plan.limits.sessions.toLocaleString('en-US'))
      expect(shown.requests).toBe(plan.limits.requests.toLocaleString('en-US'))
      expect(shown.ipGeolocation).toBe(plan.features.ipGeolocation ? 'IP geolocation included' : 'IP geolocation on paid plans')
    }
  })

  it('counts each country of the coverage matrix once, at its expected level', () => {
    expect(coverageTotals.countries).toBe(matrix.countries.length)
    expect(coverageLevels.reduce((sum, level) => sum + level.countries, 0)).toBe(matrix.countries.length)
    for (const level of coverageLevels)
      expect(level.countries).toBe(matrix.countries.filter(country => country.expectedLevel === level.level).length)
  })

  it('draws only countries the matrix lists, each with an outline', () => {
    const drawn = [...coverageMap.rooftop, ...coverageMap.street, ...coverageMap.place]
    const expected = new Map(matrix.countries.map(country => [country.code, country.expectedLevel]))
    expect(drawn.length).toBeGreaterThan(30)
    for (const country of drawn) {
      expect(country.level).toBe(expected.get(country.code)!)
      expect(country.d.startsWith('M')).toBe(true)
    }
  })

  it('keeps the response sample valid JSON in the documented result shape', () => {
    const text = samples.responseHtml.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    const body = JSON.parse(text)
    expect(Object.keys(body)).toEqual(['results', 'attribution'])
    expect(body.results[0].placeType).toBe('address')
    // /v1/suggest returns results without `bbox` (ADR 0004).
    expect('bbox' in body.results[0]).toBe(false)
  })

  it('writes no em dash or en dash into visible text', () => {
    const visible = JSON.stringify([homePlans, coverageLevels, endpoints])
    expect(/[\u2013\u2014]/.test(visible)).toBe(false)
  })
})
