/**
 * How addresses are written in one country (#32): house-number position,
 * postcode format, street-type vocabulary, compound splitting, unit
 * designators, region codes and the display template. Used by the build
 * when it writes street documents, by the query parser and by the result
 * formatter, so all three agree.
 */

import type { PostcodePattern } from '../Data/PostcodePatterns'
import type { Language } from './profiles/languages'
import { formatPostcode, isPostcode, POSTCODE_PATTERNS } from '../Data/PostcodePatterns'
import { foldText, foldWords } from './normalize'
import { otherTownNames } from './otherTownNames'
import { flatAsWritten } from './portugueseFlats'
import {
  COMPOUND_SUFFIXES,
  GLUED_SHORT_FORMS,
  MIN_COMPOUND_STEM,
  NUMBER_MARKERS,
  NUMBER_SUFFIXES,
  OPENING_PAIRS,
  STREET_TYPES,
  UNIT_DESIGNATORS,
  WORD_FORMS,
} from './profiles/languages'

/** `first`: `10 Downing Street`. `last`: `Hauptstraße 12`. */
export type NumberPosition = 'first' | 'last'

/** The units a register files a town under. */
export interface TownWithin {
  district?: string | null
  region?: string | null
  /** The street's or postcode's code (or outward code), where the post town depends on the postcode area (#412). */
  postcode?: string | null
  /** Where the street is, for a register that names a city's district or municipality (`CityDistricts.isTown`). */
  at?: { lat: number, lon: number }
}

