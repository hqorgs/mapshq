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
import { canonicalWords } from '../CountryProfile'

const ORDINAL_SUFFIXES = new Set(['st', 'nd', 'rd', 'th'])
const LETTER = /^[a-z]$/
const FRACTION = /^\d\/\d$/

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
  const prefix = /^([a-z]{1,3})-(\d+)$/.exec(text)
  if (prefix && profile.postcode.prefixes.includes(prefix[1]!))
    return { compact: prefix[2]!, prefixed: true }
  return { compact: text.replace(/[-/]/g, ''), prefixed: false }
}

function postcodeCandidate(token: Token, profile: CountryProfile): Candidate | undefined {
  const { compact, prefixed } = compactPostcodeToken(token.text, profile)
  const p = profile.postcode
  if (p.full.test(compact)) {
    const lettered = /[a-z]/.test(compact)
    const confidence = prefixed || lettered ? 0.95 : compact.length >= 5 ? 0.8 : compact.length === 4 ? 0.6 : 0.5
    return { class: 'postcode', confidence, value: compact }
  }
  if (p.parts?.[0].test(compact))
    return { class: 'postcode', confidence: /[a-z]/.test(compact) ? 0.6 : 0.3, value: compact }
  if (token.partial && p.partial.test(compact))
    return { class: 'postcode', confidence: 0.3, value: compact }
  return undefined
}

function numberCandidate(token: Token): Candidate | undefined {
  const { text, shape } = token
  if (shape === 'number') {
    if (text.length > 1 && text.startsWith('0'))
      return undefined
    const confidence = text.length <= 4 ? 0.9 : text.length === 5 ? 0.6 : 0.1
    return { class: 'number', confidence, houseNumber: { number: text, suffix: '' } }
  }
  if (shape === 'alnum') {
    const lettered = /^(\d+)([a-z]{1,6})$/.exec(text)
    if (lettered && !lettered[1]!.startsWith('0')) {
      const ordinal = ORDINAL_SUFFIXES.has(lettered[2]!)
      return { class: 'number', confidence: ordinal ? 0.3 : 0.9, houseNumber: { number: lettered[1]!, suffix: lettered[2]! } }
    }
    return undefined
  }
  if (shape === 'compound') {
    const joined = /^(\d+)([a-z]?[/-]\d+[a-z]?)$/.exec(text)
    if (joined && !joined[1]!.startsWith('0'))
      return { class: 'number', confidence: FRACTION.test(text) ? 0.2 : 0.8, houseNumber: { number: joined[1]!, suffix: joined[2]! } }
  }
  return undefined
}

function wordCandidates(token: Token, profile: CountryProfile, others: Candidate[]): Candidate[] {
  const out: Candidate[] = []
  if (token.shape === 'word') {
    const type = profile.streetTypes.get(token.text)
    if (type !== undefined)
      out.push({ class: 'streetType', confidence: token.partial ? 0.3 : 0.8, value: type })
    const region = profile.regionCodes.get(token.text)
    if (region !== undefined)
      out.push({ class: 'regionCode', confidence: token.partial ? 0.2 : 0.5, value: region })
  }
  if (token.shape === 'word' || token.shape === 'alnum') {
    let strongest = 0
    for (let i = 0; i < others.length; i++) {
      if (others[i]!.confidence > strongest)
        strongest = others[i]!.confidence
    }
    for (let i = 0; i < out.length; i++) {
      if (out[i]!.confidence > strongest)
        strongest = out[i]!.confidence
    }
    const value = token.partial ? token.text : canonicalWords([token.text], profile).join(' ')
    const ordinal = token.shape === 'alnum' && /^\d+(?:st|nd|rd|th)$/.test(token.text)
    out.push({ class: 'word', confidence: ordinal ? 0.7 : strongest ? Math.max(0.2, 1 - strongest) : 0.9, value })
  }
  return out
}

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
  if (token.shape === 'word' && profile.units.has(token.text))
    out.push({ class: 'unit', confidence: token.partial ? 0.3 : 0.7, role: 'designator' })
  if (token.shape === 'word' && profile.numberMarkers.has(token.text))
    out.push({ class: 'number', confidence: 0.4, role: 'marker' })
  out.push(...wordCandidates(token, profile, out))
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

