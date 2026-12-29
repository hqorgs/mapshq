/**
 * Token classifier (#47). A pure function of a tokenized query and one
 * country profile: no I/O, no module-level mutable state.
 *
 * Every token gets candidate classes with a confidence instead of one forced
 * class: a five-digit token in France is a postcode or a house number, a
 * trailing `st` that is still being typed is a word or a street type. The
 * hypothesis builder (#48) decides.
 */

import type { CountryProfile } from '../CountryProfile'
import type { Candidate, ClassifiedQuery, ClassifiedToken, HouseNumber, Token, TokenizedQuery } from './types'
import { canonicalSingleWord, pairType } from '../CountryProfile'
import { isCanadianRoadKind } from '../canadianRoads'
import { foldText } from '../normalize'
import { isRoadKind } from '../numberedRoads'
import { isNamedBehindType, linkWordsOf, NORTH_AMERICAN_DIRECTIONALS, STREET_TYPES } from '../profiles/languages'
import { isGridNumber, isVerbatimNumber } from './numberParts'

const ORDINAL_SUFFIXES = new Set(['st', 'nd', 'rd', 'th'])
const LETTER = /^[a-z]$/
const FRACTION = /^\d\/\d$/
const PREFIX_POSTCODE = /^([a-z]{1,3})-(\d+)$/
const POSTCODE_SEP = /-/g
const HAS_LETTER = /[a-z]/
const ALNUM_NUMBER = /^(\d+)([a-z]{1,6})$/
const COMPOUND_NUMBER = /^(\d+)([a-z]?(?:[/-]\d+[a-z]?)+|[a-z]-[a-z]{1,4}|[a-z]?-[a-z]{1,2}\d{1,4}[a-z]?|[a-z]{0,2}\.\d{1,2}|[a-z]? k-\d{1,3})$/
const ORDINAL_TOKEN = /^\d+(?:st|nd|rd|th)$/
const UNIT_VALUE = /\d|^[a-z]$/

function sortCandidates(candidates: Candidate[]): Candidate[] {
  if (candidates.length > 1)
    candidates.sort((a, b) => b.confidence - a.confidence)
  return candidates
}

function singleClassified(token: Token, candidates: Candidate[]): ClassifiedToken {
  return {
    text: token.text,
    raw: token.raw,
    shape: token.shape,
    segment: token.segment,
    span: [token.index, token.index],
    partial: token.partial,
    candidates: sortCandidates(candidates),
  }
}

function merged(tokens: readonly Token[], text: string, candidates: Candidate[]): ClassifiedToken {
  const first = tokens[0]!
  const last = tokens[tokens.length - 1]!
  return {
    text,
    raw: tokens.length === 2 ? `${first.raw} ${last.raw}` : tokens.map(t => t.raw).join(' '),
    shape: first.shape,
    segment: first.segment,
    span: [first.index, last.index],
    partial: last.partial,
    candidates: sortCandidates(candidates),
  }
}

/** Strip a declared country prefix (`l-1234`) and the separators of a postcode token. */
function compactPostcodeToken(text: string, profile: CountryProfile): { compact: string, prefixed: boolean } {
  if (text.includes('-')) {
    const prefix = PREFIX_POSTCODE.exec(text)
    if (prefix && profile.postcode.prefixes.includes(prefix[1]!))
      return { compact: prefix[2]!, prefixed: true }
    return { compact: text.replace(POSTCODE_SEP, ''), prefixed: false }
  }
  return { compact: text, prefixed: false }
}

