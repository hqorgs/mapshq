/**
 * Streets' names in a country's other official language (#257), where the
 * address source carries one language only: Overture's rows are in French in
 * Brussels, Finnish in Finland's bilingual towns and Italian in South Tyrol,
 * though every street sign has two names. They are published, and only the
 * names are read: they join the street's alternative names and `language`
 * display names in clustering, and no address comes from here.
 *
 * Finland's come from the population register's last open file of buildings
 * (3 February 2025), which gives a street's names by postcode, not by town.
 *
 * Licence rows S50, S52 and S83 (docs/legal/data-licences.md).
 */

import type { Language } from '../Search/profiles/languages'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import process from 'node:process'
import { foldText } from '../Search/normalize'
import { duckdbRows } from './duckdb'
import { quoteSql } from './Staging'

/** What a street and its town are called per language. */
export type StreetLanguageNames = Partial<Record<Language, { street: string, locality: string }>>

interface StreetNameSource {
  /** `DataSource` slug: nothing is read unless it may be ingested. */
  slug: string
  /** Every street's names, as CSV or as a dBASE table. */
  url: string
  /** Columns of the street's name and of its town's, per language; without the town's, `byPostcode` tells the street. */
  columns: Partial<Record<Language, { street: string, locality?: string }>>
  /** A dBASE file whose rows name a postcode and a municipality's number instead of a town. */
  byPostcode?: { postcode: string, municipality: string, towns: Readonly<Record<string, string>>, language: Language }
}

/** Finland's municipalities with Swedish as an official language, outside Åland, by their official number. */
const FINNISH_TOWNS_IN_SWEDISH: Readonly<Record<string, string>> = {
  '049': 'Esbo', '078': 'Hangö', '091': 'Helsingfors', '092': 'Vanda', '149': 'Ingå', '231': 'Kaskö', '235': 'Grankulla', '257': 'Kyrkslätt',
  '272': 'Karleby', '280': 'Korsnäs', '287': 'Kristinestad', '288': 'Kronoby', '322': 'Kimitoön', '407': 'Lappträsk', '434': 'Lovisa', '440': 'Larsmo',
  '444': 'Lojo', '445': 'Pargas', '475': 'Malax', '499': 'Korsholm', '504': 'Mörskom', '545': 'Närpes', '598': 'Jakobstad', '599': 'Pedersöre',
  '624': 'Pyttis', '638': 'Borgå', '710': 'Raseborg', '753': 'Sibbo', '755': 'Sjundeå', '853': 'Åbo', '893': 'Nykarleby', '905': 'Vasa', '946': 'Vörå',
}

const wfs = (endpoint: string, layer: string, columns: readonly string[]): string =>
  `${endpoint}?${new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: layer, propertyName: columns.join(','), outputFormat: 'csv' })}`

export const STREET_NAME_SOURCES: Readonly<Record<string, StreetNameSource>> = {
  BE: {
    slug: 'urbis-street-names-be',
    url: wfs('https://geoservices-vector.irisnet.be/geoserver/urbisvector/wfs', 'urbisvector:Addresses', ['STRNAMEFRE', 'STRNAMEDUT', 'MUNNAMEFRE', 'MUNNAMEDUT']),
    columns: { fr: { street: 'STRNAMEFRE', locality: 'MUNNAMEFRE' }, nl: { street: 'STRNAMEDUT', locality: 'MUNNAMEDUT' } },
  },
  FI: {
    slug: 'dvv-building-addresses-fi',
    url: 'https://www.nic.funet.fi/index/geodata/dvv/osoitteet/2025/osoiteet_2025.dbf',
    columns: { fi: { street: 'katunimi_f' }, sv: { street: 'katunimi_s' } },
    byPostcode: { postcode: 'postinumer', municipality: 'sijaintiku', towns: FINNISH_TOWNS_IN_SWEDISH, language: 'sv' },
  },
  IT: {
    slug: 'south-tyrol-street-names-it',
    url: wfs('https://geoservices3.civis.bz.it/geoserver/gvcc-Address/ows', 'gvcc-Address:Addresses', ['STRT_IT', 'STRT_DE', 'MUNI_IT', 'MUNI_DE']),
    columns: { it: { street: 'STRT_IT', locality: 'MUNI_IT' }, de: { street: 'STRT_DE', locality: 'MUNI_DE' } },
  },
}

/** One street as published: its names, and how many rows give exactly these. With a postcode, an empty `locality` is the town asked about. */
export interface StreetNameRow { names: StreetLanguageNames, rows: number, postcode?: string }

/** The published names of a country's streets, by any of a street's names and its town's. */
export class StreetNames {
  readonly #byName = new Map<string, StreetNameRow>()
  readonly #byPostcode: boolean
  readonly slug: string
  /** Of the names used: clustering repeats when they change. */
  readonly sha256: string
  /** ISO day of the download, for the credit line. */
  readonly downloaded: string

