import { describe, expect, it } from 'bun:test'
import { canadianLineSql, normalizeCanadianLine } from '../../../app/Data/CanadianLines'
import { splitAddressLine } from '../../../app/Data/Pois'

describe('Canadian business dashed-line normalization (#426)', () => {
  it('drops leading unit numbers and keeps the second number as the house number', () => {
    const cases: Array<[string, { number: string, street: string }]> = [
      ['201-391 av Brochu', { number: '391', street: 'av Brochu' }],
      ['300-330 St. Mary Avenue', { number: '330', street: 'St. Mary Avenue' }],
      ['2005-928 Richards St', { number: '928', street: 'Richards St' }],
      ['101A - 2000 Credit Valley Road', { number: '2000', street: 'Credit Valley Road' }],
      ['208-8128 128 St', { number: '8128', street: '128 St' }],
    ]
    for (const [line, expected] of cases)
      expect(splitAddressLine(line, 'CA')).toEqual(expected)
  })

  it('keeps house numbers ahead of English and French numbered or named streets with a dash', () => {
    const cases: Array<[string, { number: string, street: string }]> = [
      ['618 - 10 Street', { number: '618', street: '10 Street' }],
      ['17115 - 100th Avenue NW', { number: '17115', street: '100th Avenue NW' }],
      ['1202-17 Ave SW', { number: '1202', street: '17 Ave SW' }],
      ['910-103a St SW', { number: '910', street: '103a St SW' }],
      ['5047 \u2013 11 ST SE', { number: '5047', street: '11 ST SE' }],
      ['11100 - 51 Ave 601', { number: '11100', street: '51 Ave 601' }],
      ['400 - Bayfield St', { number: '400', street: 'Bayfield St' }],
      ['618 - 10e Rue Ouest', { number: '618', street: '10e Rue Ouest' }],
      ['120 - 1re Avenue Est', { number: '120', street: '1re Avenue Est' }],
      ['618 - 10 Rd', { number: '618', street: '10 Rd' }],
      ['200 - 4th Dr SW', { number: '200', street: '4th Dr SW' }],
    ]
    for (const [line, expected] of cases) {
      const parsed = splitAddressLine(line, 'CA')
      expect(parsed).toEqual(expected)
      expect(parsed.street.startsWith('-')).toBe(false)
      expect(['street', 'avenue', 'rue', 'rd', 'dr']).not.toContain(parsed.street.toLowerCase())
    }
  })

  it('preserves adjacent house ranges and leaves US lines untouched', () => {
    expect(normalizeCanadianLine('5-7 rue Principale')).toBe('5-7 rue Principale')
    expect(splitAddressLine('5-7 rue Principale', 'CA')).toEqual({ number: '5-7', street: 'rue Principale' })
    expect(normalizeCanadianLine('10-12B King St')).toBe('10-12B King St')
    expect(splitAddressLine('10-12B King St', 'CA')).toEqual({ number: '10-12B', street: 'King St' })
    expect(splitAddressLine('12 Main St', 'CA')).toEqual({ number: '12', street: 'Main St' })
    expect(splitAddressLine('300-330 Main St', 'US')).toEqual({ number: '300-330', street: 'Main St' })
  })

  it('emits DuckDB-compatible SQL using code-point en-dash escapes', () => {
    const sql = canadianLineSql('line')
    expect(sql).toContain('\\x{2013}')
    expect(sql).not.toContain('\\u2013')
    expect(sql).toContain('NOT IN (2, 4)')
    expect(sql).toContain('rue|boulevard|blvd|boul')
  })
})
