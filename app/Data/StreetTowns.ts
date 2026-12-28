/**
 * Towns that addresses name and GeoNames does not have by that name (#419).
 * Merged municipalities are the most of them: the streets of Corigliano-Rossano
 * give a town that is only Corigliano Calabro and Rossano there, so a search
 * for it answered a street. Weiden in der Oberpfalz is only Weiden.
 *
 * Such a town gives its name to the place at its middle whose name is part of
 * its own, or is a place of its own where there is none.
 */

import type { LatLng } from '../Search/StreetIndex'
import type { StreetImportDocument } from './StreetDocument'
import { join } from 'node:path'
import { placeNameForms } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { haversineMeters } from '../Search/StreetIndex'
import { duckdbRows } from './duckdb'
import { PEOPLE_PER_ADDRESS, placeImportance } from './Importance'
import { placeLevel } from './Places'
import { quoteSql } from './Staging'
import { streetIdOfKey } from './StreetKey'

/** A town written on fewer streets is more often a slip than a town. */
export const LEAST_STREETS = 5

/** Streets are counted in squares of this size. */
const CELL_DEG = 0.05

/** Squares of one town lie at most this many apart: a town of the same name further off is another. */
const REACH = 2

/** A place called what the town is called, this near, is the town. */
const KNOWN_M = 20_000

/** A place at a town's middle is the town, by a shorter or longer name. */
const SAME_SPOT_M = 2_000

/** And one a little further off, where no street gives that place's own name. */
const NEAR_M = 8_000

/** The streets that give one town, in one square. */
export interface TownCell {
  country: string
  region: string
  town: string
  source: string
  /** The square's number, north and east. */
  row: number
  col: number
  /** The middle of the streets in it. */
  lat: number
  lng: number
  streets: number
  houses: number
}

export interface StreetTown extends LatLng {
  country: string
  /** As its addresses have it: a state's letters in the US, nothing in France. */
  region: string
  town: string
  source: string
  streets: number
  houses: number
}

/** What a register writes in place of a town, folded. */
const NO_TOWN = /^(?:county|co|md|rm|municipal district|regional municipality|district) |(?: |^)(?:county|counties|parish|regional district|unorgani[sz]ed|unincorporated|incorporated|unknown)$|^(?:un)?incorporated |^unorgani[sz]ed |^[\d ]+$/

/** Opens what a place's full name adds to the one people write: `Tecámac de Felipe Villanueva`. */
const ADDS = /^(?:a|am|an|auf|bei|d|da|de|del|der|di|do|dos|en|i|im|in|la|nad|ob|of|on|pod|pri|sous|sur|upon|v|vor) /

/** The squares of every town in a release's street files. A village without street names is its own entry already. */
export async function townCells(dir: string): Promise<TownCell[]> {
  const columns = '{country: \'VARCHAR\', d_street: \'VARCHAR\', d_locality: \'VARCHAR\', d_region: \'VARCHAR\', location: \'DOUBLE[]\', n_addr: \'INTEGER\', source: \'VARCHAR\'}'
  return Array.fromAsync(duckdbRows<TownCell>(`
SELECT country, coalesce(d_region, '') AS region, d_locality AS town, min(source) AS source,
  floor(location[1] / ${CELL_DEG})::INTEGER AS row, floor(location[2] / ${CELL_DEG})::INTEGER AS col,
  round(avg(location[1]), 6) AS lat, round(avg(location[2]), 6) AS lng, count(*)::INTEGER AS streets, sum(n_addr)::INTEGER AS houses
FROM read_json(${quoteSql(join(dir, 'streets-*.jsonl.zst'))}, format = 'newline_delimited', columns = ${columns})
WHERE d_locality <> '' AND d_locality IS DISTINCT FROM d_street
GROUP BY ALL
ORDER BY ALL`))
}

/** Squares that touch, or nearly, are one town; its middle is that of its fullest square. */
export function townsOfCells(cells: readonly TownCell[]): StreetTown[] {
  const byTown = new Map<string, Map<string, TownCell>>()
  for (const cell of cells) {
    const key = `${cell.country}|${cell.region}|${cell.town}`
    let own = byTown.get(key)
    if (!own) byTown.set(key, own = new Map())
    const at = `${cell.row}|${cell.col}`
    const same = own.get(at)
    own.set(at, same ? { ...(same.streets >= cell.streets ? same : cell), streets: same.streets + cell.streets, houses: same.houses + cell.houses } : cell)
  }
  const towns: StreetTown[] = []
  for (const own of byTown.values()) {
    const left = new Set(own.keys())
    for (const start of own.keys()) {
      if (!left.delete(start))
        continue
      const group = [own.get(start)!]
      for (const { row, col } of group) {
        for (let r = row - REACH; r <= row + REACH; r++) {
          for (let c = col - REACH; c <= col + REACH; c++) {
            if (left.delete(`${r}|${c}`))
              group.push(own.get(`${r}|${c}`)!)
          }
        }
      }
      const fullest = group.reduce((a, b) => b.streets > a.streets ? b : a)
      const { country, region, town, source, lat, lng } = fullest
      const streets = group.reduce((n, cell) => n + cell.streets, 0)
      if (streets >= LEAST_STREETS)
        towns.push({ country, region, town, source, lat, lng, streets, houses: group.reduce((n, cell) => n + cell.houses, 0) })
    }
  }
  return towns
}

const holds = (name: string, part: string): boolean => ` ${name} `.includes(` ${part} `)

