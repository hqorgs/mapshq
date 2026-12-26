import type { DocumentRow } from '../../app/Data/Clustering'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toDocument } from '../../app/Data/Clustering'
import { streetDocumentProblems } from '../../app/Data/StreetDocument'
import { STREET_NAME_SOURCES, StreetNames, streetNamesFor } from '../../app/Data/StreetNames'

const cache = mkdtempSync(join(tmpdir(), 'mapshq-street-names-'))
afterAll(() => rmSync(cache, { recursive: true, force: true }))

const BRUSSELS = `FID,STRNAMEFRE,STRNAMEDUT,MUNNAMEFRE,MUNNAMEDUT
Addresses.1,Rue de la Loi,Wetstraat,Bruxelles,Brussel
Addresses.2,Rue de la Loi,Wetstraat,Bruxelles,Brussel
Addresses.3,"Chaussée d'Ixelles",Elsense Steenweg,Ixelles,Elsene
Addresses.4,Treurenberg,Treurenberg,Bruxelles,Brussel
Addresses.7,Dreef,Dreef,Anderlecht,Anderlecht
Addresses.5,Rue Neuve,Nieuwstraat,Bruxelles,Brussel
Addresses.6,,Naamloos,Bruxelles,Brussel
`
/** A dBASE table as Finland's buildings are published: municipality, Finnish and Swedish name, postcode. */
function buildings(rows: [string, string, string, string][]): Uint8Array {
  const text = new TextEncoder()
  const fields: [string, number][] = [['sijaintiku', 3], ['katunimi_f', 53], ['katunimi_s', 43], ['postinumer', 5]]
  const width = 1 + fields.reduce((sum, [, size]) => sum + size, 0)
  const head = 32 + 32 * fields.length + 1
  const bytes = new Uint8Array(head + rows.length * width + 1).fill(0x20, head)
  const view = new DataView(bytes.buffer)
  bytes.set([3, 125, 2, 3])
  view.setUint32(4, rows.length, true)
  view.setUint16(8, head, true)
  view.setUint16(10, width, true)
  fields.forEach(([name, size], i) => {
    bytes.set(text.encode(name), 32 + 32 * i)
    bytes[32 + 32 * i + 11] = 'C'.charCodeAt(0)
    bytes[32 + 32 * i + 16] = size
  })
  bytes[head - 1] = 0x0D
  rows.forEach((row, r) => {
    let at = head + r * width + 1
    fields.forEach(([, size], i) => {
      bytes.set(text.encode(row[i]!), at)
      at += size
    })
  })
  bytes[bytes.length - 1] = 0x1A
  return bytes
}
const FINLAND = buildings([
  ['091', 'Mannerheimintie', 'Mannerheimvagen', '00100'], ['091', 'Mannerheimintie', 'Mannerheimvagen', '00100'], ['091', 'Mannerheimintie', 'Mannerheimv', '00100'],
  ['092', 'Asematie', 'Stationsvagen', '01300'], ['049', 'Asematie', 'Jarnvagsvagen', '02100'],
  // One language only, and no address at all.
  ['837', 'Asematie', '', '33100'], ['', '', '', '25830'],
  // A municipality outside the list keeps the town asked about.
  ['999', 'Rantatie', 'Strandvagen', '99999'],
])

const SOUTH_TYROL = `FID,MUNI_DE,MUNI_IT,STRT_DE,STRT_IT
Addresses.1,Bozen,Bolzano,LAUBENGASSE,VIA DEI PORTICI
Addresses.2,Karneid,Cornedo All'Isarco,EGGENBACH,VIA CONTRADA
`

let requests: string[] = []
const answering = (body: string | Uint8Array, status = 200) => ((url: string) => {
  requests.push(String(url))
  return Promise.resolve(new Response(body as BodyInit, { status }))
}) as unknown as typeof fetch

const row = (country: string, street: string, locality: string, postcode: string): DocumentRow => ({
  id: '42', country, street, locality, region: null, postcode, localities: [locality], postal_cities: [], districts: [], regions: [], postcodes: [postcode],
  n_addr: 30, lat: 50.846, lon: 4.37, min_lon: 4.36, min_lat: 50.84, max_lon: 4.38, max_lat: 50.85, locality_addresses: 5000, source: 'overture',
} as unknown as DocumentRow)

