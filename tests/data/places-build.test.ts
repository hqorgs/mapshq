import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { refreshDatabase } from '@stacksjs/testing/database'
import { isLivingPlace } from '../../app/Data/GeoNames'
import { withoutCensusQuarters } from '../../app/Data/SwissQuarters'
import { placeId, withVillages } from '../../app/Data/Places'
import { buildPlaces } from '../../app/Jobs/BuildPlacesJob'
import DataSource from '../../app/Models/DataSource'
import { zipBytes } from '../fixtures/ip'

setDefaultTimeout(60_000)

const city = (id: number, name: string, feature: string, country: string, admin1: string, admin2: string, population: number, lat: number, lng: number): string =>
  [id, name, name, '', lat, lng, 'P', feature, country, '', admin1, admin2, '', '', population, '', '', 'Europe/Berlin', '2026-01-01'].join('\t')
const info = (code: string, name: string, population: number, id: number): string =>
  [code, '', '', '', name, '', '', population, '', '', '', '', '', '', '', '', id, '', ''].join('\t')

describe('the place build with its divisions (#29)', () => {
  let dir: string
  beforeAll(async () => {
    await refreshDatabase()
    await DataSource.create({ slug: 'geonames-de', name: 'GeoNames: Germany', country: 'DE', provider: 'geonames', tier: 'place', status: 'approved' })
    await DataSource.create({ slug: 'geonames-gb', name: 'GeoNames: United Kingdom', country: 'GB', provider: 'geonames', tier: 'place', status: 'approved' })
    dir = mkdtempSync(join(tmpdir(), 'mapshq-places-'))
    // The three downloads, as the build caches them.
    writeFileSync(join(dir, 'cities500.json'), JSON.stringify({
      cities: [
        city(1, 'Munich', 'PPLA', 'DE', '02', '091', 1_500_000, 48.14, 11.58),
        city(2, 'Nuremberg', 'PPLA2', 'DE', '02', '095', 520_000, 49.45, 11.08),
        city(3, 'Berlin', 'PPLC', 'DE', '16', '00', 3_400_000, 52.52, 13.41),
        city(9, 'Exeter', 'PPLA2', 'GB', 'ENG', 'D4', 113_507, 50.7236, -3.52751),
        city(4, 'Oslo', 'PPLC', 'NO', '12', '', 700_000, 59.91, 10.75),
      ].join('\n'),
      admin1: 'DE.02\tBavaria\tBavaria\t2951839\nDE.16\tBerlin\tBerlin\t2950157\nNO.12\tOslo\tOslo\t3143242\nGB.ENG\tEngland\tEngland\t6269131',
      countries: [info('DE', 'Germany', 82_927_922, 2921044), info('NO', 'Norway', 5_314_336, 3144096)].join('\n'),
    }))
    writeFileSync(join(dir, 'admin2Codes.txt'), 'DE.02.091\tUpper Bavaria\tUpper Bavaria\t2861322\nDE.02.095\tMiddle Franconia\tMiddle Franconia\t2870736\nGB.ENG.D4\tDevon\tDevon\t2651292')
    writeFileSync(join(dir, 'DE.zip'), zipBytes([{
      name: 'DE.txt',
      text: [
        city(1, 'Munich', 'PPLA', 'DE', '02', '091', 1_500_000, 48.14, 11.58),
        city(5, 'Gnötzheim', 'PPL', 'DE', '02', '095', 0, 49.61583, 10.18398),
        city(6, 'Gnötzheim', 'PPL', 'DE', '02', '095', 0, 49.62, 10.19),
        city(7, 'Altdorf', 'PPLH', 'DE', '02', '095', 0, 49.7, 10.3),
        city(8, 'Gnötzheimer Bach', 'STM', 'DE', '02', '095', 0, 49.6, 10.2).replace('\tP\t', '\tH\t'),
      ].join('\n'),
    }]))
    writeFileSync(join(dir, 'GB.zip'), zipBytes([{ name: 'GB.txt', text: city(10, 'Clovelly', 'PPL', 'GB', 'ENG', 'D4', 0, 50.99929, -4.39845) }]))
    writeFileSync(join(dir, 'alternateNamesV2.zip'), zipBytes([{
      name: 'alternateNamesV2.txt',
      text: [
        [1, 2951839, 'de', 'Bayern', '1', '', '', ''],
        [2, 2951839, 'en', 'Bavaria', '', '', '', ''],
        [3, 2921044, 'de', 'Deutschland', '1', '', '', ''],
        [4, 2861322, 'de', 'Oberbayern', '1', '', '', ''],
      ].map(l => l.join('\t')).join('\n'),
    }]))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('writes places and divisions to one file, in id order, and counts them apart', async () => {
    const report = await buildPlaces({ countries: ['DE'], outDir: join(dir, 'out'), cacheDir: dir })
    const docs = zstdDecompressSync(readFileSync(report.file)).toString().trim().split('\n').map(l => JSON.parse(l) as StreetImportDocument)

    // The village once, though GeoNames has it twice; neither the lost village nor the brook.
    expect(report.counts).toEqual({ DE: 4 })
    // Berlin the state is Berlin the city; Norway was not asked for.
    expect(report.divisions).toEqual({ country: 1, region: 1, district: 2 })
    expect(report.places).toBe(docs.length)
    expect(docs.map(d => `${d.kind} ${d.d_street}`).sort()).toEqual(['country Germany', 'district Middle Franconia', 'district Upper Bavaria', 'place Berlin', 'place Gnötzheim', 'place Munich', 'place Nuremberg', 'region Bavaria'])
    expect(docs.map(d => BigInt(d.id))).toEqual(docs.map(d => BigInt(d.id)).sort((a, b) => (a < b ? -1 : 1)))
    const named = (name: string): StreetImportDocument => docs.find(d => d.d_street === name)!
    expect(named('Gnötzheim')).toMatchObject({ id: placeId(5), d_region: 'Bavaria', source: 'geonames-de' })
    expect(named('Gnötzheim').importance).toBeLessThan(named('Nuremberg').importance)
    expect(named('Germany')).toMatchObject({ name_alt: ['deutschland'], source: 'geonames-de', bbox: [11.08, 48.14, 13.41, 52.52] })
    expect(named('Bavaria').d_names?.de?.locality).toBe('Bayern')
    expect(named('Upper Bavaria').name_alt).toEqual(['oberbayern'])
  })
  it('lets a village answer to its county', async () => {
    const report = await buildPlaces({ countries: ['GB'], outDir: join(dir, 'gb'), cacheDir: dir })
    const docs = zstdDecompressSync(readFileSync(report.file)).toString().trim().split('\n').map(l => JSON.parse(l) as StreetImportDocument)
    expect(docs.filter(d => d.kind === 'place').map(d => [d.d_street, d.region, d.d_region]).sort()).toEqual([
      ['Clovelly', ['england', 'devon'], 'England'],
      ['Exeter', ['england', 'devon'], 'England'],
    ])
  })

  it('leaves the villages out when told to', async () => {
    const report = await buildPlaces({ countries: ['DE'], outDir: join(dir, 'towns'), cacheDir: dir, villages: false })
    expect(report.counts).toEqual({ DE: 3 })
  })

  it('takes places people live in, and no single Mexican ranch', () => {
    const village = { name: 'Clovelly', feature: 'PPL', country: 'GB', population: 0 }
    expect(isLivingPlace(village)).toBe(true)
    expect(isLivingPlace({ ...village, feature: 'PPLQ' })).toBe(false)
    expect(isLivingPlace({ ...village, name: 'Green Meadow  (historical)' })).toBe(false)
    expect(isLivingPlace({ ...village, name: 'Zuhatzu / Zuazo de Vitoria', country: 'ES' })).toBe(true)
    expect(isLivingPlace({ ...village, name: 'El Potrero', country: 'MX', population: 5 })).toBe(false)
    expect(isLivingPlace({ ...village, name: 'Panaltita', country: 'MX', population: 142 })).toBe(true)
  })

  it('reads the census quarters of the canton of Zürich as people name them (#460)', () => {
    const at = (name: string, lat: number, population = 800, country = 'CH') => ({ id: 1, name, ascii: name, alternates: [name], lat, lng: 8.5, feature: 'PPLX', country, admin1: 'ZH', population, timezone: '' })
    const names = (...places: ReturnType<typeof at>[]) => withoutCensusQuarters(places).map(place => place.name)
    expect(names(at('Buchs', 47.4), at('Buchs / Buchs (Dorf)', 47.46), at('Buchs / Buchs (Nord)', 47.47))).toEqual(['Buchs', 'Buchs'])
    expect(names(at('Horgen', 47.26), at('Horgen / Horgen (Dorfkern)', 47.261))).toEqual(['Horgen'])
    expect(names(at('Neftenbach / Dorf Neftenbach', 47.5))).toEqual(['Neftenbach'])
    expect(names(at('Oetwil / Oetwil an der Limmat', 47.4))).toEqual(['Oetwil an der Limmat'])
    expect(names(at('Zürich (Kreis 11) / Oerlikon', 47.4), at('Zürich (Kreis 3) / Uto-Staffel', 47.35, 19))).toEqual(['Oerlikon'])
    expect(names(at('Maur / Chaibler', 47.3), at('Dübendorf / Im Zwinggarten', 47.4))).toEqual([])
    expect(names(at('Zuhatzu / Zuazo de Vitoria', 42.8, 90, 'ES'))).toEqual(['Zuhatzu / Zuazo de Vitoria'])
    expect(withoutCensusQuarters([at('Buchs / Buchs (Dorf)', 47.46)])[0]).toMatchObject({ ascii: 'Buchs', alternates: [] })
  })

  it('keeps two villages of one name when they lie apart, and the known one of two that do not', () => {
    const at = (id: number, lat: number, population = 0) => ({ id, name: 'Neuhof', ascii: 'Neuhof', alternates: [], lat, lng: 10, feature: 'PPL', country: 'DE', admin1: '02', population, timezone: '' })
    const known = at(20, 50, 900)
    expect(withVillages([known], [at(21, 50.01), at(22, 51), at(23, 51.01, 40)]).map(p => p.id)).toEqual([20, 23])
  })
})
