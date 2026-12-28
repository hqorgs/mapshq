/**
 * A part of town with a street's name, in brackets or behind a comma (#378, #405).
 *
 * Where the villages of a municipality have streets of one name, the register
 * tells them apart that way: `Gartenweg (Lindau)` in Zerbst, `Saarstraße
 * (Bitterfeld)` in Bitterfeld-Wolfen. People write neither the brackets nor,
 * mostly, the part. Elsewhere a comma does it: `Grand Rue, Couhé` in
 * Valence-en-Poitou, and in Burgenland the part comes first (`Welten,
 * Bergstraße`). Vilvoorde has the first name of the person there:
 * `Teirlinckstraat (Herman)`.
 */

import type { CountryProfile } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'

export interface BracketedStreet {
  /** The name as it is shown: without the brackets where they only repeat the town. */
  shown: string
  /** The name alone, which finds the street too. */
  plain?: string
  /** The parts of town that are named with it. */
  parts: string[]
}

/** Where the brackets mean another street (Greek `παροδος`, a side street) or one building of it (`Ruutitehtaantie (Rak 56)`). */
const NOT_THE_STREET: ReadonlySet<string> = new Set(['FI', 'GR'])
/** Where they name a part of town, and not the street's other name, a founder or a remark. */
const NAMES_A_PART: ReadonlySet<string> = new Set(['AT', 'DE', 'ES', 'FR', 'IT'])

/** Where a comma stands between a street and its part of town. In Spain and Mexico it turns a name round. */
const PART_AT_COMMA: ReadonlySet<string> = new Set(['AT', 'BE', 'DE', 'FR'])
/** Where the register files streets by surname. */
const TURNED_TOWNS: ReadonlySet<string> = new Set(['vilvoorde', 'kruisem'])
const GERMAN_STREET = /(?:stra(?:ß|ss)e|str\.?|weg|gasse|platz|allee|ring|steig|pfad|damm|ufer|zeile|promenade)$/i

/** A part of town, as opposed to a code or a cut-off word (`Sch.`). */
const isPart = (text: string): boolean => /^[\p{L}\p{M}][\p{L}\p{M}\s.'’/-]{2,}$/u.test(text) && !text.endsWith('.')

function readComma(street: string, country: string, town: string): BracketedStreet | undefined {
  const pieces = /^[^,();]+(?:, ?[^,();]+){1,2}$/.test(street) && PART_AT_COMMA.has(country) ? street.split(',').map(piece => piece.trim()) : []
  // `Rue Albert 1, Roi des Belges` goes on behind the comma.
  if (pieces.length < 2 || pieces.some(piece => foldText(piece).length < 2) || (country !== 'AT' && /\d/.test(street)))
    return undefined
  const at = country !== 'FR' && !GERMAN_STREET.test(pieces[0]!) && GERMAN_STREET.test(pieces.at(-1)!) ? pieces.length - 1 : 0
  const plain = pieces[at]!
  const parts = pieces.filter((piece, i) => i !== at && isPart(piece))
  return { shown: parts.length === pieces.length - 1 && parts.every(part => repeatsTown(part, town)) ? plain : street, plain, parts }
}

function repeatsTown(part: string, town: string): boolean {
  const words = new Set(foldText(town).split(' '))
  return foldText(part).split(' ').every(word => words.has(word))
}

export function readBrackets(street: string, country: string, town: string, profile?: Pick<CountryProfile, 'streetTypes'>): BracketedStreet {
  const [, plain, inside] = /^([^()]*[^()\s])\s*\(([^()]+)\)$/.exec(street) ?? []
  // `Calle (Guadalupe Victoria)` has no other name than the one in brackets.
  if (!plain || !inside || NOT_THE_STREET.has(country) || foldText(plain).length < 2 || profile?.streetTypes.has(foldText(plain)))
    return readComma(street, country, town) ?? { shown: street, parts: [] }
  // Wetzlar writes its parts in two letters (`WZ`, `DU`), which nobody types.
  const part = NAMES_A_PART.has(country) && isPart(inside.trim()) ? inside.trim() : undefined
  if (country === 'BE' && TURNED_TOWNS.has(foldText(town)) && /^\p{L}[\p{L}.\s-]*$/u.test(inside))
    return { shown: `${inside.trim()} ${plain}`, plain, parts: [] }
  return { shown: part !== undefined && repeatsTown(part, town) ? plain : street, plain, parts: part ? [part] : [] }
}