export interface CountryProfile {
  /** ISO 3166-1 alpha-2, upper case. */
  readonly code: string
  readonly name: string
  /** Languages of street names, the canonical one first (it wins where two disagree). */
  readonly languages: readonly Language[]
  readonly numberPosition: NumberPosition
  readonly postcode: PostcodePattern
  /** Folded street-type form to canonical form; forms may span two words. */
  readonly streetTypes: ReadonlyMap<string, string>
  /** Canonical street type to its written-out word, for the expanded `name_alt`. */
  readonly expansions: ReadonlyMap<string, string>
  /**
   * Official short forms of words that close a street name but are no street
   * type here (`xing` for crossing, #301). The index has a street under both,
   * and a query is searched as typed and written out.
   */
  readonly shortEndings: ReadonlyMap<string, string>
  /**
   * The same for forms that mean something else in a query (`wy` is Wyoming
   * there): read only where they close the name of a street in the index,
   * also before a compass word (#349), and in a query that names its state
   * after them.
   */
  readonly nameEndings: ReadonlyMap<string, string>
  /** Street-type forms written glued to the name, longest first. */
  readonly compoundSuffixes: readonly string[]
  /** Shortened endings of a glued name, to the ending in full (`GLUED_SHORT_FORMS`). */
  readonly gluedShortForms: ReadonlyMap<string, string>
  /** Other shortened words (`saint` to `st`, `north` to `n`, `rbla` to `rambla`). */
  readonly words: ReadonlyMap<string, string>
  readonly units: ReadonlySet<string>
  readonly numberMarkers: ReadonlySet<string>
  readonly numberSuffixes: ReadonlySet<string>
  /** Region code (upper case) to name. */
  readonly regions: Readonly<Record<string, string>>
  /**
   * What people call a region the data has only the code of, by that code.
   * Only for telling which town is meant (`frankfurt hessen`, #330): a query's
   * words are not read as these codes, since `by` and `st` are words.
   */
  readonly regionNames: Readonly<Record<string, readonly string[]>>
  /**
   * What the index calls the region of a town, by the code people type after
   * the town (`zürich zh`, #460), where the country's streets have no region.
   * Read only behind the name of a town in it.
   */
  readonly townRegions: Readonly<Record<string, readonly string[]>>
  /** Folded region code to region code. */
  readonly regionCodes: ReadonlyMap<string, string>
  /**
   * Folded short forms of a region to its folded name, for a country whose
   * addresses hold the name: Mexico's say "Ciudad de México" where people
   * type "cdmx". The query is searched by the name.
   */
  readonly regionShortForms: ReadonlyMap<string, string>
  /**
   * What is typed in several words for one of `regionShortForms`, longest
   * first: `distrito federal` and `d.f.` for `df`. Read only where it closes
   * an address, since streets and villages have such names as well.
   */
  readonly regionPhrases: readonly { readonly words: readonly string[], readonly form: string }[]
  /** Streets have the code of their region and places its name, so that `elm street columbus ohio` needs `oh` (#442). */
  readonly streetsByRegionCode: boolean
  /** Registers leave out a mark between two vowels: `Kapiʻolani` is Kapiolani, `Rene'e` Renee (#485). */
  readonly joinsVowelMarks: boolean
  /**
   * Towns people also call by another name than the country's register does:
   * the other name to the register's, both folded. In the Netherlands `den haag`
   * is `s gravenhage`, in Italy `rome` is `roma`. A query is also searched with
   * the register's name (`otherSpelling`), where the town follows a street.
   */
  readonly townNames: ReadonlyMap<string, string>
  /** Some streets are blocks named by a letter and a number, the house number after a comma: Mannheim's `K1, 5`, recorded as the street `K 1` (#250). */
  readonly blockStreets: boolean
  /** One-letter street types that open a line, to their canonical form: Spain's `C/ Mayor`, Italy's `V. Dante`. A letter anywhere else is a letter. */
  readonly openingTypes: ReadonlyMap<string, string>
  /**
   * The type the register gives a street whatever it is called: many a
   * Mexican `Avenida` is a `CALLE` there. A house that no street of the typed
   * type has is looked for under this one.
   */
  readonly registerType?: string
  /**
   * Words a query may have and the register leave out, so a search does not
   * ask for them: the `de` of `Passeig de Gràcia` (registered `PASEO GRACIA`)
   * anywhere before the word being typed, the article of `Paseo de la
   * Castellana` (`PASEO CASTELLANA`) there and at the start of the line
   * (#278), and the ordinary word for a street (`ul.`) where it opens the line.
   */
  readonly optionalWords: { readonly between: ReadonlySet<string>, readonly articles: ReadonlySet<string>, readonly openingType?: string }
  /**
   * Regions that are one city, such as a city-state: region code or name (upper case)
   * to the city's name. Every street in such a region lies in that city, so
   * clustering lists the city among its localities even where the address
   * source names only the district (Berlin's give `Mitte`, never `Berlin`).
   */
  readonly cityRegions: Readonly<Record<string, string>>
  /** Cities whose addresses name only a district (#242). */
  readonly cityDistricts: readonly CityDistricts[]
  /** The names (folded) of both: a street that lists one is in that city, whatever district it is shown in. */
  readonly cities: ReadonlySet<string>
  /**
   * Whether people give a street's district (its province, its county) as where it is. In
   * Italy they do; in the United States a county is no part of an address, and thirty of
   * them are called Washington (#290).
   */
  readonly districtIsPlace: boolean
  /**
   * The name people and the post write for a town, from the one the country's
   * register gives and the units above it (`Vilniaus m.` is Vilnius,
   * `Kesklinna linnaosa` of Tallinn and `Mitte` of the Land Berlin are
   * Tallinn and Berlin). Any other name is returned
   * as it is. The street keeps its id: that is made of the register's name.
   */
  readonly townName: (name: string, within?: TownWithin) => string
  /**
   * Display template for one address line. Placeholders: `{number}`,
   * `{street}`, `{unit}`, `{district}`, `{postcode}`, `{city}`, `{state}`.
   * Empty parts and the separators around them are dropped.
   */
  readonly template: string
  /** A two-letter province code follows the town with no comma (Italy's `Milano MI`), where a region's full name has the template's. */
  readonly codeFollowsCity: boolean
  /**
   * Written before a unit that carries no designator of its own (`3`, `4B`),
   * where the country's postal style asks for one: `#` in the US (USPS
   * Publication 28, § 213: the pound sign when the designator is not known).
   */
  readonly unitMark?: string
  /** How a bare unit is written with the house number, where not simply after it (`UnitStyle`). */
  readonly unitStyle?: UnitStyle
  /**
   * Streets are asked for by the area of a full postcode (`sw1a` for
   * `SW1A 2AA`). Britain's street register has no more than that, and Canada
   * has a code per block face, which a neighbour's address does not share.
   */
  readonly streetPostcodeArea: boolean
  /** Houses have a registry number and a street number, written `677/10` (#241, `registryNumber.ts`). */
  readonly registryNumbers: boolean
  /**
   * A part some house numbers of the country have (`Query/numberParts.ts`, #292): `point` for
   * a secondary building (`4.1`), `building` for one of several (`2 k-1`), `none` for an
   * address without a number (`s/n`), `lot` for a block and lot in its place (`Mz 5 Lote 9`, #294) or no number.
   */
  readonly numberParts?: 'point' | 'building' | 'none' | 'lot'
  /** Many houses have a name and no number, registered as the house number of a village without streets (`Query/namedHouse.ts`, #293). */
  readonly namedHouses: boolean
  /** Many streets are a type and a number, `Calle 60`: the number after the type is the street's, not a house's (#298). */
  readonly numberedStreets: boolean
  /** An address names the neighbourhood before the town, which streets are not registered by (`neighbourhood.ts`, #434). */
  readonly neighbourhoods: boolean
  /**
   * Farthest two same-parity neighbours may stand apart and still estimate a
   * missing house number between them, in metres (#416). Set only where at
   * least 90% of held-out estimates landed within 300 m; defaults to 300 m
   * (`DEFAULT_MAX_INTERPOLATION_GAP_METERS`). Ranges keep the base limit.
   */
  readonly maxInterpolationGapMeters?: number
}