  constructor(country: string, rows: Iterable<StreetNameRow>, downloaded: Date = new Date()) {
    this.downloaded = downloaded.toISOString().slice(0, 10)
    const source = STREET_NAME_SOURCES[country.toUpperCase()]
    if (!source)
      throw new Error(`${country}: no source of street names in a second language`)
    this.slug = source.slug
    this.#byPostcode = source.byPostcode !== undefined
    const lines: string[] = []
    for (const row of rows) {
      const entries = Object.values(row.names)
      // A street and town called the same in both languages add nothing.
      if (new Set(entries.map(entry => this.#key(entry.street, row.postcode ?? entry.locality))).size < 2)
        continue
      lines.push(JSON.stringify(row))
      for (const { street, locality } of entries) {
        const key = this.#key(street, row.postcode ?? locality)
        const known = this.#byName.get(key)
        // A name two streets share goes to the pair most rows give.
        if (!known || row.rows > known.rows)
          this.#byName.set(key, row)
      }
    }
    this.sha256 = new Bun.CryptoHasher('sha256').update(lines.sort().join('\n')).digest('hex')
  }

  #key(street: string, locality: string): string {
    return `${foldText(street)}|${foldText(locality)}`
  }

  /** The street's names per language, or undefined when the source does not have it. */
  of(street: string, locality: string, postcodes: readonly string[] = []): StreetLanguageNames | undefined {
    if (!this.#byPostcode)
      return this.#byName.get(this.#key(street, locality))?.names
    const found = postcodes.flatMap(postcode => this.#byName.get(this.#key(street, postcode)) ?? []).sort((a, b) => b.rows - a.rows)[0]
    return found && Object.fromEntries(Object.entries(found.names).map(([language, name]) => [language, { street: name.street, locality: name.locality || locality }]))
  }
}

/** The country's published street names, downloaded once into `cacheDir`; undefined without a source that may be ingested. */
export async function streetNamesFor(country: string, approved: ReadonlySet<string>, cacheDir: string, fetchImpl: typeof fetch = fetch): Promise<StreetNames | undefined> {
  const source = STREET_NAME_SOURCES[country.toUpperCase()]
  if (!source || !approved.has(source.slug))
    return undefined
  const file = join(cacheDir, `${source.slug}.${source.byPostcode ? 'dbf' : 'csv'}`)
  if (existsSync(file))
    return new StreetNames(country, await readStreetNames(file, source), statSync(file).mtime)
  mkdirSync(cacheDir, { recursive: true })
  const response = await fetchImpl(source.url)
  if (!response.ok)
    throw new Error(`${source.slug}: the street names answered ${response.status}`)
  // Kept only once read: a map server sends its errors with status 200, and
  // another job must never read a half-written file.
  const partial = join(cacheDir, `${process.pid}.tmp.${basename(file)}`)
  try {
    await Bun.write(partial, response)
    const names = new StreetNames(country, await readStreetNames(partial, source))
    renameSync(partial, file)
    return names
  }
  finally {
    rmSync(partial, { force: true })
  }
}

async function readStreetNames(file: string, source: StreetNameSource): Promise<StreetNameRow[]> {
  const languages = Object.entries(source.columns) as Array<[Language, { street: string, locality?: string }]>
  const { byPostcode } = source
  const columns = [...languages.flatMap(([, column]) => column.locality ? [column.street, column.locality] : [column.street]), ...byPostcode ? [byPostcode.postcode, byPostcode.municipality] : []]
  const list = columns.map(column => `"${column}"`).join(', ')
  // Of a file of every building, only the streets with a name in each language.
  const from = byPostcode
    ? `st_read(${quoteSql(file)}) WHERE ${languages.map(([, column]) => `trim("${column.street}") <> ''`).join(' AND ')} AND trim("${byPostcode.postcode}") <> ''`
    : `read_csv(${quoteSql(file)}, header = true, all_varchar = true)`
  const rows = await Array.fromAsync(duckdbRows<Record<string, string | null> & { rows: number }>(
    `${byPostcode ? 'INSTALL spatial; LOAD spatial; ' : ''}SELECT ${list}, count(*) AS rows FROM ${from} GROUP BY ${list} ORDER BY ${list}`,
  ))
  if (!rows.length)
    throw new Error(`${source.slug}: the download holds no street names`)
  return rows.map((row) => {
    const names: StreetLanguageNames = {}
    for (const [language, column] of languages) {
      const street = row[column.street]?.trim()
      if (byPostcode) {
        names[language] = { street: street!, locality: language === byPostcode.language ? byPostcode.towns[row[byPostcode.municipality]?.trim() ?? ''] ?? '' : '' }
        continue
      }
      const locality = row[column.locality!]?.trim()
      if (street && locality)
        names[language] = { street, locality }
    }
    return { names, rows: Number(row.rows), ...(byPostcode ? { postcode: row[byPostcode.postcode]!.trim() } : {}) }
  })
}
