/**
 * Streets' names in a country's other official language (#257), where the
 * address source carries one language only: Overture's rows are in French in
 * Brussels, Finnish in Helsinki and Italian in South Tyrol, though every
 * street sign has two names. The regions publish both, and only the names are
 * read: they join the street's alternative names and `language` display names
 * in clustering, and no address comes from here.
 *
 * Licence rows S50 to S52 (docs/legal/data-licences.md).
 */

import type { Language } from '../Search/profiles/languages'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { foldText } from '../Search/normalize'
import { duckdbRows } from './duckdb'
import { quoteSql } from './Staging'

/** What a street and its town are called per language. */
export type StreetLanguageNames = Partial<Record<Language, { street: string, locality: string }>>

interface StreetNameSource {
  /** `DataSource` slug: nothing is read unless it may be ingested. */
  slug: string
  /** Every street's names as CSV. */
  url: string
  /** Columns of the street's name and of its town's, per language. */
  columns: Partial<Record<Language, { street: string, locality: string }>>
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
    slug: 'helsinki-region-street-names-fi',
    url: wfs('https://kartta.hel.fi/ws/geoserver/avoindata/wfs', 'avoindata:PKS_osoiteluettelo', ['katunimi', 'gatan', 'kaupunki', 'staden']),
    columns: { fi: { street: 'katunimi', locality: 'kaupunki' }, sv: { street: 'gatan', locality: 'staden' } },
  },
  IT: {
    slug: 'south-tyrol-street-names-it',
    url: wfs('https://geoservices3.civis.bz.it/geoserver/gvcc-Address/ows', 'gvcc-Address:Addresses', ['STRT_IT', 'STRT_DE', 'MUNI_IT', 'MUNI_DE']),
    columns: { it: { street: 'STRT_IT', locality: 'MUNI_IT' }, de: { street: 'STRT_DE', locality: 'MUNI_DE' } },
  },
}

/** One street as published: its names, and how many rows give exactly these. */
export interface StreetNameRow { names: StreetLanguageNames, rows: number }

/** The published names of a country's streets, by any of a street's names and its town's. */
export class StreetNames {
  readonly #byName = new Map<string, StreetNameRow>()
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
    const lines: string[] = []
    for (const row of rows) {
      const entries = Object.values(row.names)
      // A street and town called the same in both languages add nothing.
      if (new Set(entries.map(entry => this.#key(entry.street, entry.locality))).size < 2)
        continue
      lines.push(JSON.stringify(row))
      for (const { street, locality } of entries) {
        const key = this.#key(street, locality)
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
  of(street: string, locality: string): StreetLanguageNames | undefined {
    return this.#byName.get(this.#key(street, locality))?.names
  }
}

/** The country's published street names, downloaded once into `cacheDir`; undefined without a source that may be ingested. */
export async function streetNamesFor(country: string, approved: ReadonlySet<string>, cacheDir: string, fetchImpl: typeof fetch = fetch): Promise<StreetNames | undefined> {
  const source = STREET_NAME_SOURCES[country.toUpperCase()]
  if (!source || !approved.has(source.slug))
    return undefined
  const file = join(cacheDir, `${source.slug}.csv`)
  if (existsSync(file))
    return new StreetNames(country, await readStreetNames(file, source), statSync(file).mtime)
  mkdirSync(cacheDir, { recursive: true })
  const response = await fetchImpl(source.url)
  if (!response.ok)
    throw new Error(`${source.slug}: the street names answered ${response.status}`)
  // Kept only once read: a map server sends its errors with status 200, and
  // another job must never read a half-written file.
  const partial = `${file}.${process.pid}.tmp`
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
  const languages = Object.entries(source.columns) as Array<[Language, { street: string, locality: string }]>
  const columns = languages.flatMap(([, column]) => [column.street, column.locality])
  const list = columns.map(column => `"${column}"`).join(', ')
  const rows = await Array.fromAsync(duckdbRows<Record<string, string | null> & { rows: number }>(
    `SELECT ${list}, count(*) AS rows FROM read_csv(${quoteSql(file)}, header = true, all_varchar = true) GROUP BY ${list} ORDER BY ${list}`,
  ))
  if (!rows.length)
    throw new Error(`${source.slug}: the download holds no street names`)
  return rows.map((row) => {
    const names: StreetLanguageNames = {}
    for (const [language, column] of languages) {
      const street = row[column.street]?.trim()
      const locality = row[column.locality]?.trim()
      if (street && locality)
        names[language] = { street, locality }
    }
    return { names, rows: Number(row.rows) }
  })
}
