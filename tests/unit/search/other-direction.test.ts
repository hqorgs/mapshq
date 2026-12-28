import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { otherTypes, otherTypesInTown } from '../../../app/Search/otherType'
import { suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { sampleDocuments } from '../../fixtures/sample'

/** American addresses with a direction or a type the register leaves out, or another type (#371). */

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
let deps: SuggestDeps

/** Name, name as shown, town, state, ZIP, importance, house numbers. */
const STREETS: Array<[string, string, string, string, string, string, number, string[]]> = [
  ['cermak rd', 'Cermak Road', 'berwyn', 'Berwyn', 'il', '60402', 30, ['7175', '7177']],
  ['w cermak rd', 'West Cermak Road', 'chicago', 'Chicago', 'il', '60608', 90, ['2000']],
  ['main st', 'Main Street', 'mt kisco', 'Mount Kisco', 'ny', '10549', 30, ['190', '192']],
  ['e main st', 'East Main Street', 'rochester', 'Rochester', 'ny', '14604', 90, ['190']],
  ['cline ave', 'Cline Avenue', 'griffith', 'Griffith', 'in', '46319', 30, ['1901']],
  ['n cline ave', 'North Cline Avenue', 'griffith', 'Griffith', 'in', '46319', 40, ['500']],
  ['bel red rd', 'Bel Red Road', 'bellevue', 'Bellevue', 'wa', '98007', 30, ['14645']],
  ['bel dr', 'Bel Drive', 'omaha', 'Omaha', 'ne', '68144', 50, ['1']],
  ['broadway', 'Broadway', 'mt vernon', 'Mount Vernon', 'il', '62864', 30, ['2800']],
  ['broadway st', 'Broadway Street', 'quincy', 'Quincy', 'il', '62301', 90, ['2800']],
  ['e broadway', 'East Broadway', 'lenoir city', 'Lenoir City', 'tn', '37771', 30, ['507']],
  ['e broadway st', 'East Broadway Street', 'salt lake city', 'Salt Lake City', 'ut', '84102', 90, ['507']],
  ['virgo', 'Virgo', 'willis', 'Willis', 'tx', '77318', 30, ['12701']],
  ['virgo dr', 'Virgo Dr', 'plano', 'Plano', 'tx', '75074', 90, ['1']],
  ['bicentennial dr', 'Bicentennial Drive', 'san antonio', 'San Antonio', 'tx', '78219', 30, ['5919']],
  ['bicentennial st', 'Bicentennial Street', 'dallas', 'Dallas', 'tx', '75201', 90, ['5919']],
  // The register gives Pleasanton's street no ZIP code, or another one than people write.
  ['hacienda dr', 'Hacienda Drive', 'pleasanton', 'Pleasanton', 'ca', '', 30, ['4141']],
  ['hacienda dr', 'Hacienda Drive', 'napa', 'Napa', 'ca', '94558', 80, ['4141']],
  ['hacienda dr', 'Hacienda Drive', 'el paso', 'El Paso', 'tx', '79915', 90, ['4141']],
  ['valley ave', 'Valley Avenue', 'pleasanton', 'Pleasanton', 'ca', '94566', 30, ['5000']],
  ['valley ave', 'Valley Avenue', 'fife', 'Fife', 'wa', '98424', 90, ['5000']],
  ['n main st', 'North Main Street', 'salem', 'Salem', 'or', '97301', 30, ['12']],
  ['s main st', 'South Main Street', 'salem', 'Salem', 'or', '97301', 60, ['12']],
]

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const base = sampleDocuments().find(d => d.kind === 'street')!
  await index.createRelease('direction')
  await index.import('direction', STREETS.map(([name, street, town, locality, region, postcode, importance], i) => ({
    ...base, id: String(i + 1), kind: 'street' as const, country: 'US', name, name_alt: [], locality: [town], region: [region], postcodes: postcode ? [postcode] : [], importance,
    location: { lat: 41 + i, lng: -87 }, display: { street, locality, region: region.toUpperCase(), ...(postcode ? { postcode } : {}) },
  })))
  await index.activate('direction')
  const blobs = new Map(STREETS.map(([, , , , , , , numbers], i) => [String(i + 1), encodeStreet(numbers.map((houseNumber, n) => ({ houseNumber, unit: null, postcode: null, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(41 + i) + n * 100, lngE6: fromDegrees(-87) })))]))
  deps = {
    index,
    store: {
      async lookupStreets(refs) {
        return {
          status: 'ok',
          release: 'direction',
          streets: refs.map((r) => {
            const found = blobs.get(String(r.id))
            if (!found) return { id: String(r.id), found: false }
            const decoded = decodeStreet(found, ['register'])
            return { id: String(r.id), found: true, addresses: 1, ...(r.houseNumber ? { match: findHouseNumber(decoded, r.houseNumber) } : { entries: decoded.entries }) }
          }),
        }
      },
    },
    attribution: sources => sources.join('; '),
  } as SuggestDeps
})

