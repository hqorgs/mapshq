/**
 * Hypothesis builder and country-profile selection (#48).
 *
 * From a query, pick the country profile to read it with and produce one
 * or two hypotheses. A hypothesis fixes which token is the house number,
 * which is the postcode, the folded text that goes to Tier 1 and the
 * countries to filter on. House numbers and units never reach Tier 1; they
 * are resolved from Tier 2 (#50).
 *
 * Pure: the only data it reads is the profile registry and the bundled
 * country shapes, both loaded once at start.
 */

import type { CountryProfile } from '../CountryProfile'
import type { Language } from '../profiles/languages'
import type { WithoutNeighbourhood, WordBehindNumber } from '../neighbourhood'
import type { LatLng, StreetHypothesis } from '../StreetIndex'
import type { ClassifiedQuery, ClassifiedToken, HouseNumber, TokenizedQuery } from './types'
import type { ClosingRegion } from './closingRegion'
import type { UnitTail } from './unitTail'
import { canonicalText, withoutShortEndings } from '../CountryProfile'
import { editDistance } from '../MemoryStreetIndex'
import { withoutNeighbourhood } from '../neighbourhood'
import { foldText } from '../normalize'
import { PROFILES, profileFor } from '../profiles'
import { isOrdinal } from '../numberedStreets'
import { hasShortenedWord } from '../shortWords'
import { COMPOUND_SUFFIXES, FRENCH_DIRECTIONALS, linkWordsOf, MIN_COMPOUND_STEM, STREET_TYPES } from '../profiles/languages'
import { isDateNumber, otherNumeral } from '../streetNumerals'
import { synonymsFor } from '../Synonyms'
import { classify } from './classify'
import { plainRegion } from './closingRegion'
import { countryAt } from './countryAt'
import { countryNamed } from './countryNamed'
import { dropNumberSign, joinNumberParts, streetsOwnNumber, tidied } from './numberParts'
import { tokenize } from './tokenize'
import { splitFloor } from './floors'
import { withTownInFull } from './shortTowns'
import { countryOfUnit, splitUnitAhead, splitUnitTail } from './unitTail'
import { languageOfLetters, languageOfScript, writtenPostcode } from './writtenPostcode'

/** Never more than this many hypotheses for one query. */
export const MAX_HYPOTHESES = 2

/** Profile used when nothing in the request or the query points elsewhere. */
export const DEFAULT_COUNTRY = 'US'

export interface HypothesisContext {
  /** Explicit `countries` parameter: a filter, and the only profiles considered. */
  countries?: string[]
  /** `lat`/`lng`: a ranking bias; its country picks the profile. */
  proximity?: LatLng
  /** `CF-IPCountry`, passed only when the request demonstrably came through Cloudflare (#57, #93). */
  ipCountry?: string
  /** The largest towns: one of them tells which of the countries that speak the query's language is meant (#296). */
  towns?: { countriesOf: (name: string) => string[] }
  /** Maximum Tier 1 hits per hypothesis. */
  limit?: number
}

/** How the profile was chosen, strongest first. */
export type ProfileSource = 'countries' | 'unit' | 'postcode' | 'proximity' | 'ip' | 'town' | 'language' | 'default'

export interface ProfileChoice {
  profile: CountryProfile
  source: ProfileSource
  /** Every country the address may be in, where its postcode is written as several write theirs. */
  countries?: readonly string[]
}

export interface Hypothesis {
  /** Country profile the query was read with (upper-case ISO code). */
  country: string
  source: ProfileSource
  /** What goes to Tier 1. */
  search: StreetHypothesis
  /** The words of `search.text` with the ones the search may do without (`CountryProfile.optionalWords`): the line's own name, for `/v1/verify`. */
  words: string
  houseNumber?: HouseNumber
  /** Compact postcode; it also stays in `search.text`, as `postcodeWord`. */
  postcode?: string
  /** The word `search.text` asks for the postcode by: the code itself, or its area (`CountryProfile.streetPostcodeArea`). */
  postcodeWord?: string
  unit?: { designator: string, value: string }
  /** The unit as it was typed (`Top 5`, `3º B`), to show when the register does not know it. */
  unitText?: string
  /** The unit is a floor (`floors.ts`). */
  floor?: true
  /** Region code (upper case) typed in the query; it also stays in `search.text`. */
  regionCode?: string
  /**
   * Why this reading exists: the `primary` one, the leading number read as
   * a postcode instead (`postcode-not-number`), a second profile that reads
   * the query differently (`other-profile`), or a mistyped street type
   * corrected (`street-type-typo`), or a name in its other spelling
   * (`other-spelling`), or the query without the postcode it opens with
   * (`without-postcode`), or without what comes before the street
   * (`without-name`), or the name of a house and its village
   * (`named-house`, `namedHouse.ts`), or its number in a village that has
   * no such street (`village-house`, the same file).
   */
  reason: 'primary' | 'postcode-not-number' | 'other-profile' | 'street-type-typo' | 'other-spelling' | 'without-postcode' | 'without-name' | 'named-house' | 'village-house'
  /** How many words a `without-name` reading leaves out. */
  nameWords?: number
  /** The countries that speak the language of the query's street type, where that narrows the search and no country was asked for (#320). */
  spokenIn?: string[]
  /** Another country whose reading asks for the same words: its short forms may be meant (#333). */
  alsoIn?: string
  /** The searches without what may be the name of a neighbourhood, where the country writes one (`neighbourhood.ts`, #434). */
  withoutNeighbourhood?: WithoutNeighbourhood[]
  /** The region that closes the query, or its town's short name, where it was written another way than it is searched by (`closingRegion.ts`, `shortTowns.ts`). */
  closing?: ClosingRegion
  /** The query ends in a country's name, and this reading takes it for a word of the address (#264). */
  countryAsWord?: true
  classified: ClassifiedQuery
}

/** Street-type form to the languages that use it. */
const FORM_LANGUAGES: ReadonlyMap<string, readonly Language[]> = (() => {
  const map = new Map<string, Language[]>()
  for (const type of STREET_TYPES) {
    for (const [language, forms] of Object.entries(type.forms) as Array<[Language, readonly string[]]>) {
      for (const form of forms) {
        const list = map.get(form) ?? []
        if (!list.includes(language))
          list.push(language)
        map.set(form, list)
      }
    }
  }
  return map
})()

/**
 * The language a single letter opening a line is most likely the street type
 * of: `C/ Mayor`, `V. Dante`, `R. Augusta`. Several languages use these
 * letters (a Slovenian `c.` is a cesta, a French `r.` a rue); the one where
 * people write a street that way every day is the guess.
 */
const OPENING_LETTER_LANGUAGE: ReadonlyMap<string, Language> = new Map([['c', 'es'], ['v', 'it'], ['r', 'pt']])

/** Glued street-type suffix to the languages that glue it, longest first. */
const COMPOUND_LANGUAGES: ReadonlyArray<[string, readonly Language[]]> = (() => {
  const map = new Map<string, Language[]>()
  for (const [language, suffixes] of Object.entries(COMPOUND_SUFFIXES) as Array<[Language, readonly string[]]>) {
    for (const suffix of suffixes)
      map.set(suffix, [...(map.get(suffix) ?? []), language])
  }
  return [...map.entries()].sort((a, b) => b[0].length - a[0].length)
})()

/** Languages in the order their main country appears in the registry, for breaking ties. */
const LANGUAGE_ORDER: readonly Language[] = [...new Set(PROFILES.flatMap(p => p.languages))]

/** Least letters of a street type that is a word and not a short form: `st` is also Saint, in `St. Gallerstrasse`. */
const MIN_WRITTEN_TYPE = 4

/** Those of `languages` that have every small word from token `at` on: French, Spanish and Portuguese for `de`, Spanish alone for `de los`. */
function linkedLanguages(languages: readonly Language[], tokens: TokenizedQuery['tokens'], at: number): readonly Language[] {
  let linked: readonly Language[] = []
  for (let i = at; i < tokens.length; i++) {
    const { shape, partial, text } = tokens[i]!
    const left = shape === 'word' && !partial ? (i === at ? languages : linked).filter(language => linkWordsOf([language]).has(text)) : []
    if (!left.length)
      break
    linked = left
  }
  return linked
}

/**
 * Where the code of an American state ends the address, or its ZIP does after
 * it: `100 Dauphin, Mobile AL` and `Homewood, AL 35209` are no Polish `al.`,
 * which has its name after it (#367).
 */
function stateCodeAt(tokens: TokenizedQuery['tokens']): number {
  const zip = /^\d{5}(?:-\d{4})?$/.test(tokens.at(-1)?.text ?? '')
  const at = tokens.length - (zip ? 2 : 1)
  return at > 1 && (zip || /^\d/.test(tokens[0]!.text)) && profileFor(DEFAULT_COUNTRY)!.regionCodes.has(tokens[at]!.text) ? at : -1
}