/**
 * A city whose address source names the district and never the city: Belgrade's
 * give `Stari Grad`. Every street in one of `districts` that lies in `box` is
 * listed under the city's `names` too. The box is needed because the names
 * repeat: Subotica has a Stari Grad as well.
 */
export interface CityDistricts {
  readonly names: readonly string[]
  readonly districts: readonly string[]
  /** West, south, east, north, in degrees. */
  readonly box: readonly [number, number, number, number]
  /**
   * The first of `names` is the town of an address there, as people and the
   * post write it: Cancún, which Mexico's register gives by its municipality,
   * Benito Juárez (#299). Belgrade's addresses do name the district.
   */
  readonly isTown?: boolean
}

/** Whether a point lies in a city's box. */
export function inCityBox(city: CityDistricts, point: { lat: number, lon: number }): boolean {
  const [west, south, east, north] = city.box
  return point.lon >= west && point.lon <= east && point.lat >= south && point.lat <= north
}

/** `CountryProfile.townName`, with the city that the place is a municipality of put first. */
function townNameOf(def: ProfileDefinition): CountryProfile['townName'] {
  const written = def.townName ?? (name => name)
  const cities = (def.cityDistricts ?? []).filter(city => city.isTown).map(city => ({ city, districts: new Set(city.districts.map(foldText)) }))
  if (!cities.length)
    return written
  return (name, within) => {
    const at = within?.at
    const found = at && cities.find(({ city, districts }) => inCityBox(city, at) && districts.has(foldText(name)))
    return found ? found.city.names[0]! : written(name, within)
  }
}

export interface ProfileDefinition {
  code: string
  name: string
  languages: Language[]
  numberPosition: NumberPosition
  template: string
  regions?: Record<string, string>
  /** See `CountryProfile.regionNames`. */
  regionNames?: Record<string, readonly string[]>
  /** See `CountryProfile.townRegions`. */
  townRegions?: Record<string, readonly string[]>
  /** See `CountryProfile.regionShortForms`. */
  regionShortForms?: Record<string, string>
  /** See `CountryProfile.regionPhrases`, here the short form by its phrases. */
  regionPhrases?: Record<string, readonly string[]>
  /** See `CountryProfile.streetsByRegionCode`. */
  streetsByRegionCode?: true
  /** See `CountryProfile.joinsVowelMarks`. */
  joinsVowelMarks?: true
  /** See `CountryProfile.townNames`, here by the register's name; before those of `otherTownNames`. */
  townNames?: Record<string, string[]>
  /** See `CountryProfile.blockStreets`. */
  blockStreets?: boolean
  /** See `CountryProfile.openingTypes`. */
  openingTypes?: Record<string, string>
  /** See `CountryProfile.registerType`. */
  registerType?: string
  /** See `CountryProfile.optionalWords`. */
  optionalWords?: { between?: string[], articles?: string[], openingType?: string }
  /** See `CountryProfile.cityRegions`. */
  cityRegions?: Record<string, string>
  /** See `CityDistricts`. */
  cityDistricts?: CityDistricts[]
  /** See `CountryProfile.districtIsPlace`; true when left out. */
  districtIsPlace?: boolean
  /** See `CountryProfile.townName`. */
  townName?: (name: string, within?: TownWithin) => string
  /** See `CountryProfile.shortEndings`. */
  shortEndings?: ReadonlyMap<string, string>
  /** See `CountryProfile.nameEndings`. */
  nameEndings?: Readonly<Record<string, string>>
  /** Extra shortened words for this country only. */
  words?: Record<string, string>
  /** See `CountryProfile.codeFollowsCity`. */
  codeFollowsCity?: boolean
  /** See `CountryProfile.unitMark`. */
  unitMark?: string
  /** See `CountryProfile.streetPostcodeArea`. */
  streetPostcodeArea?: boolean
  /** See `CountryProfile.unitStyle`. */
  unitStyle?: UnitStyle
  /** Words that extend a house number in this country only, folded. */
  numberSuffixes?: string[]
  /** See `CountryProfile.registryNumbers`. */
  registryNumbers?: boolean
  /** See `CountryProfile.namedHouses`. */
  namedHouses?: boolean
  /** See `CountryProfile.numberedStreets`. */
  numberedStreets?: boolean
  /** See `CountryProfile.neighbourhoods`. */
  neighbourhoods?: boolean
  /** See `CountryProfile.numberParts`. */
  numberParts?: 'point' | 'building' | 'none' | 'lot'
  /** See `CountryProfile.maxInterpolationGapMeters`. */
  maxInterpolationGapMeters?: number
}

