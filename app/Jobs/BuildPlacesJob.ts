import type { GeoNamesDataset } from 'ts-maps/gazetteer'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { parseGeoNamesAdmin1, parseGeoNamesCities } from 'ts-maps/gazetteer'
import { writeZstdLines } from '../Data/Clustering'
import { countyOf } from '../Data/CountyNames'
import { countryPlaces, GEONAMES_DATASET, geonamesSourceFor, geonamesTables } from '../Data/GeoNames'
import { downloadIrishPlaces, IRISH_PLACES_SOURCE, irishPlaces } from '../Data/IrishPlaces'
import { districtName, districtShown } from '../Data/SameNames'
import { downloadAlternateNames, readPlaceNames } from '../Data/PlaceNames'
import { divisionDocuments, downloadAdmin2, parseCountries, parseDivisions, parsePlaceDistricts } from '../Data/Divisions'
import type { DivisionKind } from '../Data/Divisions'
import { placeDocuments, placeId, placeLanguages, placesOf, sortById, toPlaceDocument, withVillages } from '../Data/Places'
import { divisionsNamed, placesOfTowns, townCells, townsOfCells } from '../Data/StreetTowns'
import { withoutCensusQuarters } from '../Data/SwissQuarters'
import { homeCountry, PARTS } from '../Data/Territories'
import { INGESTED_STATUSES } from './StageSourceJob'
import { coverageLevel } from '../Coverage/level'
import CountryCoverage from '../Models/CountryCoverage'
import DataSource from '../Models/DataSource'
import { profileFor } from '../Search/profiles'
import { dbJson } from '../Support/dbValues'

export interface BuildPlacesPayload {
  /** Upper-case ISO codes. */
  countries: string[]
  /** Where `places.jsonl.zst` and `places.report.json` go. */
  outDir: string
  /** Where the GeoNames downloads are kept between builds. */
  cacheDir: string
  dataset?: GeoNamesDataset
  /** Read each place's names per language (GeoNames' 205 MB alternate names table); on unless false. */
  languageNames?: boolean
  /** Take each country's villages and hamlets too, from its own GeoNames table (#356); on unless false. */
  villages?: boolean
  /** The build whose `CountryCoverage` rows get each country's place count (#128); none when absent. */
  indexBuildId?: number
  /** The release's street files, whose towns are places too (#419); none when absent. */
  streetsDir?: string
}

export interface PlacesReport {
  dataset: GeoNamesDataset
  file: string
  places: number
  counts: Record<string, number>
  /** Countries, regions and districts written beside the places (#29); not in `counts`. */
  divisions: Record<DivisionKind, number>
  sourcesByCountry: Record<string, string>
  /** National gazetteers whose places come on top of GeoNames', by country. */
  gazetteers: Record<string, string[]>
  /** Places shown with their district, since another has the same name and region (#377). */
  toldApart: number
  /** Towns only the streets name (#419): places of their own, and names given to a place that was there. */
  streetTowns: { added: number, named: number }
  sha256: string
  builtAt: string
}

/** Countries whose third-level division names the city or municipality a village or barangay belongs to (German Kreis, Finnish kunta, Philippine city/municipality). */
const TOLD_BY_THIRD: ReadonlySet<string> = new Set(['DE', 'FI', 'PH'])