/** Unmistakably Filipino/Tagalog address tokens that identify PH even without `countries=PH` (#406). */
const FILIPINO_MARKERS: ReadonlySet<string> = new Set(['brgy', 'bgy', 'barangay', 'purok', 'sitio'])

/**
 * Which language the street words of the query are in, if any: each
 * street-type form counts for the languages that use it, weighted by how
 * specific it is (`rue` is French only; `pl` is shared by many). A word
 * still being typed counts half. A type the tokenizer takes apart (`c.so`,
 * `p.zza`) counts as the one word it is. A word that only ends like a type
 * says nothing against one written out: `avenue bertie albrecht` is not in
 * Finnish, whose roads end in `tie`. The small word after a type tells its
 * languages apart: `avenue des champs elysees` is not English, `avenida da`
 * is Portuguese (#313), and `av. de los` is Spanish (#325). Only those of
 * `among` count, where the postcode rules the others out (#367).
 */
export function queryLanguage(query: TokenizedQuery, among?: ReadonlySet<Language>): Language | undefined {
  let scores: Map<Language, number> | undefined
  const add = (languages: readonly Language[], weight: number): void => {
    if (!scores) scores = new Map<Language, number>()
    const delta = weight / languages.length
    for (let i = 0; i < languages.length; i++) {
      const language = languages[i]!
      scores.set(language, (scores.get(language) ?? 0) + delta)
    }
  }
  const tokens = query.tokens
  const state = stateCodeAt(tokens)
  const written = tokens.filter(token => token.shape === 'word' && !token.partial && token.text.length >= MIN_WRITTEN_TYPE).flatMap(token => FORM_LANGUAGES.get(token.text) ?? [])
  for (let ti = 0; ti < tokens.length; ti++) {
    const token = tokens[ti]!
    if (token.shape !== 'word' || ti === state)
      continue
    const weight = token.partial ? 0.5 : 1
    if (!token.partial && FILIPINO_MARKERS.has(token.text)) {
      add(['tl'], weight * 2)
      continue
    }
    // Philippine `Blk <N> Lot <M>` / `Block <N> Lot <M>` opening or inside an address (#406).
    if (!token.partial && (token.text === 'blk' || token.text === 'block') && tokens.slice(ti + 1, ti + 4).some(other => other.text === 'lot' || other.text === 'lt')) {
      add(['tl'], weight * 2)
      continue
    }
    const next = tokens[ti + 1]
    const joined = next && !next.partial && next.segment === token.segment ? FORM_LANGUAGES.get(`${token.text} ${next.text}`) : undefined
    if (joined) {
      add(joined, weight)
      ti++
      continue
    }
    const opening = ti === 0 && next ? OPENING_LETTER_LANGUAGE.get(token.text) : undefined
    if (opening) {
      add([opening], weight)
      continue
    }
    // English has the type last, so a short form that opens the line is none of it: `gr. bleichen` is no Grove (#333),
    // nor one that opens the town: `9000 St. Gallen`.
    const lead = tokens[ti - 1]
    const opensTown = !!lead && token.segment > 0 && next?.segment === token.segment && (lead.segment !== token.segment || (/^\d+$/.test(lead.text) && tokens[ti - 2]?.segment !== token.segment))
    const opensShort = (ti === 0 || opensTown) && !!next && token.text.length < MIN_WRITTEN_TYPE
    const languages = FORM_LANGUAGES.get(token.text)?.filter(language => !opensShort || language !== 'en')
    // The G of `Newport Ave Ste G` is a suite's: no letter is a street's type where one is written.
    if (token.text.length === 1 && tokens.some(other => other !== token && other.shape === 'word' && other.text.length > 1 && FORM_LANGUAGES.has(other.text)))
      continue
    if (languages?.length) {
      // A letter is a weaker sign than a word: `avenue c` is not Slovenian.
      add(languages, token.text.length === 1 ? weight / 2 : weight)
      const linked = linkedLanguages(languages, tokens, ti + 1)
      if (linked.length)
        add(linked, weight / 2)
      continue
    }
    if (token.partial || token.text.length < MIN_COMPOUND_STEM + 2)
      continue
    for (let ci = 0; ci < COMPOUND_LANGUAGES.length; ci++) {
      const entry = COMPOUND_LANGUAGES[ci]!
      if (token.text.length - entry[0].length >= MIN_COMPOUND_STEM && token.text.endsWith(entry[0])) {
        const languages = written.length ? entry[1].filter(language => written.includes(language)) : entry[1]
        if (languages.length)
          add(languages, weight)
        break
      }
    }
  }
  if (!scores) return undefined
  let best: Language | undefined
  let bestScore = 0
  for (let i = 0; i < LANGUAGE_ORDER.length; i++) {
    const language = LANGUAGE_ORDER[i]!
    if (among && !among.has(language))
      continue
    const score = scores.get(language) ?? 0
    if (score > bestScore) {
      best = language
      bestScore = score
    }
  }
  return best
}

/** Precomputed map from language to its primary or first speaking profile. */
const PROFILE_BY_LANGUAGE: ReadonlyMap<Language, CountryProfile> = (() => {
  const map = new Map<Language, CountryProfile>()
  for (const lang of LANGUAGE_ORDER) {
    const primary = PROFILES.find(p => p.languages[0] === lang) ?? PROFILES.find(p => p.languages.includes(lang))
    if (primary)
      map.set(lang, primary)
  }
  return map
})()

/** The profile that speaks a language as its canonical language, else the first that speaks it. */
function profileForLanguage(language: Language): CountryProfile | undefined {
  return PROFILE_BY_LANGUAGE.get(language)
}

/** Countries whose full postcodes no other country writes. A Dutch `1200 NW` is also a house on an American street. */
const TELLING_POSTCODES = ['GB', 'CA', 'IE'] as const

/**
 * The country of a full British, Canadian or Irish postcode in the query, in
 * one word or two (`nw1 6xe`, `h91 f970`). `b2 2nd` is a flat and a numbered
 * street, and so are `d12 1200` and `d12 park`.
 */
function countryOfPostcode({ tokens }: TokenizedQuery): string | undefined {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    const next = tokens[i + 1]
    for (const code of TELLING_POSTCODES) {
      const { full, parts } = profileFor(code)!.postcode
      if (full.test(token.text))
        return code
      if (next && next.segment === token.segment && !/^\d(?:st|nd|rd|th)$/.test(next.text) && parts?.[0].test(token.text) && parts[1].test(next.text) && full.test(token.text + next.text) && /\d/.test(next.text) && /[a-z]/.test(next.text))
        return code
    }
  }
  return undefined
}

/**
 * Whether a part of the query ends in its house number, as `profile`'s country
 * writes a street: the `11 listopada 42` of `11 listopada 42, chorzow` (#367),
 * where `123 main st apt 5` opens with a number that is no date.
 */
function endsInHouseNumber({ tokens }: TokenizedQuery, profile: CountryProfile): boolean {
  if (profile.numberPosition !== 'last')
    return false
  const last = tokens.findIndex((token, i) => /^\d/.test(token.text) && !!tokens[i + 1] && tokens[i + 1]!.segment !== token.segment)
  const part = tokens.slice(0, last + 1).filter(token => token.segment === tokens[last]?.segment)
  return part.slice(0, -1).some(token => token.shape === 'word' && token.text.length > 1)
    && (!/^\d/.test(part[0]!.text) || isDateNumber(part.map(token => token.text), 0, profile))
}

/** Longest name of a large town, in words: `ville de quebec`, `santiago de compostela`. */
const TOWN_WORDS = 3

/**
 * The one country that fits (it speaks the query's language) and has the large
 * town the query ends with (`rue sherbrooke est montréal`), with a province or
 * a postcode after it or not. Undefined where two such countries have the
 * town: Guadalajara. The name of a region typed after the town tells which of
 * them it is: `oxford street london ontario` (#462).
 */
function countryOfTown({ tokens }: TokenizedQuery, fits: (profile: CountryProfile) => boolean, towns: HypothesisContext['towns']): string | undefined {
  if (!towns)
    return undefined
  const having = (start: number, end: number): string[] => towns.countriesOf(tokens.slice(start, end).map(token => token.text).join(' ')).filter((code) => {
    const profile = profileFor(code)
    return !!profile && fits(profile)
  })
  for (let at = tokens.length - 1; at > 1 && at >= tokens.length - TOWN_WORDS; at--) {
    const region = tokens.slice(at).map(token => token.text).join(' ')
    for (let start = Math.max(1, at - TOWN_WORDS); region.length > 3 && start < at; start++) {
      const countries = having(start, at).filter(code => Object.values(profileFor(code)!.regions).some(name => foldText(name) === region))
      if (countries.length === 1)
        return countries[0]
    }
  }
  for (let end = tokens.length; end > 1; end--) {
    for (let start = Math.max(1, end - TOWN_WORDS); start < end; start++) {
      const countries = having(start, end)
      if (countries.length)
        return countries.length === 1 ? countries[0] : undefined
    }
    const last = tokens[end - 1]!
    if (last.shape === 'word' && last.text.length > 3)
      return undefined
  }
  return undefined
}

