/**
 * Telling places of one name apart (#377).
 *
 * With the villages in the index (#356), a name and a state often fit many
 * places: Austria has 4,762 that share both with another, and the list showed
 * them as equal lines. Such a place also shows its district, the way people
 * write it (`Hart, Weiz, Styria`), and is found by it. The best known of them
 * keeps its plain line: `Springfield, Illinois` is the city.
 *
 * A district may hold several of them too, and Irish townlands and Hungarian
 * farms come without one: 42,644 places of trial build 2026-12-16.15 were still
 * alike, 19 of them `Newtown, Tipperary`. These show the nearest town instead, as
 * the post writes them (`Newtown, Nenagh, Tipperary`), which leaves 8,761.
 */

import type { StreetImportDocument } from './StreetDocument'
import type { PlaceNames } from './PlaceNames'
import { foldText } from '../Search/normalize'
import { haversineMeters } from '../Search/StreetIndex'
import { placeImportance } from './Importance'

/** The kind of district, where the name says it and nobody writes it after a village. */
const KIND_BEFORE = /^(?:politischer bezirk|bezirk|wahlkreis|grad|općina|okres|comun[aă]|ora[şș]|municipiul|obshtina|gemeente|sveitarfélagið|(?:city|municipality|town) of|prov[ií]nc[a-z]+(?: (?:of|di|del|della|dell|de|du|van)(?= ))?) +/i
const KIND_AFTER = / (?:district|municipality|kommune)$/i

/** Kinds that belong to the name but are written small: `Vindelns kommun`, `powiat limanowski`, `Csornai járás`. */
const SMALL = /(?:^powiat(?= )|(?<= )(?:kommun|járás)$)/i

const LATIN = /^(?!.*\bNo\.)[\p{Script=Latin}\p{M}\p{P}\p{Zs}]+$/u

/** How a district is written behind a village, or undefined where its name is only a number (`Division No. 11`) or in another script. */
export function districtShown(name: string): string | undefined {
  // Galicia's own name of its province has the article in it: `Provincia da Coruña` is A Coruña.
  const shown = name.replace(/^Provincia da /, 'A ').replace(KIND_BEFORE, '').replace(KIND_AFTER, '').replace(SMALL, word => word.toLowerCase()).trim()
  return shown.length > 1 && LATIN.test(shown) ? shown : undefined
}

/** A district's name in its own country's language, as GeoNames writes it otherwise. */
export function districtName(name: string, names: PlaceNames | undefined, language: string | undefined): string | undefined {
  const own = language ? names?.display[language] : undefined
  return (own ? districtShown(own) : undefined) ?? districtShown(name)
}

/**
 * Gives every place whose name and region another place of its country shares
 * the district `districtOf` knows for it. The one with the highest importance
 * stays plain when no other has as much, and so does a district's own seat.
 * Those that are still alike show their nearest town. Returns how many places got either.
 */
export function tellApart(documents: readonly StreetImportDocument[], districtOf: (id: string) => string | undefined): number {
  const alike = new Map<string, StreetImportDocument[]>()
  for (const doc of documents) {
    if (doc.kind !== 'place')
      continue
    const key = `${doc.country}|${foldText(doc.d_locality)}|${foldText(doc.d_region)}`
    const group = alike.get(key)
    if (group) group.push(doc)
    else alike.set(key, [doc])
  }
  let told = 0
  for (const group of alike.values()) {
    if (group.length < 2)
      continue
    const top = Math.max(...group.map(doc => doc.importance))
    const known = group.filter(doc => doc.importance === top).length === 1
    for (const doc of group) {
      const district = districtOf(doc.id)
      const folded = district ? foldText(district) : ''
      if (!folded || folded === foldText(doc.d_locality) || folded === foldText(doc.d_region))
        continue
      if (!doc.region.includes(folded))
        doc.region.push(folded)
      if (known && doc.importance === top)
        continue
      doc.d_district = district
      told++
    }
  }
  return told + nameByTown(documents.filter(doc => doc.kind === 'place'))
}

/** A place people know from further away weighs at least as much as one of this many. */
const TOWN_IMPORTANCE = placeImportance({ population: 1_000, level: 'village' })

/** A town further off than this says little about where a village is. */
const TOWN_M = 25_000

const CELL_DEG = 0.25
const METERS_PER_DEG = 111_195

/** Shows the nearest town of its region with each place whose whole line another still has. Returns how many had no district before. */
function nameByTown(places: readonly StreetImportDocument[]): number {
  const line = (doc: StreetImportDocument): string => `${doc.country}|${foldText(doc.d_locality)}|${foldText(doc.d_district ?? '')}|${foldText(doc.d_region)}`
  const alike = Map.groupBy(places, line)
  const towns = Map.groupBy(places.filter(doc => doc.importance >= TOWN_IMPORTANCE), doc => cellOf(doc.location[0], doc.location[1]))
  let told = 0
  for (const group of alike.values()) {
    if (group.length < 2)
      continue
    const top = Math.max(...group.map(doc => doc.importance))
    const known = group.filter(doc => doc.importance === top).length === 1
    // Chosen before any is written, since a place of the group may be a town itself.
    const near = group.map(doc => (known && doc.importance === top) ? undefined : nearestTown(doc, towns))
    group.forEach((doc, i) => {
      const town = near[i]
      if (!town)
        return
      told += doc.d_district ? 0 : 1
      doc.d_district = town.d_locality
      const folded = foldText(town.d_locality)
      if (!doc.region.includes(folded))
        doc.region.push(folded)
    })
  }
  return told
}

const cellOf = (lat: number, lng: number): string => `${Math.floor(lat / CELL_DEG)},${Math.floor(lng / CELL_DEG)}`

/** The nearest town of another name in the same region. */
function nearestTown(doc: StreetImportDocument, towns: ReadonlyMap<string, StreetImportDocument[]>): StreetImportDocument | undefined {
  const [lat, lng] = doc.location
  const name = foldText(doc.d_locality)
  const region = foldText(doc.d_region)
  const high = TOWN_M / METERS_PER_DEG
  const wide = high / Math.max(0.05, Math.cos((Math.abs(lat) + high) * Math.PI / 180))
  let best: StreetImportDocument | undefined
  let distance = TOWN_M
  for (let y = Math.floor((lat - high) / CELL_DEG); y <= Math.floor((lat + high) / CELL_DEG); y++) {
    for (let x = Math.floor((lng - wide) / CELL_DEG); x <= Math.floor((lng + wide) / CELL_DEG); x++) {
      for (const town of towns.get(`${y},${x}`) ?? []) {
        if (town.country !== doc.country || foldText(town.d_region) !== region || foldText(town.d_locality) === name)
          continue
        const away = haversineMeters({ lat, lng }, { lat: town.location[0], lng: town.location[1] })
        if (away < distance || (away === distance && best && town.id < best.id)) {
          best = town
          distance = away
        }
      }
    }
  }
  return best
}