export async function buildPlaces(payload: BuildPlacesPayload): Promise<PlacesReport> {
  const dataset = payload.dataset ?? GEONAMES_DATASET
  const tables = await geonamesTables(payload.cacheDir, dataset)
  const allSources = await DataSource.all()
  const approved = new Set(allSources
    .filter(s => (INGESTED_STATUSES as readonly string[]).includes(s.status as string))
    .map(s => s.slug as string))
  const cities = parseGeoNamesCities(tables.cities)
  const wanted = placesOf(cities, payload.countries)
  const inScope = new Set(wanted.map(place => place.country))
  const sourceFor = (country: string): string | undefined => geonamesSourceFor(homeCountry(country), approved)
  const villages: typeof wanted = []
  // The countries whose addresses are searched; elsewhere the towns are enough.
  const placeDistricts = parsePlaceDistricts(tables.cities)
  const municipal = new Map<number, string>()
  // Britain's districts are third-level divisions.
  const britishDistricts = new Set<string>()
  for (const country of payload.villages === false ? [] : [...inScope].filter(code => profileFor(homeCountry(code)) && sourceFor(code)).sort()) {
    const { places, districts, municipalities } = await countryPlaces(payload.cacheDir, country)
    villages.push(...places)
    for (const [id, code] of districts) placeDistricts.set(id, code)
    if (country === 'GB')
      for (const name of municipalities.values()) britishDistricts.add(name)
    if (TOLD_BY_THIRD.has(country))
      for (const [id, name] of municipalities) municipal.set(id, districtShown(name) ?? '')
  }
  const settled = withoutCensusQuarters(withVillages(wanted, villages))
  const divisions = {
    countries: parseCountries(tables.countries ?? '').filter(d => inScope.has(d.country)),
    regions: parseDivisions(tables.admin1 ?? '', 'region').filter(d => inScope.has(d.country) && !PARTS[d.country]),
    districts: parseDivisions(await downloadAdmin2(payload.cacheDir), 'district').filter(d => inScope.has(d.country)),
  }
  const named = [...settled, ...divisions.countries, ...divisions.regions, ...divisions.districts]
  // Ireland's townlands are its rural addresses, and GeoNames has few of them (#356).
  const irish = payload.villages !== false && inScope.has('IE') && approved.has(IRISH_PLACES_SOURCE)
    ? irishPlaces(await downloadIrishPlaces(payload.cacheDir), settled)
    : undefined
  const names = payload.languageNames === false
    ? undefined
    : await readPlaceNames(await downloadAlternateNames(payload.cacheDir), new Map(named.map(place => [place.id, placeLanguages(place.country)])))
  for (const [id, also] of names && irish ? irish.more : []) {
    const known = names!.get(id)
    names!.set(id, { display: known?.display ?? {}, names: [...new Set([...(known?.names ?? []), ...also])] })
  }
  const counties = new Map(divisions.districts.map(district => [district.code, countyOf(district, names?.get(district.id))]))
  const districtNames = new Map(divisions.districts.map(district => [district.code, districtName(district.name, names?.get(district.id), profileFor(homeCountry(district.country))?.languages[0])]))
  const { documents: places, counts, sourcesByCountry, toldApart } = placeDocuments(
    settled,
    parseGeoNamesAdmin1(tables.admin1 ?? ''),
    payload.countries,
    sourceFor,
    names,
    place => counties.get(placeDistricts.get(place.id) ?? ''),
    // Ireland's county stands where the region does already.
    place => place.country === 'IE' ? undefined : municipal.has(place.id) ? municipal.get(place.id) : districtNames.get(placeDistricts.get(place.id) ?? ''),
  )
  const gazetteers: PlacesReport['gazetteers'] = {}
  if (irish) {
    for (const { id, place, names: own, county } of irish.places)
      places.push({ ...toPlaceDocument(place, undefined, IRISH_PLACES_SOURCE, own, county), id })
    counts.IE = (counts.IE ?? 0) + irish.places.length
    gazetteers.IE = [IRISH_PLACES_SOURCE]
  }
  const streetTowns = payload.streetsDir
    ? placesOfTowns(townsOfCells(await townCells(payload.streetsDir)), places, divisionsNamed([
        ...divisions.districts.filter(division => division.country === 'US' || division.country === 'GB'),
        ...[...britishDistricts].map(name => ({ country: 'GB', name })),
      ]))
    : { added: [], named: [] }
  for (const doc of streetTowns.added) {
    places.push(doc)
    counts[doc.country] = (counts[doc.country] ?? 0) + 1
  }
  const importance = new Map(places.map(doc => [doc.id, doc.importance]))
  const { documents: above, counts: divisionCounts } = divisionDocuments({
    ...divisions,
    places: wanted,
    placeDistricts,
    importance: place => importance.get(placeId(place.id)) ?? 0,
    sourceFor,
    names,
  })
  // One GeoNames id can be both a place and a division; the place keeps it.
  const documents = sortById([...places, ...above.filter(doc => !importance.has(doc.id))])
  mkdirSync(payload.outDir, { recursive: true })
  const file = join(payload.outDir, 'places.jsonl.zst')
  const { sha256 } = await writeZstdLines((async function* () { for (const d of documents) yield JSON.stringify(d) })(), file)
  const report: PlacesReport = { dataset, file, places: documents.length, counts, divisions: divisionCounts, sourcesByCountry, gazetteers, toldApart, streetTowns: { added: streetTowns.added.length, named: streetTowns.named.length }, sha256, builtAt: new Date().toISOString() }
  writeFileSync(join(payload.outDir, 'places.report.json'), `${JSON.stringify(report, null, 2)}\n`)
  if (payload.indexBuildId !== undefined)
    await recordPlaceCoverage(payload.indexBuildId, report.counts, report.sourcesByCountry, report.gazetteers)
  return report
}