/** Italy's provinces that are an American state's letters as well: `20121 Milano, MI`. */
const ITALIAN_PROVINCES: ReadonlySet<string> = new Set(['al', 'ar', 'ca', 'co', 'ct', 'me', 'mi', 'mn', 'mo', 'ms', 'mt', 'or', 'pa', 'ri', 'tn', 'va', 'vt'])

/**
 * Whether a query with a postcode of five digits before its town ends in an
 * American state's letters, alone after a comma: `46580 Warsaw, IN` is in
 * Indiana, whatever other country has a large Warsaw (#422). Not where one of
 * the `countries` with such a postcode has those letters itself, for a region
 * or for its own name: `10115 Berlin, DE`.
 */
function endsInAmericanState({ tokens }: TokenizedQuery, countries: readonly CountryProfile[]): boolean {
  const last = tokens.at(-1)
  const before = tokens.at(-2)
  if (!last || before?.segment === last.segment || before?.shape !== 'word')
    return false
  const code = last.text.toUpperCase()
  return countries.some(profile => profile.code === 'US' && Object.hasOwn(profile.regions, code))
    && !ITALIAN_PROVINCES.has(last.text)
    && !countries.some(profile => profile.code === code || (profile.code !== 'US' && Object.hasOwn(profile.regions, code)))
}

/**
 * Whether a French compass word follows the first word: `sherbrooke ouest
 * montréal` (#250). Other languages have `est`, `nord` and `sud` too, so it
 * says nothing about the language without a large town that speaks French.
 */
function hasFrenchCompass({ tokens }: TokenizedQuery): boolean {
  return tokens.some((token, i) => i > 0 && !token.partial && token.shape === 'word' && Object.hasOwn(FRENCH_DIRECTIONALS, token.text))
}

/**
 * Candidate profiles, best first, at most two. Order of authority:
 * explicit `countries`, a flat or a postcode only one country writes so, the country
 * containing the proximity point,
 * `CF-IPCountry`, then the language implied by a street-type word, in the
 * country of the large town typed (#296) or else the one that speaks it first.
 * A language that the chosen country does not speak adds its own profile as
 * a second candidate, and so does a town in another country that speaks it.
 * A French compass word is enough of a sign when such a town is typed as well,
 * and so is a street type with a typo in it: `ulic polna warszawa` (#320), or
 * a word its language shortens: `gr. bleichen hamburg` (#333), or a house
 * number after the street: `11 listopada 42, chorzow` (#367). An article that
 * opens the query is a weaker one, and adds that country only as the second:
 * `las ramblas barcelona` (#463). A word that only ends like a type says less
 * than such a town: `deansgate manchester` is English first, then Norwegian (#465).
 * One written out says more, and the town's country comes second:
 * `el camino real san diego` (#466).
 */
export function selectProfiles(query: TokenizedQuery, context: HypothesisContext = {}): ProfileChoice[] {
  return selectProfilesWith(query, context)
}

function selectProfilesWith(query: TokenizedQuery, context: HypothesisContext, precomputedLanguage?: Language | null): ProfileChoice[] {
  const explicit: CountryProfile[] = []
  if (context.countries) {
    for (let i = 0; i < context.countries.length; i++) {
      const p = profileFor(context.countries[i]!)
      if (p)
        explicit.push(p)
    }
  }

  if (explicit.length) {
    if (explicit.length > 1) {
      const written = writtenPostcode(query)
      const script = languageOfScript(query)
      const language = script
        ?? (written && queryLanguage(query, new Set(written.countries.flatMap(profile => profile.languages))))
        ?? (precomputedLanguage !== undefined ? precomputedLanguage ?? undefined : queryLanguage(query))
        ?? languageOfLetters(query)
      if (language) {
        const rank = (p: CountryProfile): number => (p.languages[0] === language ? 0 : p.languages.includes(language) ? 1 : 2)
        explicit.sort((a, b) => rank(a) - rank(b))
      }
    }
    const count = Math.min(explicit.length, MAX_HYPOTHESES)
    const out: ProfileChoice[] = []
    for (let i = 0; i < count; i++)
      out.push({ profile: explicit[i]!, source: 'countries' })
    return out
  }

  const written = writtenPostcode(query)
  const script = languageOfScript(query)
  const language = script
    ?? (written && queryLanguage(query, new Set(written.countries.flatMap(profile => profile.languages))))
    ?? (precomputedLanguage !== undefined ? precomputedLanguage ?? undefined : queryLanguage(query))
    ?? languageOfLetters(query)

  const choices: ProfileChoice[] = []
  // A flat only one country writes so says where the address is, wherever the person sits.
  const unitProfile = profileFor(countryOfUnit(query) ?? '')
  if (unitProfile)
    return [{ profile: unitProfile, source: 'unit' }]
  const postcodeProfile = profileFor(countryOfPostcode(query) ?? '')
  if (postcodeProfile)
    return [{ profile: postcodeProfile, source: 'postcode' }]
  if (written && !written.sure && endsInAmericanState(query, written.countries))
    return [{ profile: profileFor('US')!, source: 'postcode' }]
  if (written) {
    const speaking = written.countries.filter(profile => !!language && profile.languages.includes(language))
      .sort((a, b) => Number(b.languages[0] === language) - Number(a.languages[0] === language))
    // Greek and Cyrillic letters leave the countries that write them, and three digits with an Icelandic word Iceland.
    const lettered = !!speaking.length && (!!script || written.telling)
    const countries = lettered ? speaking : written.countries
    const sure = written.sure || lettered
    // Swedish and Greek streets mostly have a type, which tells the language; Czech and Slovak ones often have none.
    const among = speaking.length ? speaking : [...countries].sort((a, b) => Number(b.registryNumbers) - Number(a.registryNumbers))
    // The town and the digits together: `Rambla de Badal 43, 08014 Barcelona`.
    const town = profileFor(countryOfTown(query, profile => (sure ? among : countries).includes(profile), context.towns) ?? '')
    if (sure)
      return [{ profile: town ?? among[0]!, source: 'postcode', countries: countries.map(profile => profile.code) }]
    if (town)
      return [{ profile: town, source: 'town' }]
  }
  const near = context.proximity ? countryAt(context.proximity) : null
  const nearProfile = near ? profileFor(near) : undefined
  const ipProfile = context.ipCountry ? profileFor(context.ipCountry) : undefined
  if (nearProfile)
    choices.push({ profile: nearProfile, source: 'proximity' })
  else if (ipProfile)
    choices.push({ profile: ipProfile, source: 'ip' })

  const spoken = language ? profileForLanguage(language) : undefined
  if (spoken && language) {
    const town = profileFor(countryOfTown(query, profile => profile.languages.includes(language), context.towns) ?? '')
    if (town && town !== choices[0]?.profile)
      choices.push({ profile: town, source: 'town' })
    else if (!choices[0]?.profile.languages.includes(language)) {
      const glued = !script && !languageOfLetters(query) && !query.tokens.some(token => FORM_LANGUAGES.get(token.text)?.includes(language))
      const elsewhere = script ? undefined : profileFor(countryOfTown(query, profile => !profile.languages.includes(language), context.towns) ?? '')
      const other: ProfileChoice[] = elsewhere && elsewhere !== choices[0]?.profile ? [{ profile: elsewhere, source: 'town' }] : []
      choices.push(...(glued ? other : []), { profile: spoken, source: 'language' }, ...(glued ? [] : other))
    }
  }
  else {
    const compass = hasFrenchCompass(query)
    const words = query.tokens.map(token => token.text)
    const town = profileFor(countryOfTown(query, profile => compass ? profile.languages.includes('fr') : profile.code !== DEFAULT_COUNTRY && (hasShortenedWord(words, profile) || endsInHouseNumber(query, profile) || !!correctStreetType(classify(query, profile), query, profile)), context.towns) ?? '')
    if (town && town !== choices[0]?.profile)
      choices.push({ profile: town, source: 'town' })
    const articled = town ? undefined : profileFor(countryOfTown(query, profile => profile.code !== DEFAULT_COUNTRY && profile.optionalWords.articles.has(words[0]!), context.towns) ?? '')
    if (articled && articled !== choices[0]?.profile)
      choices.push(...(choices.length ? [] : [{ profile: profileFor(DEFAULT_COUNTRY)!, source: 'default' as const }]), { profile: articled, source: 'town' })
  }

  if (!choices.length)
    choices.push({ profile: profileFor(DEFAULT_COUNTRY)!, source: 'default' })
  return choices.slice(0, MAX_HYPOTHESES)
}