function postcodeCandidate(token: Token, profile: CountryProfile): Candidate | undefined {
  // Plain word tokens cannot be postcodes (every postcode contains at least one digit).
  if (token.shape === 'word')
    return undefined
  // No country writes a slash in a postcode: `736/17` is a house number, not 736 17 (#241).
  if (token.text.includes('/'))
    return undefined
  const { compact, prefixed } = compactPostcodeToken(token.text, profile)
  const p = profile.postcode
  // Only Poland, Portugal and the ZIP+4 have a hyphen inside, always in one place: `62-308` in Kaunas is a house and its flat (#363).
  const [, before, after] = /^(\d+)-(\d+)$/.exec(token.text) ?? []
  if (before && !(p.parts?.[0].test(before) && (token.partial || p.parts[1].test(after!))))
    return undefined
  if (p.full.test(compact)) {
    const lettered = HAS_LETTER.test(compact)
    const confidence = prefixed || lettered ? 0.95 : compact.length >= 5 ? 0.8 : compact.length === 4 ? 0.6 : 0.5
    return { class: 'postcode', confidence, value: compact }
  }
  if (p.parts?.[0].test(compact))
    return { class: 'postcode', confidence: HAS_LETTER.test(compact) ? 0.6 : 0.3, value: compact }
  if (token.partial && p.partial.test(compact))
    return { class: 'postcode', confidence: 0.3, value: compact }
  return undefined
}

/** The letters after a number as they were typed, where the fold took a mark or an alphabet from them: the `đ` of `2đ` is not a `d` (#295). */
function typedLetters(raw: string, folded: string): string {
  const letters = /^\d*(\p{L}+)$/u.exec(raw.normalize('NFC').toLowerCase())?.[1]
  return letters && foldText(letters) === folded ? letters : folded
}

function numberCandidate(token: Token): Candidate | undefined {
  const { text, shape } = token
  if (shape === 'number') {
    if (text.length > 1 && text.charCodeAt(0) === 48 /* '0' */)
      return undefined
    const confidence = text.length <= 4 ? 0.9 : text.length === 5 ? 0.6 : 0.1
    return { class: 'number', confidence, houseNumber: { number: text, suffix: '' } }
  }
  if (shape === 'alnum') {
    const lettered = ALNUM_NUMBER.exec(text)
    if (lettered && lettered[1]!.charCodeAt(0) !== 48) {
      const ordinal = ORDINAL_SUFFIXES.has(lettered[2]!)
      return { class: 'number', confidence: ordinal ? 0.3 : 0.9, houseNumber: { number: lettered[1]!, suffix: typedLetters(token.raw, lettered[2]!) } }
    }
    return undefined
  }
  if (shape === 'compound') {
    if (isVerbatimNumber(text))
      return { class: 'number', confidence: 0.9, houseNumber: { number: '', suffix: text } }
    const joined = COMPOUND_NUMBER.exec(text)
    if (joined && joined[1]!.charCodeAt(0) !== 48)
      return { class: 'number', confidence: FRACTION.test(text) ? 0.2 : 0.8, houseNumber: { number: joined[1]!, suffix: joined[2]! } }
  }
  return undefined
}

function addWordCandidates(token: Token, profile: CountryProfile, out: Candidate[]): void {
  let strongest = 0
  for (let i = 0; i < out.length; i++) {
    if (out[i]!.confidence > strongest)
      strongest = out[i]!.confidence
  }
  if (token.shape === 'word') {
    const type = profile.streetTypes.get(token.text)
    if (type !== undefined) {
      const conf = token.partial ? 0.3 : 0.8
      out.push({ class: 'streetType', confidence: conf, value: type })
      if (conf > strongest) strongest = conf
    }
    const region = profile.regionCodes.get(token.text)
    if (region !== undefined) {
      const conf = token.partial ? 0.2 : 0.5
      out.push({ class: 'regionCode', confidence: conf, value: region })
      if (conf > strongest) strongest = conf
    }
  }
  if (token.shape === 'word' || token.shape === 'alnum') {
    const value = token.partial ? token.text : canonicalSingleWord(token.text, profile)
    const ordinal = token.shape === 'alnum' && ORDINAL_TOKEN.test(token.text)
    out.push({ class: 'word', confidence: ordinal ? 0.7 : strongest ? Math.max(0.2, 1 - strongest) : 0.9, value })
  }
}

/** `n° 5`, `№ 5`: a sign in every language, where `N 10` may be a road. */
const NUMBER_SIGN = /^(?:n[°º˚]\.?|№)$/i