const ask = async (q: string) => (await suggest({ q, params: { limit: 5 } as never }, deps, CONFIG)).body.results.map(r => r.text)

describe('a direction or a type the register leaves out (#371)', () => {
  const written: Record<string, string> = {
    '7175 W Cermak Rd, Berwyn, IL 60402': '7175 Cermak Road, Berwyn, IL 60402',
    '7175 W Cermak Rd, Berwyn 60402': '7175 Cermak Road, Berwyn, IL 60402',
    '190 E Main St, Mt Kisco, NY 10549': '190 Main Street, Mount Kisco, NY 10549',
    '1901 N Cline Ave, Griffith, IN 46319': '1901 Cline Avenue, Griffith, IN 46319',
    '14645 NE Bel Red Rd, Bellevue, WA 98007': '14645 Bel Red Road, Bellevue, WA 98007',
    '2800 Broadway St, Mt Vernon, IL 62864': '2800 Broadway, Mount Vernon, IL 62864',
    '507 E Broadway St, Lenoir City, TN 37771': '507 East Broadway, Lenoir City, TN 37771',
    '12701 Virgo Dr, Willis, TX 77318': '12701 Virgo, Willis, TX 77318',
    '5919 Bicentennial St, San Antonio, TX 78219': '5919 Bicentennial Drive, San Antonio, TX 78219',
    '5919 Bicentennial St San Antonio 78219': '5919 Bicentennial Drive, San Antonio, TX 78219',
    // The town alone.
    '7175 W Cermak Rd, Berwyn, IL': '7175 Cermak Road, Berwyn, IL 60402',
    '190 E Main St, Mt Kisco, NY': '190 Main Street, Mount Kisco, NY 10549',
    '190 E Main St, Mt Kisco': '190 Main Street, Mount Kisco, NY 10549',
    '1901 N Cline Ave, Griffith, IN': '1901 Cline Avenue, Griffith, IN 46319',
    '14645 NE Bel Red Rd, Bellevue, WA': '14645 Bel Red Road, Bellevue, WA 98007',
    '2800 Broadway St, Mt Vernon, IL': '2800 Broadway, Mount Vernon, IL 62864',
    '507 E Broadway St, Lenoir City, TN': '507 East Broadway, Lenoir City, TN 37771',
    '507 E Broadway St, Lenoir City': '507 East Broadway, Lenoir City, TN 37771',
    '12701 Virgo Dr, Willis, TX': '12701 Virgo, Willis, TX 77318',
    '5919 Bicentennial St, San Antonio, TX': '5919 Bicentennial Drive, San Antonio, TX 78219',
  }
  for (const [q, answer] of Object.entries(written)) {
    it(`finds ${q}`, async () => {
      expect((await ask(q))[0]).toBe(answer)
    })
  }

  it('answers the typed town before another one when its street lacks the typed ZIP code (#363)', async () => {
    for (const q of ['4141 Hacienda Dr, Pleasanton, CA 94588', '4141 Hacienda Dr, Pleasanton 94588', '4141 Hacienda Dr Pleasanton 94588'])
      expect([q, (await ask(q))[0]]).toEqual([q, '4141 Hacienda Drive, Pleasanton, CA'])
    for (const q of ['5000 Valley Ave, Pleasanton, CA 94588', '5000 Valley Ave, Pleasanton 94588'])
      expect([q, (await ask(q))[0]]).toEqual([q, '5000 Valley Avenue, Pleasanton, CA 94566'])
  })

  it('still tells two streets of a town apart by their direction', async () => {
    expect((await ask('12 N Main St, Salem, OR 97301'))[0]).toBe('12 North Main Street, Salem, OR 97301')
    expect((await ask('12 S Main St, Salem, OR 97301'))[0]).toBe('12 South Main Street, Salem, OR 97301')
    // A house of the other street is no answer.
    expect((await ask('14 N Main St, Salem, OR 97301'))[0]).toBe('North Main Street, Salem, OR 97301')
  })

  it('asks for the name at the postcode and in the town, only where the type tells it from the town', () => {
    const at = (q: string, postcode: string | undefined, country = 'US') => otherTypes(q.split(' '), postcode, country).map(one => one.text)
    expect(at('w cermak rd berwyn il', '60402')).toEqual(['cermak 60402', 'cermak berwyn il'])
    expect(at('e broadway st lenoir city tn', '37771')).toEqual(['broadway 37771', 'broadway lenoir city tn'])
    expect(at('broadway mt vernon il', '62864')).toEqual([])
    expect(at('virgo willis tx', '77318')).toEqual([])
    expect(at('virgo dr willis tx', undefined)).toEqual(['virgo willis tx'])
    expect(at('virgo dr tx', undefined)).toEqual([])
    expect(at('state hwy 32 ste genevieve', '22006')).toEqual([])
    expect(at('rue de la paix paris', '75002', 'FR')).toEqual([])
    const { lacks } = otherTypes(['n', 'main', 'st', 'salem'], '97301', 'US')[0]!
    const southeast = otherTypes(['pennsylvania', 'st', 'se', 'washington'], undefined, 'US')[0]!
    const street = (name: string, postcode = '97301') => ({ name, name_alt: [], postcodes: [postcode], locality: [], country: 'US' })
    expect([street('n main st'), street('main st'), street('main ave')].map(lacks)).toEqual([0, 1, 2])
    expect([street('pennsylvania ave se'), street('pennsylvania ave nw')].map(southeast.lacks)).toEqual([1, undefined])
    expect([street('s main st'), street('main hill st'), street('main st', '97302')].map(lacks)).toEqual([undefined, undefined, undefined])
  })

  it('finds another street type in a matched non-English town without a postcode (#363)', () => {
    const found = otherTypesInTown(['via', 'carlo', 'alberto', 'canicatti'], 'IT', new Set(['canicatti']))
    expect(found.map(one => one.text)).toEqual(['carlo alberto canicatti'])
    const lacks = found[0]!.lacks
    const street = (name: string, locality = ['canicatti']) => ({ name, name_alt: [], postcodes: ['92024'], locality, country: 'IT' })
    expect(lacks(street('viale carlo alberto'))).toBe(1)
    expect(lacks(street('via generale carlo alberto dalla chiesa'))).toBeUndefined()
    expect(lacks(street('viale carlo alberto', ['agrigento']))).toBeUndefined()
    // Multi-word towns work when matched; names without a street type or unknown towns produce nothing.
    expect(otherTypesInTown(['rua', 'juan', 'florez', 'a', 'coruna'], 'ES', new Set(['a coruna'])).map(one => one.text)).toEqual(['juan florez a coruna'])
    expect(otherTypesInTown(['carlo', 'alberto', 'canicatti'], 'IT', new Set(['canicatti']))).toEqual([])
    expect(otherTypesInTown(['via', 'carlo', 'alberto', 'canicatti'], 'IT', new Set(['roma']))).toEqual([])
  })
})
