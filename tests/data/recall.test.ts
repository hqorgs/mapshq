import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RecallAddress, RecallAnswer, RecallRow } from '../../app/Data/bench/recall'
import { askAgainAfter, dataHasHouse, engineMs, engineTimes, HELD_OUT, isClose, judgeRecall, judgeReverse, mapNear, recallMarkdown, recallQuery, recallSampleSql, reverseHasHouse, reverseMarkdown, sameAddressFar, showsStreet, streetFound, summarizeRecall, typedSoFar, typingMarkdown } from '../../app/Data/bench/recall'
import { duckdbExec } from '../../app/Data/duckdb'

const address = (over: Partial<RecallAddress> = {}): RecallAddress => ({
  country: 'DE', line: 'Unter den Linden 77', town: 'Berlin', postcode: '10117', region: null, lat: 52.5163, lng: 13.3802, near: 40, street: 'Unter den Linden', number: '77', ...over,
})
/** An id of the share the build leaves to this benchmark (`HELD_OUT`). */
function heldOut(name: string): string {
  for (let i = 0; ; i++) {
    if (new Bun.CryptoHasher('md5').update(`${name}${i}`).digest('hex') < '08')
      return `${name}${i}`
  }
}
const answer = (number: string | null, lat: number, lng: number, placeType = 'address', extra: { street?: string | null, postcode?: string | null, city?: string | null } = {}): RecallAnswer =>
  ({ text: 'x', center: { lat, lng }, placeType, properties: { house_number: number, ...extra } })

