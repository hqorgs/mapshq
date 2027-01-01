/**
 * Final ranking (#51): street and place hits from every hypothesis, with
 * their house-number resolution (#50), into one ordered list.
 *
 * Order, most significant first:
 * 1. Text-match bucket (the engine's `textScore` cut into `buckets` bands),
 *    the same primary key the engines sort on (`compareHits`). Within one
 *    bucket a street sits above a place, so a place outranks a street only
 *    on a strictly stronger text bucket. The one exception is a big city or a
 *    region whose name is the whole query ("london"), or will be once its last
 *    word is typed out ("chicag"): it sits with the streets, and the blend
 *    decides (`isNamedCity`, #248, `isCityBeingTyped`, #297).
 * 2. Inside that tier, a weighted blend of the house-number hit (exact over
 *    interpolated over unknown over none), closeness to the proximity point, importance,
 *    and agreement with what was typed: the document's name as a phrase of
 *    the query, and the query naming the document's own locality rather than
 *    only one it also lists (a Dorchester street lists Boston; "49 church
 *    street boston" means the Boston one). Weights come from
 *    `config.mapshq.rank`.
 * 3. The candidate id, so equal scores always come out in the same order.
 *
 * `relevance` encodes the tier and the blend in one number in 0..1, so it is
 * non-increasing down the list by construction. Duplicates sharing a result
 * id (the same street reached by two hypotheses) collapse to the best one,
 * and, in the list that is shown, so do two stretches of a street that would
 * read the same (#306). The list is cut to `limit` only after ranking.
 */

import type { Resolution } from './resolveHouseNumber'
import type { StreetHit } from './StreetIndex'
import { canonicalWords } from './CountryProfile'
import { editDistance } from './MemoryStreetIndex'
import { firstNamesAsNamed } from './givenNames'
import { regionsOf } from './longerTowns'
import { foldText } from './normalize'
import { haversineMeters } from './StreetIndex'
import { profileFor, PROFILES } from './profiles'
import { joinedAsNamed, spelledAsNamed } from './shortWords'
import { numberWords } from './Query/numberParts'
import { FRENCH_DIRECTIONALS, linkWordsOf, NORTH_AMERICAN_DIRECTIONALS, saysWhereTownLies, tellingTownName } from './profiles/languages'

export interface RankWeights {
  /** Weight of the house-number hit inside a tier. */
  number: number
  /** Weight of closeness to the proximity point. */
  distance: number
  /** Weight of importance. */
  importance: number
  /** Weight of agreement with the query's own words (name as a phrase, own locality named). */
  agreement: number
  /** Distance at which closeness has fallen to one half, in kilometres. */
  distanceHalfKm: number
  /** Importance at which its share reaches 1 (log-scaled below that). */
  importanceCeiling: number
  /** Text-match bands; must match the engine contract (`compareHits`). */
  buckets: number
}

/** The documented default set (`config.mapshq.rank`). */
export const DEFAULT_RANK_WEIGHTS: RankWeights = {
  number: 0.5,
  distance: 0.3,
  importance: 0.2,
  agreement: 0.4,
  distanceHalfKm: 25,
  importanceCeiling: 1_000_000,
  buckets: 6,
}

export interface RankCandidate {
  hit: StreetHit
  /** House-number resolution for this street, when a number was typed. */
  resolution?: Resolution
  /** The data cannot say whether the number typed is on this street: it has none there at all (#266), or the address has no number (`s/n`, #327). */
  numberUnknown?: boolean
  /** Secondary unit parsed from the query or matched in Tier 2. */
  unit?: string
  /** Stable result id (#58); defaults to the document id plus the resolved house number. */
  id?: string
  /** Which of the query's readings found this hit (index into the hypotheses), for the inspector. */
  hypothesis?: number
}

export interface RankContext {
  weights?: Partial<RankWeights>
  /** Whether the query carried a house number (otherwise the number share is left out). */
  hasNumber: boolean
  /** The house number typed, when the fold takes it apart (`4.1`, `s/n`): its words are none a street lacks (#327). */
  number?: string
  /** Whether a proximity point was given (otherwise the distance share is left out). */
  hasProximity: boolean
  /** The query folded by `foldText` (#31), as the documents' text is; without it the agreement share is left out. */
  queryText?: string
  /** The town typed beside a postcode the index does not have (`80331 münchen`, #288): a place called so comes first. */
  town?: string
  /** Whether the first street lies in a far larger town of a name (folded) than the second (`BigTowns.isInFarLarger`). Left out where a location decides. */
  isInFarLarger?: (town: string, street: StreetHit['document'], other: StreetHit['document']) => boolean
  /** By hypothesis, the text of a reading in another spelling (`king s rd` for `kings road`, #253): its hits are compared with that. */
  otherTexts?: ReadonlyArray<string | undefined>
  limit: number
  /** The list is the one shown: a street that reads the same twice is in it once. Not for choosing which streets to look a number up in, for it may be on either. */
  shown?: boolean
  /** Attach score parts (the playground, #124; the caller only sets this for secret keys). */
  debug?: boolean
}

/** A share of the blend inside a tier. */
export type SharePart = 'number' | 'distance' | 'importance' | 'agreement'

export interface ScoreParts {
  bucket: number
  tier: number
  number: number
  distance: number
  importance: number
  agreement: number
  blend: number
  /**
   * The weights that went into `blend`: a share is left out when the query has
   * no house number or no proximity point, so `blend` is
   * `sum(weight * part) / sum(weight)` over exactly these.
   */
  shares: Array<{ part: SharePart, weight: number }>
}

export interface RankedCandidate extends RankCandidate {
  id: string
  relevance: number
  parts?: ScoreParts
}

const NUMBER_SCORE = { exact: 1, interpolated: 0.6, none: 0 } as const
/**
 * A street without any house numbers in the data (all of the United Kingdom)
 * says nothing about the number typed. Below an estimate, so data that has the
 * number still wins; high enough that "10 downing st" typed in London is the
 * street around the corner and not number 10 of one in Missouri (#266).
 */
const UNKNOWN_NUMBER_SCORE = 0.5
/**
 * What an estimated and an unknown number count for on the street that was
 * typed, in the town that was typed: a number the data only estimates is no
 * reason to answer another town. Number 10 of Via Cavour in Rome is estimated,
 * and villages of the province have an exact one (#273).
 *
 * A number that the street does not have is a mistake in the number, or a new
 * house. `10 rue saint-denis montréal` comes before number 10 of the Rue de
 * Montréal in Saint-Léger-du-Bourg-Denis, which is called nothing like it, but
 * after a house in a street that shares its name or its town. That takes a town
 * that was typed: `av miguel angel de quevedo 4040` names none, and the house is
 * on the Calle of that name in Veracruz (#411).
 */
const NUMBER_SCORE_AS_NAMED = { interpolated: 0.95, unknown: 0.9, none: 0.3 } as const

function numberScore(c: RankCandidate, agreement: number, words: readonly string[], begun: boolean): number {
  const hit = c.resolution?.numberHit ?? 'none'
  const asNamed = agreement >= STREET_AND_TOWN_NAMED
  if (hit === 'none' && c.numberUnknown)
    return asNamed ? NUMBER_SCORE_AS_NAMED.unknown : UNKNOWN_NUMBER_SCORE
  if (hit === 'exact' || !asNamed)
    return NUMBER_SCORE[hit]
  if (hit === 'none' && (begun || isWholeName(words, allNames(c.hit.document), c.hit.document)))
    return NUMBER_SCORE.none
  return NUMBER_SCORE_AS_NAMED[hit]
}

function candidateId(c: RankCandidate): string {
  if (c.id)
    return c.id
  const hn = c.resolution?.numberHit !== 'none' ? c.resolution?.houseNumber : undefined
  if (!hn)
    return c.hit.document.id
  return c.unit ? `${c.hit.document.id}:${hn}:${c.unit}` : `${c.hit.document.id}:${hn}`
}

/** The weights that went into a blend, for the inspector: only the parts the query had. */
function blendShares(w: RankWeights, hasNumber: boolean, hasProximity: boolean, hasQuery: boolean): ScoreParts['shares'] {
  const shares: ScoreParts['shares'] = [{ part: 'importance', weight: w.importance }]
  if (hasNumber)
    shares.push({ part: 'number', weight: w.number })
  if (hasProximity)
    shares.push({ part: 'distance', weight: w.distance })
  if (hasQuery)
    shares.push({ part: 'agreement', weight: w.agreement })
  return shares
}

