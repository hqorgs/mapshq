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
import { meanSql, quoteSql } from './Staging'
import { streetIdOfKey } from './StreetKey'

/** A town written on fewer streets is more often a slip than a town. */
export const LEAST_STREETS = 5

/** Streets are counted in squares of this size. */
const CELL_DEG = 0.05

/** Squares of one town lie at most this many apart: a town of the same name further off is another. */
const REACH = 2

/** A place called what the town is called, this near to some of its streets, is the town. */
const KNOWN_M = 20_000

/** A place at a town's middle is the town, by a shorter or longer name. */
const SAME_SPOT_M = 2_000

/** And one a little further off, where no street gives that place's own name. */
const NEAR_M = 8_000

/** A larger place of the same name, this near, is what its outlying streets are named after: Selfoss gives its name to farms 60 km off. */
const SAME_NAME_M = 100_000

/**
 * A city's middle holds one city: Den Haag is 's-Gravenhage. So a place there that no street names is it, if about as
 * large or larger. A smaller town is not told by where it is: Rotnes is a village of Nittedal, no other name for it.
 */
const CITY_PEOPLE = 100_000
const AS_LARGE = 20_000

/** Two villages, not one by two names: `Great Bradley` and `Bradley`, `Stary Dybów` and `Dybów`. */
const APART = /^(?:great|little|high|low|new|old|north|south|east|west|upper|lower|gross|klein|neu|alt|ober|unter|nieder|nord|sud|sor|ost|vest|ovre|nedre|norra|sodra|ostra|vastra|now[aey]|star[aeiy]|wielk[aei]|mal[aeiy]|gorn[aey]|doln[aey]|donj[aei]|gornj[aei]|velik[aei]) | (?:now[aey]|star[aey]|gorn[aey]|doln[aey]|donj[aei]|gornj[aei])$/

/** What a register adds to a town's own name. */
const KIND_AFTER = / (?:city|town|borough|boro|village|plt|plantation|cdp)$/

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
  /** The middle of each of its squares. */
  parts: readonly LatLng[]
}

/** What a register writes in place of a town, folded, and a name misread from a form: `S4O Joho dos Montes`. Maine's `T1 R9 WELS` is a township. */
const NO_TOWN = /^(?:county|co|md|rm|municipal district|regional municipality|district) |(?: |^)(?:county|counties|parish|regional district|unorgani[sz]ed|unincorporated|incorporated|unknown|kommun)$|^(?:un)?incorporated |^unorgani[sz]ed |^centro$|^[\d ]+$| area \d+$| county (?:island|park)$|^[a-z]\d[a-z] /

/** Half a name, or a register's own code. Where a town is really called so, the list of places has it: North in South Carolina. */
const NORTH_AMERICAN_NO_TOWN = /^(?:north|south|east|west|fort|mount|grove|saint|new|\S{1,2})$/

/** Opens what a place's full name adds to the one people write: `Tecámac de Felipe Villanueva`. */
const ADDS = /^(?:a|am|an|auf|bei|d|da|de|del|der|di|do|dos|en|i|im|in|la|nad|ob|of|on|pod|pri|sous|sur|upon|v|vor) /

