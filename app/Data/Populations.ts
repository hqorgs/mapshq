/**
 * How many people live in a street's locality (#36), from GeoNames' populated
 * places: the locality term of a street's importance. Without it a locality's
 * size is guessed from its address count, which reads a city whose register
 * lists apartment buildings once as a small town.
 */

import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { CountryProfile } from '../Search/CountryProfile'
import { nameForms } from '../Search/CountryProfile'
import { profileFor } from '../Search/profiles'
import { foldedAlternates } from './Places'
import { homeCountry } from './Territories'

/** A place names a street's locality only this near it: 12 German towns are called Neustadt. */
export const POPULATION_RADIUS_KM = 30

interface Entry { lat: number, lng: number, population: number }

export class LocalityPopulations {
  readonly #byName = new Map<string, Entry[]>()
  readonly #country: string
  readonly #profile: CountryProfile | undefined
  /** Of the names, places and figures used: clustering repeats when they change. */
  readonly sha256: string

  constructor(country: string, places: Iterable<GeoNamesPlace>) {
    this.#country = country.toUpperCase()
    const profile = profileFor(this.#country)
    this.#profile = profile
    const hasher = new Bun.CryptoHasher('sha256')
    for (const place of places) {
      if (homeCountry(place.country) !== this.#country || !/^PPL/.test(place.feature) || !(place.population > 0))
        continue
      const entry = { lat: place.lat, lng: place.lng, population: place.population }
      const names = new Set([...nameForms(place.name, profile), ...foldedAlternates(place)])
      hasher.update(`${place.id}|${place.lat}|${place.lng}|${place.population}|${[...names].join(',')}\n`)
      for (const name of names) {
        const list = this.#byName.get(name)
        if (list) list.push(entry)
        else this.#byName.set(name, [entry])
      }
    }
    this.sha256 = hasher.digest('hex')
  }

  /** Whether people live in a place called `name` near `lat`, `lng`. */
  knows(name: string, lat: number, lng: number): boolean {
    return this.of(nameForms(name, this.#profile), lat, lng) !== null
  }

  /**
   * The population of the locality a street at `lat`, `lng` lies in, given
   * every name it goes by (folded): per name the nearest place called that,
   * and the largest of those, so a street in Berlin-Mitte counts as Berlin's.
   */
  of(names: Iterable<string>, lat: number, lng: number): number | null {
    let best: number | null = null
    const kmPerLng = 111.32 * Math.cos(lat * Math.PI / 180)
    for (const name of names) {
      let nearest = POPULATION_RADIUS_KM
      let population: number | null = null
      for (const entry of this.#byName.get(name) ?? []) {
        const km = Math.hypot((entry.lat - lat) * 110.57, (entry.lng - lng) * kmPerLng)
        if (km <= nearest) {
          nearest = km
          population = entry.population
        }
      }
      if (population !== null && (best === null || population > best))
        best = population
    }
    return best
  }
}