/**
 * Whether `phrase` (folded) occurs in the query's words as consecutive whole
 * words. The query's last word may be a prefix of the phrase word it lines up
 * with (two letters or more), because it is still being typed; with
 * `wholeWords`, only once that many of the phrase's words are typed out.
 */
export function phraseInQuery(words: readonly string[], phrase: string, wholeWords = 0): boolean {
  if (!phrase) return false
  const p = phrase.split(' ')
  const last = words.length - 1
  outer: for (let i = 0; i + 1 <= words.length; i++) {
    for (let j = 0; j < p.length; j++) {
      const k = i + j
      if (k > last) continue outer
      const word = words[k]!
      if (word === p[j]) continue
      if (k === last && j >= wholeWords && word.length >= 2 && p[j]!.startsWith(word)) {
        // A prefix ends the query: the rest of the phrase is still to come.
        return true
      }
      continue outer
    }
    return true
  }
  return false
}

/** Compass words, written out and shortened, that a street name carries before or after it (`N Main St`, `Pennsylvania Ave NW`). */
const COMPASS_WORDS: ReadonlySet<string> = new Set(Object.entries(NORTH_AMERICAN_DIRECTIONALS).flat())
/** Those that end a name, with Quebec's (`rue Sherbrooke O`). */
const CLOSING_COMPASS_WORDS: ReadonlySet<string> = new Set([...COMPASS_WORDS, ...Object.entries(FRENCH_DIRECTIONALS).flat()])

/**
 * Whether the name is a phrase of the query, also when the query leaves out
 * the compass word the name starts or ends with: people write "1600
 * Pennsylvania Ave", the street is "Pennsylvania Ave NW". Not when the query
 * names a compass word of its own (then it has to be the street's), never
 * down to a single word (`E St NW` stays `e st`), and only once the rest of
 * the name's first word is typed out.
 */
export function nameInQuery(words: readonly string[], name: string): boolean {
  return nameMatch(words, name) !== 'none'
}

/**
 * How the name is a phrase of the query: as written (`exact`), only with its
 * compass word left out (`compass`, see `nameInQuery`), or not at all.
 */
export function nameMatch(words: readonly string[], name: string): 'exact' | 'compass' | 'none' {
  if (phraseInQuery(words, name))
    return 'exact'
  const parts = name.split(' ')
  let from = 0
  let to = parts.length
  if (to - from > 2 && CLOSING_COMPASS_WORDS.has(parts[to - 1]!))
    to--
  if (to - from > 2 && COMPASS_WORDS.has(parts[from]!))
    from++
  if (from === 0 && to === parts.length)
    return 'none'
  const core = parts.slice(from, to)
  // A compass word the query names outside the rest of the name is another street's.
  if (words.some(w => CLOSING_COMPASS_WORDS.has(w) && !core.includes(w)))
    return 'none'
  // Its first word typed out: "chandler street bos" is not (West) Boston Street.
  return phraseInQuery(words, core.join(' '), 1) ? 'compass' : 'none'
}

/** The words that say which street is meant: not `rue`, `de` or `st`, which thousands have. */
export function tellingWords(words: readonly string[], country: string): string[] {
  const profile = profileFor(country)
  const links = linkWordsOf(profile?.languages ?? [])
  return words.filter(word => word.length > 1 && !links.has(word) && !profile?.streetTypes.has(word))
}

/** Whether any of the words says which street is meant. */
export function hasTellingWord(words: readonly string[], country: string): boolean {
  return tellingWords(words, country).length > 0
}

/** Whether a name has a word of the query that says which street it is (`tellingWords`). */
export function sharesNameWord(words: readonly string[], doc: Pick<StreetHit['document'], 'name' | 'name_alt' | 'country'>): boolean {
  const telling = tellingWords(words, doc.country)
  return [doc.name, ...(doc.name_alt ?? [])].some(name => name.split(' ').some(word => telling.includes(word)))
}

/**
 * Whether the query names the street in full but leaves out its type, as
 * people do: "viru 4 tallinn" is Viru tänav (#247). Not when the query names
 * a type of its own (then it has to be the street's: "durham road" is not
 * Durham Street), and only with the rest of the name typed out: what is still
 * being typed may be the city ("tallinn" begins Tallinna maantee).
 */
export function typeLeftOut(words: readonly string[], name: string, country: string): boolean {
  const types = profileFor(country)?.streetTypes
  const parts = name.split(' ')
  if (!types || parts.length < 2)
    return false
  const core = types.has(parts[parts.length - 1]!) ? parts.slice(0, -1) : types.has(parts[0]!) ? parts.slice(1) : null
  if (!core || words.some(w => types.has(w) && !core.includes(w)))
    return false
  return phraseInQuery(words, core.join(' '), core.length)
}

/**
 * Whether the query names the street in full but for its small words: "via
 * portici bolzano" is Via dei Portici, "rue paix paris" Rue de la Paix. The
 * other way round too ("passeig de gracia" is registered without its `de`).
 * A name's first word always counts, and the rest has to be typed out: what
 * is still being typed may be the city.
 */
export function linkWordsLeftOut(words: readonly string[], name: string, country: string): boolean {
  const links = linkWordsOf(profileFor(country)?.languages ?? [])
  if (!links.size)
    return false
  const parts = name.split(' ')
  const core = parts.filter((part, i) => i === 0 || !links.has(part))
  const asked = words.filter(word => !links.has(word))
  if (core.length < 2 || (core.length === parts.length && asked.length === words.length))
    return false
  return phraseInQuery(asked, core.join(' '), core.length)
}

/**
 * Whether the query names the street but leaves out a person's first name or
 * title: "via garibaldi genova" is Via Giuseppe Garibaldi, "avenue foch"
 * Avenue du Maréchal Foch (#273). Only for names that open with their type.
 * Some registers put the first name last (Via Garibaldi Giuseppe); there the
 * query has to end or go on with one of the street's `towns`, because "via san
 * marco milano" does not name Via San Giovanni.
 */
export function firstNameLeftOut(words: readonly string[], name: string, country: string, towns: readonly string[]): boolean {
  const profile = profileFor(country)
  const links = linkWordsOf(profile?.languages ?? [])
  if (!profile || !links.size)
    return false
  const [type, ...rest] = name.split(' ').filter((part, i) => i === 0 || !links.has(part))
  if (!type || rest.length < 2 || !profile.streetTypes.has(type) || profile.streetTypes.has(rest.at(-1)!))
    return false
  const asked = words.filter(word => !links.has(word))
  const typedAt = (part: readonly string[]): number => {
    if (!part.some(word => /[^\d\s]{3}/.test(word)))
      return -1
    return asked.findIndex((word, i) => word === type && part.every((p, j) => asked[i + 1 + j] === p))
  }
  for (let left = 1; left < rest.length; left++) {
    if (typedAt(rest.slice(left)) >= 0)
      return true
    const opening = rest.slice(0, -left)
    const at = typedAt(opening)
    if (at < 0)
      continue
    const next = asked.slice(at + 1 + opening.length).find(word => !/^\d/.test(word))
    if (!next || towns.some(town => town.startsWith(next)))
      return true
  }
  return false
}

/** Whether the document's name, or an alternative name, is a phrase of the query as written. */
function nameTypedAsIs(words: readonly string[], doc: Pick<StreetHit['document'], 'name' | 'name_alt'>): boolean {
  return phraseInQuery(words, doc.name) || !!doc.name_alt?.some(n => phraseInQuery(words, n))
}

/** The city a document's region is (`CountryProfile.cityRegions`), folded: `london` for the region London, `berlin` for BE. */
function cityOfRegion(doc: { region?: string[], country?: string }): string[] {
  const cities = doc.country ? profileFor(doc.country)?.cityRegions : undefined
  if (!cities || !doc.region?.length)
    return []
  return doc.region.map(region => cities[region.toUpperCase()]).filter(city => !!city).map(city => foldText(city!))
}

/** What a name counts for with its street type or a first name left out, against 0.5 for the name as written. */
const PART_LEFT_OUT = 0.4
/** What a misspelled name counts for, as a part of what it would count for spelled right. */
const MISSPELLED = 0.8
/** A shorter word one letter away is another word (`via` and `vie`). */
const MIN_MISSPELLED = 4

/**
 * The words with one of them spelled as the street's name has it, when the
 * two are a letter apart (`ramblas` for Rambla, `rivol` for Rivoli), or null.
 * Never a word the name already has, a number, or the first letter.
 */
function spelledAs(words: readonly string[], name: string): string[] | null {
  const parts = name.split(' ')
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    if (word.length < MIN_MISSPELLED || parts.includes(word) || /\d/.test(word))
      continue
    const meant = parts.find(part => part.length >= MIN_MISSPELLED - 1 && part[0] === word[0] && !words.includes(part) && editDistance(word, part, 1) === 1)
    if (meant)
      return words.with(i, meant)
  }
  return null
}