interface Reading {
  houseNumber?: { token: number, value: HouseNumber }
  postcode?: number
  /** The leading house number could also be the postcode: a second reading. */
  alternative?: 'postcode-not-number'
}

const top = (token: ClassifiedToken): string => token.candidates[0]!.class
/** Whether a token is a street type, or a name with one glued to it (`erlenmattstrasse`). */
function endsInType(token: ClassifiedToken, profile: CountryProfile): boolean {
  const best = token.candidates[0]!
  const glued = best.class === 'word' && best.value?.includes(' ') ? best.value.split(' ').at(-1)! : undefined
  return best.class === 'streetType' || (glued !== undefined && profile.streetTypes.has(glued))
}
const numberOf = (token: ClassifiedToken): HouseNumber | undefined => token.candidates.find(c => c.class === 'number' && c.houseNumber)?.houseNumber
function isFullPostcode(token: ClassifiedToken, profile: CountryProfile): boolean {
  const candidate = token.candidates.find(c => c.class === 'postcode')
  return !!candidate?.value && profile.postcode.full.test(candidate.value)
}

/** Decide which token is the house number and which is the postcode under one profile. */
function read(classified: ClassifiedQuery, profile: CountryProfile): Reading {
  const tokens = classified.tokens
  const reading: Reading = {}
  // The 3 of `ul. 3 Maja` is the street's, never a house's (#279). A comma ends a name.
  const dated = (i: number): boolean => isDateNumber(tokens.map(t => t.segment === tokens[i]!.segment ? t.text : ''), i, profile)
  const firstIndex = tokens.findIndex(t => top(t) !== 'unit' && t.candidates[0]!.role !== 'marker')
  const first = tokens[firstIndex]

  // A leading number: the house number in number-first countries, the postcode in
  // number-last ones and where a five-digit leading code cannot be a house number.
  // `5th ave` starts with the street's own number, not a house's (#239). An ordinal
  // does so before its street type is typed out: a last word may be another's beginning.
  const next = tokens[firstIndex + 1]
  const numberedStreet = !!first && (isOrdinal(first.text, profile) || (top(first) === 'word' && !!next && next.segment === first.segment && top(next) === 'streetType'))
  if (first && numberOf(first) && first.shape !== 'word' && !numberedStreet && !dated(firstIndex)) {
    const postcode = isFullPostcode(first, profile) && first.shape === 'number'
    if (profile.numberPosition === 'first') {
      if (postcode && first.text.length >= 5 && profile.code !== 'US') {
        reading.postcode = firstIndex
      }
      // `10118 350 5th ave`: of two numbers before a street, the second is the house's.
      else if (postcode && next && next.segment === first.segment && top(next) === 'number' && ['word', 'streetType'].includes(tokens[firstIndex + 2] ? top(tokens[firstIndex + 2]!) : '') && tokens.length > firstIndex + 3) {
        reading.postcode = firstIndex
      }
      else {
        reading.houseNumber = { token: firstIndex, value: numberOf(first)! }
        if (postcode)
          reading.alternative = 'postcode-not-number'
      }
    }
    else if (postcode) {
      reading.postcode = firstIndex
    }
  }

  // A postcode with letters opens the query as well: `sw1a 2aa 10 downing street`.
  if (first && !reading.houseNumber && top(first) === 'postcode' && isFullPostcode(first, profile))
    reading.postcode = firstIndex

  // A house number after the street words: the last one in the street's segment.
  if (!reading.houseNumber) {
    const streetSegment = tokens.find(t => top(t) === 'word' || top(t) === 'streetType')?.segment
    // The flat of `Námestie SNP 477/18 1`, and the garage of `Wagramer Straße 94 DZ Garage 3`: the house is the
    // number straight after a name that ends in its type (#363).
    const isAfterHouse = (house: number | undefined, i: number): boolean => house !== undefined
      && ((i === house + 1 && tokens[house]!.shape === 'compound' && tokens[house]!.text.includes('/'))
        || (profile.numberPosition === 'last' && profile.compoundSuffixes.length > 0 && house > firstIndex + 1 && endsInType(tokens[house - 1]!, profile)))
    // The first part of Portugal's postcodes, which people write alone: `Rua Dom Afonso Henriques 57 4540, Arouca` (#411).
    const isAreaCode = (house: number | undefined, i: number): boolean => house !== undefined && i === house + 1
      && profile.numberPosition === 'last' && /^\d{4}$/.test(tokens[i]!.text) && !!profile.postcode.parts?.[0].test(tokens[i]!.text)
    const numberIn = (segment: number | undefined, from: number): number | undefined => {
      const own = streetsOwnNumber(tokens, from, profile)
      let found: number | undefined
      let seenWord = false
      tokens.forEach((token, i) => {
        if (token.segment !== segment || i === reading.postcode || i === own || dated(i))
          return
        if (top(token) === 'word' || top(token) === 'streetType')
          seenWord = true
        else if (seenWord && top(token) === 'number' && numberOf(token) && !isAfterHouse(found, i) && !isAreaCode(found, i))
          found = i
      })
      return found
    }
    let chosen = numberIn(streetSegment, reading.postcode === firstIndex ? firstIndex + 1 : firstIndex)
    // `Viale Santuario, 10, 26012 Castelleone`: the number opens the part after the street's (#335).
    if (chosen === undefined) {
      const typed = tokens.findLast(t => top(t) === 'streetType' && !t.partial)?.segment
      const opens = [streetSegment, typed].flatMap((segment) => {
        const at = segment === undefined ? -1 : tokens.findIndex(t => t.segment === segment + 1)
        if (at < 0)
          return []
        const marked = tokens[at]!.candidates[0]!.role === 'marker' && tokens[at + 1]?.segment === tokens[at]!.segment
        return [marked ? at + 1 : at]
      })
      chosen = opens.find((i) => {
        const token = tokens[i]!
        const after = tokens[i + 1]
        // `Hotel Sol, 5th Avenue` and `Centro, 5 de Mayo 10` open with a street's own number.
        return i !== reading.postcode && top(token) === 'number' && !!numberOf(token) && token.shape !== 'word' && !dated(i)
          && !(profile.numberPosition === 'last' && after?.segment === token.segment && top(after) === 'streetType')
      })
    }
    // `Hotel Sacher, Philharmonikerstraße 4, 1010 Wien`: in the part that names the street, whatever comes before (#341).
    if (chosen === undefined && !tokens.some(t => t.segment === streetSegment && endsInType(t, profile))) {
      const street = tokens.findIndex((t, i) => i !== reading.postcode && t.segment > (streetSegment ?? Infinity) && endsInType(t, profile))
      const from = street < 0 ? -1 : tokens.findIndex(t => t.segment === tokens[street]!.segment)
      if (from >= 0)
        chosen = numberIn(tokens[from]!.segment, from) ?? (profile.numberPosition === 'first' && top(tokens[from]!) === 'number' && numberOf(tokens[from]!) && tokens[from]!.shape !== 'word' ? from : undefined)
    }
    // `Avenida Colón, Calle 21 200`: the numbered street beside the named one, and the number after both (#298).
    const second = chosen === undefined && profile.numberedStreets ? tokens.findIndex(t => streetSegment !== undefined && t.segment === streetSegment + 1) : -1
    if (second > 0 && top(tokens[second]!) === 'streetType')
      chosen = numberIn(tokens[second]!.segment, second)
    // Or the first word, but for the postcode: `1012 LG 1`, `1012 LG, 1 Damrak`.
    const leadIndex = reading.postcode === firstIndex ? firstIndex + 1 : firstIndex
    const lead = tokens[leadIndex]
    if (chosen === undefined && lead && top(lead) === 'number' && numberOf(lead) && !dated(leadIndex))
      chosen = leadIndex
    if (chosen !== undefined)
      reading.houseNumber = { token: chosen, value: numberOf(tokens[chosen]!)! }
  }

  if (reading.postcode === undefined) {
    const index = tokens.findIndex((t, i) => i !== reading.houseNumber?.token && top(t) === 'postcode' && isFullPostcode(t, profile))
    if (index >= 0) {
      reading.postcode = index
      reading.alternative = undefined
    }
  }
  return reading
}

/**
 * How many hits to look through when a street opens with a type that other
 * names end in. "plein den haag" is a square called just Plein, but every
 * Stationsplein and Pleinweg there has the word too. The engine scores them
 * alike and takes the most important first, so Plein is around the fiftieth
 * (#267). The ranking then puts the name as typed on top.
 */
