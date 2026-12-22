/**
 * Display casing for names a source writes in capitals only (#52). Several
 * US registers (Massachusetts, many NAD contributors) publish `AGUADILLA
 * STREET`, `BOSTON`; a result line in capitals reads as a shout and matches
 * no other source. Names with any lower-case letter are the source's own
 * spelling and are left alone, so this only ever changes all-capitals text.
 *
 * The rules are the ones postal styles use for Latin-script names: each word
 * capitalised; joining words of the profile's languages in lower case except
 * first (`Avenue of the Americas`, `Rue de la Paix`); ordinals in lower case
 * after the digits (`1st`); compass points, single letters, Roman numerals
 * and anything holding a digit kept as written (`NW`, `E`, `II`, `US-1`);
 * `Mc` and `O'` names in English (`McDonald`, `O'Brien`); elided articles in
 * French and Italian (`l'Église`, `d'Arc`).
 */

import type { Language } from './profiles/languages'

/** Joining words written in lower case inside a name, per language. */
const JOINING_WORDS: Partial<Record<Language, readonly string[]>> = {
  en: ['of', 'the', 'and', 'at', 'on', 'in'],
  fr: ['de', 'du', 'des', 'la', 'le', 'les', 'aux', 'au', 'et', 'sur', 'sous', 'en'],
  es: ['de', 'del', 'la', 'las', 'los', 'el', 'y'],
  ca: ['de', 'del', 'la', 'les', 'els', 'i'],
  pt: ['de', 'da', 'do', 'das', 'dos', 'e'],
  it: ['di', 'del', 'della', 'dei', 'delle', 'degli', 'e'],
  nl: ['van', 'de', 'der', 'den', 'het', 'en', 'op', 'aan'],
  el: ['και', 'του', 'της', 'των'],
  de: ['am', 'an', 'der', 'den', 'dem', 'des', 'im', 'in', 'zum', 'zur', 'bei', 'auf', 'und', 'von'],
}

/** Elided articles before an apostrophe, written in lower case inside a name. */
const ELIDED: Partial<Record<Language, readonly string[]>> = {
  fr: ['l', 'd'],
  it: ['l', 'd', 'dell', 'all', 'sull', 'nell'],
}

const COMPASS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'NNE', 'NNW', 'ENE', 'ESE', 'SSE', 'SSW', 'WNW', 'WSW'])
const ROMAN = /^(?=[IVX]{2,})X{0,3}(?:IX|IV|V?I{0,3})$/
/** Ordinal endings written after the digits, per language (`1ST` to `1st`, `3E` to `3e`). */
const ORDINALS: Partial<Record<Language, readonly string[]>> = {
  en: ['ST', 'ND', 'RD', 'TH'],
  fr: ['ER', 'RE', 'E', 'EME', 'ÈME'],
  el: ['Η', 'ΗΣ', 'ΟΥ', 'ΑΣ'],
}
const HAS_LOWER = /\p{Ll}/u
const HAS_LETTER = /\p{L}/u

function capitalise(word: string): string {
  // Lower-cased whole, so a Greek final sigma is written as one (`ΑΣ` to `Ας`).
  const [first = '', ...rest] = [...word.toLowerCase()]
  return first.toUpperCase() + rest.join('')
}

function caseWord(word: string, first: boolean, languages: readonly Language[], joining: ReadonlySet<string>): string {
  if (!HAS_LETTER.test(word))
    return word
  const ordinal = /^(\d+)(\p{Lu}+)$/u.exec(word)
  if (ordinal && languages.some(l => ORDINALS[l]?.includes(ordinal[2]!)))
    return ordinal[1]! + ordinal[2]!.toLowerCase()
  if (/\d/.test(word) || COMPASS.has(word) || ROMAN.test(word) || [...word].length === 1)
    return word
  const lower = word.toLowerCase()
  if (!first && joining.has(lower))
    return lower
  const apostrophe = /^(\p{L}+)(['’])(\p{L}.*)$/u.exec(word)
  if (apostrophe) {
    const [, head, mark, tail] = apostrophe as unknown as [string, string, string, string]
    const elided = languages.some(l => ELIDED[l]?.includes(head.toLowerCase()))
    const headCased = elided && !first ? head.toLowerCase() : capitalise(head)
    return headCased + mark + capitalise(tail)
  }
  if (languages.includes('en') && /^MC\p{Lu}{2,}$/u.test(word))
    return `Mc${capitalise(word.slice(2))}`
  return capitalise(word)
}

/**
 * `text` in display case when it is written in capitals only; otherwise
 * `text` unchanged. `languages` are the country profile's.
 */
export function displayCase(text: string, languages: readonly Language[] = []): string {
  if (!text || HAS_LOWER.test(text) || !HAS_LETTER.test(text))
    return text
  const joining = new Set(languages.flatMap(l => JOINING_WORDS[l] ?? []))
  // Words are split on spaces and slashes, then hyphens; separators are kept.
  // A hyphenated token with a digit is one code (`US-1`, `I-95`).
  let seen = 0
  return text.split(/([\s/]+)/).map((token, i) => {
    if (i % 2 === 1)
      return token
    if (/\d/.test(token) && token.includes('-')) {
      seen++
      return token
    }
    return token.split(/(-+)/).map((part, j) => j % 2 === 1 ? part : caseWord(part, seen++ === 0, languages, joining)).join('')
  }).join('')
}
