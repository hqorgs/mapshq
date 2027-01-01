/**
 * The places of Zürich's canton that GeoNames has from its statistics office
 * (#460), each named `municipality / quarter`:
 *
 * - `Buchs / Buchs (Dorf)` and `Horgen / Horgen (Dorfkern)` are the middle of
 *   the town. Some towns are in the table only so, Buchs and Dietlikon among
 *   them, and then it stands for the town.
 * - `Oetwil / Oetwil an der Limmat` is the town under its full name.
 * - `Zürich (Kreis 11) / Oerlikon` is a quarter people search for, by its own name.
 * - `Dübendorf / Im Zwinggarten` is a unit of the census and no address.
 */

import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { foldText } from '../Search/normalize'
import { haversineMeters } from '../Search/StreetIndex'

const MIDDLE = /\((?:Dorf|Dorfkern|Stadtkern|Zentrum)\)$|^Dorf /
const QUARTER_OF_ZURICH = /^Zürich \(Kreis \d+\)$/

/** People a quarter of the city of Zürich needs: `Uto-Staffel` has 19. */
const MIN_QUARTER_PEOPLE = 500

/** The middle of a town lies within this of the town's own record. */
const SAME_TOWN_M = 5_000

interface Reading {
  name: string
  /** It stands for the town only where the table has no record of the town. */
  middle: boolean
}

/** What people call the place, or undefined for a unit of the census. */
function readingOf({ name, population }: Pick<GeoNamesPlace, 'name' | 'population'>): Reading | undefined {
  const [town, part] = name.split(' / ', 2) as [string, string]
  if (QUARTER_OF_ZURICH.test(town))
    return population >= MIN_QUARTER_PEOPLE ? { name: part.replace(/\s*\([^)]*\)$/, ''), middle: false } : undefined
  if (MIDDLE.test(part))
    return { name: town, middle: true }
  return part.startsWith(`${town} an der `) ? { name: part, middle: false } : undefined
}

/** `places` with Switzerland's census quarters under the names people use, and without those nobody does. */
export function withoutCensusQuarters(places: readonly GeoNamesPlace[]): GeoNamesPlace[] {
  const isQuarter = (place: GeoNamesPlace): boolean => place.country === 'CH' && place.name.includes(' / ')
  if (!places.some(isQuarter))
    return [...places]
  const towns = new Map<string, GeoNamesPlace[]>()
  for (const place of places) {
    if (place.country === 'CH' && !isQuarter(place))
      towns.set(foldText(place.name), [...(towns.get(foldText(place.name)) ?? []), place])
  }
  return places.flatMap((place) => {
    if (!isQuarter(place))
      return [place]
    const reading = readingOf(place)
    if (!reading || (reading.middle && towns.get(foldText(reading.name))?.some(town => haversineMeters(town, place) < SAME_TOWN_M)))
      return []
    return [{ ...place, name: reading.name, ascii: reading.name, alternates: place.alternates.filter(other => !other.includes('/')) }]
  })
}
