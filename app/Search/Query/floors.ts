/**
 * A floor written before its word (#338): `34th floor`, `3. OG`, `2e étage`,
 * `ground floor`, `EG`. After the word, `floor 34`, it is read like any unit
 * (`classify.ts`). Denmark and Spain have a reader of their own (`unitTail.ts`).
 */

import type { CountryProfile } from '../CountryProfile'
import type { Language } from '../profiles/languages'
import type { Token, TokenizedQuery } from './types'
import type { UnitTail } from './unitTail'

const OWN_READER: ReadonlySet<string> = new Set(['DK', 'ES'])

/** The word for a floor. */
const FLOOR_WORDS: Partial<Record<Language, readonly string[]>> = {
  en: ['floor', 'fl', 'flr'],
  fr: ['etage', 'etg'],
  de: ['etage', 'og', 'obergeschoss', 'stock', 'stockwerk', 'ug', 'untergeschoss'],
  nl: ['verdieping', 'verd', 'etage'],
  it: ['piano'],
  es: ['piso', 'planta'],
  pt: ['andar'],
  pl: ['pietro'],
  cs: ['patro'],
  sk: ['poschodie'],
  hu: ['em', 'emelet'],
  no: ['etasje', 'etg'],
  sv: ['tr', 'trappor', 'vaning'],
  fi: ['krs', 'kerros'],
  ro: ['etaj', 'et'],
  hr: ['kat'],
  sl: ['nadstropje'],
  sr: ['sprat'],
  et: ['korrus'],
  lv: ['stavs'],
  lt: ['aukstas'],
  tl: ['palapag', 'flr', 'fl', 'floor'],
}

/** Floors with a name in place of a number. */
const FLOOR_NAMES: Partial<Record<Language, readonly string[]>> = {
  en: ['ground', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'top', 'lower', 'upper', 'main'],
  fr: ['premier', '1er', 'deuxieme', 'troisieme', 'quatrieme', 'dernier'],
  nl: ['eerste', 'tweede', 'derde', 'vierde'],
  it: ['terra', 'primo', 'secondo', 'terzo', 'quarto'],
  es: ['primer', 'segundo', 'tercer', 'cuarto'],
  tl: ['ground', 'mezzanine'],
}

/** Floors that are one word. */
const WHOLE_FLOORS: Partial<Record<Language, readonly string[]>> = {
  en: ['basement'],
  fr: ['rdc'],
  de: ['eg', 'erdgeschoss', 'dg', 'dachgeschoss', 'hochparterre', 'parterre'],
  tl: ['gf', 'ugf', 'lgf', 'mf', 'mezzanine'],
}

/** A floor's number, with whatever ending the language gives an ordinal. */
const FLOOR_NUMBER = /^(\d{1,3})(?:st|nd|rd|th|e|er|eme|ieme|de|ste|o|a|\.)?$/
/** Typed so that it is an ordinal: `34th`, `2e`, `3.`, `2°`. A plain `3` may be the house's. */
const ORDINAL = /^\d{1,3}(?:\.|[°ºª]|\p{L}+\.?)$/u

const knows = (words: Partial<Record<Language, readonly string[]>>, word: string, profile: CountryProfile): boolean =>
  profile.languages.some(language => words[language]?.includes(word))
const hasDigit = (token: Token | undefined): boolean => !!token && /\d/.test(token.text)

/** Floors that are written in capitals: `3. OG`, `EG`, `GF`, `UGF`, `LGF`, `5F`, `5/F`, `G/F`. */
const CAPITALS = /^(?:og|ug|eg|dg|rdc|(?:g|ug|lg|m|\d{1,2})\/?f)$/
/** Philippine slash-floor prefixes tokenized from `5/F`, `G/F`, `UG/F`, `LG/F`, `M/F`. */
const PH_SLASH_FLOOR = /^(?:\d{1,2}|g|ug|lg|m)$/
const PH_COMPACT_FLOOR = /^(\d{1,2})f$/
/** Those written with a capital letter: English and German ones. */
const CAPITALISED: ReadonlySet<string> = new Set([...FLOOR_WORDS.en!, ...FLOOR_NAMES.en!, ...WHOLE_FLOORS.en!, ...WHOLE_FLOORS.de!, 'obergeschoss', 'stock', 'stockwerk', 'untergeschoss'])

/** A floor as people write it, whatever the letter case it was typed in: `34th Floor`, `3. OG`, `2e étage`. */
export function floorAsWritten(typed: string): string {
  return typed.toLowerCase().split(' ').map(word =>
    CAPITALS.test(word) ? word.toUpperCase() : CAPITALISED.has(word) || word === 'etage' ? word.replace(/^\p{L}/u, letter => letter.toUpperCase()) : word).join(' ')
}