describe('street names in a second language (#257)', () => {
  it('gives a Brussels street its French and Dutch names', async () => {
    requests = []
    const names = (await streetNamesFor('BE', new Set(['urbis-street-names-be']), cache, answering(BRUSSELS)))!
    expect(names.slug).toBe('urbis-street-names-be')
    const doc = toDocument(row('BE', 'RUE DE LA LOI', 'Bruxelles', '1040'), undefined, names)
    expect(streetDocumentProblems(doc)).toEqual([])
    expect(doc.name_alt).toContain('wet str')
    expect(doc.d_names).toEqual({ fr: { street: 'Rue de la Loi', locality: 'Bruxelles' }, nl: { street: 'Wetstraat', locality: 'Brussel' } })
    expect(doc.locality).toEqual(['bruxelles', 'brussel'])
    expect(doc.d_street).toBe('Rue de la Loi')
    // One street name, two town names: Dutch still shows the Dutch town.
    expect(toDocument(row('BE', 'Treurenberg', 'Bruxelles', '1000'), undefined, names).d_names?.nl).toEqual({ street: 'Treurenberg', locality: 'Brussel' })
    // The one download serves every later build step.
    await streetNamesFor('BE', new Set(['urbis-street-names-be']), cache, answering('', 500))
    expect(requests).toEqual([STREET_NAME_SOURCES.BE!.url])
  })

  it('leaves alone a street outside Brussels, one it does not know and one with a single name', async () => {
    const names = (await streetNamesFor('BE', new Set(['urbis-street-names-be']), cache))!
    for (const [street, locality, postcode] of [['Rue Neuve', 'Charleroi', '6000'], ['Rue Inconnue', 'Bruxelles', '1000'], ['Dreef', 'Anderlecht', '1070']] as const) {
      const at = row('BE', street, locality, postcode)
      expect(toDocument(at, undefined, names), street).toEqual(toDocument(at))
    }
  })

  it('goes by the postcode in Finland, where two towns translate a name differently (#364)', async () => {
    const names = (await streetNamesFor('FI', new Set(['dvv-building-addresses-fi']), cache, answering(FINLAND)))!
    const street = (name: string, town: string, postcode = '00100') => toDocument(row('FI', name, town, postcode), undefined, names)
    const mannerheim = street('Mannerheimintie', 'HELSINKI')
    // Where a register holds two spellings, the one more buildings have.
    expect(mannerheim.name_alt).toContain('mannerheimvagen')
    expect(mannerheim.locality).toEqual(['helsinki', 'helsingfors'])
    expect(mannerheim.d_names?.sv).toEqual({ street: 'Mannerheimvagen', locality: 'Helsingfors' })
    expect(mannerheim.d_names?.fi).toEqual({ street: 'Mannerheimintie', locality: 'Helsinki' })
    expect(street('Asematie', 'VANTAA', '01300').d_names?.sv).toEqual({ street: 'Stationsvagen', locality: 'Vanda' })
    expect(street('Asematie', 'ESPOO', '02100').d_names?.sv?.street).toBe('Jarnvagsvagen')
    expect(street('Asematie', 'TAMPERE', '33100').d_names?.sv).toBeUndefined()
    expect(street('Rantatie', 'Kylä', '99999').d_names?.sv).toEqual({ street: 'Strandvagen', locality: 'Kylä' })
    // A street registered in Swedish has its Finnish name too.
    expect(street('Stationsvagen', 'VANTAA', '01300').name_alt).toContain('asematie')
  })

  it('shows a South Tyrolean street in Italian or German, not in the capitals of the register', async () => {
    const names = (await streetNamesFor('IT', new Set(['south-tyrol-street-names-it']), cache, answering(SOUTH_TYROL)))!
    const doc = toDocument({ ...row('IT', 'VIA DEI PORTICI', 'Bolzano', '39100'), capitals: true }, undefined, names)
    expect(doc.name_alt).toContain('laubengasse')
    expect(doc.d_names).toEqual({ it: { street: 'Via dei Portici', locality: 'Bolzano' }, de: { street: 'Laubengasse', locality: 'Bozen' } })
    // Another province's street of the same name keeps its one name.
    expect(toDocument(row('IT', 'VIA DEI PORTICI', 'Trento', '38122'), undefined, names).d_names?.de).toBeUndefined()
  })

  it('reads nothing without a source that may be ingested, and refuses a failed download', async () => {
    requests = []
    expect(await streetNamesFor('FR', new Set(['urbis-street-names-be']), cache, answering(BRUSSELS))).toBeUndefined()
    expect(await streetNamesFor('BE', new Set(), cache, answering(BRUSSELS))).toBeUndefined()
    expect(requests).toEqual([])
    const other = join(cache, 'failed')
    await expect(streetNamesFor('BE', new Set(['urbis-street-names-be']), other, answering('', 503))).rejects.toThrow('answered 503')
    await expect(streetNamesFor('BE', new Set(['urbis-street-names-be']), other, answering('<ServiceException>no</ServiceException>'))).rejects.toThrow()
    // The error page is not kept: the next run asks again.
    expect(await streetNamesFor('BE', new Set(['urbis-street-names-be']), other, answering(BRUSSELS))).toBeDefined()
  })

  it('changes its hash with the names, so a country is clustered again', () => {
    const pair = (nl: string) => new StreetNames('BE', [{ names: { fr: { street: 'Rue Neuve', locality: 'Bruxelles' }, nl: { street: nl, locality: 'Brussel' } }, rows: 1 }]).sha256
    expect(pair('Nieuwstraat')).toBe(pair('Nieuwstraat'))
    expect(pair('Nieuwstraat')).not.toBe(pair('Nieuwe Straat'))
  })
})
