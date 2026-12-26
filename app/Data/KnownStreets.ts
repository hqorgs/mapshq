/**
 * Streets people know (#328): `unter den linden` is Berlin's, though Duisburg's
 * is longer. The sign of it is the number of Wikipedia articles about a street,
 * from Wikidata (CC0), which names it and says where it is.
 *
 * `database/data/known-streets.json` holds the streets and squares of the
 * launch countries with at least `MIN_ARTICLES`. It is made by
 * `scripts/known-streets.ts` and checked in, since Wikidata's query service is
 * too unreliable to stand between a build and its result.
 */

import { readFileSync } from 'node:fs'
import { path } from '@stacksjs/path'
import { canonicalStreet } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'

/** A street with fewer articles is not one people know beyond its town. */
export const MIN_ARTICLES = 3
/** Wikidata's point lies on the street or by it: this far from the box around its houses at most. Britain's streets are a single point each, half a long road away. */
export const KNOWN_WITHIN_M = 1000

/** Wikidata id, country, latitude, longitude, number of articles, and the names it goes by there. */
export type KnownStreet = [id: string, country: string, lat: number, lng: number, articles: number, ...names: string[]]
export interface KnownStreetsFile { source: string, licence: string, fetched: string, streets: KnownStreet[] }

export const knownStreetsFile = (): string => path.projectPath('database/data/known-streets.json')

export class KnownStreets {
  readonly #byName = new Map<string, Array<{ lat: number, lng: number, articles: number }>>()
  /** Of the streets used: clustering repeats when they change. */
  readonly sha256: string

  constructor(country: string, streets: Iterable<KnownStreet>) {
    const code = country.toUpperCase()
    const profile = profileFor(code)
    const hasher = new Bun.CryptoHasher('sha256')
    for (const [id, of, lat, lng, articles, ...names] of streets) {
      if (of !== code || articles < MIN_ARTICLES)
        continue
      hasher.update(`${JSON.stringify([id, lat, lng, articles, names])}\n`)
      const forms = names.flatMap((name) => {
        const canonical = profile ? canonicalStreet(name, profile) : { name: foldText(name), alt: [] }
        return [canonical.name, ...canonical.alt]
      })
      for (const form of new Set(forms)) {
        if (!form)
          continue
        const list = this.#byName.get(form)
        if (list) list.push({ lat, lng, articles })
        else this.#byName.set(form, [{ lat, lng, articles }])
      }
    }
    this.sha256 = hasher.digest('hex')
  }

  /** The articles about the street that goes by one of `names` (canonical) and whose houses lie in `box` (south, west, north, east); 0 for one that has none. */
  articlesOf(names: Iterable<string>, box: readonly [number, number, number, number]): number {
    let most = 0
    for (const name of names) {
      for (const known of this.#byName.get(name) ?? []) {
        const south = Math.max(box[0] - known.lat, 0, known.lat - box[2])
        const west = Math.max(box[1] - known.lng, 0, known.lng - box[3]) * Math.cos(known.lat * Math.PI / 180)
        if (known.articles > most && Math.hypot(south, west) * 111_195 <= KNOWN_WITHIN_M)
          most = known.articles
      }
    }
    return most
  }
}

/** The known streets of a country. */
export function knownStreetsOf(country: string, file: string = knownStreetsFile()): KnownStreets {
  return new KnownStreets(country, (JSON.parse(readFileSync(file, 'utf8')) as KnownStreetsFile).streets)
}