/** `indexSpelling` of a query's words, by country: every candidate of one asks for the same few. */
const spellings = new WeakMap<readonly string[], Map<string, readonly string[]>>()

/**
 * The words as the index of `country` spells a street's name: `av` and `avda`
 * are `ave`, `ouest` is `o` in Canada (#283, #284). By the street's own
 * country, whatever the query was read as. The last word stays as typed.
 */
function indexSpelling(words: readonly string[], country: string | undefined): readonly string[] {
  const profile = country ? profileFor(country) : undefined
  if (!profile)
    return words
  let known = spellings.get(words)
  if (!known)
    spellings.set(words, known = new Map())
  let spelled = known.get(profile.code)
  if (!spelled)
    known.set(profile.code, spelled = canonicalWords(words, profile, { keepLast: true }))
  return spelled
}

/**
 * Whether the last word begins a name of which a later word was typed before:
 * `pärnu maante tallinn` is not Tallinna maantee being typed in Pärnu, since
 * its `maantee` is not still to come.
 */
function restTypedBefore(words: readonly string[], name: string, country: string | undefined): boolean {
  const parts = name.split(' ')
  const last = words.at(-1)
  if (!last || parts.length < 2 || phraseInQuery(words, name, parts.length))
    return false
  const links = linkWordsOf((country ? profileFor(country)?.languages : undefined) ?? [])
  return parts.some((part, at) => {
    const before = words.length - 1 - at
    if (before < 0 || part === last || !part.startsWith(last) || !parts.slice(0, at).every((other, i) => words[before + i] === other))
      return false
    return parts.slice(at + 1).some(rest => !links.has(rest) && words.slice(0, before).some(word => word === rest
      || (word.length >= MIN_MISSPELLED && rest.length >= MIN_MISSPELLED && editDistance(word, rest, 1) === 1)))
  })
}

/**
 * What the names count for as a phrase of the query, 0 to 0.5 (`agreementOf`).
 * With `onlyWhole`, none of them is still being typed or lacks a word, since
 * the query has that word elsewhere (`restTypedBefore`).
 */
function nameAgreement(words: readonly string[], names: readonly string[], doc: { country?: string, locality?: string[] }, onlyWhole: boolean): number {
  if (names.some(n => nameInQuery(words, n) && (!onlyWhole || phraseInQuery(words, n, n.split(' ').length))))
    return 0.5
  if (!doc.country)
    return 0
  if (names.some(n => linkWordsLeftOut(words, n, doc.country!)))
    return 0.5
  if (onlyWhole)
    return 0
  return names.some(n => typeLeftOut(words, n, doc.country!) || firstNameLeftOut(words, n, doc.country!, doc.locality ?? [])) ? PART_LEFT_OUT : 0
}
/**
 * Whether the query names a street's town without what says where it lies:
 * `frankfurt` for `frankfurt am main` (#330). Not when the word after it says
 * something else, as `frankfurt oder` does: that has to be a number or a word
 * of the town, the street or the region (`frankfurt hessen`). A register may
 * say it in brackets or after a comma: Halle (Westf.), and Halle (Saale), Stadt.
 */