describe('real addresses found (#319)', () => {
  let dir = ''
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-recall-test-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('asks the way an address is written, with the state where people write one', () => {
    expect(recallQuery(address())).toBe('Unter den Linden 77, 10117 Berlin')
    expect(recallQuery(address({ country: 'US', line: '350 5th Ave', town: 'New York', postcode: '10118', region: 'US-NY' }))).toBe('350 5th Ave, New York, NY 10118')
    expect(recallQuery(address({ country: 'CA', line: '10 Rte Morissette', town: 'Colombier', postcode: null, region: 'CA-QC' }))).toBe('10 Rte Morissette, Colombier, QC')
    expect(recallQuery(address({ country: 'IT', line: 'Via Dante, 4', town: 'Milano', postcode: '20123', region: 'IT-MI' }))).toBe('Via Dante, 4, 20123 Milano MI')
    expect(recallQuery(address({ country: 'IT', line: 'Via Dante, 4', town: 'Milano', postcode: '20123', region: 'IT-25' }))).toBe('Via Dante, 4, 20123 Milano')
    expect(recallQuery(address({ country: 'ES', line: 'Calle De Covadonga 2', town: 'Oviedo', postcode: '33002', region: 'ES-AS' }))).toBe('Calle De Covadonga 2, 33002 Oviedo')
    expect(recallQuery(address({ postcode: null }))).toBe('Unter den Linden 77, Berlin')
  })

  it('counts a house by its number and place, however the street is spelt', () => {
    expect(judgeRecall(address(), [answer('77', 52.5165, 13.3799)])).toBe('house')
    expect(judgeRecall(address(), [answer(null, 52.517, 13.389), answer('77a', 52.5165, 13.3799)])).toBe('house')
    // Another number, the same number in another town, a town, and nothing at all.
    expect(judgeRecall(address(), [answer('7', 52.5165, 13.3799)])).toBe('street')
    expect(judgeRecall(address(), [answer('77', 48.1, 11.5)])).toBe('other')
    expect(judgeRecall(address(), [answer(null, 52.5165, 13.3799, 'place')])).toBe('other')
    expect(judgeRecall(address(), [])).toBe('none')
  })

  it('draws addresses without names, and finds the house the open data has nearby', async () => {
    const places = join(dir, 'places.parquet')
    const addresses = join(dir, 'addresses.parquet')
    const out = join(dir, 'sample.jsonl')
    const box = (lng: number, lat: number): string => `{'xmin': ${lng}, 'xmax': ${lng}, 'ymin': ${lat}, 'ymax': ${lat}}`
    const place = (id: string, freeform: string, country: string, confidence: number, lng: number, lat: number): string =>
      `('${heldOut(id)}', {'primary': 'Secret Name'}, [{'freeform': '${freeform}', 'locality': 'Berlin', 'postcode': '10117', 'region': NULL::VARCHAR, 'country': '${country}'}], ${confidence}, ${box(lng, lat)})`
    await duckdbExec(`
COPY (SELECT * FROM (VALUES ${[
  place('a', 'Unter den Linden 77', 'DE', 0.97, 13.3802, 52.5163),
  place('b', 'Friedrichstr. 5', 'DE', 0.97, 13.4, 52.6),
  place('f', 'Obchodná 20', 'SK', 0.97, 17.11, 48.147),
  place('c', 'Unsure 1', 'DE', 0.4, 13.38, 52.51),
  place('d', 'No number here', 'DE', 0.97, 13.38, 52.51),
  place('e', 'Rua Augusta 100', 'BR', 0.97, -46.6, -23.5),
].join(', ')}) t(id, names, addresses, confidence, bbox)) TO '${places}' (FORMAT parquet);
COPY (SELECT * FROM (VALUES ('Unter den Linden', '77', ${box(13.3801, 52.5164)}), ('Neustädtische Kirchstraße', '77', ${box(13.3809, 52.517)}), ('Obchodná', '503/20', ${box(17.1101, 48.1471)}), ('Unter den Linden', '75', ${box(13.3804, 52.5164)})) t(street, number, bbox)) TO '${addresses}' (FORMAT parquet);`)
    await duckdbExec(recallSampleSql('2026-12-16.0', { perCountry: 10, out, places, addresses }))
    const text = await Bun.file(out).text()
    expect(text).not.toContain('Secret Name')
    const rows = text.trim().split('\n').map(line => JSON.parse(line) as RecallAddress).sort((a, b) => a.line.localeCompare(b.line))
    expect(rows.map(r => [r.line, r.near, r.street, r.number])).toEqual([['Friedrichstr. 5', 0, null, null], ['Obchodná 20', 1, 'Obchodná', '503/20'], ['Unter den Linden 77', 3, 'Unter den Linden', '77']])
  })

  it('takes the same few of each country, five times as many of the United States', async () => {
    const places = join(dir, 'many.parquet')
    const addresses = join(dir, 'none.parquet')
    const out = join(dir, 'many.jsonl')
    const box = `{'xmin': 10.0, 'xmax': 10.0, 'ymin': 50.0, 'ymax': 50.0}`
    await duckdbExec(`
COPY (SELECT c || i AS id, [{'freeform': 'Street ' || i, 'locality': 'Town', 'postcode': '1', 'region': NULL::VARCHAR, 'country': c}] AS addresses, 0.95 AS confidence, ${box} AS bbox
  FROM range(2000) r(i), (VALUES ('US'), ('DE')) t(c)) TO '${places}' (FORMAT parquet);
COPY (SELECT 'x' AS street, '1' AS number, ${box} AS bbox WHERE false) TO '${addresses}' (FORMAT parquet);`)
    const draw = async (): Promise<string[]> => {
      await duckdbExec(recallSampleSql('2026-12-16.0', { perCountry: 3, out, places, addresses }))
      return (await Bun.file(out).text()).trim().split('\n').map((line) => { const row = JSON.parse(line) as RecallAddress; return `${row.country} ${row.line}` })
    }
    const first = await draw()
    // Nothing the build takes a house number from (#322).
    expect(HELD_OUT).toBe(`md5(id) < '08'`)
    expect(first.every(line => new Bun.CryptoHasher('md5').update(line.replace(' Street ', '')).digest('hex') < '08')).toBe(true)
    expect(first.filter(line => line.startsWith('US'))).toHaveLength(15)
    expect(first.filter(line => line.startsWith('DE'))).toHaveLength(3)
    expect(await draw()).toEqual(first)
  })

  it('takes a house nearby for the one asked for only on the same street', () => {
    const has = (country: string, line: string, street: string | null, number: string | null = '7'): boolean => dataHasHouse({ country, line, street, number })
    expect(has('DE', 'Hauptstr. 7', 'Hauptstraße')).toBe(true)
    expect(has('MX', 'Av. Lic. Benito Juárez García 7', 'AVENIDA BENITO JUÁREZ')).toBe(true)
    expect(has('CA', '7 Main St', 'Main Street')).toBe(true)
    // The number of another street, the same kind of street, no house at all.
    expect(has('MX', 'Calle Iturbide 7', 'CALLE HIDALGO')).toBe(false)
    expect(has('US', '7 Guthrie St', 'Ontario Street')).toBe(false)
    expect(has('DE', 'Hauptstr. 7', null, null)).toBe(false)
  })

  it('counts a street as near when its point is (#417)', () => {
    expect([[52.5165, 13.3799], [52.517, 13.389]].map(([lat, lng]) => isClose(address(), [answer(null, lat!, lng!)]))).toEqual([true, false])
    expect(isClose(address(), [answer(null, 52.5165, 13.3799, 'place')])).toBe(false)
    expect(isClose(address(), [])).toBe(false)
  })

  it('tells a wrong answer from the same address pinned farther than 300 m (#415)', () => {
    // Three examples from #415: exact address by number, street and postcode, more than 300 m away.
    const si = address({ country: 'SI', line: 'Dunajska cesta 167', town: 'Ljubljana', postcode: '1000', lat: 46.08, lng: 14.51 })
    expect(sameAddressFar(si, [answer('167', 46.086, 14.51, 'address', { street: 'Dunajska cesta', postcode: '1000' })])).toBe(true)

    const no = address({ country: 'NO', line: 'Lagmannsåsen 13B', town: 'Bødalen', postcode: '3472', lat: 59.75, lng: 10.45 })
    expect(sameAddressFar(no, [answer('13B', 59.756, 10.45, 'address', { street: 'Lagmannsåsen', postcode: '3472' })])).toBe(true)
    // Different letter suffix is a different house.
    expect(sameAddressFar(no, [answer('13A', 59.756, 10.45, 'address', { street: 'Lagmannsåsen', postcode: '3472' })])).toBe(false)

    const us = address({ country: 'US', line: '400 Frank Rd', town: 'Columbus', postcode: '43207', region: 'OH', lat: 39.9, lng: -83.0 })
    expect(sameAddressFar(us, [answer('400', 39.908, -83.0, 'address', { street: 'Frank Road', postcode: '43207' })])).toBe(true)
    expect(sameAddressFar(us, [answer('400', 39.908, -83.0, 'address', { street: 'Frank Road', postcode: '43207-1234' })])).toBe(true)

    // Already within 300 m, another postcode, another street, or no house number: not counted here.
    expect(sameAddressFar(us, [answer('400', 39.9001, -83.0, 'address', { street: 'Frank Road', postcode: '43207' })])).toBe(false)
    expect(sameAddressFar(us, [answer('400', 39.908, -83.0, 'address', { street: 'Frank Road', postcode: '43208' })])).toBe(false)
    expect(sameAddressFar(us, [answer('400', 39.908, -83.0, 'address', { street: 'Main Road', postcode: '43207' })])).toBe(false)
    expect(sameAddressFar(us, [answer(null, 39.908, -83.0, 'address', { street: 'Frank Road', postcode: '43207' })])).toBe(false)
    expect(sameAddressFar(address({ ...us, postcode: null }), [answer('400', 39.908, -83.0, 'address', { street: 'Frank Road', postcode: '43207' })])).toBe(false)
  })

  it('tells what the data lacks from what the search misses, worst country first', () => {
    const row = (country: string, verdict: RecallRow['verdict'], number: string | null, sameAddress = false): RecallRow => ({ ...address({ country, number }), verdict, worldwide: verdict === 'house' && country === 'MX' ? 'none' : verdict, sameAddress, got: null, gotWorldwide: null, engineMs: 4, engineMsWorldwide: null })
    const rows = [row('DE', 'house', '77', true), row('DE', 'house', null), { ...row('MX', 'street', '5', true), close: true }, row('MX', 'other', null), row('MX', 'house', '9'), row('MX', 'unanswered', null)]
    expect(summarizeRecall(rows)).toEqual([
      { country: 'MX', asked: 4, house: 1, street: 1, sameAddress: 1, close: 2, worldwide: 0, known: 2, knownFound: 1 },
      { country: 'DE', asked: 2, house: 2, street: 0, sameAddress: 0, close: 2, worldwide: 2, known: 1, knownFound: 1 },
    ])
    expect(recallMarkdown(rows, 'r1')).toContain('| MX | 4 | 25.0% | 25.0% | 50.0% | 25.0% | 0.0% | 50.0% | 50.0% |')
    expect(recallMarkdown(rows, 'r1')).toContain('Same address, > 300 m')
    expect(recallMarkdown(rows, 'r1')).toContain('in three tries: 2 of 12.')
    expect(recallMarkdown(rows, 'r1')).toContain('before all the data was read: 0, 0 of them')
    expect(recallMarkdown(rows.map(row => ({ ...row, degraded: row.verdict === 'street' || row.verdict === 'house', degradedWorldwide: false })), 'r1')).toMatch(/before all the data was read: [1-9]\d*, [1-9]\d* of them with the country/)
    expect(recallMarkdown(rows, 'r1')).toContain('| With the country | 6 | 4.0 | 4.0 | 4.0 |\n| Without | 0 | n/a | n/a | n/a |')
  })

  it('judges the first address at a business\'s own position (#441)', () => {
    const at = (number: string | null, street: string | null, postcode: string | null = null, city: string | null = null): RecallAnswer => answer(number, 52.5163, 13.3802, 'address', { street, postcode, city })
    expect(judgeReverse(address(), [at('77', 'Unter den Linden')])).toBe('house')
    expect(judgeReverse(address(), [at('75', 'Unter den Linden'), at('77', 'Unter den Linden')])).toBe('street')
    expect(judgeReverse(address(), [at(null, 'Unter den Linden')])).toBe('street')
    // The number alone is not the house: it stands on another street.
    expect(judgeReverse(address(), [at('77', 'Wilhelmstraße', '10117')])).toBe('town')
    expect(judgeReverse(address(), [at('4', 'Wilhelmstraße', null, 'BERLIN')])).toBe('town')
    expect(judgeReverse(address(), [at('4', 'Hauptstraße', '14467', 'Potsdam')])).toBe('other')
    expect(judgeReverse(address({ postcode: null }), [at('4', 'Hauptstraße')])).toBe('other')
    expect(judgeReverse(address(), [])).toBe('none')
    // Written in other letters than the register's: the street a search finds it on says it is the same.
    const sofia = address({ country: 'BG', line: 'Vitosha Blvd 111', town: 'София', postcode: '1000' })
    const [house, next] = [at('111', 'Булевард Витоша'), at('99Г', 'Булевард Витоша')]
    expect(streetFound(sofia, [at('111', 'Улица Далечна'), house].map((a, i) => i ? a : { ...a, center: { lat: 1, lng: 1 } }))).toBe('Булевард Витоша')
    expect([house, next].map(first => judgeReverse(sofia, [first], 'Булевард Витоша'))).toEqual(['house', 'street'])
    expect(reverseHasHouse(sofia, [next, house], 'Булевард Витоша')).toBe(true)
    expect(judgeReverse(sofia, [at('111', 'Улица Солунска')], 'Булевард Витоша')).toBe('other')
    expect([streetFound(sofia, []), streetFound(sofia, [{ ...house, center: { lat: 1, lng: 1 } }])]).toEqual([undefined, undefined])
    expect(reverseHasHouse(address(), [at('75', 'Unter den Linden'), at('77', 'Unter den Linden')])).toBe(true)
    expect(reverseHasHouse(address(), [at('75', 'Unter den Linden'), at('77', 'Wilhelmstraße')])).toBe(false)
  })

  it('lists reverse lookups by country, fewest right streets first (#441)', () => {
    const row = (country: string, reverse: RecallRow['reverse'], reverseAmong = false, number: string | null = null): RecallRow => ({ ...address({ country, number }), verdict: 'house', worldwide: 'house', got: null, gotWorldwide: null, engineMs: null, engineMsWorldwide: null, reverse, reverseAmong })
    const table = reverseMarkdown([row('DE', 'house', true, '77'), row('DE', 'street', true), row('MX', 'town', false, '5'), row('MX', 'street', false, '5'), row('MX', 'unanswered'), row('MX', 'other')])
    const lines = table.split('\n').filter(line => /^\| (?:MX|DE|All) /.test(line))
    expect(lines).toEqual([
      '| MX | 4 | 0.0% | 0.0% | 25.0% | 50.0% | 50.0% |',
      '| DE | 2 | 50.0% | 100.0% | 100.0% | 100.0% | 100.0% |',
      '| All | 6 | 16.7% | 33.3% | 50.0% | 66.7% | 66.7% |',
    ])
    // A report of an older run, which asked for none, stays as it was.
    expect(reverseMarkdown([row('DE', undefined)])).toBe('')
  })

  it('types an address a few letters at a time, with the map in the same town (#445)', () => {
    expect(typedSoFar(address({ line: 'Am Tor 7', postcode: null, town: 'Ulm' }))).toEqual(['Am T', 'Am Tor', 'Am Tor 7', 'Am Tor 7,', 'Am Tor 7, Ul', 'Am Tor 7, Ulm'])
    // A space at the end shows nothing new: the next look is at the next letters.
    expect(typedSoFar(address()).slice(0, 4)).toEqual(['Unte', 'Unter', 'Unter de', 'Unter den'])
    expect(typedSoFar(address()).at(-1)).toBe(recallQuery(address()))
    expect(mapNear(address())).toBe('52.5363,13.3802')
  })

  it('sees the street among the suggestions only where the business is (#445)', () => {
    const at = (street: string | null, lat: number, placeType = 'address'): RecallAnswer => answer(null, lat, 13.3802, placeType, { street })
    expect(showsStreet(address(), [at('Unterwasserstraße', 52.51), at('Unter den Linden', 52.517)])).toBe(true)
    expect(showsStreet(address(), [at('Unter den Linden', 52.7)])).toBe(false)
    // In other letters than the register's, it is the street a search for the whole address finds.
    expect([undefined, 'Улица Екзарх Йосиф'].map(searched => showsStreet(address({ line: 'Ekzarh Yosif St 37' }), [at('Улица Екзарх Йосиф', 52.517)], searched))).toEqual([false, true])
    expect(showsStreet(address(), [at('Unterwasserstraße', 52.5163), at(null, 52.5163, 'place')])).toBe(false)
  })

  it('says after how many letters the street shows, the slowest country first (#445)', () => {
    const row = (country: string, letters?: number | null): RecallRow => ({ ...address({ country }), verdict: 'house', worldwide: 'house', got: null, gotWorldwide: null, engineMs: null, engineMsWorldwide: null, ...(letters === undefined ? {} : { letters }) })
    const lines = typingMarkdown([row('DE', 6), row('DE', 12), row('DE', 24), row('DE'), row('MX', null), row('MX', null), row('MX', 8)]).split('\n').filter(line => /^\| (?:MX|DE|All) /.test(line))
    expect(lines).toEqual([
      '| MX | 3 | never | 33.3% | 33.3% | 33.3% | 66.7% |',
      '| DE | 3 | 12 | 33.3% | 66.7% | 66.7% | 0.0% |',
      '| All | 6 | 12 | 33.3% | 50.0% | 50.0% | 33.3% |',
    ])
    expect(typingMarkdown([row('DE')])).toBe('')
  })

  it('asks again after a 503, and after a 429 as long as it says, three times in all', () => {
    expect([1, 2, 3].map(tries => askAgainAfter(503, null, tries))).toEqual([1_000, 5_000, null])
    expect([null, '0', '2', '60', '61', '604800', 'soon'].map(after => askAgainAfter(429, after, 1))).toEqual([1_000, 1_000, 2_000, 60_000, null, null, null])
    expect([200, 400, 401, 500].map(status => askAgainAfter(status, '1', 1))).toEqual([null, null, null, null])
  })

  it('reads the street index\'s time from an answer', () => {
    expect(engineMs('parse;dur=0.4, tier1;dur=12.5, tier2;dur=1.0, cache;desc=miss')).toBe(12.5)
    expect(engineMs('cache;desc=hit')).toBeNull()
    expect(engineTimes([null, ...Array.from({ length: 100 }, (_, i) => i + 1)])).toBe('| 100 | 50.0 | 95.0 | 99.0 |')
  })
})
