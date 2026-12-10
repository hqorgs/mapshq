import { describe, expect, it } from 'bun:test'
import { isoTime } from '../../../app/Admin/pipeline'
import { parseSlugs, roundTripSummary } from '../../../app/Coverage/report'

/**
 * The coverage report reads `index_builds` and `country_coverages` rows as the
 * database driver returns them (#128). The tests run on SQLite, which hands
 * back text; production runs on Postgres, which hands back a `Date` for a
 * timestamp and the decoded value for a `jsonb` column. A `Date` in
 * `finished_at` made `GET /api/coverage.json` and `/api/coverage.geojson`
 * answer 500 in production, and decoded `jsonb` silently showed every country
 * as not covered. Both shapes must read the same.
 */
describe('coverage report rows from SQLite and Postgres (#128)', () => {
  const ROUND_TRIP = { sampled: 200, levelVerified: true, variants: { full: { top1: 180, top5: 196 } } }

  it('reads a build\'s finished_at as text (SQLite) or as a Date (Postgres)', () => {
    expect(isoTime('2026-11-20 08:30:00')).toBe('2026-11-20T08:30:00.000Z')
    expect(isoTime(new Date('2026-11-20T08:30:00Z'))).toBe('2026-11-20T08:30:00.000Z')
    expect(isoTime(new Date(Number.NaN))).toBeNull()
    expect(isoTime(null)).toBeNull()
  })

  it('reads a row\'s sources as JSON text (SQLite) or a decoded array (Postgres jsonb)', () => {
    expect(parseSlugs('["overture-fr","osm-gb"]')).toEqual(['overture-fr', 'osm-gb'])
    expect(parseSlugs(['overture-fr', 'osm-gb'])).toEqual(['overture-fr', 'osm-gb'])
    expect(parseSlugs(['overture-fr', 7])).toEqual(['overture-fr'])
    expect(parseSlugs('not json')).toEqual([])
    expect(parseSlugs(null)).toEqual([])
  })

  it('reads a row\'s round trip as JSON text (SQLite) or a decoded object (Postgres jsonb)', () => {
    const summary = { sampled: 200, top1: 180, top5: 196, levelVerified: true }
    expect(roundTripSummary(JSON.stringify(ROUND_TRIP))).toEqual(summary)
    expect(roundTripSummary(ROUND_TRIP)).toEqual(summary)
    expect(roundTripSummary({ sampled: 200 })).toBeNull()
    expect(roundTripSummary('not json')).toBeNull()
    expect(roundTripSummary(null)).toBeNull()
  })
})