function namedWithoutSite(words: readonly string[], town: string, names: readonly string[], doc: { region?: string[], display?: { region?: string, locality?: string }, country?: string }): boolean {
  const profile = doc.country ? profileFor(doc.country) : undefined
  const parts = town.split(' ')
  const apart = doc.display?.locality?.match(/^([^(,]+)[(,]/)?.[1]
  const at = apart ? foldText(apart).split(' ').length : parts.findIndex((part, i) => i > 0 && i < parts.length - 1 && saysWhereTownLies(part, profile?.languages ?? []))
  if (at < 1 || at >= parts.length)
    return false
  const regions = regionsOf(doc)
  const known = [...(apart ? parts.slice(at) : [parts[at]!]), ...regions, ...names].flatMap(name => name.split(' '))
  return words.some((_, i) => {
    if (!parts.slice(0, at).every((part, j) => words[i + j] === part))
      return false
    const next = words[i + at]
    if (next === undefined || /^\d/.test(next))
      return true
    const typing = i + at === words.length - 1
    return known.some(word => word === next || (typing && word.startsWith(next)))
  })
}

/**
 * What a misspelled town counts for, as a part of what it would count for
 * spelled right. A little more than a misspelled street (`MISSPELLED`): of
 * `calle allende caauhtemoc` the street is typed right, so it is Calle Allende
 * in Cuauhtémoc before Calle Cuauhtémoc in Allende.
 */
const MISSPELLED_TOWN = 0.85

/** Whether the query ends in the town's name with a letter wrong: `via pontida milaon`. */
function endsInMisspelt(words: readonly string[], town: string): boolean {
  const count = town.split(' ').length
  if (words.length <= count || town.length < MIN_MISSPELLED)
    return false
  const typed = words.slice(-count).join(' ')
  return typed.length >= MIN_MISSPELLED && !/\d/.test(typed) && editDistance(typed, town, 1) === 1
}

/** Whether the query is more than this name, and has it once: that says a street's name or its town, not both. */
function isTypedOnce(words: readonly string[], name: string): boolean {
  const parts = name.split(' ')
  return words.length > parts.length && words.filter((_, at) => parts.every((part, i) => words[at + i] === part)).length === 1
}

/**
 * What a town loses that the last word only begins: `polna lublin` is in Lublin
 * before Lubliniec. Little enough that a much more important one stays first,
 * since the word may be half typed: `main st spring` is in Springfield.
 */
const TOWN_BEGUN = 0.02

/** What a street agrees with the query at least when the query names both it and its own town (`agreementOf`). */
const STREET_AND_TOWN_NAMED = PART_LEFT_OUT + 0.5 - TOWN_BEGUN

/**
 * How far a document agrees with what was typed, 0..1: half for its name
 * (or an alternative name) as a phrase of the query (`nameInQuery`), its
 * small words left out or not (`linkWordsLeftOut`), a little less when its
 * street type was left out (`typeLeftOut`): "dam amsterdam" is Dam before
 * Damstraat (#267), or a first name (`firstNameLeftOut`), and less again with
 * one word misspelled (#282): "ramblas barcelona" is Rambla before Rambla
 * Prim. The other half for the query naming its own locality (the first in its list), a quarter when the query
 * names only another locality it lists (a postal city, the municipality).
 * The word being typed is not the start of a town when it already ends the
 * street's name: the `st` of "10 downing st" is not Stockton (#266).
 * A street called just what its town is, is named by one of them: `horní praha`
 * is Horní in Prague before the street Praha there (`isTypedOnce`).
 * A town misspelled at the end of the query counts for less (`MISSPELLED_TOWN`),
 * and one that is only begun a little (`TOWN_BEGUN`).
 * What only says where the town lies may be left out (`namedWithoutSite`):
 * `berliner str frankfurt` is in Frankfurt am Main as much as in Frankfurt (Oder).
 * A region that is one city counts as the town of every street in it: Oxford
 * Street is filed under the City of Westminster, in London (#268).
 * A place is its own locality, by any of its names: "new york" names New York
 * City as fully as York, Nebraska, which is also listed as New York, and
 * importance decides between them (#239).
 */
export function agreementOf(words: readonly string[], doc: Pick<StreetHit['document'], 'name' | 'name_alt' | 'locality' | 'display' | 'region'> & { country?: string, kind?: StreetHit['document']['kind'] }): number {
  const names = [doc.name, ...(doc.name_alt ?? [])]
  let score = 0
  if (doc.kind === 'place') {
    if (names.some(n => nameInQuery(words, n)))
      return 1
    // `Ste Genevieve` names Sainte Genevieve as much as the word written out does (#411).
    if (doc.country && names.some(n => nameInQuery(spelledAsNamed(words, n, doc.country!) ?? [], n)))
      return 1
    // One word of several: `salir do poro` is Salir do Porto before Salir de Matos.
    if (names.some(n => n.includes(' ') && nameInQuery(spelledAs(words, n) ?? [], n)))
      return MISSPELLED
  }
  else {
    const indexed = indexSpelling(words, doc.country)
    const onlyWhole = names.some(n => restTypedBefore(words, n, doc.country) || restTypedBefore(indexed, n, doc.country))
    score = Math.max(nameAgreement(words, names, doc, onlyWhole), nameAgreement(indexed, names, doc, onlyWhole))
    if (score === 0) {
      for (const name of names) {
        const spelled = spelledAs(indexed, name)
        if (spelled)
          score = Math.max(score, MISSPELLED * nameAgreement(spelled, [name], doc, onlyWhole))
      }
    }
    // `gl kongevej` names Gammel Kongevej as much as the word written out does (#333),
    // `corso g garibaldi` Corso Giuseppe Garibaldi (#346), and `rue la fayette` Rue Lafayette.
    if (score < 0.5 && doc.country) {
      for (const name of names) {
        for (const spelled of [spelledAsNamed(indexed, name, doc.country), joinedAsNamed(indexed, name, doc.country)]) {
          if (spelled)
            score = Math.max(score, nameAgreement(spelled, [name], doc, onlyWhole))
        }
        for (const other of firstNamesAsNamed(indexed, name, doc.country))
          score = Math.max(score, nameAgreement(other, [name], doc, onlyWhole))
      }
    }
  }
  const ends = (text: string): boolean => names.some(n => text === n || text.endsWith(` ${n}`))
  const nameEndsQuery = ends(words.join(' ')) || ends(indexSpelling(words, doc.country).join(' '))
  const isNameAgain = (town: string): boolean => doc.kind !== 'place' && names.includes(town) && isTypedOnce(words, town) && !names.some(n => n !== town && nameInQuery(words, n))
  const named = (town: string): boolean => !isNameAgain(town) && (phraseInQuery(words, town, nameEndsQuery ? words.length : 0)
    || (!!doc.country && phraseInQuery(spelledAsNamed(words, town, doc.country) ?? [], town, nameEndsQuery ? words.length : 0)))
  const isBegun = (town: string): boolean => {
    const count = town.split(' ').length
    return named(town) && !phraseInQuery(words, town, count) && !(doc.country && phraseInQuery(spelledAsNamed(words, town, doc.country) ?? [], town, count))
  }
  const localities = doc.locality ?? []
  // After a town typed in full, `ma` is Massachusetts and begins no Mattapan: `main street boston ma` (#326).
  const last = words.at(-1) ?? ''
  const coded = doc.country ? regionsOfCode(last, doc.country) : []
  const isRegion = !!doc.country && [last, ...coded].some(region => doc.region?.includes(region))
  const begunByRegion = (town: string): boolean => isRegion && !phraseInQuery(words, town, town.split(' ').length)
    && localities.some(other => other !== town && phraseInQuery(words, other, other.split(' ').length))
  // Its own locality is the one it displays; the list's first entry when it has none.
  const own = doc.display?.locality ? foldText(doc.display.locality) : localities[0]
  // Boston in Indiana is not the town of `mian street boston ma`, which only an answer without a word typed can name (#326).
  const isElsewhere = coded.length > 0 && !!doc.region?.length && !isRegion && doc.kind !== 'place'
    && localities.some(town => ` ${words.slice(0, -1).join(' ')}`.endsWith(` ${town}`))
  if (isElsewhere)
    score += 0.25
  else if ((own && ((named(own) && !begunByRegion(own)) || (doc.kind !== 'place' && namedWithoutSite(words, own, names, doc)))) || cityOfRegion(doc).some(named))
    score += own && isBegun(own) && !cityOfRegion(doc).some(named) ? 0.5 - TOWN_BEGUN : 0.5
  else if (localities.some(l => l !== own && named(l)))
    score += 0.25
  else if (own && doc.kind !== 'place' && !nameEndsQuery && endsInMisspelt(words, own))
    score += MISSPELLED_TOWN * 0.5
  return isWholeName(words, names, doc) ? Math.max(score, WHOLE_NAME) : score
}

/**
 * What a street agrees at least whose name is all of the query (#301): more
 * than one with its type left out in a town that begins with the last word.
 * `regency ridge` is Regency Ridge, not Regency Court in Ridgecrest.
 */
const WHOLE_NAME = 0.95

function isWholeName(words: readonly string[], names: readonly string[], doc: { country?: string, kind?: StreetHit['document']['kind'] }): boolean {
  return doc.kind !== 'place' && words.length > 1 && (names.includes(words.join(' ')) || names.includes(indexSpelling(words, doc.country).join(' ')))
}

/**
 * Whether all of the query is a street's name, its last word still begun or not:
 * `rue de clich` is Rue de Clichy in Paris before Rue de Paris in Clichy, and
 * `oxford stre` Oxford Street before Oxford Avenue in St Albans. More than one
 * word, since one may as well begin a town.
 */
function beginsName(addressed: readonly string[], doc: StreetHit['document']): boolean {
  if (addressed.length < 2)
    return false
  const last = addressed.at(-1)!
  const mayGoOn = last.length >= MIN_BEGUN && !/\d/.test(last)
  const indexed = indexSpelling(addressed, doc.country)
  // Not one that goes on after a whole word: `oxford street` is no more Oxford Street North than before.
  return allNames(doc).some(name => [addressed, indexed].some((typed) => {
    const text = typed.join(' ')
    return name === text || (mayGoOn && name.startsWith(text) && name[text.length] !== ' ')
  }))
}

/** Fewer letters begin too many names, and may be a region (`via roma mi`). */
const MIN_BEGUN = 4

/**
 * Whether a street's name, its towns and its region are all the query says,
 * its house number aside. Only then has the engine nothing to add: of `main st
 * springfield il` the street in Massachusetts lacks a word.
 */
function isAllTyped(words: readonly string[], doc: StreetHit['document'], hasNumber: boolean): boolean {
  const own = doc.display?.locality ? foldText(doc.display.locality) : doc.locality[0] ?? ''
  const known = new Set([doc.name, ...(doc.name_alt ?? []), own, ...doc.locality, ...(doc.region ?? [])].flatMap(name => name.split(' ')))
  const profile = profileFor(doc.country)
  const links = linkWordsOf(profile?.languages ?? [])
  const indexed = indexSpelling(words, doc.country)
  // A type the register does not give the street (`c/ manacor`) says nothing against it: with another type its name would not agree.
  const left = words.filter((word, i) => !known.has(word) && !links.has(word) && !profile?.streetTypes.has(word) && !(i === 0 && profile?.openingTypes.has(word)) && !(indexed.length === words.length && known.has(indexed[i]!))
    && !(i === words.length - 1 && [own, ...doc.locality, ...(doc.region ?? [])].some(name => name.split(' ').some(part => part.startsWith(word)))))
  return left.length === 0 || (hasNumber && left.length === 1 && /^\d/.test(left[0]!))
}

/** The words of a query without those of a house number the fold took apart. */
function withoutNumber(words: readonly string[], number: string): readonly string[] {
  for (const form of numberWords(number)) {
    const at = words.findIndex((_, i) => form.every((word, j) => words[i + j] === word))
    if (at >= 0)
      return [...words.slice(0, at), ...words.slice(at + form.length)]
  }
  return words
}

/**
 * Words English has one street type for here, but which name different
 * streets: New York has a Lincoln Place and a Lincoln Plaza (#300).
 */
const PLACE_OR_PLAZA: ReadonlyMap<string, string> = new Map([['place', 'place'], ['pl', 'place'], ['plaza', 'plaza'], ['plz', 'plaza']])

/** What a Plaza loses when Place was typed, or the other way round: it stays in the answer, after the street typed. */
const OTHER_TYPE_TYPED = 0.2

/** Whether the query says Place and the street is a Plaza, or the other way round. */
export function namesOtherType(words: readonly string[], doc: Pick<StreetHit['document'], 'kind' | 'country' | 'display'>): boolean {
  if (doc.kind !== 'street' || !doc.display?.street || !profileFor(doc.country)?.languages.includes('en'))
    return false
  const types = (of: readonly string[]): Set<string> => new Set(of.map(word => PLACE_OR_PLAZA.get(word)).filter(type => type !== undefined))
  const typed = types(words)
  if (typed.size !== 1)
    return false
  const own = types(foldText(doc.display.street).split(' '))
  return own.size === 1 && !own.has([...typed][0]!)
}

/** The compass words of Canada's two languages, to the English letter: the west of Montréal is `ouest`, `o`, `west` and `w`. */
const CANADIAN_COMPASS: ReadonlyMap<string, string> = new Map([
  ...Object.entries(NORTH_AMERICAN_DIRECTIONALS).flatMap(([word, letter]) => [[word, letter], [letter, letter]] as const),
  ...Object.entries(FRENCH_DIRECTIONALS).flatMap(([word, letter]) => [word, letter].map(form => [form, letter === 'o' ? 'w' : letter] as const)),
])

/** Whether the query names one half of a Canadian street and this is the other: `saint catherine street west` is not rue Sainte-Catherine E (#315). */
function namesOtherHalf(words: readonly string[], doc: StreetHit['document']): boolean {
  if (doc.kind !== 'street' || doc.country !== 'CA')
    return false
  const own = CANADIAN_COMPASS.get(doc.name.split(' ').at(-1)!)
  const typed = new Set(words.slice(1).flatMap(word => CANADIAN_COMPASS.get(word) ?? []))
  return !!own && typed.size === 1 && !typed.has(own)
}

/** What a street loses for a small word typed that it does not have: enough to come after one that has it, and no more. */
const SMALL_WORD_LACKED = 0.01

/** Whether the query has a small word the street lacks: `rue de la piax` is Rue de la Paix before Rue Piat (#326). */
function lacksSmallWord(words: readonly string[], doc: StreetHit['document']): boolean {
  const links = linkWordsOf(profileFor(doc.country)?.languages ?? [])
  const typed = doc.kind === 'street' ? words.filter((word, i) => i > 0 && links.has(word)) : []
  if (!typed.length)
    return false
  const own = new Set([doc.name, ...(doc.name_alt ?? []), ...doc.locality].flatMap(name => name.split(' ')))
  return typed.some(word => !own.has(word))
}

/** What a document agrees with the query, less `OTHER_TYPE_TYPED` and `SMALL_WORD_LACKED` where they apply. */
function lessWhatDiffers(agrees: number, words: readonly string[], doc: StreetHit['document']): number {
  const left = agrees > OTHER_TYPE_TYPED && (namesOtherType(words, doc) || namesOtherHalf(words, doc)) ? agrees - OTHER_TYPE_TYPED : agrees
  return left > SMALL_WORD_LACKED && lacksSmallWord(words, doc) ? left - SMALL_WORD_LACKED : left
}

/**
 * How important a place must be to be what a person means by its bare name.
 * Uppsala, Cork and Eger are above it; every town called Street, Union,
 * Spring or Central is below, so "union" still offers streets.
 */
export const NAMED_CITY_IMPORTANCE = 600_000

/** Least letters of a region being typed after its town: `att` for Attica (#291). */
export const MIN_REGION_PREFIX = 3

/**
 * Where the blend of such a place starts: at the top of its tier. Its name is
 * typed in full and its region begun; a street of the town only starts with
 * the same letters, however important it is. Several still go by their blend.
 */
const BEFORE_REGION_BLEND = 0.99

/**
 * The folded names of the region a word is the code of in a country: `illinois`
 * for `il`, `bayern` and `bavaria` for `by`. None for a code that begins the
 * type of most streets, where only its towns have it: `magdeburg st` goes on
 * to a Straße.
 */
export function regionsOfCode(word: string, country: string): readonly string[] {
  const profile = profileFor(country)
  const code = profile?.regionCodes.get(word)
  if (!profile || code)
    return code && profile?.regions[code] ? [foldText(profile.regions[code])] : []
  const typed = word.toUpperCase()
  return profile.compoundSuffixes.some(type => type.startsWith(word)) ? [] : [...profile.regionNames[typed] ?? [], ...profile.townRegions[typed] ?? []].map(foldText)
}

/** Precomputed map from lower-case region or canton code to each country that uses it and its folded region names. */
const REGION_CODE_COUNTRIES: ReadonlyMap<string, ReadonlyArray<{ country: string, regions: readonly string[] }>> = (() => {
  const byCode = new Map<string, Array<{ country: string, regions: readonly string[] }>>()
  for (const profile of PROFILES) {
    const codes = new Set([
      ...Object.keys(profile.regions),
      ...Object.keys(profile.regionNames),
      ...Object.keys(profile.townRegions),
    ])
    for (const raw of codes) {
      const code = raw.toLowerCase()
      const regions = regionsOfCode(code, profile.code)
      if (!regions.length)
        continue
      const list = byCode.get(code)
      if (list) list.push({ country: profile.code, regions })
      else byCode.set(code, [{ country: profile.code, regions }])
    }
  }
  return byCode
})()

/** Countries whose region or canton code is `word`, narrowed to `countries` when specified (#460). */
export function countriesOfRegionCode(word: string, countries?: readonly string[]): ReadonlyArray<{ country: string, regions: readonly string[] }> {
  const all = REGION_CODE_COUNTRIES.get(word)
  if (!all?.length)
    return []
  if (!countries?.length)
    return all
  const allowed = new Set(countries.map(c => c.toUpperCase()))
  return all.filter(({ country }) => allowed.has(country))
}

/** What a place is called before its state: a big city also without `City`, as in `new york ny` (#449). */
function namesBeforeRegion({ name, name_alt, importance }: Pick<StreetHit['document'], 'name' | 'name_alt' | 'importance'>): string[] {
  const names = [name, ...(name_alt ?? [])]
  return importance < NAMED_CITY_IMPORTANCE ? names : names.flatMap(full => full.endsWith(' city') ? [full, full.slice(0, -' city'.length)] : [full])
}

/** Whether the query is a place's name, however small it is, and its region (`triesen triesen`), as far as it is typed (`rafina att`, #291), or its region's code (`chicago il`). */
function isPlaceBeforeRegion(queryText: string, doc: Pick<StreetHit['document'], 'kind' | 'name' | 'name_alt' | 'region' | 'country' | 'importance'>): boolean {
  return doc.kind === 'place' && namesBeforeRegion(doc).some((name) => {
    const rest = queryText.startsWith(`${name} `) ? queryText.slice(name.length + 1) : ''
    const coded = rest ? regionsOfCode(rest, doc.country) : []
    return !!doc.region?.some(region => coded.includes(region))
      || (/^[a-z]{2}/.test(rest) && !!doc.region?.some(region => region.startsWith(rest)))
  })
}

/** Whether the query is a known town and the code of its region: `york pa` is York in Pennsylvania, though there is a York Park (#454). */
function isKnownTownBeforeCode(queryText: string, doc: Pick<StreetHit['document'], 'kind' | 'name' | 'name_alt' | 'region' | 'country' | 'importance'>): boolean {
  if (doc.kind !== 'place' || doc.importance < KNOWN_TOWN_IMPORTANCE)
    return false
  const coded = regionsOfCode(queryText.slice(queryText.lastIndexOf(' ') + 1), doc.country)
  return !!doc.region?.some(region => coded.includes(region)) && namesBeforeRegion(doc).includes(queryText.slice(0, queryText.lastIndexOf(' ')))
}

/** Whether the query is, in full, the name of a big city or region, alone or followed by its region ("london", "london england"). */
export function isNamedCity(queryText: string, doc: Pick<StreetHit['document'], 'kind' | 'name' | 'name_alt' | 'region' | 'importance'>): boolean {
  if ((doc.kind !== 'place' && doc.kind !== 'region') || doc.importance < NAMED_CITY_IMPORTANCE)
    return false
  return [doc.name, ...(doc.name_alt ?? [])].some(name => queryText === name
    || (queryText.startsWith(`${name} `) && !!doc.region?.includes(queryText.slice(name.length + 1))))
}

/** Least letters of a big city that is still being typed: `mar` for Marseille, as many as `townsTyped` asks for. */
const MIN_CITY_PREFIX = 3

/** Whether a name has the words in full, one after the other. */
const hasWords = (doc: Pick<StreetHit['document'], 'name' | 'name_alt'>, words: string): boolean =>
  [doc.name, ...(doc.name_alt ?? [])].some(name => ` ${name} `.includes(` ${words} `))

/**
 * Whether the query's last word can only be the beginning of one: nothing
 * found has it in full after the word before it. `chicag` is, `main` and
 * `green` are not, for there is a Main Street and a Green Street. `san di` is,
 * though Lago Di Grata Circle in San Diego was found.
 */
function lastWordUnfinished(queryText: string, words: readonly string[], candidates: readonly RankCandidate[]): boolean {
  const last = words.at(-1)
  return !!last && queryText.length >= MIN_CITY_PREFIX && /^[^\d]+$/.test(last) && !candidates.some(c => hasWords(c.hit.document, words.slice(-2).join(' ')))
}

/** Whether the query is the beginning of a big city's name, for a query whose last word is unfinished (#297). */
function isCityBeingTyped(queryText: string, doc: Pick<StreetHit['document'], 'kind' | 'name' | 'name_alt' | 'importance'>): boolean {
  return doc.kind === 'place' && doc.importance >= NAMED_CITY_IMPORTANCE && [doc.name, ...(doc.name_alt ?? [])].some(name => name.startsWith(queryText))
}

/** A street this near to a town whose name it has is named after it: Triq il-Gudja leads to Gudja (#358). */
const NAMED_AFTER_TOWN_M = 10_000

/**
 * From here on a place is a town of some 7,000 people or more, or a village of
 * more: one that people mean by its name alone, whatever city has a street
 * named after it. Corso Lodi in Milan weighs more than Lodi (#447).
 */
const KNOWN_TOWN_IMPORTANCE = 470_000

/** Least letters of a town's name, or of a town and its region, that may have one wrong. */
const MIN_MISSPELT = 5

type Named = Pick<StreetHit['document'], 'kind' | 'name' | 'name_alt' | 'region' | 'country' | 'importance'>

const allNames = ({ name, name_alt }: Pick<Named, 'name' | 'name_alt'>): string[] => [name, ...(name_alt ?? [])]

/** Whether the query is a place's name with one letter wrong: `zejtuo` for Zejtun. */
function isMisspelt(queryText: string, doc: Named): boolean {
  return doc.kind === 'place' && queryText.length >= MIN_MISSPELT && allNames(doc).some(name => editDistance(queryText, name, 1) === 1)
}

/** Whether it is a place's name and its region with one letter wrong: `mirarndela braganca`. */
function isMisspeltBeforeRegion(queryText: string, doc: Named): boolean {
  return doc.kind === 'place' && queryText.length >= MIN_MISSPELT && allNames(doc).some(name => !!doc.region?.some(region => editDistance(queryText, `${name} ${region}`, 1) === 1))
}

/** Whether it is the beginning of a place's name: `san gil` for San Giljan. */
function isBegun(queryText: string, doc: Named): boolean {
  return doc.kind === 'place' && queryText.length >= MIN_CITY_PREFIX && allNames(doc).some(name => name.startsWith(queryText))
}

/** Whether the query can mean a place: by all of its name or the beginning, with its region or without, with a letter wrong or none. */
export function meansTown(queryText: string, doc: Named): boolean {
  return isCalled(queryText, doc) || isPlaceBeforeRegion(queryText, doc) || isBegun(queryText, doc) || isMisspelt(queryText, doc) || isMisspeltBeforeRegion(queryText, doc)
}

/** Whether nothing found has one of the query's words, in its name or where it lies: a letter in it is wrong. */
function hasStrangeWord(words: readonly string[], candidates: readonly RankCandidate[]): boolean {
  return words.some(word => !candidates.some(({ hit: { document: doc } }) =>
    [doc.name, ...(doc.name_alt ?? []), ...doc.locality, ...(doc.region ?? []), ...(doc.postcodes ?? [])].some(text => ` ${text} `.includes(` ${word} `))))
}

/**
 * How the places found are meant by a query that no place is called: begun,
 * or with a letter wrong, alone or before its region. Undefined when none is.
 */
function townMeant(queryText: string, words: readonly string[], candidates: readonly RankCandidate[], unfinished: boolean): { fits: (doc: Named) => boolean, withRegion: boolean } | undefined {
  const found = (means: (queryText: string, doc: Named) => boolean): boolean => candidates.some(({ hit }) => means(queryText, hit.document))
  if (found(isPlaceBeforeRegion))
    return undefined
  if (unfinished && found(isBegun))
    return { fits: doc => isBegun(queryText, doc), withRegion: false }
  if (!hasStrangeWord(words, candidates))
    return undefined
  if (found(isMisspeltBeforeRegion))
    return { fits: doc => isMisspeltBeforeRegion(queryText, doc), withRegion: true }
  return found(isMisspelt) ? { fits: doc => isMisspelt(queryText, doc), withRegion: false } : undefined
}

/** How far apart two streets that read the same may be to be shown as one: the two sides of a town, not two towns. */
const SAME_STREET_M = 10_000

/** What a street is shown as, when that is all there is to it: undefined for an address and for what is not a street. */
function streetLine(candidate: RankedCandidate): string | undefined {
  const doc = candidate.hit.document
  const resolution = candidate.resolution
  if (doc.kind !== 'street' || !doc.display?.street || (resolution && resolution.numberHit !== 'none'))
    return undefined
  return [doc.country, doc.display.street, doc.display.locality, doc.display.region, doc.display.postcode].map(part => foldText(part ?? '')).join('|')
}

/**
 * The first `limit` results, without a street that reads the same as a better
 * one close by (#306): a street is a document per stretch, and per
 * municipality it runs through, and nobody can choose between two equal lines.
 * An address keeps its own line, on whichever stretch its number is.
 */
function withoutTwins(ranked: readonly RankedCandidate[], limit: number): RankedCandidate[] {
  const kept: RankedCandidate[] = []
  const shown = new Map<string, RankedCandidate[]>()
  for (const candidate of ranked) {
    if (kept.length >= limit)
      break
    const line = streetLine(candidate)
    if (line !== undefined) {
      const same = shown.get(line) ?? []
      if (same.some(other => haversineMeters(other.hit.document.location, candidate.hit.document.location) <= SAME_STREET_M))
        continue
      shown.set(line, [...same, candidate])
    }
    kept.push(candidate)
  }
  return kept
}

/**
 * Whether the query is, in full, the name of a place. The small words that
 * only join where it lies may be left out or written out (#332): `krems donau`
 * is Krems an der Donau and `frankfurt an der oder` Frankfurt (Oder).
 */
export function isCalled(queryText: string, { kind, name, name_alt, country }: Pick<StreetHit['document'], 'kind' | 'name' | 'name_alt' | 'country'>): boolean {
  if (kind !== 'place')
    return false
  const names = [name, ...(name_alt ?? [])]
  if (names.includes(queryText))
    return true
  const languages = profileFor(country)?.languages ?? []
  const telling = tellingTownName(queryText, languages)
  return telling.includes(' ') && names.some(full => tellingTownName(full, languages) === telling)
}

/** Whether a place is a big city called what was typed and `City`: `new york` is New York City (#449), and `iowa` not Iowa City. */
function isCityOf(queryText: string, doc: Pick<StreetHit['document'], 'kind' | 'name' | 'name_alt' | 'importance'>): boolean {
  return doc.kind === 'place' && doc.importance >= NAMED_CITY_IMPORTANCE && allNames(doc).includes(`${queryText} city`)
}

/**
 * Whether the query is what people call a town whose official name adds where
 * it lies (#312): `krems` is Krems an der Donau and `kempten` Kempten (Allgäu),
 * but `spring` is not Spring Valley.
 */
export function goesBy(queryText: string, { kind, name, name_alt, country, display }: Pick<StreetHit['document'], 'kind' | 'name' | 'name_alt' | 'country' | 'display'>): boolean {
  if (kind !== 'place')
    return false
  const [shown, inBrackets] = (display?.locality ?? '').split('(')
  if (inBrackets && foldText(shown!) === queryText)
    return true
  const languages = profileFor(country)?.languages ?? []
  return [name, ...(name_alt ?? [])].some(full => full.startsWith(`${queryText} `) && saysWhereTownLies(full.slice(queryText.length + 1).split(' ')[0]!, languages))
}

/**
 * The town the query names in full, second at the latest (#310): `narbonne`
 * offers a Narbonne Avenue first, but never five of them without Narbonne. So
 * is the largest that goes by that name, unless a larger one has it in full
 * (#312): `alcala` is Alcalá de Henares before Alcalá del Río. Where none is
 * called so, neither is the largest one `meant`, begun or misspelt, left out:
 * `palm sp` was five streets called Palm Springs without the town (#343).
 */
function withNamedTown(ranked: RankedCandidate[], queryText: string, meant?: (doc: Named) => boolean): RankedCandidate[] {
  const called = ranked.find(({ hit }) => isCalled(queryText, hit.document))
    ?? (meant && ranked.filter(({ hit }) => meant(hit.document)).sort((a, b) => b.hit.document.importance - a.hit.document.importance)[0])
  const known = ranked.reduce<RankedCandidate | undefined>((largest, entry) =>
    goesBy(queryText, entry.hit.document) && !(largest && largest.hit.document.importance >= entry.hit.document.importance) ? entry : largest, undefined)
  const lifted = called ? secondAtLatest(ranked, called) : ranked
  return known && (!called || known.hit.document.importance > called.hit.document.importance) ? secondAtLatest(lifted, known) : lifted
}

/** How well the house number typed is on a street: on it, between two that are, or not known there. */
const NUMBER_FOUND = { exact: 2, interpolated: 1, none: 0 } as const

/**
 * Streets that have the name typed as another name, after the one of their
 * town that is really called so (#402): Ljubljana has a Šlajmerjeva ulica, and
 * its Ulica Marka Šlajmerja is found by that name too. Not when only the other
 * has the house number, nor across towns: Brussels' Rue Neuve is the
 * Nieuwstraat before that of a village. A part of the town counts as the town
 * unless it is typed: Tomšičeva ulica in Ljubljana comes before Ulica Mirka
 * Tomšiča in Ljubljana - Šmartno (#411).
 */
function afterOwnName(ranked: RankedCandidate[], words: readonly string[]): RankedCandidate[] {
  type Street = StreetHit['document']
  const town = (doc: Street): string => foldText(doc.display?.locality ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const isPartOf = (part: string, whole: string): boolean => whole !== '' && part.startsWith(`${whole} `) && !phraseInQuery(words, part, whole.split(' ').length)
  const sameTown = (a: Street, b: Street): boolean => a.country === b.country && (town(a) === town(b) || isPartOf(town(a), town(b)) || isPartOf(town(b), town(a)))
  const number = (entry: RankedCandidate): number => NUMBER_FOUND[entry.resolution?.numberHit ?? 'none']
  /** How well the best of the names is typed: 2 as it is written, 1 with a letter wrong (`slkjmerjeva`), 0 not at all. */
  const typed = (names: readonly string[], country: string): number => {
    const indexed = indexSpelling(words, country)
    if (names.some(name => phraseInQuery(words, name) || phraseInQuery(indexed, name)))
      return 2
    return names.some(name => phraseInQuery(spelledAs(indexed, name) ?? [], name)) ? 1 : 0
  }
  const own = (doc: Street): number => typed([doc.name, foldText(doc.display?.street ?? '')].filter(Boolean), doc.country)
  let order = ranked
  for (const entry of ranked) {
    const { document: doc } = entry.hit
    if (doc.kind !== 'street' || !doc.display?.locality)
      continue
    const byOther = typed(doc.name_alt ?? [], doc.country)
    if (byOther === 0 || own(doc) >= byOther)
      continue
    const at = order.indexOf(entry)
    const called = order.findIndex((other, i) => i > at && other.hit.document.kind === 'street' && sameTown(other.hit.document, doc) && number(other) >= number(entry) && own(other.hit.document) >= byOther)
    if (called < 0)
      continue
    entry.relevance = order[called]!.relevance
    order = [...order.slice(0, at), ...order.slice(at + 1, called + 1), entry, ...order.slice(called + 1)]
  }
  return order
}

/**
 * Streets of a town that is far larger somewhere else, after those of the
 * larger one: `oxford street london` is in England before Ontario, whose
 * register names the borough and not London (#462), and `main st boston` in
 * Massachusetts before the hamlet in Indiana (#326). Only for a street with its name
 * typed in full that has every other word typed too, and the house number at
 * least as well.
 */
function afterFarLargerTown(ranked: RankedCandidate[], words: readonly string[], isAll: (doc: StreetHit['document']) => boolean, isInFarLarger: NonNullable<RankContext['isInFarLarger']>): RankedCandidate[] {
  const ending = ` ${words.join(' ')}`
  // Still being typed as well: `oxford street lond`.
  const last = words.at(-1)!
  // Oxford Street is in the City of Westminster, whose region is London.
  const townsOf = (doc: StreetHit['document']): string[] => [...doc.locality, ...cityOfRegion(doc)]
  const townOf = (doc: StreetHit['document']): string | undefined => doc.kind === 'street' ? townsOf(doc).find(town => ending.endsWith(` ${town}`) || (last.length >= MIN_CITY_PREFIX && town.startsWith(last))) : undefined
  const number = (entry: RankedCandidate): number => NUMBER_FOUND[entry.resolution?.numberHit ?? 'none']
  const isTyped = (doc: StreetHit['document']): boolean => isAll(doc) && allNames(doc).some(name => phraseInQuery(words, name) || phraseInQuery(indexSpelling(words, doc.country), name))
  const order = [...ranked]
  for (const entry of ranked) {
    const { document: doc } = entry.hit
    const town = townOf(doc)
    if (!town || !isTyped(doc))
      continue
    const at = order.indexOf(entry)
    const before = order.findIndex((other, i) => i < at && townOf(other.hit.document) === town
      && number(entry) >= number(other) && isInFarLarger(town, doc, other.hit.document))
    if (before < 0)
      continue
    entry.relevance = order[before]!.relevance
    order.splice(at, 1)
    order.splice(before, 0, entry)
  }
  return order
}

function secondAtLatest(ranked: RankedCandidate[], entry: RankedCandidate): RankedCandidate[] {
  const at = ranked.indexOf(entry)
  if (at < 2)
    return ranked
  const town = ranked[at]!
  town.relevance = ranked[1]!.relevance
  return [ranked[0]!, town, ...ranked.slice(1, at), ...ranked.slice(at + 1)]
}

export function rank(candidates: readonly RankCandidate[], ctx: RankContext): RankedCandidate[] {
  const limit = Math.max(0, ctx.limit)
  if (candidates.length === 0 || limit === 0)
    return []

  const w = ctx.weights ? { ...DEFAULT_RANK_WEIGHTS, ...ctx.weights } : DEFAULT_RANK_WEIGHTS
  const buckets = w.buckets
  const maxBucket = buckets - 1
  const invTiers = 1 / (buckets * 2)
  const invLogCeiling = 1 / Math.log1p(w.importanceCeiling)
  const invHalfMeters = 1 / (w.distanceHalfKm * 1000)
  const { hasNumber, hasProximity, debug } = ctx
  const words = ctx.queryText ? ctx.queryText.split(' ').filter(Boolean) : []
  const addressed = ctx.number ? withoutNumber(words, ctx.number) : words
  const hasQuery = words.length > 0
  const queryText = words.join(' ')
  const unfinished = !hasNumber && lastWordUnfinished(queryText, words, candidates)
  // `baden baden` is Baden-Baden where there is one, not Baden in Baden-Württemberg.
  const isPlaceName = !hasNumber && candidates.some(({ hit }) => isCalled(queryText, hit.document))
  // `carson` is Carson, California. York, Nebraska is called New York only by another name, and gives way to the city.
  const isTown = candidates.some(({ hit }) => hit.document.kind === 'place' && hit.document.name === queryText && hit.document.importance >= KNOWN_TOWN_IMPORTANCE)
  const isCity = isPlaceName && !isTown && candidates.some(({ hit }) => isCityOf(queryText, hit.document))
  // Two letters begin a region, or the next word of a street's name: `regent st` is Regent Street, not a Regent in Staffordshire.
  const goesOn = !isPlaceName && words.at(-1)?.length === 2 && candidates.some(({ hit: { document: doc } }) => doc.kind === 'street' && allNames(doc).some(name => ` ${name}`.includes(` ${queryText}`)))
  const isTownTyped = (doc: StreetHit['document']): boolean => !!ctx.town && (isCalled(ctx.town, doc) || isPlaceBeforeRegion(ctx.town, doc))
  const isBeforeRegion = (doc: StreetHit['document']): boolean => isTownTyped(doc) || (isPlaceName ? (isCity ? isCityOf(queryText, doc) : isCalled(queryText, doc)) : (!goesOn || isKnownTownBeforeCode(queryText, doc)) && isPlaceBeforeRegion(queryText, doc))
  // The town begun or misspelt, where none is called what was typed.
  const meant = isPlaceName || hasNumber ? undefined : townMeant(queryText, words, candidates, unfinished)
  const isTop = (doc: StreetHit['document']): boolean => isBeforeRegion(doc) || !!meant?.fits(doc)
  // `runkels triesen` is the street Runkels in Triesen before the part of Triesen around it: Liechtenstein's streets have no type (#411).
  const isStreetAndTown = candidates.some((candidate) => {
    const { kind, name, locality } = candidate.hit.document
    return kind === 'street' && locality.some(town => town !== name && queryText === `${name} ${town}`)
  })
  /** Whether a place is all the query says, with its region begun or not: `mertola be` is Mértola in Beja, not Rua Mértola in a village there (#413). */
  const isAllOfPlace = (doc: StreetHit['document']): boolean => !!meant?.fits(doc) || isTownTyped(doc) || (!isPlaceName && !isStreetAndTown && isBeforeRegion(doc))
  const towns = isPlaceName || meant ? candidates.map(({ hit }) => hit.document).filter(isTop) : []
  const townNames = meant ? [...new Set(towns.flatMap(allNames))] : [queryText]
  /**
   * Whether a street leads to the town: it is near, and has the town's name
   * beside other words. Triq il-Gudja comes after Gudja, while Piccadilly
   * comes before the part of town that is called so too.
   */
  const leadsToTown = (doc: StreetHit['document']): boolean => towns.some(town => town.country === doc.country
    && allNames(town).some(name => doc.name !== name && allNames(doc).some(own => ` ${own} `.includes(` ${name} `)))
    && haversineMeters(town.location, doc.location) <= NAMED_AFTER_TOWN_M)
  /** The most important town typed of each country, and how near the user is to one. */
  const townImportance = new Map<string, number>()
  for (const { country, importance } of towns) townImportance.set(country, Math.max(importance, townImportance.get(country) ?? 0))
  const townDistance = Math.min(...candidates.filter(({ hit }) => towns.includes(hit.document)).map(({ hit }) => hit.distanceMeters ?? Number.POSITIVE_INFINITY))
  /**
   * Whether the town says more than a street of its name somewhere else:
   * Clichy comes before Allée Clichy in Domont and Fgura before Sqaq il-Fgura
   * on the other island, while Rua Falcão in Porto comes before a hamlet. A
   * street nearer to the user than the town may be the one meant, and one
   * called just what the town is has to weigh less than it.
   */
  const isLessThanTown = ({ document: doc, distanceMeters }: StreetHit): boolean => (doc.importance < (townImportance.get(doc.country) ?? 0)
    || (isPlaceName && (townImportance.get(doc.country) ?? 0) >= KNOWN_TOWN_IMPORTANCE && !allNames(doc).some(name => townNames.includes(name))))
    && !(hasProximity && distanceMeters !== undefined && distanceMeters < townDistance)
  /** A street that only lies in the town typed, or has a part of its name, comes after the town. */
  const isNamedSo = (hit: StreetHit): boolean => allNames(hit.document).some(own => townNames.some(name => ` ${own} `.includes(` ${name} `)) || (!!meant && ` ${own}`.includes(` ${queryText}`))) && !leadsToTown(hit.document) && !isLessThanTown(hit)
  const withStreets = (hit: StreetHit): boolean => {
    const doc = hit.document
    if (doc.kind !== 'street')
      return (!isPlaceName && isBeforeRegion(doc)) || !!(meant?.withRegion && meant.fits(doc)) || isNamedCity(queryText, doc) || (!isPlaceName && unfinished && isCityBeingTyped(queryText, doc))
    return isPlaceName || (meant && !meant.withRegion) ? isNamedSo(hit) : true
  }
  const otherWords = ctx.otherTexts?.map(text => text?.split(' '))
  /** The words a hit has to agree with: the query's, or those of the other spelling that found it. */
  const wordsFor = (hypothesis: number | undefined): readonly string[] => (hypothesis === undefined ? undefined : otherWords?.[hypothesis]) ?? words
  const wImportance = w.importance
  const wNumber = hasNumber ? w.number : 0
  const wDistance = hasProximity ? w.distance : 0
  const wAgreement = hasQuery ? w.agreement : 0
  const totalWeight = wImportance + wNumber + wDistance + wAgreement
  const invTotalWeight = totalWeight > 0 ? 1 / totalWeight : 0
  const debugShares = debug ? blendShares(w, hasNumber, hasProximity, hasQuery) : undefined
  const best = new Map<string, RankedCandidate>()

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!
    const doc = c.hit.document
    let bucket = Math.floor(c.hit.textScore * buckets)
    if (bucket < 0) bucket = 0
    else if (bucket > maxBucket) bucket = maxBucket
    const isPlace = doc.kind !== 'street'
    const beforeRegion = isPlace && isTop(doc)
    const begun = !isPlace && hasQuery && beginsName(addressed, doc)
    const agrees = hasQuery ? Math.max(agreementOf(wordsFor(c.hypothesis), doc), begun ? WHOLE_NAME : 0) : 0
    // A street that is all the query says matches it fully, whatever the engine makes of it:
    // `rue de clichy paris` is not Rue de Paris in Clichy.
    if (isPlace ? isAllOfPlace(doc) : begun || (agrees >= 1 - TOWN_BEGUN && isAllTyped(addressed, doc, hasNumber))) bucket = maxBucket
    const tier = bucket * 2 + (withStreets(c.hit) ? 1 : 0)
    const number = hasNumber && !isPlace ? numberScore(c, agrees, wordsFor(c.hypothesis), begun) : 0
    const agreement = lessWhatDiffers(agrees, words, doc)
    const d = c.hit.distanceMeters
    const distance = hasProximity && d !== undefined ? 1 / (1 + d * invHalfMeters) : 0
    const imp = doc.importance > 0 ? doc.importance : 0
    let importance = Math.log1p(imp) * invLogCeiling
    if (importance > 1) importance = 1
    const weighted = wImportance * importance + wNumber * number + wDistance * distance + wAgreement * agreement
    let blend = invTotalWeight > 0 ? weighted * invTotalWeight : 0
    if (beforeRegion) blend = BEFORE_REGION_BLEND + blend * (1 - BEFORE_REGION_BLEND)
    // The blend fills [0, 1) inside its tier, so tiers never overlap.
    const clampedBlend = blend < 0.999999 ? blend : 0.999999
    const relevance = (tier + clampedBlend) * invTiers
    const id = candidateId(c)
    const prev = best.get(id)
    if (!prev || relevance > prev.relevance) {
      const entry: RankedCandidate = { hit: c.hit, id, relevance }
      if (c.resolution !== undefined) entry.resolution = c.resolution
      if (c.numberUnknown) entry.numberUnknown = true
      if (c.unit !== undefined) entry.unit = c.unit
      if (c.hypothesis !== undefined) entry.hypothesis = c.hypothesis
      best.set(id, entry)
    }
  }
  let out = [...best.values()]
  // On a tie, a name typed as it is beats one read with its compass word
  // left out ("durham road" is Durham Road, then Durham Road South); only
  // ties, so leaving out the compass word never costs a street its place.
  const typedAsIs = new Map<RankedCandidate, number>()
  const asIs = (r: RankedCandidate): number => {
    let v = typedAsIs.get(r)
    if (v === undefined) {
      v = hasQuery && nameTypedAsIs(wordsFor(r.hypothesis), r.hit.document) ? 1 : 0
      typedAsIs.set(r, v)
    }
    return v
  }
  out.sort((a, b) => b.relevance - a.relevance || asIs(b) - asIs(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  if (hasQuery)
    out = afterOwnName(out, words)
  if (hasQuery && ctx.isInFarLarger && !hasProximity)
    out = afterFarLargerTown(out, words, doc => isAllTyped(addressed, doc, hasNumber), ctx.isInFarLarger)
  const sliced = ctx.shown ? withoutTwins(hasNumber ? out : withNamedTown(out, queryText, meant?.fits), limit) : out.length > limit ? out.slice(0, limit) : out
  if (debug) {
    for (let i = 0; i < sliced.length; i++) {
      const entry = sliced[i]!
      const doc = entry.hit.document
      let bucket = Math.floor(entry.hit.textScore * buckets)
      if (bucket < 0) bucket = 0
      else if (bucket > maxBucket) bucket = maxBucket
      const isPlace = doc.kind !== 'street'
      const beforeRegion = isPlace && isTop(doc)
      const begun = !isPlace && hasQuery && beginsName(addressed, doc)
      const agrees = hasQuery ? Math.max(agreementOf(wordsFor(entry.hypothesis), doc), begun ? WHOLE_NAME : 0) : 0
      if (isPlace ? isAllOfPlace(doc) : begun || (agrees >= 1 - TOWN_BEGUN && isAllTyped(addressed, doc, hasNumber))) bucket = maxBucket
      const tier = bucket * 2 + (withStreets(entry.hit) ? 1 : 0)
      const number = hasNumber && !isPlace ? numberScore(entry, agrees, wordsFor(entry.hypothesis), begun) : 0
      const agreement = lessWhatDiffers(agrees, words, doc)
      const d = entry.hit.distanceMeters
      const distance = hasProximity && d !== undefined ? 1 / (1 + d * invHalfMeters) : 0
      const imp = doc.importance > 0 ? doc.importance : 0
      let importance = Math.log1p(imp) * invLogCeiling
      if (importance > 1) importance = 1
      const weighted = wImportance * importance + wNumber * number + wDistance * distance + wAgreement * agreement
      let blend = invTotalWeight > 0 ? weighted * invTotalWeight : 0
      if (beforeRegion) blend = BEFORE_REGION_BLEND + blend * (1 - BEFORE_REGION_BLEND)
      entry.parts = { bucket, tier, number, distance, importance, agreement, blend, shares: debugShares! }
    }
  }
  return sliced
}
