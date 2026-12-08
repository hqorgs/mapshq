import { describe, expect, it } from 'bun:test'
import { SAMPLES, slope, streetDocsSql, streetsSchema, verdict } from '../../app/Data/bench/indexRam'

describe('benchmark B1', () => {
  it('fits marginal bytes per document, separating the first-import overhead', () => {
    const fit = slope([{ documents: 0, activeBytes: 50e6 }, { documents: 1000, activeBytes: 200_250_000 }, { documents: 2000, activeBytes: 200_500_000 }, { documents: 3000, activeBytes: 200_750_000 }])
    expect(fit.bytesPerDoc).toBeCloseTo(250)
    expect(fit.interceptBytes).toBeCloseTo(200e6)
  })

  it('applies the #3 gate', () => {
    expect(verdict(7.4e9)).toBe('pass')
    expect(verdict(9e9)).toBe('levers')
    expect(verdict(11e9)).toBe('fail')
  })

  it('uses the ADR 0004 schema: no facets, unindexed display fields, importance as default sort', () => {
    const schema = streetsSchema('s') as { fields: Array<{ name: string, facet?: boolean, index?: boolean, type: string }>, default_sorting_field: string }
    expect(schema.default_sorting_field).toBe('importance')
    expect(schema.fields.find(f => f.name === 'location')?.type).toBe('geopoint')
    expect(schema.fields.filter(f => f.name.startsWith('d_')).every(f => f.index === false)).toBe(true)
    expect(schema.fields.some(f => f.facet === true)).toBe(false)
    expect((streetsSchema('s', 'no-geopoint') as { fields: Array<{ name: string }> }).fields.some(f => f.name === 'location')).toBe(false)
    const coarse = streetsSchema('s', 'coarse-cell') as { fields: Array<{ name: string, type: string, index?: boolean }> }
    expect(coarse.fields.some(f => f.name === 'location')).toBe(false)
    expect(coarse.fields.find(f => f.name === 'cell')?.type).toBe('int32')
    expect(coarse.fields.find(f => f.name === 'lat')).toMatchObject({ type: 'float', index: false })
    expect(coarse.fields.find(f => f.name === 'lng')).toMatchObject({ type: 'float', index: false })
  })

  it('builds one street query per sample', () => {
    for (const s of SAMPLES) expect(streetDocsSql('2026-11-18.0', s)).toContain(s.where)
  })
})