/** Candidates for one token on its own. */
function single(token: Token, profile: CountryProfile): Candidate[] {
  if (token.shape === 'sign')
    return [{ class: 'unit', confidence: 0.9, role: 'designator' }]
  const out: Candidate[] = []
  const postcode = postcodeCandidate(token, profile)
  if (postcode)
    out.push(postcode)
  const number = numberCandidate(token)
  if (number)
    out.push(number)
  if (token.shape === 'word') {
    if (profile.units.has(token.text))
      out.push({ class: 'unit', confidence: token.partial ? 0.3 : 0.7, role: 'designator' })
    if (profile.numberMarkers.has(token.text) || NUMBER_SIGN.test(token.raw))
      out.push({ class: 'number', confidence: 0.4, role: 'marker' })
  }
  addWordCandidates(token, profile, out)
  // Whatever nothing above recognises is still text to look for: a compound
  // that is neither a house number nor this country's postcode (`05-07`,
  // `D-54290` in a query outside Germany). Every token keeps a candidate.
  if (!out.length)
    out.push({ class: 'word', confidence: 0.9, value: token.text })
  return out
}

/** Join a postcode written in two parts (`SW1A 2AA`, `K1A 0B1`, `1012 AB`, `110 00`). */
function joinPostcode(a: Token, b: Token | undefined, profile: CountryProfile): ClassifiedToken | undefined {
  const parts = profile.postcode.parts
  if (!parts || !b || a.segment !== b.segment || a.shape === 'compound' || b.shape === 'compound')
    return undefined
  if (!parts[0].test(a.text))
    return undefined
  const compact = a.text + b.text
  if (parts[1].test(b.text) && profile.postcode.full.test(compact))
    return merged([a, b], `${a.text} ${b.text}`, [{ class: 'postcode', confidence: 0.95, value: compact }])
  // Still typing the second half: only lettered codes are distinctive enough to join early.
  if (b.partial && /[a-z]/.test(compact) && profile.postcode.partial.test(compact))
    return merged([a, b], `${a.text} ${b.text}`, [{ class: 'postcode', confidence: 0.6, value: compact }])
  return undefined
}

const FRENCH_TYPES: ReadonlySet<string> = new Set(STREET_TYPES.flatMap(type => type.forms.fr ?? []))
const ENGLISH_TYPES: ReadonlySet<string> = new Set(STREET_TYPES.flatMap(type => type.forms.en ?? []))

/** Letters after a house number that begin no name: not a compass word, nor the `D` of D'Arcy, the `L` of L'Enfant or the `O` of O'Connor. */
const NUMBER_LETTER = /^[abc]$/

/**
 * Whether the letter between a leading number and `next` belongs to the
 * number (#308): `12 B rue Pasteur`, `12 A Baker Street`. The street is
 * called by the letter where an English type follows it (`100 B Street`), and
 * a French type opens the street's name, so any letter before it is the number's.
 */
function isLetterOfNumber(letter: string, next: Token | undefined, profile: CountryProfile): boolean {
  if (!next || next.partial || next.shape !== 'word' || next.text.length < 2)
    return false
  if (profile.languages.includes('fr') && FRENCH_TYPES.has(next.text) && !(profile.languages.includes('en') && ENGLISH_TYPES.has(next.text)))
    return true
  return NUMBER_LETTER.test(letter) && !profile.streetTypes.has(next.text) && !linkWordsOf(profile.languages).has(next.text)
}

/** A compass letter and the words it stands for at the start of a street's name. */
const COMPASS: ReadonlyMap<string, string> = new Map(Object.entries(NORTH_AMERICAN_DIRECTIONALS).map(([word, letters]) => [letters, word]))

/**
 * The house number to look for on a street: without a letter typed apart that
 * opens the street's own name (`HouseNumber.apart`). A query read by the rules
 * of a country that writes `616 s` for house 616s can find an American street,
 * where the letter is the direction (#422).
 */
export function numberOnStreet(houseNumber: HouseNumber, names: readonly string[], country: string): string {
  const direction = COMPASS.get(houseNumber.suffix)
  const ofName = houseNumber.apart && ((country === 'US' && !!direction) || names.some((name) => {
    const text = foldText(name)
    return text.startsWith(`${houseNumber.suffix} `) || (country === 'CA' && !!direction && text.startsWith(`${direction} `))
  }))
  return ofName ? houseNumber.number : houseNumber.number + houseNumber.suffix
}