const ENDING_TYPE_DEPTH = 100

/** Whether a canonical word is a street type glued to the end of names (`pl` for `plein` in Stationsplein). */
function isEndingType(word: string, profile: CountryProfile): boolean {
  return profile.compoundSuffixes.some(suffix => profile.streetTypes.get(suffix) === word)
}

function hypothesisFrom(
  classified: ClassifiedQuery,
  profile: CountryProfile,
  reading: Reading,
  choice: ProfileChoice,
  reason: Hypothesis['reason'],
  context: HypothesisContext,
): Hypothesis {
  const words: string[] = []
  /** Positions in `words` the search does not ask for. */
  const optional = new Set<number>()
  /** For each of `words`, the token it is of. */
  const tokenOf: number[] = []
  let lastInText: ClassifiedToken | undefined
  let unit: Hypothesis['unit']
  const unitWords: string[] = []
  let regionCode: string | undefined
  let postcode: string | undefined
  let postcodeWord: string | undefined

  const tokens = classified.tokens
  for (let i = 0; i < tokens.length; i++) {
    while (tokenOf.length < words.length)
      tokenOf.push(i - 1)
    if (i === reading.houseNumber?.token)
      continue
    const token = tokens[i]!
    const best = token.candidates[0]!
    if (best.class === 'unit') {
      unitWords.push(token.raw)
      if (best.role === 'designator')
        // `piso 3 puerta 2` is one flat, not flat 2.
        unit = unit?.value && best.value ? { ...unit, value: `${unit.value} ${best.value}` } : { designator: token.text, value: best.value ?? '' }
      else if (unit && !unit.value)
        unit.value = token.text
      continue
    }
    if (best.class === 'number' && best.role === 'marker')
      continue
    // Four letters of a word still being typed are the short form; fewer may begin another word (`jal`, Jalapa).
    const regionName = i > 0 && (!token.partial || token.text.length >= 4 || OPENS_NO_WORD.test(token.text)) ? profile.regionShortForms.get(token.text) : undefined
    if (i !== reading.postcode && regionName) {
      if (best.class === 'regionCode')
        regionCode = best.value
      words.push(regionName)
    }
    else if (i === reading.postcode) {
      postcode = token.candidates.find(c => c.class === 'postcode')!.value!
      // Alone it is what is looked for, so it stays whole.
      const { coarse, area } = profile.postcode
      // Streets have the ZIP of a ZIP+4 (#345).
      const ofStreets = profile.streetPostcodeArea && coarse ? coarse : area
      postcodeWord = ofStreets && tokens.length > 1 ? ofStreets(postcode) : postcode
      words.push(postcodeWord)
    }
    // `9028 evergreen wy everett wa`: a state follows, so this one is the street's type.
    else if (best.class === 'regionCode' && i > 0 && profile.nameEndings.has(token.text) && tokens.slice(i + 1).some(({ candidates }) => candidates.some(c => c.class === 'regionCode'))) {
      words.push(profile.nameEndings.get(token.text)!)
    }
    else if (best.class === 'regionCode') {
      regionCode = best.value
      words.push(token.text)
    }
    else if (!words.length && !token.partial && profile.openingTypes.has(token.text)) {
      words.push(profile.openingTypes.get(token.text)!)
    }
    else if ((best.class === 'word' || best.class === 'streetType') && !token.partial) {
      const word = best.value ?? token.text
      const { between, articles, openingType } = profile.optionalWords
      if (articles.has(word) || (words.length ? between.has(word) : best.class === 'streetType' && word === openingType))
        optional.add(words.length)
      words.push(word)
    }
    else {
      words.push(token.text)
    }
    lastInText = token
  }

  // `la cor` is all there is to go by while the word is being typed.
  if (lastInText?.partial && words.length - optional.size === 1)
    optional.clear()
  const asked = words.filter((_, i) => !optional.has(i))
  const search: StreetHypothesis = {
    // Never down to nothing: `ul ` alone is still a search.
    text: (asked.length ? asked : words).join(' '),
    prefix: !!lastInText?.partial,
    // People mistype the words after the street (`pari`, `arrodissement`): a
    // trailing word that matches nothing must not empty the suggestions (#59).
    dropTokens: true,
  }
  if (context.countries?.length) {
    const countries: string[] = []
    for (let i = 0; i < context.countries.length; i++) {
      const code = context.countries[i]!.toUpperCase()
      if (profileFor(code))
        countries.push(code)
    }
    if (countries.length)
      search.countries = countries
  }
  // As sure as the country's name: `221b baker street nw1 6xe` is in no other (#286).
  else if (choice.source === 'postcode') {
    search.countries = [...(choice.countries ?? [profile.code])]
  }
  if (context.proximity)
    search.proximity = context.proximity
  if (context.limit)
    search.limit = asked.length > 1 && isEndingType(asked[0]!, profile) ? Math.max(context.limit, ENDING_TYPE_DEPTH) : context.limit

  const hypothesis: Hypothesis = { country: profile.code, source: choice.source, search, words: words.join(' '), reason, classified }
  if (reading.houseNumber)
    hypothesis.houseNumber = reading.houseNumber.value
  if (postcode) {
    hypothesis.postcode = postcode
    hypothesis.postcodeWord = postcodeWord
  }
  if (unit) {
    hypothesis.unit = unit
    if (unit.value)
      hypothesis.unitText = unitWords.join(' ')
  }
  if (regionCode)
    hypothesis.regionCode = regionCode
  if (profile.neighbourhoods) {
    const at = (i: number): number => tokenOf[i] ?? tokens.length - 1
    const kept = words.flatMap((word, i) => optional.has(i) ? [] : [{ word, i: at(i) }])
    const kindOf = (word: string, i: number): WordBehindNumber['kind'] => i === reading.postcode ? 'postcode' : profile.regionShortForms.get(tokens[i]!.text) === word ? 'region' : 'word'
    let street: string[] = []
    let behind: WordBehindNumber[] = []
    const extra: ReturnType<typeof withoutNeighbourhood> = []
    const pushWithout = (s: string[], b: WordBehindNumber[]): void => {
      for (const item of withoutNeighbourhood(s, b)) {
        if (!extra.some(existing => existing.text === item.text))
          extra.push(item)
      }
    }
    if (reading.houseNumber && profile.numberPosition === 'last') {
      street = kept.filter(({ i }) => i < reading.houseNumber!.token).map(({ word }) => word)
      behind = kept.filter(({ i }) => i > reading.houseNumber!.token).map(({ word, i }) => ({ word, segment: tokens[i]!.segment, kind: kindOf(word, i) }))
      pushWithout(street, behind)
    }
    else if (profile.code === 'PH') {
      // Philippine addresses place the barangay, subdivision, village, or intersecting cross-street
      // between the primary street and the city (`88 Kalye Mabini, Brgy. Poblacion, Makati`,
      // `6766 Ayala Ave, Salcedo Village, Makati`, `Rizal Ave cor. Recto Ave, Manila`),
      // while business-derived streets carry only the primary street and city (#406).
      const brgy = kept.findIndex(({ word }, idx) => idx > 0 && word === 'brgy')
      const cor = kept.findIndex(({ word }, idx) => idx > 0 && word === 'cor')
      if (brgy > 0) {
        pushWithout(
          kept.slice(0, brgy).map(({ word }) => word),
          kept.slice(brgy).map(({ word, i }) => ({ word, segment: tokens[i]!.segment, kind: kindOf(word, i) })),
        )
      }
      else if (kept.length > 2 && kept[0]!.word !== 'brgy') {
        const streetSegment = reading.houseNumber ? tokens[reading.houseNumber.token]!.segment : tokens[kept[0]!.i]!.segment
        const split = kept.findIndex(({ i }) => tokens[i]!.segment > streetSegment)
        if (split > 0) {
          const after = kept.slice(split).map(({ word, i }) => ({ word, segment: tokens[i]!.segment, kind: kindOf(word, i) }))
          // Only when at least two segments follow the street (`<street>, <subdivision/village>, <city>`).
          if (after.length >= 2 && after.some(w => w.segment !== after[0]!.segment))
            pushWithout(kept.slice(0, split).map(({ word }) => word), after)
        }
      }
      if (cor > 0 && kept[0]!.word !== 'brgy') {
        const corStreet = kept.slice(0, cor).map(({ word }) => word)
        const corBehind = kept.slice(cor).map(({ word, i }) => ({ word, segment: tokens[i]!.segment, kind: kindOf(word, i) }))
        pushWithout(corStreet, corBehind)
        // When both a cross-street and an intermediate barangay/district precede the city
        // (`EDSA cor Julia Vargas Ave, Ortigas Center, Mandaluyong`), also try `<primary street> <city>`.
        const lastSegment = corBehind.at(-1)?.segment
        if (lastSegment !== undefined && lastSegment > corBehind[0]!.segment) {
          const tail = corBehind.filter(w => w.segment === lastSegment)
          if (tail.length && tail.length < corBehind.length) {
            const place = tail.flatMap(({ word }) => word.split(' '))
            const text = [...corStreet, ...place].join(' ')
            if (!extra.some(existing => existing.text === text))
              extra.push({ text, left: corBehind.length - tail.length, street: corStreet, place })
            const noPostcode = tail.filter(({ kind }) => kind !== 'postcode')
            if (noPostcode.length && noPostcode.length < tail.length) {
              const barePlace = noPostcode.flatMap(({ word }) => word.split(' '))
              const bareText = [...corStreet, ...barePlace].join(' ')
              if (!extra.some(existing => existing.text === bareText))
                extra.push({ text: bareText, left: corBehind.length - noPostcode.length, street: corStreet, place: barePlace })
            }
          }
        }
      }
    }
    if (extra.length)
      hypothesis.withoutNeighbourhood = extra
  }
  return hypothesis
}