/** Join a house number and its suffix written apart (`12 a`, `12 bis`, `12 1/2`). */
function joinHouseNumber(a: Token, b: Token | undefined, profile: CountryProfile): ClassifiedToken | undefined {
  if (!b || a.shape !== 'number' || a.segment !== b.segment || (a.text.length > 1 && a.text.startsWith('0')))
    return undefined
  const fraction = b.shape === 'compound' && FRACTION.test(b.text)
  const suffixWord = b.shape === 'word' && profile.numberSuffixes.has(b.text)
  // A lone letter after the number is a suffix only where the number follows the street;
  // in number-first countries it starts the street (`12 N Main St`).
  const letter = b.shape === 'word' && LETTER.test(b.text) && profile.numberPosition === 'last'
    && !profile.streetTypes.has(b.text) && !profile.units.has(b.text)
  if (!fraction && !suffixWord && !letter)
    return undefined
  const houseNumber: HouseNumber = { number: a.text, suffix: fraction ? ` ${b.text}` : b.text }
  return merged([a, b], `${a.text} ${b.text}`, [{ class: 'number', confidence: 0.9, houseNumber }])
}

/** Join a street type written as two words by the fold (`p zza`, `c so`, `v le`). */
function joinStreetType(a: Token, b: Token | undefined, profile: CountryProfile): ClassifiedToken | undefined {
  if (!b || b.partial || a.segment !== b.segment)
    return undefined
  const type = profile.streetTypes.get(`${a.text} ${b.text}`)
  if (type === undefined)
    return undefined
  return merged([a, b], `${a.text} ${b.text}`, [
    { class: 'streetType', confidence: 0.8, value: type },
    { class: 'word', confidence: 0.2, value: type },
  ])
}

export function classify(query: TokenizedQuery, profile: CountryProfile): ClassifiedQuery {
  const { tokens } = query
  const out: ClassifiedToken[] = []

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    const next = tokens[i + 1]
    const joined = joinPostcode(token, next, profile) ?? joinHouseNumber(token, next, profile) ?? joinStreetType(token, next, profile)
    if (joined) {
      out.push(joined)
      i++
      continue
    }
    out.push(singleClassified(token, single(token, profile)))
  }

  // Context: a postcode after the house number or at the start of a later segment
  // (`Rue de la Loi 16, 1000 Bruxelles`), the value after a unit designator, and the
  // number after a marker.
  let seenNumber = false
  for (let i = 0; i < out.length; i++) {
    const current = out[i]!
    const next = out[i + 1]
    const postcode = current.candidates.find(c => c.class === 'postcode')
    const startsSegment = current.segment > 0 && out[i - 1]?.segment !== current.segment
    if (postcode && profile.postcode.full.test(postcode.value ?? '') && (seenNumber || startsSegment)) {
      postcode.confidence = Math.max(postcode.confidence, 0.92)
      current.candidates = sortCandidates(current.candidates)
    }
    const top = current.candidates[0]!
    if (top.class === 'number' && top.houseNumber)
      seenNumber = true
    // Trailing unit designator after a house number (`1600 Pennsylvania Ave apt` or `#`):
    // treat as a unit designator even while still being typed (partial) so suggest can list units (#147).
    const trailingDesignator = current.candidates.find(c => c.class === 'unit' && c.role === 'designator')
    if (trailingDesignator && seenNumber && !next && current.segment === out[i - 1]?.segment) {
      trailingDesignator.confidence = Math.max(trailingDesignator.confidence, 0.85)
      current.candidates = sortCandidates(current.candidates)
    }
    if (!next)
      continue
    if (next.segment !== current.segment)
      continue
    const designator = current.candidates.find(c => c.class === 'unit' && c.role === 'designator')
    const nextIsFullPostcode = next.candidates.some(c => c.class === 'postcode' && profile.postcode.full.test(c.value ?? ''))
    const currentRegion = current.candidates.find(c => c.class === 'regionCode')
    if (currentRegion && nextIsFullPostcode) {
      currentRegion.confidence = Math.max(currentRegion.confidence, 0.92)
      current.candidates = sortCandidates(current.candidates)
    }
    if (designator && !(nextIsFullPostcode && currentRegion) && next.text.length <= 6 && /\d|^[a-z]$/.test(next.text)) {
      designator.value = next.text
      designator.confidence = Math.max(designator.confidence, 0.85)
      next.candidates.push({ class: 'unit', confidence: 0.95, value: next.text, role: 'value' })
      next.candidates = sortCandidates(next.candidates)
      current.candidates = sortCandidates(current.candidates)
      continue
    }
    const marker = current.candidates.find(c => c.class === 'number' && c.role === 'marker')
    const nextNumber = next.candidates.find(c => c.class === 'number' && c.houseNumber)
    if (marker && nextNumber) {
      marker.confidence = 0.85
      nextNumber.confidence = Math.max(nextNumber.confidence, 0.95)
      next.candidates = sortCandidates(next.candidates)
      current.candidates = sortCandidates(current.candidates)
    }
  }

  return { raw: query.raw, country: profile.code, tokens: out, segments: query.segments, endsWithSpace: query.endsWithSpace }
}

/** The most likely class of a classified token. */
export function topClass(token: ClassifiedToken): Candidate {
  return token.candidates[0]!
}