export function defineProfile(def: ProfileDefinition): CountryProfile {
  const postcode = POSTCODE_PATTERNS[def.code]
  if (!postcode)
    throw new Error(`No postcode pattern for ${def.code}`)

  const streetTypes = new Map<string, string>()
  const expansions = new Map<string, string>()
  for (const language of def.languages) {
    for (const type of STREET_TYPES) {
      const forms = type.forms[language]
      if (!forms)
        continue
      if (!expansions.has(type.canonical))
        expansions.set(type.canonical, forms[0]!)
      for (const form of forms) {
        if (!streetTypes.has(form))
          streetTypes.set(form, type.canonical)
      }
    }
  }
  // A canonical form reads as itself, so canonicalising twice changes nothing.
  for (const canonical of expansions.keys()) {
    if (!streetTypes.has(canonical))
      streetTypes.set(canonical, canonical)
  }

  const words = new Map<string, string>()
  for (const [form, canonical] of Object.entries(def.words ?? {}))
    words.set(form, canonical)
  for (const language of def.languages) {
    for (const [form, canonical] of Object.entries(WORD_FORMS[language] ?? {})) {
      if (!words.has(form))
        words.set(form, canonical)
    }
  }

  const gather = (table: Partial<Record<Language, readonly string[]>>): string[] =>
    [...new Set(def.languages.flatMap(language => table[language] ?? []))]

  const compoundSuffixes = gather(COMPOUND_SUFFIXES).sort((a, b) => b.length - a.length)
  for (const suffix of compoundSuffixes) {
    if (!streetTypes.has(suffix))
      throw new Error(`${def.code}: compound suffix ${suffix} is not a street type`)
  }

  const regions = def.regions ?? {}
  const regionCodes = new Map<string, string>()
  for (const code of Object.keys(regions))
    regionCodes.set(foldText(code), code)

  return {
    code: def.code,
    name: def.name,
    languages: def.languages,
    numberPosition: def.numberPosition,
    postcode,
    streetTypes,
    expansions,
    // A state's code after a street is the state: `ky` is Kentucky, not Key.
    shortEndings: new Map([...def.shortEndings ?? []].filter(([form]) => !streetTypes.has(form) && !words.has(form) && !regionCodes.has(form))),
    nameEndings: new Map(Object.entries(def.nameEndings ?? {})),
    compoundSuffixes,
    gluedShortForms: new Map(def.languages.flatMap(language => Object.entries(GLUED_SHORT_FORMS[language] ?? {}))),
    words,
    units: new Set(gather(UNIT_DESIGNATORS)),
    numberMarkers: new Set(gather(NUMBER_MARKERS)),
    numberSuffixes: new Set([...gather(NUMBER_SUFFIXES), ...(def.numberSuffixes ?? [])]),
    regions,
    regionNames: def.regionNames ?? {},
    townRegions: def.townRegions ?? {},
    regionCodes,
    regionShortForms: new Map(Object.entries(def.regionShortForms ?? {})),
    streetsByRegionCode: def.streetsByRegionCode ?? false,
    joinsVowelMarks: def.joinsVowelMarks ?? false,
    regionPhrases: Object.entries({ ...(def.streetsByRegionCode ? Object.fromEntries(Object.entries(regions).map(([code, name]) => [foldText(code), [foldText(name)]])) : {}), ...def.regionPhrases })
      .flatMap(([form, phrases]) => phrases.map(phrase => ({ words: phrase.split(' '), form })))
      .sort((a, b) => b.words.length - a.words.length),
    townNames: new Map([...otherTownNames(def.code), ...Object.entries(def.townNames ?? {}).flatMap(([town, others]) => others.map(other => [foldText(other), foldText(town)] as const))]),
    blockStreets: def.blockStreets ?? false,
    streetPostcodeArea: def.streetPostcodeArea ?? false,
    openingTypes: new Map(Object.entries(def.openingTypes ?? {})),
    ...(def.registerType ? { registerType: def.registerType } : {}),
    optionalWords: { between: new Set(def.optionalWords?.between ?? []), articles: new Set(def.optionalWords?.articles ?? []), ...(def.optionalWords?.openingType ? { openingType: def.optionalWords.openingType } : {}) },
    cityRegions: def.cityRegions ?? {},
    cityDistricts: def.cityDistricts ?? [],
    cities: new Set([...Object.values(def.cityRegions ?? {}), ...(def.cityDistricts ?? []).flatMap(city => city.names)].map(foldText)),
    districtIsPlace: def.districtIsPlace ?? true,
    townName: townNameOf(def),
    template: def.template,
    ...(def.unitMark ? { unitMark: def.unitMark } : {}),
    codeFollowsCity: def.codeFollowsCity ?? false,
    ...(def.unitStyle ? { unitStyle: def.unitStyle } : {}),
    registryNumbers: def.registryNumbers ?? false,
    namedHouses: def.namedHouses ?? false,
    numberedStreets: def.numberedStreets ?? false,
    neighbourhoods: def.neighbourhoods ?? false,
    ...(def.numberParts ? { numberParts: def.numberParts } : {}),
    ...(def.maxInterpolationGapMeters !== undefined ? { maxInterpolationGapMeters: def.maxInterpolationGapMeters } : {}),
  }
}

