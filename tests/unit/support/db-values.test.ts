import { describe, expect, it } from 'bun:test'
import { minutesBetween } from '../../../app/Data/BuildReport'
import { parseSteps } from '../../../app/Data/BuildProgress'
import { dbDate, dbJson, dbMs, dbTime } from '../../../app/Support/dbValues'

/**
 * Column values as SQLite (the tests, a checkout) and PostgreSQL (production)
 * return them must read the same. A PostgreSQL `Date` in a timestamp column
 * made the coverage API answer 500 in production; a decoded `jsonb` value
 * read as empty.
 */
describe('database values from SQLite and PostgreSQL', () => {
  const AT = '2026-11-20T08:30:00.000Z'

  it('reads a timestamp from SQLite text, a PostgreSQL Date, or ISO text with a zone', () => {
    expect(dbTime('2026-11-20 08:30:00')).toBe(AT)
    expect(dbTime(new Date(AT))).toBe(AT)
    expect(dbTime('2026-11-20T09:30:00+01:00')).toBe(AT)
    expect(dbTime('2026-11-20T08:30:00Z')).toBe(AT)
    expect(dbDate(new Date(AT))?.getTime()).toBe(Date.parse(AT))
    expect(dbMs('2026-11-20 08:30:00')).toBe(Date.parse(AT))
  })

  it('has no time for an empty or unreadable value', () => {
    for (const value of [null, undefined, '', '   ', 'not a date', new Date(Number.NaN)]) {
      expect(dbDate(value)).toBeNull()
      expect(dbTime(value)).toBeNull()
      expect(dbMs(value)).toBeNaN()
    }
  })

  it('reads a JSON column from SQLite text or a decoded PostgreSQL jsonb value', () => {
    expect(dbJson('{"a":[1,2]}')).toEqual({ a: [1, 2] })
    expect(dbJson({ a: [1, 2] })).toEqual({ a: [1, 2] })
    expect(dbJson(['x'])).toEqual(['x'])
    expect(dbJson('not json')).toBeUndefined()
    expect(dbJson(null)).toBeUndefined()
    expect(dbJson('')).toBeUndefined()
  })

  it('times a build from either kind of timestamp', () => {
    const now = new Date('2026-11-20T10:00:00Z')
    expect(minutesBetween('2026-11-20 08:30:00', now)).toBe(90)
    expect(minutesBetween(new Date(AT), now)).toBe(90)
  })

  it('reads a build\'s steps from text or jsonb, and nothing from junk', () => {
    const steps = { FR: { addresses: { status: 'done' } } }
    expect(parseSteps(JSON.stringify(steps))).toEqual(steps)
    expect(parseSteps(steps)).toEqual(steps)
    expect(parseSteps('nope')).toEqual({})
    expect(parseSteps(null)).toEqual({})
  })
})