/**
 * Whether a letter hyphened to a number makes a house number of the two where
 * numbers come first (#422): `111-A Main Street`, and `Branimirova Obala 111-A`
 * from abroad. `Highway 71-B` is a road.
 */
function isHyphenedLetter(a: Token, b: Token, c: Token | undefined, before: readonly ClassifiedToken[], profile: CountryProfile): boolean {
  if (!b.hyphened)
    return false
  if (a.index === 0)
    return c?.segment === a.segment
  const words = before.filter(token => token.segment === a.segment).map(token => token.text)
  return c?.segment !== a.segment && !!words.length && !profile.streetTypes.has(words.at(-1)!) && !isRoadKind(words) && !isCanadianRoadKind(words)
}

/** Two letters a register gives one house, next to each other and no word of their own. */
const LETTER_PAIR = /^(?:ab|bc)$/

/** Join a house number and its suffix written apart (`12 a`, `12 bis`, `12 1/2`). */
function joinHouseNumber(a: Token, b: Token | undefined, c: Token | undefined, before: readonly ClassifiedToken[], profile: CountryProfile): ClassifiedToken | undefined {
  if (!b || a.shape !== 'number' || a.segment !== b.segment || (a.text.length > 1 && a.text.startsWith('0')))
    return undefined
  // `42, 15005 A Coruña`: a postcode opens this part, and the letter the town (#363).
  if (a.segment > 0 && a.text.length >= 5 && profile.postcode.full.test(a.text) && c?.segment === a.segment && c.shape === 'word')
    return undefined
  const fraction = b.shape === 'compound' && FRACTION.test(b.text)
  const suffixWord = b.shape === 'word' && profile.numberSuffixes.has(b.text)
  // A lone letter after the number is a suffix only where the number follows the street;
  // in number-first countries it may start the street (`12 N Main St`, `isLetterOfNumber`).
  // The `'s` of `'s-Hertogenbosch` opens the town's name.
  const letter = b.shape === 'word' && !b.opensName && LETTER.test(b.text) && !profile.streetTypes.has(b.text) && !profile.units.has(b.text)
    && (profile.numberPosition === 'last' || isHyphenedLetter(a, b, c, before, profile) || (a.index === 0 && isLetterOfNumber(b.text, c?.segment === a.segment ? c : undefined, profile)))
  // `62 AB`: a house over two numbers of its own. Written out, before a comma, the postcode or the end.
  const pair = b.shape === 'word' && !b.partial && LETTER_PAIR.test(b.text) && profile.numberPosition === 'last' && !profile.regionCodes.has(b.text)
    && !profile.streetTypes.has(b.text) && !profile.units.has(b.text) && (!c || c.segment !== b.segment || c.shape === 'number')
  if (!fraction && !suffixWord && !letter && !pair)
    return undefined
  const houseNumber: HouseNumber = {
    number: a.text,
    suffix: fraction ? ` ${b.text}` : typedLetters(b.raw, b.text),
    ...(letter && !b.hyphened && (profile.numberPosition !== 'last' || (a.index === 0 && c?.segment === a.segment)) ? { apart: true } : {}),
  }
  return merged([a, b], `${a.text} ${b.text}`, [{ class: 'number', confidence: 0.9, houseNumber }])
}

/** Join a street type written as two words by the fold (`p zza`, `c so`, `v le`). */
function joinStreetType(a: Token, b: Token | undefined, opens: boolean, profile: CountryProfile): ClassifiedToken | undefined {
  if (!b || b.partial || a.segment !== b.segment)
    return undefined
  const type = pairType(a.text, b.text, opens, profile)
  if (type === undefined)
    return undefined
  return merged([a, b], `${a.text} ${b.text}`, [
    { class: 'streetType', confidence: 0.8, value: type },
    { class: 'word', confidence: 0.2, value: type },
  ])
}

/**
 * `rm 620 austin` and `1200 rm 620`: Texas' Ranch to Market roads, not a room
 * (#411). A room has a house number or a street's type after it, or a street
 * before it.
 */