/** The street type two words are together, `p zza` or `c so`, where they may be one (`OPENING_PAIRS`). */
export function pairType(first: string, second: string, opens: boolean, profile: CountryProfile): string | undefined {
  const pair = `${first} ${second}`
  return opens || !OPENING_PAIRS.has(pair) ? profile.streetTypes.get(pair) : undefined
}

/** A glued name with its shortened ending written out: `prinsengr` is `prinsengracht` (#329). */
function gluedInFull(word: string, profile: CountryProfile): string | undefined {
  for (const [ending, full] of profile.gluedShortForms) {
    if (word.length - ending.length >= MIN_COMPOUND_STEM && word.endsWith(ending))
      return word.slice(0, -ending.length) + full
  }
  return undefined
}

/** The canonical form of one word: a street type, a shortened word, or split compound parts. */
function canonicalWord(word: string, profile: CountryProfile): string[] {
  const mapped = profile.streetTypes.get(word) ?? profile.words.get(word) ?? gluedInFull(word, profile)
  if (mapped !== undefined)
    return [mapped]
  const suffixes = profile.compoundSuffixes
  for (let i = 0; i < suffixes.length; i++) {
    const suffix = suffixes[i]!
    if (word.length - suffix.length >= MIN_COMPOUND_STEM && word.endsWith(suffix))
      return [...canonicalWord(word.slice(0, -suffix.length), profile), profile.streetTypes.get(suffix)!]
  }
  return [word]
}

/**
 * Single-word canonical form as a string, avoiding intermediate array allocations
 * on the common case where the word is not a compound street name.
 */
export function canonicalSingleWord(word: string, profile: CountryProfile): string {
  const mapped = profile.streetTypes.get(word) ?? profile.words.get(word) ?? gluedInFull(word, profile)
  if (mapped !== undefined)
    return mapped
  const suffixes = profile.compoundSuffixes
  for (let i = 0; i < suffixes.length; i++) {
    const suffix = suffixes[i]!
    if (word.length - suffix.length >= MIN_COMPOUND_STEM && word.endsWith(suffix))
      return `${canonicalSingleWord(word.slice(0, -suffix.length), profile)} ${profile.streetTypes.get(suffix)!}`
  }
  return word
}

export interface CanonicalOptions {
  /**
   * Leave the last word exactly as typed. The query side sets this while
   * the last word is still being typed: it is matched as a prefix and must
   * not be read as a complete street type yet.
   */
  keepLast?: boolean
}

/**
 * Canonicalise folded words: street types and shortened words to their
 * canonical form, glued street types split off. The same function runs on
 * the index side and the query side, and is idempotent.
 */
export function canonicalWords(words: readonly string[], profile: CountryProfile, options: CanonicalOptions = {}): string[] {
  const last = options.keepLast ? words.length - 1 : words.length
  const out: string[] = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    if (i >= last) {
      out.push(word)
      continue
    }
    if (i + 1 < last) {
      const pair = pairType(word, words[i + 1]!, i === 0, profile)
      if (pair !== undefined) {
        out.push(pair)
        i++
        continue
      }
    }
    out.push(...canonicalWord(word, profile))
  }
  return out
}

/** Canonicalise raw text (folds it first). */
export function canonicalText(text: string, profile: CountryProfile, options: CanonicalOptions = {}): string {
  return canonicalWords(foldWords(text), profile, options).join(' ')
}

/**
 * Folded words with their official short forms written out (`manchester xing`), or undefined where there are none.
 * One letter at the end is a flat or a side, not a word: `av s joao 12 s` (#321).
 */
export function withoutShortEndings(words: readonly string[], profile: CountryProfile): string[] | undefined {
  const written = (word: string, i: number): string | undefined =>
    i > 0 && (word.length > 1 || i < words.length - 1) ? profile.shortEndings.get(word) : undefined
  if (!profile.shortEndings.size || !words.some((word, i) => written(word, i) !== undefined))
    return undefined
  return words.map((word, i) => written(word, i) ?? word)
}

