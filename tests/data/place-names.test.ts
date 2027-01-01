import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALTERNATE_NAMES_URL, downloadAlternateNames, readPlaceNames } from '../../app/Data/PlaceNames'
import { MAX_ALTERNATES, placeDocuments, placeLanguages } from '../../app/Data/Places'
import { streetDocumentProblems } from '../../app/Data/StreetDocument'
import { zipBytes } from '../fixtures/ip'

/** id, geonameid, language, name, preferred, short, colloquial, historic, from, to */
const TABLE = [
  '1\t2867714\tde\tMünchen\t1\t\t\t\t\t',
  '2\t2867714\ten\tMunich\t1\t\t\t\t\t',
  '3\t2867714\tfr\tMunich de France\t\t\t\t\t\t',
  '4\t2867714\tde\tMinga\t\t\t1\t\t\t',
  '5\t2867714\tde\tMunichen\t\t\t\t1\t1158\t1500',
  '6\t2867714\t\tMwnkh\t\t\t\t\t\t',
  '7\t2867714\tlink\thttps://en.wikipedia.org/wiki/Munich\t\t\t\t\t\t',
  '8\t5128581\ten\tNew York\t\t1\t\t\t\t',
  '9\t5128581\ten\tNew York City\t1\t\t\t\t\t',
  '10\t2800866\tfr\tBruxelles\t1\t\t\t\t\t',
  '11\t2800866\tnl\tBrussel\t1\t\t\t\t\t',
  '12\t999\tde\tElsewhere\t1\t\t\t\t\t',
].join('\n')

const place = (id: number, name: string, country: string, alternates: string[] = []): GeoNamesPlace =>
  ({ id, name, ascii: name, alternates, lat: 48, lng: 11, feature: 'PPLA', country, admin1: '00', population: 1_000_000, timezone: 'UTC' }) as GeoNamesPlace
const PLACES = [
  place(2867714, 'Munich', 'DE', ['mwnkh', 'muc', 'mnc', ...Array.from({ length: 20 }, (_, i) => `m${i}`)]),
  place(5128581, 'New York City', 'US', ['ny', 'nyc']),
  place(2800866, 'Brussels', 'BE'),
]

describe('place names per language (#29, #149)', () => {
  let root: string
  let zip: string
  const wanted = new Map(PLACES.map(p => [p.id, placeLanguages(p.country)]))

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-place-names-'))
    zip = join(root, 'names.zip')
    writeFileSync(zip, zipBytes([{ name: 'iso-languagecodes.txt', text: 'de' }, { name: 'alternateNamesV2.txt', text: TABLE }]))
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('keeps current names in the country\'s languages and English, the preferred full one for display', async () => {
    const names = await readPlaceNames(zip, wanted)
    expect(names.get(2867714)).toEqual({ display: { de: 'München', en: 'Munich' }, names: ['München', 'Munich'] })
    expect(names.get(5128581)).toEqual({ display: { en: 'New York City' }, names: ['New York City', 'New York'] })
    expect(names.has(999)).toBe(false)
  })

  it('makes a place findable by its own name however many transliterations it has, and shows it per language', async () => {
    const { documents } = placeDocuments(PLACES, new Map(), ['DE', 'US', 'BE'], () => 'geonames-global', await readPlaceNames(zip, wanted))
    const byName = new Map(documents.map(d => [d.d_street, d]))
    const munich = byName.get('Munich')!
    expect(munich.name_alt).toContain('munchen')
    expect(munich.name_alt.length).toBeLessThanOrEqual(MAX_ALTERNATES)
    expect(munich.d_names?.de?.locality).toBe('München')
    expect(byName.get('New York City')!.name_alt).toEqual(expect.arrayContaining(['new york', 'nyc']))
    expect(byName.get('Brussels')!.name_alt).toEqual(expect.arrayContaining(['bruxelles', 'brussel']))
    for (const doc of documents) expect(streetDocumentProblems(doc)).toEqual([])
  })

  it('shows a town under its country\'s own name for it, not under that of another of its languages (#460)', () => {
    const shown = (town: GeoNamesPlace, display: Record<string, string>) => {
      const { documents: [doc] } = placeDocuments([town], new Map(), [town.country], () => 'geonames-global', new Map([[town.id, { display, names: Object.values(display) }]]))
      return doc!
    }
    const sion = shown(place(1, 'Sitten', 'CH'), { de: 'Sitten', fr: 'Sion', en: 'Sion' })
    expect(sion).toMatchObject({ name: 'sion', d_street: 'Sion', d_locality: 'Sion' })
    expect(sion.name_alt).toContain('sitten')
    expect(sion.d_names?.de?.locality).toBe('Sitten')
    expect(streetDocumentProblems(sion)).toEqual([])
    // English keeps its name, as Munich does, and a town no list names keeps the table's.
    expect(shown(place(2, 'Geneva', 'CH'), { fr: 'Genève', de: 'Genf', en: 'Geneva' }).d_street).toBe('Geneva')
    expect(shown(place(3, 'Thun', 'CH'), { de: 'Thun', fr: 'Thoune' }).d_street).toBe('Thun')
  })

  it('downloads the table once, and fails on a refused download', async () => {
    const cache = join(root, 'cache')
    const calls: string[] = []
    const answer = (status: number) => (async (url: string) => {
      calls.push(String(url))
      return new Response(status === 200 ? await Bun.file(zip).arrayBuffer() : null, { status })
    }) as unknown as typeof fetch
    await expect(downloadAlternateNames(cache, answer(403))).rejects.toThrow('403')
    const file = await downloadAlternateNames(cache, answer(200))
    expect(await downloadAlternateNames(cache, answer(500))).toBe(file)
    expect(calls).toEqual([ALTERNATE_NAMES_URL, ALTERNATE_NAMES_URL])
    expect((await readPlaceNames(file, wanted)).size).toBe(3)
  })
})