/** Shortest street type a typo is corrected to: below this, one edit turns too many words into another. */
const MIN_CORRECTED_TYPE = 5

/**
 * The query with its mistyped street type corrected (`woodfield cloe` to
 * `woodfield close`), or undefined. The index stores street types shortened
 * (`cl`), and a four-letter word is allowed no typo, so the engine cannot
 * bridge this one. Only when no street type was recognised, for a finished
 * word one edit away from a single type that starts with the same letter.
 */
export function correctStreetType(classified: ClassifiedQuery, query: TokenizedQuery, profile: CountryProfile): TokenizedQuery | undefined {
  if (classified.tokens.some(t => t.candidates.some(c => c.class === 'streetType')))
    return undefined
  let index = -1
  let written = ''
  for (const token of classified.tokens) {
    const word = token.text
    if (token.partial || token.shape !== 'word' || token.span[0] !== token.span[1] || top(token) !== 'word' || word.length < MIN_CORRECTED_TYPE - 1)
      continue
    let form: string | undefined
    let ambiguous = false
    for (const [candidate, canonical] of profile.streetTypes) {
      if (candidate.length < MIN_CORRECTED_TYPE || candidate[0] !== word[0] || editDistance(word, candidate, 1) !== 1)
        continue
      if (form !== undefined && profile.streetTypes.get(form) !== canonical)
        ambiguous = true
      form ??= candidate
    }
    if (form === undefined || ambiguous)
      continue
    // Two words that could each be the type: no telling which one is.
    if (index >= 0)
      return undefined
    index = token.span[0]
    written = form
  }
  if (index < 0)
    return undefined
  return { ...query, tokens: query.tokens.map(t => t.index === index ? { ...t, text: written } : t) }
}

/**
 * The query with the block that opens it as one word (`K1, 5 Mannheim` and
 * `k 1 5 mannheim`: the street `k 1`, number 5), under a profile that has such
 * streets (`CountryProfile.blockStreets`). Any other query is returned as it is.
 */
export function joinBlock(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  const [first, second] = query.tokens
  if (!profile.blockStreets || !first)
    return query
  const joined = /^([a-z])(\d{1,2})$/.exec(first.text)
  const apart = !joined && !!second && second.segment === first.segment && /^[a-z]$/.test(first.text) && /^\d{1,2}$/.test(second.text)
  if (!joined && !apart)
    return query
  const last = joined ? first : second!
  const rest = query.tokens.slice(last.index + 1)
  const block = { ...first, text: joined ? `${joined[1]} ${joined[2]}` : `${first.text} ${last.text}`, raw: joined ? first.raw : `${first.raw} ${last.raw}`, shape: 'word' as const, partial: last.partial }
  // `K1, 5`: the comma belongs to the way it is written, the number to the street.
  if (rest[0]?.shape === 'number' || rest[0]?.shape === 'alnum')
    rest[0] = { ...rest[0], segment: first.segment }
  return { ...query, tokens: [block, ...rest].map((token, index) => ({ ...token, index })) }
}

/**
 * The query with the words in one that only a mark between two vowels parts
 * (`Kapiʻolani`, `Ali'i`), under a profile whose registers leave it out
 * (`CountryProfile.joinsVowelMarks`, #485). Any other is returned as it is.
 */
export function joinVowelMarks(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  if (!profile.joinsVowelMarks || !query.tokens.some(token => token.afterMark))
    return query
  const tokens: TokenizedQuery['tokens'] = []
  for (const token of query.tokens) {
    const before = tokens.at(-1)
    if (before && token.afterMark)
      tokens[tokens.length - 1] = { ...before, text: before.text + token.text, raw: before.raw + token.raw, partial: token.partial }
    else
      tokens.push({ ...token, index: tokens.length })
  }
  return { ...query, tokens }
}

/** States with a town of their name that more people mean: New York, Washington and Québec. `Kansas City` does not end in its state. */
const REGIONS_TOWNS_TOO: ReadonlySet<string> = new Set(['ny', 'wa', 'qc'])

/**
 * The query with the region that closes it as one word, where it was typed as
 * several (`CountryProfile.regionPhrases`): `tamaulipas 150 distrito federal`
 * ends in `df`. Only the postcode or the country may follow. A street has to
 * come before it, as `calle distrito federal` and `ejido distrito federal`
 * are a street and a village. So does an American state: Columbus, Ohio, finds
 * its places by that name, and only its streets by `oh` (#442).
 */
export function joinRegion(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  const { tokens } = query
  for (const { words, form } of profile.regionPhrases) {
    const at = tokens.findLastIndex((_, i) => words.every((word, k) => tokens[i + k]?.text === word))
    if (at < 1)
      continue
    const before = tokens.slice(0, at)
    const after = tokens.slice(at + words.length)
    if (!after.every(token => token.text === foldText(profile.name) || (profile.postcode.full.test(token.text) && token.shape === 'number')))
      // `california` in `main street california maryland` is the town.
      continue
    const named = before.filter(token => token.shape === 'word' && !profile.streetTypes.has(token.text)).length
    if (profile.streetsByRegionCode && (REGIONS_TOWNS_TOO.has(form) || !(before.some((token, i) => i > 0 && (token.shape !== 'word' || profile.streetTypes.has(token.text))) || (before[0]!.shape !== 'word' && named > 1))))
      return query
    const separate = tokens[at]!.segment !== tokens[at - 1]!.segment || before.some((token, i) => i > 0 && token.shape !== 'word')
    if (!named || (named < 2 && !separate && !profile.streetsByRegionCode))
      return query
    const last = tokens[at + words.length - 1]!
    const region = { ...tokens[at]!, text: form, raw: tokens.slice(at, at + words.length).map(token => token.raw).join(' '), partial: last.partial }
    return { ...query, tokens: [...before, region, ...after].map((token, index) => ({ ...token, index })) }
  }
  return query
}

/** Fewest letters of a state's name that say which one it is: `calif`, `mass`. */
const MIN_REGION = 4

/**
 * A query's text with the American or Canadian state it ends in by its code,
 * for one that `joinRegion` left as it was: `main st buffalo new york`, whose
 * state is a town as well, `broadway portland oregon`, and `elm st boston
 * mass`. Undefined where no state, or more than one, has that name (#442).
 */
export function withRegionCode(text: string, country: string): string | undefined {
  const profile = profileFor(country)
  if (!profile?.streetsByRegionCode)
    return undefined
  const words = text.split(' ')
  // The index has the points of the compass by their letter: `w virginia`.
  const ends = profile.regionPhrases.map(({ words: name, form }) => ({ form, name: name.map(word => profile.words.get(word) ?? word) }))
    .filter(({ name }) => words.length > name.length + 1 && name.every((word, i) => {
      const typed = words[words.length - name.length + i]!
      return typed === word || (i === name.length - 1 && typed.length >= MIN_REGION && word.startsWith(typed))
    }))
  const longest = ends.filter(({ name }) => name.length === ends[0]!.name.length)
  return longest.length === 1 ? [...words.slice(0, -longest[0]!.name.length), longest[0]!.form].join(' ') : undefined
}

/** Two consonants that open no word, so that a short form is complete as soon as it is typed: `df`, `qro`, `gto`. */
const OPENS_NO_WORD = /^(?:df|dg|gt|hg|qr)/

/** Shortest word whose last `s` is read as a possessive: `kings`, not `gas`. */
const MIN_POSSESSIVE = 5