/** Whether one letter more, less or other turns `a` into `b`. */
function oneLetterOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1)
    return false
  let from = 0
  while (from < a.length && a[from] === b[from]) from++
  let end = 0
  while (end < Math.min(a.length, b.length) - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return Math.max(a.length, b.length) - from - end <= 1
}

/** The places of one country, by where they are. */
class PlacesNear {
  readonly #cells = new Map<string, StreetImportDocument[]>()

  constructor(documents: readonly StreetImportDocument[]) {
    for (const doc of documents) this.add(doc)
  }

  add(doc: StreetImportDocument): void {
    const key = `${doc.country}|${Math.floor(doc.location[0] * 4)}|${Math.floor(doc.location[1] * 2)}`
    const list = this.#cells.get(key)
    if (list) list.push(doc)
    else this.#cells.set(key, [doc])
  }

  /** Those within `KNOWN_M`, the nearest first. Up to 66° north; beyond it the squares are narrower than that. */
  near(country: string, at: LatLng): Array<{ doc: StreetImportDocument, meters: number }> {
    const out: Array<{ doc: StreetImportDocument, meters: number }> = []
    const [row, col] = [Math.floor(at.lat * 4), Math.floor(at.lng * 2)]
    for (let r = row - 1; r <= row + 1; r++) {
      for (let c = col - 1; c <= col + 1; c++) {
        for (const doc of this.#cells.get(`${country}|${r}|${c}`) ?? []) {
          const meters = haversineMeters(at, { lat: doc.location[0], lng: doc.location[1] })
          if (meters <= KNOWN_M)
            out.push({ doc, meters })
        }
      }
    }
    return out.sort((a, b) => a.meters - b.meters)
  }
}

export interface StreetTownsResult {
  /** The towns that are places of their own. */
  added: StreetImportDocument[]
  /** Which town gave its name to which place, for the log and for reading over. */
  named: Array<{ town: StreetTown, place: StreetImportDocument }>
}

/** Gives places the names their addresses have for them, and returns the towns that no place is. */
export function placesOfTowns(towns: readonly StreetTown[], places: readonly StreetImportDocument[]): StreetTownsResult {
  const index = new PlacesNear(places.filter(doc => doc.kind === 'place'))
  const result: StreetTownsResult = { added: [], named: [] }
  const namesOf = (doc: StreetImportDocument): string[] => [doc.name, ...doc.locality, ...doc.name_alt]
  // The largest first, so that of two spellings of a new town the one most streets have is the place.
  const wanted = [...towns].sort((a, b) => b.streets - a.streets || (a.town < b.town ? -1 : 1))
  const ownStreets = new Set<StreetImportDocument>()
  const unknown: Array<{ town: StreetTown, forms: string[] }> = []
  for (const town of wanted) {
    const forms = placeNameForms(town.town, profileFor(town.country))
    if (!forms.length || forms.some(form => NO_TOWN.test(form)))
      continue
    const known = index.near(town.country, town).filter(({ doc }) => namesOf(doc).some(name => forms.includes(name)))
    for (const { doc } of known) ownStreets.add(doc)
    if (!known.length)
      unknown.push({ town, forms })
  }
  for (const { town, forms } of unknown) {
    const near = index.near(town.country, town)
    // One of the towns just added, in another region's spelling, or a slip of a known one's name.
    if (near.some(({ doc }) => namesOf(doc).some(name => forms.includes(name) || (name.length > 4 && oneLetterOff(name, forms[0]!)))))
      continue
    let best: { doc: StreetImportDocument, length: number } | undefined
    for (const { doc, meters } of near) {
      if (meters > NEAR_M || (meters > SAME_SPOT_M && ownStreets.has(doc)))
        continue
      for (const name of namesOf(doc)) {
        const partOf = name.length > 2 && forms.some(form => holds(form, name))
        const fuller = forms.some(form => name.startsWith(`${form} `) && ADDS.test(name.slice(form.length + 1)))
        const length = partOf ? name.length : fuller ? forms[0]!.length : 0
        if (length > (best?.length ?? 0))
          best = { doc, length }
      }
    }
    if (best) {
      const { doc } = best
      doc.name_alt = [...new Set([...doc.name_alt, ...forms])].filter(name => name !== doc.name)
      doc.locality = [...new Set([...doc.locality, ...forms])]
      result.named.push({ town, place: doc })
      continue
    }
    const place = townPlace(town, forms, near[0]?.doc)
    index.add(place)
    ownStreets.add(place)
    result.added.push(place)
  }
  return result
}

/** The town as a place document, in the region its nearest neighbour is in. */
function townPlace(town: StreetTown, forms: string[], neighbour: StreetImportDocument | undefined): StreetImportDocument {
  const population = town.houses * PEOPLE_PER_ADDRESS
  const region = neighbour?.d_region ?? town.region
  return {
    id: streetIdOfKey(`place|streets|${town.country}|${foldText(town.region)}|${foldText(town.town)}|${Math.round(town.lat)}|${Math.round(town.lng)}`).toString(),
    kind: 'place',
    name: forms[0]!,
    name_alt: forms.slice(1),
    locality: forms,
    region: neighbour ? [...neighbour.region] : region ? [foldText(region)] : [],
    postcodes: [],
    country: town.country,
    location: [town.lat, town.lng],
    bbox: [town.lng, town.lat, town.lng, town.lat],
    importance: placeImportance({ population, level: placeLevel('PPL', population) }),
    n_addr: 0,
    d_street: town.town,
    d_locality: town.town,
    d_region: region,
    d_postcode: '',
    source: town.source,
  }
}
