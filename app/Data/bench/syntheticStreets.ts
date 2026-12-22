import type { StreetDocument } from '../../Search/StreetIndex'

/** How streets are written, by country, as the index folds them; `*` is the name. Repeated forms are common ones. */
const FORMS: ReadonlyArray<[country: string, form: string, lat: number, lng: number]> = [
  ['US', '* st', 39.9, -82.9],
  ['US', '* ave', 41.8, -87.6],
  ['US', '* dr', 33.4, -112],
  ['US', 'n * rd', 35.2, -80.8],
  ['US', '* ln', 32.7, -96.8],
  ['DE', '*str', 52.5, 13.4],
  ['DE', '*weg', 48.1, 11.5],
  ['DE', 'am *', 50.9, 6.9],
  ['GB', '* road', 51.5, -0.1],
  ['GB', '* close', 53.4, -2.2],
  ['FR', 'rue *', 45.7, 4.8],
  ['FR', 'rue de la *', 47.2, -1.5],
  ['FR', 'chemin des *', 43.6, 1.4],
  ['ES', 'calle *', 40.4, -3.7],
  ['IT', 'via *', 45.4, 9.1],
  ['NL', '*straat', 52.3, 4.9],
]
const ONSETS = ['b', 'br', 'c', 'd', 'f', 'g', 'gr', 'h', 'k', 'l', 'm', 'n', 'p', 'r', 's', 'st', 't', 'v', 'w']
const NUCLEI = ['a', 'e', 'i', 'o', 'u', 'ai', 'ea', 'ou']
const CODAS = ['', 'l', 'n', 'r', 's', 'ck', 'nd', 'rt']

const syllable = (n: number): string => ONSETS[n % ONSETS.length]! + NUCLEI[Math.floor(n / ONSETS.length) % NUCLEI.length]! + CODAS[Math.floor(n / (ONSETS.length * NUCLEI.length)) % CODAS.length]!
/** Scatters consecutive numbers, the same way on every run. */
const scatter = (n: number): number => Math.imul(n + 1, 2654435761) >>> 0
/** A made-up two-syllable name, one of about 1.5 million. */
const word = (n: number): string => syllable(n % 1216) + syllable(Math.floor(n / 1216) % 1216)

/**
 * Made-up streets for benchmarks that need an amount of index rather than
 * real addresses (#7, #61): `count` of them with ids from `firstId`, the same
 * on every run. Street types repeat and names mostly do not, as in real data:
 * an index where every street starts with the same words makes every prefix
 * match everything, and measures that.
 */
export function* syntheticStreets(count: number, firstId = 1): Generator<StreetDocument> {
  for (let i = 0; i < count; i++) {
    const [country, form, lat, lng] = FORMS[i % FORMS.length]!
    const n = scatter(i)
    yield {
      id: String(firstId + i),
      kind: 'street',
      // A third of the streets share one of 5,000 names, the way every town has a Station Road.
      name: form.replace('*', word(n % 3 === 0 ? n % 5000 : n)),
      locality: [word(scatter(n % 20_000))],
      country,
      location: { lat: lat + (n % 1000) / 1000, lng: lng + (n % 777) / 777 },
      importance: 1 + (n % 5000),
    }
  }
}