/** The words of a street's own name with its last one, before any compass word, written out (`CountryProfile.nameEndings`). */
function withoutNameEnding(words: readonly string[], profile: CountryProfile): string[] | undefined {
  if (!profile.nameEndings.size)
    return undefined
  const last = words.findLastIndex(word => !profile.words.has(word) && !/^(?:[nsew]|[ns][ew])$/.test(word))
  // `Co Rd Te` is a county road named by letters.
  const lettered = last > 0 && /^(?:rd|road|hwy|highway|cth)$/.test(words[last - 1]!)
  const written = last > 0 && !lettered ? profile.nameEndings.get(words[last]!) : undefined
  return written === undefined ? undefined : words.with(last, written)
}

export interface CanonicalStreet {
  /** The indexed `name`. */
  name: string
  /** Extra spellings for `name_alt`: as written, written out, and glued. */
  alt: string[]
}

/**
 * A canonical street name without the ordinary word for a street in front, or
 * undefined where there is none or nothing else: Warsaw registers `ulica
 * Marszałkowska`, Poznań `Marszałkowska`, and people type the second (#287).
 */
export function withoutOpeningType(name: string, profile: CountryProfile): string | undefined {
  const { openingType } = profile.optionalWords
  return openingType && name.startsWith(`${openingType} `) ? name.slice(openingType.length + 1) : undefined
}

/**
 * Index-side street name: the canonical form for `name` plus the forms a
 * prefix search needs in `name_alt` (the name as written, with street types
 * written out, and glued for compound languages), so a query matches
 * whether the user types `hauptstr`, `hauptstrasse` or `haupt str`.
 */
function expandWord(word: string, profile: CountryProfile): string[] {
  const streetType = profile.streetTypes.get(word)
  if (streetType !== undefined)
    return [profile.expansions.get(streetType) ?? word]
  // Non-street-type words (e.g. `saint` -> `st`, `doctor` -> `dr`) keep their
  // original folded spelling instead of being expanded as a street type.
  if (profile.words.has(word))
    return [word]
  for (const suffix of profile.compoundSuffixes) {
    if (word.length - suffix.length >= MIN_COMPOUND_STEM && word.endsWith(suffix)) {
      const canonicalSuffix = profile.streetTypes.get(suffix)!
      return [...expandWord(word.slice(0, -suffix.length), profile), profile.expansions.get(canonicalSuffix) ?? suffix]
    }
  }
  return [word]
}

export function canonicalStreet(raw: string, profile: CountryProfile): CanonicalStreet {
  const folded = foldWords(raw)
  const canonical = canonicalWords(folded, profile)
  const name = canonical.join(' ')
  const expanded: string[] = []
  for (let i = 0; i < folded.length; i++) {
    const word = folded[i]!
    if (i + 1 < folded.length) {
      const pair = pairType(word, folded[i + 1]!, i === 0, profile)
      if (pair !== undefined) {
        expanded.push(profile.expansions.get(pair) ?? `${word} ${folded[i + 1]}`)
        i++
        continue
      }
    }
    expanded.push(...expandWord(word, profile))
  }
  const alt = new Set<string>([folded.join(' '), expanded.join(' ')])
  const writtenOut = withoutShortEndings(canonical, profile) ?? withoutNameEnding(canonical, profile)
  if (writtenOut)
    alt.add(writtenOut.join(' '))

  const lastCanonical = canonical.at(-1)
  const lastExpanded = expanded.at(-1)
  if (canonical.length > 1 && lastCanonical && lastExpanded && profile.compoundSuffixes.includes(lastExpanded)) {
    const head = expanded.slice(0, -2)
    const stem = canonical.at(-2)!
    alt.add([...head, stem + lastExpanded].join(' '))
  }

  alt.delete(name)
  alt.delete('')
  return { name, alt: [...alt] }
}

export interface AddressParts {
  number?: string | null
  street?: string | null
  unit?: string | null
  district?: string | null
  postcode?: string | null
  city?: string | null
  state?: string | null
}

/**
 * One display line in the country's conventional order. A postcode that is
 * valid for the country is shown in its display form (`SW1A 2AA`,
 * `1012 AB`, `00-950`); any other postcode text is shown as given.
 */
/**
 * Whether a unit as stored already says what it is: it starts with a
 * designator of the profile (`APT 3`, `Suite 200`), with `#`, or is a word
 * rather than an identifier (`PH`, `REAR`). Only a bare identifier, with a
 * digit or a single letter, takes the profile's `unitMark`.
 */
