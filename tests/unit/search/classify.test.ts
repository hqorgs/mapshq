import type { ClassifiedToken } from '../../../app/Search/Query/types'
import { describe, expect, it } from 'bun:test'
import { classify } from '../../../app/Search/Query/classify'
import { tokenize } from '../../../app/Search/Query/tokenize'
import { PROFILE_COUNTRIES, profileFor } from '../../../app/Search/profiles'

interface FixtureRow {
  q: string
  /** Each token: text, top class, and optionally its value (`number|suffix` for house numbers). */
  tokens: Array<[string, string, string?]>
  /** Other classes a token must also carry: the ambiguity is kept, not forced. */
  also?: Record<string, string[]>
}

const FIXTURES = new URL('../../fixtures/classify/', import.meta.url)

async function rows(country: string): Promise<FixtureRow[]> {
  const text = await Bun.file(new URL(`${country.toLowerCase()}.jsonl`, FIXTURES)).text()
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line) as FixtureRow)
}

function valueOf(token: ClassifiedToken): string | undefined {
  const top = token.candidates[0]!
  return top.houseNumber ? `${top.houseNumber.number}|${top.houseNumber.suffix}` : top.value
}

function run(country: string, q: string): ClassifiedToken[] {
  return classify(tokenize(q), profileFor(country)!).tokens
}

describe('classifier fixtures', () => {
  for (const country of PROFILE_COUNTRIES) {
    it(`${country}: every fixture row passes`, async () => {
      const table = await rows(country)
      expect(table.length).toBeGreaterThan(0)
      for (const row of table) {
        const tokens = run(country, row.q)
        expect({ q: row.q, tokens: tokens.map(t => t.text) }).toEqual({ q: row.q, tokens: row.tokens.map(t => t[0]) })
        row.tokens.forEach(([text, cls, value], i) => {
          const token = tokens[i]!
          expect({ q: row.q, text, top: token.candidates[0]!.class }).toEqual({ q: row.q, text, top: cls })
          if (value !== undefined)
            expect({ q: row.q, text, value: valueOf(token) }).toEqual({ q: row.q, text, value })
        })
        for (const [text, classes] of Object.entries(row.also ?? {})) {
          const token = tokens.find(t => t.text === text)!
          for (const cls of classes)
            expect({ q: row.q, text, classes: token.candidates.map(c => c.class).includes(cls as never) }).toEqual({ q: row.q, text, classes: true })
        }
      }
    })
  }
})

describe('reference queries from the architecture ADR', () => {
  it('1600 pennsy (US): leading house number, street prefix', () => {
    const [number, word] = run('US', '1600 pennsy')
    expect(number!.candidates[0]).toMatchObject({ class: 'number', houseNumber: { number: '1600', suffix: '' } })
    expect(word!.partial).toBe(true)
    expect(word!.candidates[0]).toMatchObject({ class: 'word', value: 'pennsy' })
  })

  it('hauptstr 12 ber (DE): compound street, trailing house number, locality prefix', () => {
    const [street, number, locality] = run('DE', 'hauptstr 12 ber')
    expect(street!.candidates[0]).toMatchObject({ class: 'word', value: 'haupt str' })
    expect(number!.candidates[0]).toMatchObject({ class: 'number', houseNumber: { number: '12', suffix: '' } })
    expect(locality!.partial).toBe(true)
    expect(locality!.candidates[0]).toMatchObject({ class: 'word', value: 'ber' })
  })

  it('10 downing st (GB): the street type still being typed is not forced', () => {
    const [number, street, type] = run('GB', '10 downing st')
    expect(number!.candidates[0]).toMatchObject({ class: 'number', houseNumber: { number: '10' } })
    expect(street!.candidates[0]!.class).toBe('word')
    expect(type!.candidates[0]!.class).toBe('word')
    expect(type!.candidates.map(c => c.class)).toContain('streetType')
  })

  it('75008 rue de (FR): five digits read as a postcode first, house number kept as an alternative', () => {
    const [code, rue, de] = run('FR', '75008 rue de')
    expect(code!.candidates[0]).toMatchObject({ class: 'postcode', value: '75008' })
    expect(code!.candidates.map(c => c.class)).toContain('number')
    expect(rue!.candidates[0]).toMatchObject({ class: 'streetType', value: 'rue' })
    expect(de!.partial).toBe(true)
  })
})