function readRanchRoads(tokens: ClassifiedToken[], profile: CountryProfile): void {
  const at = tokens[0]?.candidates[0]?.class === 'number' ? 1 : 0
  const [road, number, ...after] = tokens.slice(at)
  if (road?.text !== 'rm' || number?.segment !== road.segment || !/^\d{1,4}$/.test(number.text)
    || after.some(token => /^\d{1,4}[a-z]?$/.test(token.text) || (profile.streetTypes.has(token.text) && token.text !== 'rd' && token.text !== 'road')))
    return
  road.candidates.splice(0, road.candidates.length, { class: 'word', confidence: 0.9, value: road.text })
}

/** Least letters of a unit word that a street is called after: `scala` and `sala`, not `esc` or `int`. */
const MIN_NAMING_UNIT = 4

/**
 * Streets called after stairs, doors and halls. Behind the words that lead on
 * to a name a unit word is that name: Rue de l'Escalier in Brussels, Via della
 * Scala in Florence. So it is right behind a street type that the name
 * follows: Rue Porte Dijeaux, Via Scala. A flat has a number in front of it.
 */
function readStreetsOfUnits(tokens: ClassifiedToken[], profile: CountryProfile): void {
  let links: ReadonlySet<string> | undefined
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!
    const before = tokens[i - 1]!
    if (token.shape !== 'word' || before.segment !== token.segment || token.text.length < MIN_NAMING_UNIT || !profile.units.has(token.text))
      continue
    links ??= linkWordsOf(profile.languages)
    const opens = profile.streetTypes.has(before.text) && isNamedBehindType(token.text, profile.languages) && !tokens.slice(0, i - 1).some(other => other.shape === 'word')
    if (!links.has(before.text) && !opens)
      continue
    token.candidates.splice(0, token.candidates.length, ...token.candidates.filter(c => c.class !== 'unit'))
    const word = token.candidates.find(c => c.class === 'word')
    if (word)
      word.confidence = 0.9
    sortCandidates(token.candidates)
  }
}