/**
 * Each country's place count on its coverage row for the build (#128). A
 * country with addresses or streets keeps its level; one with only places
 * gets a row of its own at `place`, credited to its GeoNames source.
 */
export async function recordPlaceCoverage(
  indexBuildId: number,
  counts: Record<string, number>,
  sourcesByCountry: Readonly<Record<string, string>> = {},
  gazetteers: Readonly<Record<string, readonly string[]>> = {},
): Promise<void> {
  for (const [code, places] of Object.entries(counts)) {
    const country = code.toUpperCase()
    const sourceSlug = sourcesByCountry[country] ?? `geonames-${country.toLowerCase()}`
    const slugs = [sourceSlug, ...(gazetteers[country] ?? [])]
    const existing = await CountryCoverage.where('index_build_id', indexBuildId).where('country', country).first()
    if (existing) {
      const level = coverageLevel(country, { addressPoints: Number(existing.addressPoints ?? 0), interpolated: Number(existing.interpolated ?? 0), streets: Number(existing.streets ?? 0), postcodes: Number(existing.postcodes ?? 0), places })
      const stored = dbJson(existing.sources)
      const sources = new Set<string>(Array.isArray(stored) ? stored.map(String) : [])
      for (const slug of slugs) sources.add(slug)
      await existing.update({ places, level, sources: JSON.stringify([...sources]) })
    }
    else {
      await CountryCoverage.create({ index_build_id: indexBuildId, country, addressPoints: 0, interpolated: 0, streets: 0, postcodes: 0, places, level: coverageLevel(country, { addressPoints: 0, streets: 0, places }), sources: JSON.stringify(slugs) })
    }
  }
}

/**
 * Builds the Tier 1 place documents (#29) from GeoNames for the launch
 * countries whose GeoNames source is approved, and records the count per
 * country for the memory budget.
 */
export default new Job({
  name: 'BuildPlacesJob',
  description: 'Build the Tier 1 place documents from GeoNames',
  queue: 'builds',
  tries: 1,
  timeout: 60 * 60,

  async handle(payload: BuildPlacesPayload) {
    const started = performance.now()
    const report = await buildPlaces(payload)
    log.info(`[job] BuildPlacesJob wrote ${report.file}: ${report.places.toLocaleString()} places (${Object.entries(report.counts).map(([c, n]) => `${c} ${n}`).join(', ')}) and ${Object.entries(report.divisions).map(([kind, n]) => `${n} ${kind}`).join(', ')} documents in ${((performance.now() - started) / 1000).toFixed(1)} s`)
  },
})