describe('house-number forms', () => {
  const cases: Array<[string, string, string, string]> = [
    ['DE', 'hauptstr 12', '12', ''],
    ['DE', 'hauptstr 12a', '12', 'a'],
    ['DE', 'hauptstr 12 A', '12', 'a'],
    ['FR', '12 bis rue de la paix', '12', 'bis'],
    ['FR', '3 ter rue de la paix', '3', 'ter'],
    ['PL', 'marszalkowska 10/3', '10', '/3'],
    ['DE', 'hauptstr 12-14', '12', '-14'],
    ['US', '12 1/2 main st', '12', ' 1/2'],
  ]
  it.each(cases)('%s %p', (country, q, number, suffix) => {
    const token = run(country, q).find(t => t.candidates[0]!.class === 'number')!
    expect(token.candidates[0]!.houseNumber).toEqual({ number, suffix })
  })

  it('does not read a lone letter after the number as a suffix in number-first countries', () => {
    const tokens = run('US', '12 n main st')
    expect(tokens.map(t => t.text)).toEqual(['12', 'n', 'main', 'st'])
  })

  it.each([
    ['FR', '12 B rue Pasteur Dijon', '12 b'],
    ['FR', '3 D rue de la Paix', '3 d'],
    ['CA', '81 A Broad St, Sussex', '81 a'],
    ['CA', '81 a rue Sherbrooke', '81 a'],
    ['GB', '221 B Baker Street', '221 b'],
    // The street is called by the letter, or the letter opens its name.
    ['US', '100 B Street San Diego', '100'],
    ['US', '10 C Avenue', '10'],
    ['US', '3500 A 5th Ave', '3500'],
    ['US', '81 E Broad St', '81'],
    ['CA', '81 D\'Arcy St', '81'],
    ['CA', '81 O Connor St', '81'],
    ['US', '300 B B King Blvd', '300'],
    // Still being typed: `12 A Bro` can become A Brook Road or 12a Broad Street.
    ['US', '12 A Bro', '12'],
  ])('%s %p: the number is %p (#308)', (country, q, number) => {
    expect(run(country, q)[0]!.text).toBe(number)
  })
})

describe('postcodes', () => {
  const cases: Array<[string, string, string]> = [
    ['GB', 'sw1a 2aa', 'sw1a2aa'],
    ['GB', 'SW1A2AA', 'sw1a2aa'],
    ['CA', 'k1a 0b1', 'k1a0b1'],
    ['NL', '1012 ab', '1012ab'],
    ['CZ', '110 00', '11000'],
    ['PL', '00-950', '00950'],
    ['PT', '1100-148', '1100148'],
    ['LU', 'L-1009', '1009'],
    ['LV', 'LV-1050', '1050'],
    ['IE', 'd02 x285', 'd02x285'],
  ]
  it.each(cases)('%s %p', (country, q, compact) => {
    const [token] = run(country, q)
    expect(token!.candidates[0]).toMatchObject({ class: 'postcode', value: compact })
  })

  it('recognises a partial postcode while it is typed', () => {
    expect(run('GB', 'sw1a 2')[0]!.candidates[0]).toMatchObject({ class: 'postcode' })
    expect(run('CA', 'k1a 0b')[0]!.candidates[0]).toMatchObject({ class: 'postcode' })
    expect(run('NL', '1012 a')[0]!.candidates[0]).toMatchObject({ class: 'postcode' })
  })

  it('keeps a five-digit token ambiguous where postcodes have five digits', () => {
    for (const country of ['US', 'DE', 'FR', 'ES', 'IT', 'MX']) {
      const classes = run(country, '12345 ').at(0)!.candidates.map(c => c.class)
      expect(classes).toContain('postcode')
      expect(classes).toContain('number')
    }
  })
})