export function hasUnitDesignator(unit: string, profile: CountryProfile): boolean {
  const v = unit.trim()
  if (v.startsWith('#'))
    return true
  const first = foldText(v.split(/\s+/)[0] ?? '')
  if (/\s/.test(v) && profile.units.has(first))
    return true
  return !(/^[\p{L}\d]+(?:-[\p{L}\d]+)*$/u.test(v) && (/\d/.test(v) || [...v].length === 1))
}

/**
 * How a country writes a bare unit with the house number (#277, #280):
 * - `addition`: part of the number, a register's letter straight after it and
 *   anything else after a hyphen (`2A`, `5-1`, `101B-A`, `113-BS`).
 * - `letter`: a letter straight after the number (`6A`), a word apart (`6 bakhús`).
 * - `slash`: a letter after a slash (`58/A`).
 * - `flat`: a flat's number after a hyphen (`10-1`).
 * - `comma`: a floor and door after a comma as they are (`18, 4º C`), a letter apart (`20 D`).
 * - `floor`: floor and door after a comma (`50, 1. tv`, `50, st.`).
 * - `box`: after the word for a box in the street's language (`16 bte 3`, `2 bus 3`).
 * - `side`: a Portuguese floor and side after a comma (`36, 3º Esq`), a letter apart.
 */
export type UnitStyle = 'addition' | 'letter' | 'slash' | 'comma' | 'flat' | 'floor' | 'box' | 'side'

/**
 * A unit the register does not know, as it was typed but for its letter case,
 * which a query no longer has: `Top 5`, `Apt 4B`, `H0101`, `3º B`. Danish
 * doors are lower case, and so are the letters of an ordinal (`2n 1a`).
 */
export function unitAsWritten(typed: string, profile: CountryProfile): string {
  if (profile.unitStyle === 'floor')
    return typed
  const capitalised = profile.languages.some(language => language === 'en' || language === 'de')
  return typed.split(' ').map((word) => {
    if (/^(?:\p{L}|\p{L}\d+)$/u.test(word) || (profile.unitStyle !== 'comma' && /^\d+\p{L}$/u.test(word)))
      return word.toUpperCase()
    return capitalised ? word.replace(/^\p{L}/u, letter => letter.toUpperCase()) : word
  }).join(' ')
}

/** A floor, by its number and its word, or one that is a word of its own. */
const FLOOR = /^(?:\d{1,3}(?:\.|[º°ª]|\p{L}{1,4})? \p{L}{2,}\.?|[EDUO]G)$/u

/** The house number with its unit as the country writes them together, or null where the template places them. */
function writtenWithUnit(parts: AddressParts, profile: CountryProfile): string | null {
  const number = parts.number?.trim()
  const unit = parts.unit?.trim()
  // A floor is no part of the number, `Hauptstraße 5, 3. OG`; Denmark and Spain have a form of their own.
  if (number && unit && profile.numberPosition === 'last' && profile.unitStyle !== 'floor' && profile.unitStyle !== 'comma' && profile.unitStyle !== 'side' && FLOOR.test(unit))
    return `${number}, ${unit}`
  if (!profile.unitStyle || !number || !unit)
    return null
  switch (profile.unitStyle) {
    case 'addition':
      if (!/^[\p{L}\d]+(?:-[\p{L}\d]+)*$/u.test(unit))
        return null
      return /^\p{L}(?:-|$)/u.test(unit) && /\d$/.test(number) ? `${number}${unit}` : `${number}-${unit}`
    case 'letter':
      return /^\p{L}$/u.test(unit) && /\d$/.test(number) ? `${number}${unit.toUpperCase()}` : null
    case 'slash':
      return /^\p{L}$/u.test(unit) && /\d$/.test(number) ? `${number}/${unit.toUpperCase()}` : null
    case 'comma':
      return /\d/.test(unit) ? `${number}, ${unit}` : null
    case 'flat':
      return /^\p{L}?\d\S*$/u.test(unit) ? `${number}-${unit}` : null
    case 'side':
      return /^\p{L}$/u.test(unit) ? null : `${number}, ${flatAsWritten(unit)}`
    case 'floor': {
      const [, floor, door] = /^(kl|k\d|st|\d{1,2})(?: (\S+))?$/i.exec(unit.replace('.', '')) ?? []
      return `${number}, ${(floor ? `${floor}. ${door ?? ''}`.trim() : unit).toLowerCase()}`
    }
    case 'box':
      return /^\S+$/.test(unit) ? `${number} ${opensWithFrenchType(parts.street ?? '') ? 'bte' : 'bus'} ${unit}` : null
  }
}

/** Whether a Belgian street has a French name: it opens with its type (`Rue Neuve`), where a Dutch one ends in it (`Nieuwstraat`). */
function opensWithFrenchType(street: string): boolean {
  const first = foldText(street).split(' ')[0]!
  return STREET_TYPES.some(type => type.forms.fr?.includes(first)) && /\s/.test(street.trim())
}

