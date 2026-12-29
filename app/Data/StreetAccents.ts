/**
 * Accents a register leaves out of its street names (#414). Much of Spain's,
 * France's, Portugal's and Mexico's was kept in capitals on its way, and
 * 425,000 of their streets read `Calle Jose Garcia` or `Rue de l'Eglise`.
 *
 * `database/data/street-accents.json` holds the words that most businesses
 * write with an accent, made by `scripts/street-accents.ts` from the addresses
 * in Overture's places. Each language has a list of its own: `Josep Maria` has
 * no accent in Catalan, `José María` two in Spanish, and a `Calle` of Barcelona
 * may be either. A mark is only added, never changed or taken away.
 *
 * Only what is shown changes: folding drops accents, so searches and street
 * ids stay as they are. The other registers are complete, and a plain word is
 * one of its own there: Hofackerstraße is not Hofäckerstraße.
 */

import { readFileSync } from 'node:fs'
import { path } from '@stacksjs/path'
import { foldText } from '../Search/normalize'
import { withoutAccents } from './GreekNames'

export interface StreetAccentsFile { source: string, licence: string, release: string, words: Record<string, string[]> }

export const streetAccentsFile = (): string => path.projectPath('database/data/street-accents.json')

export const ACCENTED_COUNTRIES = ['ES', 'FR', 'PT', 'MX'] as const
/** At least this many addresses write the word the same way, and this share of all that write it. */
export const ACCENTED_AT_LEAST = 3
export const AGREEING_ON_ACCENTS = 0.6

export const ACCENT_WORD = /\p{L}{3,}/gu
const words = (list: string): ReadonlySet<string> => new Set(list.split(' '))
/** Street types that only Catalan and Galician have. `Rambla`, `Ronda` and `Camino` are in Spanish too. */
const CATALAN = words('carrer placa placeta avinguda passeig passatge cami baixada pujada urbanitzacio travessia riera')
const GALICIAN = words('rua praza travesa')
/** The first two digits of the postcodes of Catalonia, Valencia and the Balearic Islands, and of Galicia. */
export const CATALAN_AREAS = words('03 07 08 12 17 25 43 46')
export const GALICIAN_AREAS = words('15 27 32 36')

/** Which list a street's words are looked up in: `es`, `es-ca` for a Spanish type where Catalan is spoken, `ca`, `fr` and so on. */
export function accentList(country: string, street: string, postcode?: string | null): string | undefined {
  if (!(ACCENTED_COUNTRIES as readonly string[]).includes(country))
    return undefined
  if (country !== 'ES')
    return country.toLowerCase()
  const type = foldText(street).split(' ', 1)[0]!
  const area = postcode?.slice(0, 2) ?? ''
  return CATALAN.has(type) ? 'ca' : GALICIAN.has(type) ? 'gl' : CATALAN_AREAS.has(area) ? 'es-ca' : GALICIAN_AREAS.has(area) ? 'es-gl' : 'es'
}

/**
 * Words that are another one without the accent, and stay as the register has them: les Cales are coves and Calès a
 * name, le Gène de vie no gêne, Montano and Montaño two families, and the yen Japan's money.
 */
const TWO_WORDS: Readonly<Record<string, ReadonlySet<string>>> = {
  fr: words('ame cales dep ees eme gen gene kle ple res roe'),
  mx: words('montano yen nuu'),
}
/** La Marche is a region and a river; le marché, the market, is never `la`. */
const LA_MARCHE = /(?:^|[^\p{L}])la $/iu
/** Towns called Vila Franca are free, not French, as Avenida de França is. */
const VILA_FRANCA = /(?:^|[^\p{L}])vila $/iu

const small = (word: string): string => word.normalize('NFC').toLowerCase()

/** The accented spelling most writers of a word agree on; undefined where they write it plain, or differ. */
export function agreedAccents(written: ReadonlyMap<string, number>): string | undefined {
  const all = [...written.values()].reduce((sum, n) => sum + n, 0)
  const [best, n] = [...written].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? ['', 0]
  return n >= ACCENTED_AT_LEAST && n >= all * AGREEING_ON_ACCENTS && best !== withoutAccents(best) ? best : undefined
}

export type StreetAccents = ReadonlyMap<string, ReadonlyMap<string, string>>
let known: StreetAccents | undefined
export function streetAccents(lists?: Readonly<Record<string, Iterable<string>>>): StreetAccents {
  const map = (from: Readonly<Record<string, Iterable<string>>>): StreetAccents => new Map(Object.entries(from).map(([list, accented]) => [list, new Map([...accented].map(word => [withoutAccents(word), word]))]))
  return lists ? map(lists) : known ??= map((JSON.parse(readFileSync(streetAccentsFile(), 'utf8')) as StreetAccentsFile).words)
}

/** `Calle Jose Garcia` as Calle José García. */
export function accentedStreet(street: string, country: string, postcode?: string | null, accents: StreetAccents = streetAccents()): string {
  const language = accentList(country, street, postcode) ?? ''
  const list = accents.get(language)
  return !list ? street : street.normalize('NFC').replace(ACCENT_WORD, (word, at: number, whole: string) => {
    const as = small(word)
    const plain = withoutAccents(as)
    if (TWO_WORDS[language]?.has(plain) || (language === 'fr' && plain === 'marche' && LA_MARCHE.test(whole.slice(0, at))) || (language === 'pt' && plain === 'franca' && VILA_FRANCA.test(whole.slice(0, at))))
      return word
    const accented = list.get(plain)
    if (!accented || accented === as || accented.length !== word.length)
      return word
    const letters = [...accented]
    // A letter that has a mark already keeps it, and a word with another one is another word.
    if (![...as].every((letter, i) => letter === letters[i] || letter === withoutAccents(letters[i]!)))
      return word
    return letters.map((letter, i) => letter === as[i] ? word[i] : word[i] === as[i] ? letter : letter.toUpperCase()).join('')
  })
}
