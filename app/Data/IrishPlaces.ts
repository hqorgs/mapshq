/**
 * Ireland's towns, villages and townlands (#356), from the National Placenames
 * Gazetteer of Tailte Éireann (CC BY 4.0, licence row S82).
 *
 * Outside its towns Ireland has no street names: an address is a townland, a
 * post town and a county. GeoNames knows some 12,000 Irish places; the
 * gazetteer has 2,022 towns and villages and 50,380 townlands, each with its
 * county, and most with their Irish name. Those GeoNames has already lend it
 * their other names; the rest become places of their own, as small as a hamlet.
 *
 * Townlands are in capitals there (`BAWNBOY`). `ASHGLEN or GLENNAFUNSHOGE` is one
 * place of two names, and `BARCONNY (Cuppage)` one of several of its name, told
 * apart by who held it once.
 */

import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { County } from './CountyNames'
import type { PlaceNames } from './PlaceNames'
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { displayCase } from '../Search/displayCase'
import { foldText } from '../Search/normalize'
import { haversineMeters } from '../Search/StreetIndex'
import { countyOf } from './CountyNames'
import { streetIdOfKey } from './StreetKey'

/** `DataSource` slug of the gazetteer. */
export const IRISH_PLACES_SOURCE = 'tailte-ie-placenames'

const SERVICE = 'https://services-eu1.arcgis.com/FH5XCsx8rYXqnjF5/arcgis/rest/services'
const PAGE = 2_000

interface Layer {
  name: string
  service: string
  /** The fewest places it may hold: a cut-off download must not pass. */
  minRows: number
}

const LAYERS: readonly Layer[] = [
  { name: 'towns', service: 'Centres_of_Population___OSi_National_Placenames_Gazetteer', minRows: 1_900 },
  { name: 'townlands', service: 'Townlands___OSi_National_Placenames_Gazetteer', minRows: 48_000 },
]

export interface IrishRecord {
  English_Na: string | null
  Irish_Name: string | null
  Alternativ: string | null
  County: string | null
  /** The townland's number; blank for a town. */
  ID: string | number | null
  lat: number
  lng: number
}

interface Page { features?: Array<{ attributes: Omit<IrishRecord, 'lat' | 'lng'>, geometry?: { x: number, y: number } }>, exceededTransferLimit?: boolean, error?: { message?: string } }

/** The records of both layers, downloaded once into `cacheDir`. */
export async function downloadIrishPlaces(cacheDir: string, fetchImpl: typeof fetch = fetch): Promise<IrishRecord[]> {
  const out: IrishRecord[] = []
  for (const layer of LAYERS) {
    const file = join(cacheDir, `ie-${layer.name}.json`)
    if (!existsSync(file)) {
      const records: IrishRecord[] = []
      for (let more = true; more;) {
        const query = new URLSearchParams({ where: '1=1', outFields: 'English_Na,Irish_Name,Alternativ,County,ID', outSR: '4326', orderByFields: 'OBJECTID_1', resultOffset: String(records.length), resultRecordCount: String(PAGE), f: 'json' })
        const response = await fetchImpl(`${SERVICE}/${layer.service}/FeatureServer/0/query?${query}`)
        const page = response.ok ? await response.json() as Page : undefined
        if (!page?.features)
          throw new Error(`Irish placenames, ${layer.name}: download answered ${page?.error?.message ?? response.status}`)
        for (const { attributes, geometry } of page.features) {
          if (geometry)
            records.push({ ...attributes, lat: geometry.y, lng: geometry.x })
        }
        more = !!page.exceededTransferLimit && page.features.length > 0
      }
      if (records.length < layer.minRows)
        throw new Error(`Irish placenames, ${layer.name}: ${records.length} records, at least ${layer.minRows} expected`)
      mkdirSync(cacheDir, { recursive: true })
      const partial = `${file}.${process.pid}.part`
      await Bun.write(partial, JSON.stringify(records))
      renameSync(partial, file)
    }
    out.push(...JSON.parse(readFileSync(file, 'utf8')) as IrishRecord[])
  }
  return out
}