/** The search text with its town as the register names it (`CountryProfile.townNames`), or undefined. Never the word that opens it: that is the street's. */
function withRegisterTown(text: string, profile: CountryProfile): string | undefined {
  // By the words typed, the last first and the longest name from each: a country has thousands of names to look through.
  for (let at = text.lastIndexOf(' '); at > 0; at = text.lastIndexOf(' ', at - 1)) {
    for (let end = text.length; end > at; end = text.lastIndexOf(' ', end - 1)) {
      const town = profile.townNames.get(text.slice(at + 1, end))
      if (town && !` ${text} `.includes(` ${town} `))
        return `${text.slice(0, at)} ${town}${text.slice(end)}`
    }
  }
  return undefined
}

/**
 * The search text with one name in its other spelling, or undefined: a town
 * by its everyday name (`den haag` for `s gravenhage`), a managed synonym
 * (`mlk` for `martin luther king`, `app/Search/Synonyms.ts`), the number of a
 * date or a ruler (`xx settembre`, `streetNumerals.ts`), or, in English,
 * a possessive with and without its apostrophe. `King's Road` is indexed as
 * `king s rd` and `Kings Road` as `kings rd`, and people write either for both.
 * A respelled street has to match without typos, or `charles st boston`
 * finds Charles Street South by `charle s`.
 */
export function otherSpelling(text: string, profile: CountryProfile): { text: string, typos?: false } | undefined {
  const town = withRegisterTown(text, profile)
  if (town)
    return { text: town }
  const name = otherNumeral(text, profile) ?? withOtherName(text, profile)
  return name ? { text: name, typos: false } : undefined
}

function withOtherName(text: string, profile: CountryProfile): string | undefined {
  const words = text.split(' ')
  const whole = ` ${text} `
  for (const forms of synonymsFor(profile.languages)) {
    for (const form of forms) {
      const at = whole.indexOf(` ${form} `)
      // A form that is also a street type (`dr`) is the title only where it opens the name.
      if (at < 0 || (profile.streetTypes.has(form) && (at > 0 || words.length < 3)))
        continue
      const other = forms.find(f => f !== form && canonicalText(f, profile) !== canonicalText(form, profile))
      if (other)
        return whole.replace(` ${form} `, ` ${canonicalText(other, profile)} `).trim()
    }
  }
  if (!profile.languages.includes('en'))
    return undefined
  const s = words.indexOf('s', 1)
  if (s > 0 && words[s - 1]!.length > 1)
    return [...words.slice(0, s - 1), `${words[s - 1]}s`, ...words.slice(s + 1)].join(' ')
  const type = words.findIndex((word, i) => i > 0 && profile.expansions.has(word))
  const name = words[type - 1]
  if (name && name.length >= MIN_POSSESSIVE && /[^s]s$/.test(name))
    return [...words.slice(0, type - 1), name.slice(0, -1), 's', ...words.slice(type)].join(' ')
  return undefined
}

/** Whether words can be a street, with its type or its town: two, and not only small ones. `berlin` and `rue de` are not. */
function namesStreet(text: string, profile: CountryProfile): boolean {
  const words = text.split(' ')
  const { between, articles } = profile.optionalWords
  return words.length > 1 && words.some(word => word.length > 2 && /[a-z]/.test(word) && !profile.streetTypes.has(word) && !profile.expansions.has(word) && !between.has(word) && !articles.has(word))
}

/**
 * The text of a reading without the postcode that stands inside it, where
 * what is left names a street and its town (#345): registers lack a postcode
 * or have a neighbouring one, and the engine would drop the town after it.
 */
export function withoutPostcode({ country, postcodeWord }: Hypothesis, text: string): string | undefined {
  const words = text.split(' ')
  const at = postcodeWord ? words.lastIndexOf(postcodeWord) : -1
  const profile = profileFor(country)
  if (at < 1 || !profile)
    return undefined
  const rest = words.toSpliced(at, 1).join(' ')
  return namesStreet(rest, profile) ? rest : undefined
}

function sameHypothesis(a: Hypothesis, b: Hypothesis): boolean {
  if (a.search.text !== b.search.text || a.postcode !== b.postcode)
    return false
  const ah = a.houseNumber
  const bh = b.houseNumber
  if (ah === bh)
    return true
  return !!ah && !!bh && ah.number === bh.number && ah.suffix === bh.suffix
}

/**
 * One or two hypotheses for a query. The second exists only when the first
 * is ambiguous: a leading number that could be the postcode, a second
 * profile that reads the query differently, or a street type with a typo in
 * it. Never more than two.
 *
 * A country named at the end (#264) is a filter like `countries`. Without a
 * comma before it, the query as typed is the second reading.
 */
export function buildHypotheses(input: TokenizedQuery | string, context: HypothesisContext = {}): Hypothesis[] {
  const query = typeof input === 'string' ? tokenize(input) : input
  if (!query.tokens.length)
    return []
  const named = countryNamed(query, context.countries)
  if (!named)
    return readings(query, context)
  const inCountry = readings(named.rest, { ...context, countries: [named.country] })
  // Its town by a name of another language (`via cavour 10 florence italy`) says as much as a comma, and needs its own reading (#431).
  const profile = profileFor(named.country)
  return named.sure || (profile && withRegisterTown(inCountry[0]!.search.text, profile)) ? inCountry : [inCountry[0]!, { ...readings(query, context)[0]!, reason: 'other-profile', countryAsWord: true }]
}

/** Precomputed non-US speaking country lists per language (#320). */
const SPEAKING_BY_LANGUAGE: ReadonlyMap<Language, string[]> = (() => {
  const map = new Map<Language, string[]>()
  for (const lang of LANGUAGE_ORDER) {
    const speaking = PROFILES.filter(profile => profile.languages.includes(lang)).map(profile => profile.code)
    if (speaking.length && !speaking.includes(DEFAULT_COUNTRY))
      map.set(lang, speaking)
  }
  return map
})()

/**
 * The countries that speak the language the query's street type is in. None for
 * a language of the United States, which most streets are in anyway.
 */
function countriesSpeaking(language: Language | undefined, context: HypothesisContext): string[] | undefined {
  return context.countries?.length || !language ? undefined : SPEAKING_BY_LANGUAGE.get(language)
}

/**
 * Whether a part of the query is words and their house number (`Grandagarður
 * 35`, `12 Broadway`), on the side the country writes it, and no postcode.
 */
function isNumbered(part: readonly ClassifiedToken[], profile: CountryProfile): boolean {
  const number = profile.numberPosition === 'first' ? part[0] : part.at(-1)
  // `28-30` are two houses: no country writes a postcode of four digits with a hyphen.
  const isRange = !!number && /^\d{1,2}-\d{1,3}$/.test(number.text) && number.text.length <= 5
  // In number-first countries with 4-digit postcodes (PH: `6766 Ayala Ave`), a leading number followed by a street type is the house number.
  const streetLead = profile.numberPosition === 'first' && part.some(token => endsInType(token, profile))
  return part.length > 1 && !!number && !!numberOf(number) && (isRange || streetLead || !isFullPostcode(number, profile))
    && part.some(token => token !== number && token.shape === 'word' && token.text.length > 1)
}

/**
 * The query from the part that names its street, where a company, a building
 * or a flat comes before it (#341, #350), and how many words that leaves out.
 * That part has a house number, or a street type and no number before it. A
 * town has to follow unless proximity is given on a street-first country (#452):
 * in `Budapest, Váci utca 10` the town comes before the street.
 */