/** How many tokens from `i` are a floor, 0 when none. */
function floorAt(tokens: readonly Token[], i: number, profile: CountryProfile, raw: string): number {
  const token = tokens[i]!
  const [before, after, following] = [tokens[i - 1], tokens[i + 1], tokens[i + 2]]
  const opens = before?.segment !== token.segment
  // Philippine floor notation: `5/F`, `12/F`, `G/F`, `UG/F`, `LG/F`, `M/F`, or compact `2F`, `5F`.
  if (profile.code === 'PH' && !token.partial) {
    if (PH_COMPACT_FLOOR.test(token.text)) {
      // `Unit 5F` is a unit value, and `12F Ayala Ave` is a house number with suffix F.
      const afterUnit = before?.segment === token.segment && profile.units.has(before.text)
      const leadsStreet = i === 0 && after?.segment === token.segment && !hasDigit(after)
        && tokens.some(t => t.segment === token.segment && profile.streetTypes.has(t.text))
      if (!afterUnit && !leadsStreet)
        return 1
    }
    if (after && after.segment === token.segment && after.text === 'f' && !after.partial && PH_SLASH_FLOOR.test(token.text)) {
      // Require an actual slash (`G/F`, `5/F`, `M/F`) so street initials like `M. F. Jhocson St` stay intact.
      const hasSlash = !token.raw.endsWith('.') && !after.raw.endsWith('.')
        && new RegExp(`(?:^|[\\s,])${token.text}/f(?:$|[\\s,])`, 'i').test(raw)
      if (hasSlash && !(following?.segment === after.segment && profile.streetTypes.has(following.text)))
        return 2
    }
  }
  // `Eg` may be the start of a town: only a finished word beside the number, or alone between commas.
  if (knows(WHOLE_FLOORS, token.text, profile))
    return !token.partial && (opens ? (i > 0 || profile.code === 'PH') && (after?.segment !== token.segment || profile.code === 'PH') : hasDigit(before) || profile.code === 'PH') ? 1 : 0
  if (!after || after.segment !== token.segment || !knows(FLOOR_WORDS, after.text, profile))
    return 0
  const named = knows(FLOOR_NAMES, token.text, profile)
  if (!named && !FLOOR_NUMBER.test(token.text))
    return 0
  // The 10 of `via roma 10 piano 2` is the house's.
  if (!named && !ORDINAL.test(token.raw) && !(opens && i > 0) && !hasDigit(before))
    return 0
  const beside = following?.segment === after.segment ? following : undefined
  // `100 NE 5th FL 33301` is in Florida: this short form needs a street before it, and no postcode after.
  if (after.text === 'fl' && ((beside && hasDigit(beside)) || !tokens.slice(0, i).some(t => profile.streetTypes.has(t.text))))
    return 0
  // `2. em. 5`: the flat follows the floor.
  return beside && !beside.partial && profile.code === 'HU' && /^\d{1,3}[a-z]?$/.test(beside.text) ? 3 : 2
}

/**
 * The query without a floor, and that floor. Only an address has one: a house
 * number has to be left, and a name beside it, so `5th floor` stays a search.
 */
export function splitFloor(query: TokenizedQuery, profile: CountryProfile): UnitTail {
  if (OWN_READER.has(profile.code))
    return { query }
  const { tokens } = query
  for (let i = 0; i < tokens.length; i++) {
    const length = floorAt(tokens, i, profile, query.raw)
    if (!length)
      continue
    const rest = tokens.toSpliced(i, length)
    // In front of the address it needs a comma: `2nd Floor, 221 Baker Street`.
    // In PH, `5/F Enterprise Center, 6766 Ayala Ave` or `Unit 12A 5/F Enterprise Center, 6766 Ayala Ave`
    // places the floor ahead of the building name without a comma.
    const closed = tokens[i + length]?.segment !== tokens[i + length - 1]!.segment
    // In PH, malls and office buildings often have no street number (`2F SM Megamall, EDSA cor Julia Vargas Ave, Mandaluyong`).
    const phLeadingFloor = profile.code === 'PH' && (rest.some(hasDigit) || rest.some(token => token.segment > tokens[i]!.segment))
    const housed = phLeadingFloor || (i > 0 ? tokens.slice(0, i).some(hasDigit) : closed && rest.some(hasDigit))
    if (!housed || !rest.some(token => token.shape === 'word'))
      continue
    const taken = tokens.slice(i, i + length)
    const compact = length === 1 ? PH_COMPACT_FLOOR.exec(taken[0]!.text) : null
    const slashFloor = length === 2 && taken[1]!.text === 'f' && PH_SLASH_FLOOR.test(taken[0]!.text)
    const value = compact ? compact[1]! : slashFloor ? taken[0]!.text : taken.filter((_, n) => n !== 1).map(token => FLOOR_NUMBER.exec(token.text)?.[1] ?? token.text).join(' ')
    const typed = slashFloor ? `${taken[0]!.raw.toUpperCase()}/F` : taken.map(token => token.raw).join(' ')
    const unit = { value, typed, floor: true as const, ...(taken[1] ? { designator: taken[1].text } : {}) }
    return { query: { ...query, tokens: rest.map((token, index) => ({ ...token, index })) }, unit }
  }
  return { query }
}