/** The squares of every town in a release's street files. A village without street names is its own entry already. */
export async function townCells(dir: string): Promise<TownCell[]> {
  const columns = '{country: \'VARCHAR\', d_street: \'VARCHAR\', d_locality: \'VARCHAR\', d_region: \'VARCHAR\', location: \'DOUBLE[]\', n_addr: \'INTEGER\', source: \'VARCHAR\'}'
  return Array.fromAsync(duckdbRows<TownCell>(`
SELECT country, coalesce(d_region, '') AS region, d_locality AS town, min(source) AS source,
  floor(location[1] / ${CELL_DEG})::INTEGER AS row, floor(location[2] / ${CELL_DEG})::INTEGER AS col,
  round(${meanSql('location[1]')}, 6) AS lat, round(${meanSql('location[2]')}, 6) AS lng, count(*)::INTEGER AS streets, sum(n_addr)::INTEGER AS houses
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
        towns.push({ country, region, town, source, lat, lng, streets, houses: group.reduce((n, cell) => n + cell.houses, 0), parts: group.map(cell => ({ lat: cell.lat, lng: cell.lng })) })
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

const OF_A_DIVISION = /^(?:the |sir )?(?:(?:royal|metropolitan|london) )?(?:(?:city|borough|county|district)(?: and (?:county|city|borough))? of (?:the )?)?| (?:county(?: borough)?|parish|(?:city and )?borough|district|census area|municipality|council)$/g

/**
 * Whether a town's name is a county's or district's: Britain's street register gives
 * North Yorkshire for streets in no town, and Nebraska's Sarpy for its county. `divisions`
 * are the names with their GeoNames code (`US.NE.153`), whose state has to be the town's.
 */
export function divisionsNamed(divisions: Iterable<{ country: string, code?: string, name: string }>): (country: string, region: string, name: string) => boolean {
  const bare = (name: string): string => foldText(name).replace(OF_A_DIVISION, '').trim()
  const keyOf = (country: string, region: string, name: string): string => `${country}|${country === 'US' ? region : ''}|${bare(name)}`
  const known = new Set<string>()
  for (const { country, code, name } of divisions) known.add(keyOf(country, code?.split('.')[1] ?? '', name))
  return (country, region, name) => {
    if (country !== 'GB')
      return known.has(keyOf(country, region, name))
    // `Sir Benfro - Pembrokeshire`; `East Suffolk` is part of a county, and `Folkestone and Hythe` two towns.
    return / and /.test(foldText(name)) || name.split(/ [-/] /).some((one) => {
      const own = bare(one)
      return known.has(keyOf(country, region, own)) || known.has(keyOf(country, region, own.replace(/^(?:north|south|east|west|mid) /, '')))
    })
  }
}

export interface StreetTownsResult {
  /** The towns that are places of their own. */
  added: StreetImportDocument[]
  /** Which town gave its name to which place, for the log and for reading over. */
  named: Array<{ town: StreetTown, place: StreetImportDocument }>
}

/**
 * Lithuania's register gives a village in the genitive, `Trušelių k.` for Trušeliai. The
 * forms its own name can have.
 */
function lithuanianNames(folded: string): string[] {
  const [, stem = '', ending = ''] = /^(.+?)(iu|io|ies|aus|es|os|u|o)(?: (?:i|ii|iii|iv|v))? (?:k|km|mstl|m|vs|glzst)$/.exec(folded) ?? []
  const endings: Readonly<Record<string, readonly string[]>> = { iu: ['iai', 'es', 'ys', 'ios'], io: ['is', 'ys', 'ias'], ies: ['is'], aus: ['us'], es: ['e'], os: ['a'], u: ['ai', 'os', 'us'], o: ['as', 'a'] }
  return (endings[ending] ?? []).map(end => stem + end)
}

/** People of a town by its streets. Britain's street register has no houses. */
const peopleIn = (town: StreetTown): number => Math.max(town.houses, town.streets * 8) * PEOPLE_PER_ADDRESS

const importanceOf = (town: StreetTown): number => placeImportance({ population: peopleIn(town), level: placeLevel('PPL', peopleIn(town)) })

/**
 * Gives places the names their addresses have for them, and returns the towns that no place is.
 * `isDivision` says whether a county or district has a town's name: that answers for it.
 */
export function placesOfTowns(
  towns: readonly StreetTown[],
  places: readonly StreetImportDocument[],
  isDivision: (country: string, region: string, name: string) => boolean = () => false,
): StreetTownsResult {
  const index = new PlacesNear([])
  const byName = new Map<string, StreetImportDocument[]>()
  const namesOf = (doc: StreetImportDocument): string[] => [...new Set([doc.name, ...doc.locality, ...doc.name_alt])]
  const learn = (doc: StreetImportDocument): void => {
    index.add(doc)
    for (const name of namesOf(doc)) {
      const key = `${doc.country}|${name}`
      const list = byName.get(key)
      if (list) list.push(doc)
      else byName.set(key, [doc])
    }
  }
  for (const doc of places) if (doc.kind === 'place') learn(doc)

  const result: StreetTownsResult = { added: [], named: [] }
  const ids = new Set<string>()
  const ownStreets = new Set<StreetImportDocument>()
  /** The places called one of `names` that some street of the town is near. */
  const called = (town: StreetTown, names: readonly string[]): StreetImportDocument[] =>
    [...new Set(names.flatMap(name => byName.get(`${town.country}|${name}`) ?? []))]
      .filter(doc => town.parts.some(part => haversineMeters(part, { lat: doc.location[0], lng: doc.location[1] }) <= KNOWN_M))

  // The largest first, so that of two spellings of a new town the one most streets have is the place.
  const unknown: Array<{ town: StreetTown, forms: string[] }> = []
  for (const town of [...towns].sort((a, b) => b.streets - a.streets || (a.town < b.town ? -1 : 1))) {
    const forms = placeNameForms(town.town, profileFor(town.country))
    if (!forms.length || forms.some(form => NO_TOWN.test(form)))
      continue
    const known = called(town, forms)
    for (const doc of known) ownStreets.add(doc)
    if (!known.length && !((town.country === 'US' || town.country === 'CA') && forms.some(form => NORTH_AMERICAN_NO_TOWN.test(form))))
      unknown.push({ town, forms })
  }
  const alsoCalled = (town: StreetTown, forms: readonly string[], doc: StreetImportDocument): void => {
    doc.name_alt = [...new Set([...doc.name_alt, ...forms])].filter(form => form !== doc.name)
    doc.locality = [...new Set([...doc.locality, ...forms])]
    result.named.push({ town, place: doc })
  }
  for (const { town, forms } of unknown) {
    // One of the towns just added, in another region's spelling.
    if (called(town, forms).length || isDivision(town.country, town.region, town.town))
      continue
    const near = index.near(town.country, town)
    // `St George City` is St. George, and `Trušelių k.` Trušeliai.
    const own = called(town, [...forms.filter(form => KIND_AFTER.test(form)).map(form => form.replace(KIND_AFTER, '')), ...town.country === 'LT' ? forms.flatMap(lithuanianNames) : []])[0]
    if (own) {
      alsoCalled(town, forms, own)
      continue
    }
    // A name in the genitive is no name to show.
    if (town.country === 'LT' && forms.some(form => lithuanianNames(form).length))
      continue
    // The far side of a city, or of a Mexican municipality, whose name the city has too.
    const region = near[0]?.doc.d_region
    const importance = importanceOf(town)
    const farSide = (doc: StreetImportDocument): boolean => doc.importance >= importance
      && (doc.d_region === region || haversineMeters(town, { lat: doc.location[0], lng: doc.location[1] }) <= SAME_NAME_M)
    if (forms.some(form => (byName.get(`${town.country}|${form}`) ?? []).some(farSide)))
      continue
    // A slip of a known one's name.
    if (near.some(({ doc }) => namesOf(doc).some(other => other.length > 4 && oneLetterOff(other, forms[0]!))))
      continue
    let best: { doc: StreetImportDocument, length: number } | undefined
    for (const { doc, meters } of near) {
      if (meters > NEAR_M || (meters > SAME_SPOT_M && (ownStreets.has(doc) || forms.some(form => APART.test(form)))))
        continue
      for (const other of namesOf(doc)) {
        const partOf = other.length > 2 && forms.some(form => holds(form, other))
        const fuller = forms.some(form => other.startsWith(`${form} `) && ADDS.test(other.slice(form.length + 1)))
        const length = partOf ? other.length : fuller ? forms[0]!.length : 0
        if (length > (best?.length ?? 0))
          best = { doc, length }
      }
    }
    const same = best?.doc ?? (peopleIn(town) >= CITY_PEOPLE
      ? near.find(({ doc, meters }) => meters <= SAME_SPOT_M * 1.5 && !ownStreets.has(doc) && doc.importance >= importance - AS_LARGE)?.doc
      : undefined)
    if (same) {
      alsoCalled(town, forms, same)
      continue
    }
    const place = townPlace(town, forms, near[0]?.doc)
    // Mazovia has two villages called Stefanówka in one degree, 38 km apart.
    if (ids.has(place.id))
      place.id = townId(town, 10)
    ids.add(place.id)
    learn(place)
    ownStreets.add(place)
    result.added.push(place)
  }
  return result
}

/**
 * A town's id: its name, and the degree it lies in, so that it stays when a few streets are added. The second town of
 * that name there has the tenth of a degree too; `REACH` keeps two of one name further apart than that.
 */
const townId = (town: StreetTown, parts = 1): string =>
  streetIdOfKey(`place|streets|${town.country}|${foldText(town.region)}|${foldText(town.town)}|${Math.round(town.lat * parts) / parts}|${Math.round(town.lng * parts) / parts}`).toString()

/** The town as a place document, in the region its nearest neighbour is in. */
function townPlace(town: StreetTown, forms: string[], neighbour: StreetImportDocument | undefined): StreetImportDocument {
  const region = neighbour?.d_region ?? town.region
  return {
    id: townId(town),
    kind: 'place',
    name: forms[0]!,
    name_alt: forms.slice(1),
    locality: forms,
    region: neighbour ? [...neighbour.region] : region ? [foldText(region)] : [],
    postcodes: [],
    country: town.country,
    location: [town.lat, town.lng],
    bbox: [town.lng, town.lat, town.lng, town.lat],
    importance: importanceOf(town),
    n_addr: 0,
    d_street: town.town,
    d_locality: town.town,
    d_region: region,
    d_postcode: '',
    source: town.source,
  }
}