const LANGUAGES = ['en', 'ga'] as const
/** `ST. JOHN'S RATH`, also where part of it is not in capitals (`St. JOHN'S RATH`). */
const cased = (name: string): string => displayCase(/\p{Lu}{3}/u.test(name) ? name.toUpperCase() : name, [...LANGUAGES])

/** `BARCONNY (Cuppage)` as `Barconny (Cuppage)`; both names of `ASHGLEN or GLENNAFUNSHOGE`. */
export function irishNames(written: string): string[] {
  // One townland has the road through it behind its name: `ROUGHAN B2133`.
  return written.replace(/ [BLNR]\d{3,4}$/i, '').split(/ or /i).map((name) => {
    const [, own, told] = /^(.*?)\s*(\([^()]*\))?$/.exec(name.trim().replace(/\s+/g, ' ')) ?? []
    return [cased(own || name.trim()), told && `(${cased(told.slice(1, -1))})`].filter(Boolean).join(' ')
  }).filter(name => foldText(name).length > 0)
}

export interface IrishPlace {
  /** The 63-bit Tier 1 id. */
  id: string
  place: GeoNamesPlace
  names: PlaceNames
  county?: County
}

/** Another record of the name within this distance is the same place: a village and the townland it stands in. */
const SAME_PLACE_M = 3_000

/**
 * The gazetteer's places that `known` lacks, and the names it adds to the ones
 * `known` has, by GeoNames id.
 */
export function irishPlaces(records: readonly IrishRecord[], known: readonly GeoNamesPlace[]): { places: IrishPlace[], more: Map<number, string[]> } {
  interface Known { lat: number, lng: number, id?: number, names?: PlaceNames }
  const byName = new Map<string, Known[]>()
  const remember = (name: string, place: Known): void => {
    const key = foldText(name)
    byName.set(key, [...(byName.get(key) ?? []), place])
  }
  for (const place of known) {
    if (place.country === 'IE')
      remember(place.name, place)
  }
  const places: IrishPlace[] = []
  const more = new Map<number, string[]>()
  for (const record of records) {
    const text = (value: string | null): string => value?.trim() ?? ''
    const [name, ...others] = irishNames(text(record.English_Na))
    if (!name)
      continue
    const irish = text(record.Irish_Name)
    // `Skull`, which GeoNames calls by the gazetteer's other name for it, Schull.
    const english = [...new Set([name, ...others, ...irishNames(text(record.Alternativ))])]
    const at = { lat: record.lat, lng: record.lng }
    const same = english.flatMap(own => byName.get(foldText(own)) ?? []).find(other => haversineMeters(other, at) < SAME_PLACE_M)
    const all = [...new Set([...english, ...(irish ? [irish] : [])])]
    if (same) {
      if (same.id !== undefined)
        more.set(same.id, [...new Set([...(more.get(same.id) ?? []), ...all])])
      else if (same.names)
        same.names.names = [...new Set([...same.names.names, ...all])]
      continue
    }
    const names: PlaceNames = { display: { en: name, ...(irish ? { ga: irish } : {}) }, names: all }
    for (const own of english) remember(own, { ...at, names })
    const county = displayCase(text(record.County), [...LANGUAGES])
    // A townland has a number; a town is told by its name, its county and the kilometre it is in.
    const number = String(record.ID ?? '').trim()
    const own = number ? `townland|${number}` : `town|${foldText(county)}|${foldText(name)}|${Math.round(at.lat * 100)}|${Math.round(at.lng * 100)}`
    places.push({
      id: streetIdOfKey(`place|${IRISH_PLACES_SOURCE}|${own}`).toString(),
      place: { id: 0, name, ascii: name, alternates: [], ...at, feature: 'PPL', country: 'IE', admin1: '', population: 0, timezone: '' },
      names,
      ...(county ? { county: countyOf({ country: 'IE', name: county }) } : {}),
    })
  }
  return { places, more }
}