describe('units and regions', () => {
  it('reads the token after a unit designator as the unit', () => {
    const tokens = run('US', '350 5th ave suite 3300 ')
    const unit = tokens.find(t => t.text === 'suite')!
    expect(unit.candidates[0]).toMatchObject({ class: 'unit', role: 'designator', value: '3300' })
    expect(tokens.find(t => t.text === '3300')!.candidates[0]).toMatchObject({ class: 'unit', role: 'value' })
  })

  it('reads a leading # before a street as a house number marker when no other house number is present', () => {
    const hashHouse = run('US', '#123 Main St, New York ')
    expect(hashHouse[0]!.candidates[0]).toMatchObject({ class: 'number', role: 'marker' })
    expect(hashHouse[1]!.candidates[0]).toMatchObject({ class: 'number', houseNumber: { number: '123', suffix: '' } })

    const hashOrdinal = run('US', '#350 5th Ave, New York ')
    expect(hashOrdinal[0]!.candidates[0]).toMatchObject({ class: 'number', role: 'marker' })
    expect(hashOrdinal[1]!.candidates[0]).toMatchObject({ class: 'number', houseNumber: { number: '350', suffix: '' } })

    // When a real house number follows or precedes `#`, `#` remains a unit designator.
    const unitAhead = run('US', '#4B 123 Main St, New York ')
    expect(unitAhead[0]!.candidates[0]).toMatchObject({ class: 'unit', role: 'designator', value: '4b' })
    expect(unitAhead[2]!.candidates[0]).toMatchObject({ class: 'number', houseNumber: { number: '123', suffix: '' } })

    const unitBehind = run('US', '123 Main St #4B ')
    expect(unitBehind[0]!.candidates[0]).toMatchObject({ class: 'number', houseNumber: { number: '123', suffix: '' } })
    expect(unitBehind[3]!.candidates[0]).toMatchObject({ class: 'unit', role: 'designator', value: '4b' })
  })

  it('keeps a region code ambiguous with a plain word', () => {
    const de = run('US', 'main st de ').at(-1)!
    expect(de.candidates.map(c => c.class)).toEqual(expect.arrayContaining(['regionCode', 'word']))
  })

  it('does not treat the last token as a complete street type or region code while typing', () => {
    const st = run('US', 'main st').at(-1)!
    expect(st.candidates[0]!.class).toBe('word')
    const ca = run('US', 'main st ca').at(-1)!
    expect(ca.candidates[0]!.class).toBe('word')
  })
})

describe('classifier purity', () => {
  it('returns equal output for equal input', () => {
    for (const country of PROFILE_COUNTRIES)
      expect(run(country, '12 main st, 10115 springfield')).toEqual(run(country, '12 main st, 10115 springfield'))
  })

  it('gives every token a candidate, a compound nothing recognises included', () => {
    // These classified to a token with no candidates, and classify threw on it:
    // a query with a foreign prefixed postcode failed the release gate (and suggest).
    for (const country of PROFILE_COUNTRIES) {
      for (const q of ['05-07 rue', '0/1', 'ab-1234', 'D-54290 Trier', 'NY-12345', 'abc-123']) {
        const { tokens } = classify(tokenize(q), profileFor(country)!)
        for (const token of tokens)
          expect(token.candidates.length, `${country} ${q}: ${token.text}`).toBeGreaterThan(0)
      }
    }
  })

  it('has no module-level mutable state and performs no I/O', async () => {
    for (const file of ['classify.ts', 'tokenize.ts']) {
      const source = await Bun.file(new URL(`../../../app/Search/Query/${file}`, import.meta.url)).text()
      expect(source).not.toMatch(/^(?:export )?(?:let|var) /m)
      expect(source).not.toMatch(/\b(?:fetch|Bun\.file|readFile|node:fs)\b/)
    }
  })
})
