/**
 * A part of town in brackets behind a street's name (#378).
 *
 * Where the villages of a municipality have streets of one name, the register
 * tells them apart that way: `Gartenweg (Lindau)` in Zerbst, `Saarstraße
 * (Bitterfeld)` in Bitterfeld-Wolfen. People write neither the brackets nor,
 * mostly, the part.
 */

import type { CountryProfile } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'

export interface BracketedStreet {
  /** The name as it is shown: without the brackets where they only repeat the town. */
  shown: string
  /** The name alone, which finds the street too. */
  plain?: string
  /** The part of town, where the brackets name one. */
  part?: string
}

/** Where the brackets mean another street (Greek `παροδος`, a side street) or one building of it (`Ruutitehtaantie (Rak 56)`). */
const NOT_THE_STREET: ReadonlySet<string> = new Set(['FI', 'GR'])
/** Where they name a part of town, and not the street's other name, a founder or a remark. */
const NAMES_A_PART: ReadonlySet<string> = new Set(['AT', 'DE', 'ES', 'FR', 'IT'])

export function readBrackets(street: string, country: string, town: string, profile?: Pick<CountryProfile, 'streetTypes'>): BracketedStreet {
  const [, plain, inside] = /^([^()]*[^()\s])\s*\(([^()]+)\)$/.exec(street) ?? []
  // `Calle (Guadalupe Victoria)` has no other name than the one in brackets.
  if (!plain || !inside || NOT_THE_STREET.has(country) || foldText(plain).length < 2 || profile?.streetTypes.has(foldText(plain)))
    return { shown: street }
  // Wetzlar writes its parts in two letters (`WZ`, `DU`), which nobody types.
  const part = NAMES_A_PART.has(country) && /^[\p{L}\p{M}][\p{L}\p{M}\s.'’/-]{2,}$/u.test(inside) ? inside.trim() : undefined
  const words = new Set(foldText(town).split(' '))
  const repeats = part !== undefined && foldText(part).split(' ').every(word => words.has(word))
  return { shown: repeats ? plain : street, plain, part }
}