function fromStreet(classified: ClassifiedQuery, query: TokenizedQuery, profile: CountryProfile, context: HypothesisContext): { query: TokenizedQuery, left: number } | undefined {
  let segments = 0
  let lastSeg = -1
  for (let i = 0; i < classified.tokens.length; i++) {
    const seg = classified.tokens[i]!.segment
    if (seg !== lastSeg) {
      lastSeg = seg
      if (++segments >= 3)
        break
    }
  }
  const nearOnly = !!context.proximity && profile.template.indexOf('{city}') > profile.template.indexOf('{street}')
  if (segments < (nearOnly ? 2 : 3))
    return undefined
  const parts = Map.groupBy(classified.tokens, token => token.segment)
  const [first, ...later] = [...parts.keys()]
  const hasDigit = (segment: number): boolean => parts.get(segment)!.some(token => /\d/.test(token.text))
  const isTyped = (segment: number): boolean => parts.get(segment)!.some(token =>
    endsInType(token, profile)
    || (token.partial && (profile.streetTypes.has(token.text) || profile.compoundSuffixes.some(suffix => token.text.length > suffix.length + 2 && token.text.endsWith(suffix)))))
  const townFollows = (segment: number): boolean => later.some(other => other > segment && parts.get(other)!.some(token => token.shape === 'word'))
  const isBigTown = (tokens: readonly ClassifiedToken[]): boolean => {
    const name = tokens.filter(token => token.shape === 'word').map(token => token.text).join(' ')
    return !!name && !!context.towns?.countriesOf(name).includes(profile.code)
  }
  // A flat is a number alone, or a word and a number before a street with its type: `Room 410, Kaļķu iela 1`.
  const isFlat = (segment: number, street: number): boolean => !hasDigit(segment) || (!isTyped(segment) && (isTyped(street) || parts.get(segment)!.every(token => token.shape !== 'word')))
  // Without a town after the street, never drop a leading street (`Avenida Colón, Calle 21 200`) or big town (`Wien, Philharmonikerstraße 4`).
  const followsOrNear = (segment: number): boolean => townFollows(segment) || (nearOnly && !isTyped(first!) && !isBigTown(parts.get(first!)!))
  const numbered = later.find((segment) => {
    const part = parts.get(segment)!
    if (!isNumbered(part, profile) || !followsOrNear(segment))
      return false
    // Without a town after it (`Vodičkova, Praha 1`), a numbered district of a big town is not a street.
    return townFollows(segment) || isTyped(segment) || !isBigTown(part)
  })
  const street = numbered !== undefined && [first!, ...later].every(segment => segment >= numbered || isFlat(segment, numbered))
    ? numbered
    : [first!, ...later].find(isTyped)
  if (street === undefined || street === first || !followsOrNear(street))
    return undefined
  const before = query.tokens.filter(token => token.segment < street)
  // Allow unit values (`Unit 14B, 14/F Ayala Tower One, Ayala Ave, Makati`) before an unnumbered street,
  // while refusing to drop a real leading house number (`5 Oak, Main St, Boston`).
  if (street !== numbered && classified.tokens.some(token => token.segment < street && /\d/.test(token.text) && token.candidates[0]!.class !== 'unit'))
    return undefined
  return { query: { ...query, tokens: query.tokens.filter(token => token.segment >= street).map((token, index) => ({ ...token, index })) }, left: before.length }
}

/** The query without the unit typed after its house number, or its floor (#281, #338). */
function withoutUnit(typed: TokenizedQuery, profile: CountryProfile): UnitTail {
  const query = joinRegion(typed, profile)
  const ahead = splitUnitAhead(query, profile)
  if (ahead.unit)
    return { ...ahead, query: joinNumberParts(joinBlock(dropNumberSign(ahead.query, profile), profile), profile) }
  const floor = splitFloor(query, profile)
  const tail = splitUnitTail(joinNumberParts(joinBlock(dropNumberSign(floor.query, profile), profile), profile), profile)
  return tail.unit || !floor.unit ? tail : { ...tail, unit: floor.unit }
}

function readings(whole: TokenizedQuery, context: HypothesisContext): Hypothesis[] {
  const { query, closing } = withTownInFull(whole, context.countries) ?? plainRegion(whole, context.countries)
  const lang = context.countries?.length ? undefined : (queryLanguage(query) ?? null)
  const spokenIn = countriesSpeaking(lang ?? undefined, context)
  const [primary, secondary] = selectProfilesWith(query, context, lang)
  const out: Hypothesis[] = []
  const add = (h: Hypothesis): void => {
    if (out.length >= MAX_HYPOTHESES)
      return
    for (let i = 0; i < out.length; i++) {
      if (sameHypothesis(out[i]!, h)) {
        if (h.country !== out[i]!.country)
          out[i] = { ...out[i]!, alsoIn: h.country }
        return
      }
    }
    out.push({ ...h, ...(spokenIn?.includes(h.country) ? { spokenIn } : {}), ...(closing ? { closing } : {}) })
  }

  const oneWord = joinVowelMarks(query, primary!.profile)
  const { query: joined, unit } = withoutUnit(tidied(oneWord, primary!.profile), primary!.profile)
  // Of `suite 100, 34th floor` the suite is the unit.
  const withUnit = (h: Hypothesis, tail: UnitTail['unit']): Hypothesis => tail && !(tail.floor && h.unit?.value) ? { ...h, unit: { designator: tail.designator ?? '', value: tail.value }, unitText: tail.typed, ...(tail.floor ? { floor: true as const } : {}) } : h
  const classified = classify(joined, primary!.profile)
  const reading = read(classified, primary!.profile)
  add(withUnit(hypothesisFrom(classified, primary!.profile, reading, primary!, 'primary', context), unit))

  const address = fromStreet(classified, joined, primary!.profile, context)
  if (address) {
    const alone = classify(address.query, primary!.profile)
    add(withUnit({ ...hypothesisFrom(alone, primary!.profile, read(alone, primary!.profile), primary!, 'without-name', context), nameWords: address.left }, unit))
  }

  if (reading.alternative === 'postcode-not-number' && reading.houseNumber)
    add(withUnit(hypothesisFrom(classified, primary!.profile, { postcode: reading.houseNumber.token }, primary!, 'postcode-not-number', context), unit))

  if (secondary) {
    const tail = withoutUnit(joinVowelMarks(query, secondary.profile), secondary.profile)
    const typed = classify(tail.query, secondary.profile)
    const corrected = correctStreetType(typed, tail.query, secondary.profile)
    const other = corrected ? classify(corrected, secondary.profile) : typed
    add(withUnit(hypothesisFrom(other, secondary.profile, read(other, secondary.profile), secondary, corrected ? 'street-type-typo' : 'other-profile', context), tail.unit))
  }
  // The engine drops words from the end when nothing has them all, so a
  // postcode in front that no street has would cost the street (#286).
  if (reading.postcode !== undefined && out.length < MAX_HYPOTHESES) {
    const first = out[0]!
    const { search, postcodeWord } = first
    if (postcodeWord && search.text.startsWith(`${postcodeWord} `)) {
      const rest = search.text.slice(postcodeWord.length + 1)
      if (namesStreet(rest, primary!.profile))
        add({ ...first, search: { ...search, text: rest }, reason: 'without-postcode' })
    }
  }

  // `manchester xing`: most registers write Crossing, some the short form (#301).
  if (out.length < MAX_HYPOTHESES) {
    const first = out[0]!
    const words = first.search.text.split(' ')
    const writtenOut = withoutShortEndings(words, primary!.profile)
    // A short form is a whole word: the `ridge` of `regency rdg` does not begin Ridgecrest.
    if (writtenOut)
      add({ ...first, search: { ...first.search, text: writtenOut.join(' '), ...(writtenOut.at(-1) !== words.at(-1) ? { prefix: false } : {}) }, reason: 'other-spelling' })
  }

  if (
    !secondary
    && out.length < MAX_HYPOTHESES
    && primary!.profile.code === DEFAULT_COUNTRY
    && (primary!.source === 'default' || primary!.source === 'language')
  ) {
    // Without explicit country, proximity, or IP context, US-specific word
    // contractions (e.g. `east` → `e`) can miss non-North-American English
    // streets indexed without directional shortening (`east rd` in GB, #51).
    // Adding a GB reading when it differs stays within MAX_HYPOTHESES and
    // collapses away via `sameHypothesis` whenever both profiles agree.
    const gb = profileFor('GB')
    if (gb) {
      const floor = splitFloor(query, gb)
      const other = classify(floor.query, gb)
      const gbReading = withUnit(hypothesisFrom(other, gb, read(other, gb), { profile: gb, source: primary!.source }, 'other-profile', context), floor.unit)
      const first = out[0]!
      const sameNumber = first.houseNumber?.number === gbReading.houseNumber?.number && first.houseNumber?.suffix === gbReading.houseNumber?.suffix
      if (gbReading.search.text === first.search.text && sameNumber && gbReading.unit?.value === first.unit?.value && !gbReading.postcode) {
        if (first.country !== gbReading.country)
          out[0] = { ...first, alsoIn: gbReading.country }
      }
      else {
        add(gbReading)
      }
    }
  }

  // `maka'ala st`: a register may have the mark after all.
  if (oneWord !== query && out.length < MAX_HYPOTHESES) {
    const apart = withoutUnit(tidied(query, primary!.profile), primary!.profile)
    const typed = classify(apart.query, primary!.profile)
    const h = withUnit(hypothesisFrom(typed, primary!.profile, read(typed, primary!.profile), primary!, 'other-spelling', context), apart.unit)
    add({ ...h, search: { ...h.search, typos: false } })
  }

  if (out.length < MAX_HYPOTHESES) {
    const corrected = correctStreetType(classified, joined, primary!.profile)
    if (corrected) {
      const again = classify(corrected, primary!.profile)
      add(withUnit(hypothesisFrom(again, primary!.profile, read(again, primary!.profile), primary!, 'street-type-typo', context), unit))
    }
  }

  if (out.length < MAX_HYPOTHESES) {
    const first = out[0]!
    const other = otherSpelling(first.search.text, primary!.profile)
    if (other)
      add({ ...first, search: { ...first.search, ...other }, reason: 'other-spelling' })
  }
  return out
}