/** Whether a house number is the house's name (`Tohvri`), in a country that has them (`CountryProfile.namedHouses`). */
export function isHouseName(number: string, profile: CountryProfile): boolean {
  return profile.namedHouses && /^\P{N}/u.test(number) && /\p{L}{3}/u.test(number)
}

/** A house number as people write it: Spain registers `S-N` and Mexico `SN` where they write `s/n` (#292), and PH writes `Blk 5 Lot 12` (#406). */
export function writtenNumber(number: string, profile: CountryProfile): string {
  if ((profile.numberParts === 'none' || profile.numberParts === 'lot') && /^s[/-]?n$/i.test(number))
    return 's/n'
  if (profile.code === 'PH') {
    const ph = /^(?:blk\s+(\d{1,4}[a-z]?|[a-z])\s+)?lot\s+(\d{1,4}[a-z]?|[a-z])$/i.exec(number.trim())
    if (ph)
      return ph[1] ? `Blk ${ph[1].toUpperCase()} Lot ${ph[2]!.toUpperCase()}` : `Lot ${ph[2]!.toUpperCase()}`
  }
  return number
}

export function formatAddress(parts: AddressParts, profile: CountryProfile): string {
  const joined = writtenWithUnit(parts, profile)
  if (joined)
    return formatAddress({ ...parts, number: joined, unit: null }, profile)
  const street = parts.street?.trim() ?? ''
  const number = parts.number?.trim() ?? ''
  // A house's name comes first, and its village once: `Tohvri, Laeva küla`.
  if (street && isHouseName(number, profile))
    return formatAddress({ ...parts, number: null, street: street === parts.city?.trim() ? number : `${number}, ${street}` }, profile)
  const value = (key: keyof AddressParts): string => {
    const v = parts[key]?.trim() ?? ''
    if (key === 'number')
      return writtenNumber(v, profile)
    // A valid postcode is shown in its display form; anything else (an outward
    // code, a partial area code) is shown as given.
    if (key === 'postcode' && v && isPostcode(profile.code, v))
      return formatPostcode(profile.code, v)
    if (key === 'unit' && v && profile.unitMark && !hasUnitDesignator(v, profile))
      return `${profile.unitMark} ${v}`
    return v
  }
  // `Milano MI`, but `Milano, Lombardia`.
  const template = profile.codeFollowsCity && /^[A-Z]{2}$/.test(value('state')) ? profile.template.replace('{city}, {state}', '{city} {state}') : profile.template
  const line = template.replace(/\{(number|street|unit|district|postcode|city|state)\}/g, (_, key: keyof AddressParts) => value(key))
  return line
    .replace(/[ \t]+/g, ' ')
    .replace(/ ,/g, ',')
    .replace(/,(?: ?,)+/g, ',')
    .replace(/^[ ,]+|[ ,]+$/g, '')
}

/**
 * Every form a non-street name (a locality, a place) must be findable by: the
 * canonical form the query side produces (`saint etienne` is searched as
 * `st etienne`), then the folded forms. Without a profile, the folded name.
 */
export function nameForms(raw: string, profile: CountryProfile | undefined): string[] {
  const folded = foldText(raw)
  if (!folded) return []
  if (!profile) return [folded]
  const c = canonicalStreet(raw, profile)
  return [...new Set([c.name, ...c.alt, folded].filter(Boolean))]
}

/**
 * `nameForms` for the name of a town or district. A short word there that
 * could also be a street type is not one unless it ends the name: `St
 * Charles` is Saint Charles, never Street Charles, and `Dr Phillips` is
 * Doctor Phillips.
 */
export function placeNameForms(raw: string, profile: CountryProfile | undefined): string[] {
  const folded = foldText(raw)
  if (!folded || !profile) return nameForms(raw, profile)
  const words = folded.split(' ')
  const written = words.map((word, i) => {
    if (i === words.length - 1 || !profile.streetTypes.has(word)) return word
    return [...profile.words].find(([long, short]) => short === word && long !== word)?.[0] ?? word
  }).join(' ')
  const base = written === folded ? nameForms(raw, profile) : [...new Set([...nameForms(written, profile), folded])]
  // `Sainte Genevieve` and `Sault Ste. Marie` are written with both `Ste` and `Sainte` in English (#411).
  if (profile.languages.includes('en') && words.length > 1) {
    const swapped = words.map((word, i) => i < words.length - 1 ? (word === 'sainte' ? 'ste' : word === 'ste' ? 'sainte' : word) : word).join(' ')
    if (swapped !== folded)
      return [...new Set([...base, swapped])]
  }
  return base
}