export function classify(query: TokenizedQuery, profile: CountryProfile): ClassifiedQuery {
  const { tokens } = query
  const out: ClassifiedToken[] = []

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    const next = tokens[i + 1]
    const joined = joinPostcode(token, next, profile) ?? joinHouseNumber(token, next, tokens[i + 2], out, profile) ?? joinStreetType(token, next, !out.some(before => before.shape === 'word'), profile)
    if (joined) {
      out.push(joined)
      i++
      continue
    }
    out.push(singleClassified(token, single(token, profile)))
  }

  readStreetsOfUnits(out, profile)

  if (profile.code === 'US') {
    readRanchRoads(out, profile)
    const [first, second] = out
    if (first && first.segment === second?.segment && isGridNumber(first.text, second.text))
      first.candidates.unshift({ class: 'number', confidence: 0.95, houseNumber: { number: '', suffix: first.text } })
    // `Ste Genevieve` and `Sault Ste Marie` are towns; a suite has a number or a letter (#411).
    out.forEach((token, i) => {
      const next = out[i + 1]
      if (token.text === 'ste' && next && next.segment === token.segment && next.shape === 'word' && next.text.length > 1)
        token.candidates.splice(0, token.candidates.length, { class: 'word', confidence: 0.9, value: token.text })
    })
  }

  if (profile.code === 'PH') {
    // Manila, Caloocan, Pasay and Cavite have hundreds of numbered barangays (`Brgy. 176`, `Barangay 659`):
    // a number immediately after `brgy`/`bgy`/`barangay` is part of the barangay name, never a house number (#406).
    for (let i = 0; i < out.length - 1; i++) {
      const current = out[i]!
      const next = out[i + 1]!
      if ((current.text === 'brgy' || current.text === 'bgy' || current.text === 'barangay')
        && next.segment === current.segment
        && /^\d{1,4}[a-z]?$/i.test(next.text)) {
        next.candidates.splice(0, next.candidates.length, { class: 'word', confidence: 0.95, value: next.text })
      }
    }
  }

  // Context: a postcode after the house number or at the start of a later segment
  // (`Rue de la Loi 16, 1000 Bruxelles`), the value after a unit designator, and the
  // number after a marker.
  let seenNumber = false
  for (let i = 0; i < out.length; i++) {
    const current = out[i]!
    const next = out[i + 1]
    const cands = current.candidates
    let postcode: Candidate | undefined
    let designator: Candidate | undefined
    let currentRegion: Candidate | undefined
    let marker: Candidate | undefined
    for (let ci = 0; ci < cands.length; ci++) {
      const c = cands[ci]!
      if (c.class === 'postcode' && !postcode) postcode = c
      else if (c.class === 'unit' && c.role === 'designator' && !designator) designator = c
      else if (c.class === 'regionCode' && !currentRegion) currentRegion = c
      else if (c.class === 'number' && c.role === 'marker' && !marker) marker = c
    }
    const startsSegment = current.segment > 0 && out[i - 1]?.segment !== current.segment
    // In the Philippines, 4-digit postcodes follow the city/province at the end of a later segment (`Ayala Ave, Makati 1226`).
    const phTrailingPostcode = profile.code === 'PH' && current.segment > 0 && i > 0 && out[i - 1]!.segment === current.segment && out[i - 1]!.shape === 'word' && (!next || next.segment !== current.segment)
    if (postcode && profile.postcode.full.test(postcode.value ?? '') && (seenNumber || startsSegment || phTrailingPostcode)) {
      postcode.confidence = Math.max(postcode.confidence, 0.92)
      sortCandidates(cands)
    }
    const top = cands[0]!
    if (top.class === 'number' && top.houseNumber)
      seenNumber = true
    // Trailing unit designator after a house number (`1600 Pennsylvania Ave apt` or `#`):
    // treat as a unit designator even while still being typed (partial) so suggest can list units (#147).
    if (designator && seenNumber && !next && current.segment === out[i - 1]?.segment) {
      designator.confidence = Math.max(designator.confidence, 0.85)
      sortCandidates(cands)
    }
    if (!next)
      continue
    if (next.segment !== current.segment)
      continue
    const nextCands = next.candidates
    let nextIsFullPostcode = false
    let nextNumber: Candidate | undefined
    for (let ni = 0; ni < nextCands.length; ni++) {
      const nc = nextCands[ni]!
      if (!nextIsFullPostcode && nc.class === 'postcode' && profile.postcode.full.test(nc.value ?? ''))
        nextIsFullPostcode = true
      if (!nextNumber && nc.class === 'number' && nc.houseNumber)
        nextNumber = nc
    }
    if (currentRegion && nextIsFullPostcode) {
      currentRegion.confidence = Math.max(currentRegion.confidence, 0.92)
      sortCandidates(cands)
    }
    if (designator && !(nextIsFullPostcode && currentRegion) && next.text.length <= 6 && UNIT_VALUE.test(next.text)) {
      // A leading `#123 Street` in a number-first country with no other house number is a
      // house-number marker (`#123 Katipunan Ave`, `#123 Main St`), not a unit (`#4B 123 Main St`).
      const leadingHashHouse = current.shape === 'sign'
        && !seenNumber
        && profile.numberPosition === 'first'
        && (i === 0 || startsSegment)
        && !!nextNumber
        && out[i + 2]?.segment === current.segment
        && !out.slice(i + 2).some(t => t.candidates[0]!.class === 'number' && !!t.candidates[0]!.houseNumber && !(t.segment > current.segment && profile.postcode.full.test(t.text)))
      if (leadingHashHouse && nextNumber) {
        cands.unshift({ class: 'number', confidence: 0.95, role: 'marker' })
        nextNumber.confidence = Math.max(nextNumber.confidence, 0.95)
        sortCandidates(nextCands)
        sortCandidates(cands)
        seenNumber = true
        continue
      }
      designator.value = next.text
      designator.confidence = Math.max(designator.confidence, 0.85)
      nextCands.push({ class: 'unit', confidence: 0.95, value: next.text, role: 'value' })
      sortCandidates(nextCands)
      sortCandidates(cands)
      continue
    }
    if (marker && nextNumber) {
      marker.confidence = 0.85
      nextNumber.confidence = Math.max(nextNumber.confidence, 0.95)
      sortCandidates(nextCands)
      sortCandidates(cands)
    }
  }

  return { raw: query.raw, country: profile.code, tokens: out, segments: query.segments, endsWithSpace: query.endsWithSpace }
}

/** The most likely class of a classified token. */
export function topClass(token: ClassifiedToken): Candidate {
  return token.candidates[0]!
}
