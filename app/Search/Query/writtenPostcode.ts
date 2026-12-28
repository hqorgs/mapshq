/**
 * Which countries an address may be in, by how its postcode is written (#367).
 *
 * `Hlavná 951/21, 924 01 Galanta` names no country, and its street has no type
 * to tell the language. The postcode does: only four countries write 924 01
 * that way. Digits alone tell less, and may be a house number, so they count
 * only where a postcode stands: before the town, after the street's part.
 */

import type { CountryProfile } from '../CountryProfile'
import type { Language } from '../profiles/languages'
import type { Token, TokenizedQuery } from './types'
import { formatPostcode, POSTCODE_PATTERNS } from '../../Data/PostcodePatterns'
import { PROFILES, profileFor } from '../profiles'
import { STREET_TYPES } from '../profiles/languages'
import { classify } from './classify'

export interface WrittenPostcode {
  /** The countries that write a postcode so, those with the most telling form first. */
  countries: readonly CountryProfile[]
  /** The address is in one of them. Otherwise the digits only rule the other countries out. */
  sure: boolean
  /** So few countries have as many digits that a word in a language of theirs makes it sure: `Lindargata 3, 550 Sauðárkrókur`. */
  telling?: true
}

const TYPE_FORMS: ReadonlySet<string> = new Set(STREET_TYPES.flatMap(type => Object.values(type.forms).flat()))

/** Compass letters may be a Dutch postcode's (`8131 SW Den Nul`) or an American street's. */
const COMPASS = new Set(['ne', 'nw', 'se', 'sw'])

const isWord = (token: Token | undefined): boolean => token?.shape === 'word'
const matching = (test: (profile: CountryProfile) => boolean): CountryProfile[] => PROFILES.filter(test)

/** The countries whose postcode is written exactly as `text` is: `924 01`, `40-096`, `lv-4201`. Digits alone are no sign of any. */
function writtenLike(text: string): CountryProfile[] {
  const digits = text.replace(/\D/g, '')
  return digits === text ? [] : matching(p => p.postcode.full.test(digits) && formatPostcode(p.code, digits).toLowerCase() === text)
}

/** Whether a part before token `at` has a street and its house number, and not only a flat: `Suite 5, 1200 Broadway`. */
function hasNumberedStreet(query: TokenizedQuery, at: number): boolean {
  const { tokens } = classify(query, profileFor('US')!)
  return tokens.some((token, i) => i < at && /^\d/.test(token.text) && tokens.some((word, j) => {
    if (Math.abs(i - j) !== 1 || word.segment !== token.segment || word.shape !== 'word' || word.text.length < 2)
      return false
    return word.candidates[0]!.class !== 'unit' && token.candidates[0]!.class !== 'unit'
  }))
}

/** The postcode of the query and the countries it may be of; undefined where there is none before a town. */
export function writtenPostcode(query: TokenizedQuery): WrittenPostcode | undefined {
  const { tokens } = query
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!
    const before = tokens[i - 1]!
    const next = tokens[i + 1]?.segment === token.segment ? tokens[i + 1] : undefined
    const opens = before.segment !== token.segment
    // It stands after a comma or a house number, with a street before it: `100 20 mile rd` has none.
    if (!/^(?:[a-z]{1,3}-)?\d/.test(token.text) || (!opens && !/\d/.test(before.text)) || !tokens.slice(0, i).some(isWord))
      continue
    const townAt = (at: number): boolean => tokens[at]?.segment === token.segment && isWord(tokens[at])

    if (token.shape === 'number' && next?.shape === 'number' && townAt(i + 2)) {
      const countries = writtenLike(`${token.text} ${next.text}`)
      if (countries.length)
        return { countries, sure: true }
    }
    if (token.shape === 'compound' && townAt(i + 1)) {
      const countries = writtenLike(token.text)
      if (countries.length)
        return { countries, sure: true }
    }
    // `rua 1 de maio, 7150-321`: no house number is that long and last.
    if (opens && i === tokens.length - 1 && token.shape === 'compound' && /^\d{4}-\d{3}$/.test(token.text))
      return { countries: writtenLike(token.text), sure: true }
    // `2542 NJ Den Haag`, but `9000 St. Gallen` and `1200 NW 23rd St`
    const letters = next && next.text !== 'st' && !(COMPASS.has(next.text) && TYPE_FORMS.has(tokens.at(-1)!.text))
    if (opens && token.shape === 'number' && letters && townAt(i + 2) && POSTCODE_PATTERNS.NL!.full.test(token.text + next.text) && hasNumberedStreet(query, i))
      return { countries: [profileFor('NL')!], sure: true }

    if (!opens || token.shape !== 'number' || !townAt(i + 1))
      continue
    const full = matching(p => p.postcode.full.test(token.text))
    if (token.text.length >= 5)
      return full.length ? { countries: full, sure: token.text.length === 6 } : undefined
    // Dutch and old Portuguese addresses have the first four digits alone.
    const area = matching(p => !!p.postcode.coarse && p.postcode.parts![0].test(token.text))
    const countries = [...full, ...area]
    if (!countries.length)
      continue
    // As a house number has as many digits, the town has to end the address and be no street.
    const town = tokens.slice(i + 1)
    const last = town.at(-1)!
    const sure = town.every(t => t.segment === token.segment) && !(town.length > 1 && TYPE_FORMS.has(town[0]!.text) && town[0]!.text !== 'st') && !TYPE_FORMS.has(last.text) && hasNumberedStreet(query, i)
    return sure ? { countries, ...(token.text.length === 4 ? { sure } : { sure: false, telling: true }) } : undefined
  }
  return undefined
}

/** Letters only one of the languages has. */
const TELLING_LETTERS: ReadonlyArray<[RegExp, Language]> = [
  [/ł/i, 'pl'],
  [/[őű]/i, 'hu'],
  [/[ěřů]/i, 'cs'],
  [/[ľĺŕ]/i, 'sk'],
  [/[țţ]/i, 'ro'],
  [/[þð]/i, 'is'],
]

// eslint-disable-next-line no-control-regex
const NON_ASCII = /[^\x00-\x7F]/

/** The language of a word written with a letter no other language here has, for a query whose street has no type. */
export function languageOfLetters({ raw }: TokenizedQuery): Language | undefined {
  if (!NON_ASCII.test(raw))
    return undefined
  return TELLING_LETTERS.find(([letters]) => letters.test(raw.normalize('NFC')))?.[1]
}

/**
 * The language of a query in Greek or Cyrillic letters, which the street's
 * words may not tell: `1300 kaplara, 31210 Пожега`. Serbian has letters of its
 * own, and postcodes of five digits where Bulgaria's have four.
 */
export function languageOfScript({ raw, tokens }: TokenizedQuery): Language | undefined {
  if (!NON_ASCII.test(raw))
    return undefined
  if (/\p{Script=Greek}/u.test(raw))
    return 'el'
  if (!/\p{Script=Cyrillic}/u.test(raw))
    return undefined
  return /[ђјљњћџ]/i.test(raw) || tokens.some(token => /^\d{5}$/.test(token.text)) ? 'sr' : 'bg'
}
