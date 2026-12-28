/**
 * Structured address verification (`POST /v1/verify`, ADR 0004, #141):
 * verifies a structured postal address (`line`, `city`, `postalCode`,
 * optional `region`, `country`) against the active Tier 1 + Tier 2 release and
 * answers it in its standardized form, as the `VerifiedAddress` ts-maps'
 * `MapsHQAddressVerifier` reads, or with null.
 *
 * Two ways in, the deterministic one first:
 *
 * 1. The key. The line is read with the country's profile (the query parser
 *    suggest uses), and the full postcode with the canonical street name is
 *    looked up in the Tier 2 `street_key` table (`tier2/verifyKey.ts`). The
 *    streets it names are checked against the city, and the house number is
 *    resolved on them as suggest resolves it.
 * 2. When the key names nothing (a misspelt street, a wrong postcode, no
 *    country, a release without the index), a search: suggest over the whole
 *    address, every candidate that contradicts the input set aside.
 *
 * Either way the answer must be unique: two candidates as good as each other
 * answer null, because verifying is for storing the corrected address, and
 * a guess between two is worse than none. `rooftop` is only ever the store's
 * own placement of that number: a street without the number is
 * `interpolated` or `street`, never `rooftop`.
 */

import type { CountryProfile } from './CountryProfile'
import type { Resolution } from './resolveHouseNumber'
import type { GeoParams } from './params'
import type { StreetDocument } from './StreetIndex'
import type { SuggestConfig, SuggestDeps, SuggestStage } from './suggest'
import type { MapsHqResult, ResultConfidence } from './types'
import { formatPostcode, isPostcode } from '../Data/PostcodePatterns'
import { canonicalWords, formatAddress, isHouseName, placeNameForms } from './CountryProfile'
import { foldText } from './normalize'
import { profileFor } from './profiles'
import { houseNumberForms } from './registryNumber'
import { isDateNumber } from './streetNumerals'
import { buildHypotheses } from './Query/hypotheses'
import { lotForm, NO_NUMBER, numberPartsIn } from './Query/numberParts'
import { joinSpacedRange } from './Query/tokenize'
import { resolveHouseNumber } from './resolveHouseNumber'
import { DEFAULT_SUGGEST_CONFIG, suggest } from './suggest'
import { toDegrees } from './tier2/codec'
import { flatForm } from './portugueseFlats'
import { matchUnit, normalizeUnit } from './tier2/UnitCodec'
import { verifyKeyOf } from './tier2/verifyKey'

export type VerifiedConfidence = 'rooftop' | 'interpolated' | 'street'
export type DeliverabilityVerdict = 'deliverable' | 'partial' | 'undeliverable'

export interface DeliverabilityReport {
  verdict: DeliverabilityVerdict
  /** Input fields whose value changed after standardization/correction. */
  corrected_fields: string[]
  /** Required delivery components absent from both input and verified result. */
  missing_components: string[]
  /** Components provided by the caller that could not be confirmed at rooftop precision. */
  unconfirmed_components: string[]
}

export interface VerifyAddressInput {
  line: string
  unit?: string
  city: string
  postalCode: string
  region?: string
  country?: string
  bbox?: [number, number, number, number]
  countries?: string[]
  language?: string
}

export interface VerifiedAddress {
  line: string
  unit?: string
  city: string
  postalCode: string
  latitude: number
  longitude: number
  source: string
  confidence: VerifiedConfidence
  region?: string
  country?: string
}

/** How an answer was found: the Tier 2 key index, or the search fallback. */
export type VerifyMethod = 'key' | 'search'

export interface VerifyOutcome {
  result: VerifiedAddress | null
  attribution: string
  timings: Partial<Record<SuggestStage, number>>
  degraded: boolean
  release?: string
  /** Which way in decided the answer (null results included). */
  method: VerifyMethod
}

function compactCode(value: string | null | undefined): string {
  return String(value ?? '').replace(/[\s-]+/g, '').toLowerCase()
}

/** A result's confidence as verification reports it: a result that does not say is street level, never `rooftop`. */
function mapConfidence(confidence: ResultConfidence | undefined): VerifiedConfidence {
  return confidence === 'rooftop' || confidence === 'interpolated' ? confidence : 'street'
}

/**
 * Two candidates whose agreement scores are this close are a tie: neither is
 * the answer. Scores move in steps of 0.05 or more, so this only catches
 * candidates the input cannot tell apart.
 */
export const VERIFY_TIE_MARGIN = 0.01

const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'north', 'south', 'east', 'west', 'northeast', 'northwest', 'southeast', 'southwest'])

/**
 * Folded words of a street line, numbers dropped, made canonical as the index
 * makes them: street types and short forms to their canonical form, glued
 * types split off (`Friedrichstr.` and `Friedrichstraße` are both `friedrich str`).
 */
function streetWords(text: string, profile: CountryProfile | undefined): string[] {
  const words = foldText(text).split(/[^\p{L}\p{N}]+/u).filter(word => word && !/^\d/.test(word))
  return profile ? canonicalWords(words, profile) : words
}

/** One house number folded, its `-` and `/` kept: `37-20` and `677/10` are single numbers. */
function foldHouseNumber(value: string): string {
  // The point of a secondary building stays: 4.1 is not 41 (#292).
  return value.split(/([-/]|(?<=\d[a-z]{0,2})\.(?=\d))/i).map(part => /^[-/.]$/.test(part) ? part : foldText(part).replace(/\s+/g, '')).join('')
}

/** The house number written in a street line (`1600 Pennsylvania Ave`, `Hauptstraße 12a`), folded, or null. */
function lineHouseNumber(line: string, profile: CountryProfile | undefined): string | null {
  const parts = profile && numberPartsIn(line, profile)
  if (parts)
    return foldHouseNumber(parts)
  const words = joinSpacedRange(line).split(/[\s,]+/).map(foldHouseNumber)
  for (const [i, token] of words.entries()) {
    // The 4 of `Via 4 Novembre 10` is the street's (#279).
    if (profile && isDateNumber(words, i, profile))
      continue
    if (/^\d+[a-z]?(?:[-/]\d+[a-z]?|-[a-z]{1,4}|-[a-z]{1,2}\d{1,4}[a-z]?)?$/.test(token))
      return token
  }
  return null
}

/** Whether two words are the same allowing one typo in words of five letters or more. */
function sameWord(a: string, b: string): boolean {
  if (a === b)
    return true
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1)
    return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    if (++edits > 1)
      return false
    if (a.length > b.length)
      i++
    else if (b.length > a.length)
      j++
    else {
      i++
      j++
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

/**
 * Why a candidate cannot be the address that was asked for, or null when
 * nothing contradicts it. A verification that answers with a different
 * address is worse than none, so the best-ranked candidate is only taken when:
 * it is a street (not just a place); the street's own words appear in the
 * line, give or take a typo; the house number, when the line has one, is the
 * same; it is in the country asked for; and the postcode and the city do not
 * both disagree (one of them wrong is the correction verifying is for).
 */
export function verifyConflict(result: MapsHqResult, input: VerifyAddressInput): string | null {
  const props = result.properties ?? {}
  const country = typeof props.country_code === 'string' ? props.country_code.toUpperCase() : ''
  const profile = profileFor(country || input.country || '')
  if (input.country && country && input.country.trim().toUpperCase() !== country)
    return 'country'

  const street = typeof props.street === 'string' ? props.street : ''
  if (!street.trim())
    return 'not-a-street'
  // A house with a name (#293): the line is that name, and may leave out its village.
  const houseName = profile && typeof props.housenumber === 'string' && isHouseName(props.housenumber, profile) ? foldText(props.housenumber) : ''
  if (houseName && ` ${foldText(input.line)} `.includes(` ${houseName} `))
    return localityConflict(props, input, profile)

  // The words that name the street: not its type, and not a direction many streets share.
  const types = new Set(profile?.streetTypes.values() ?? [])
  const named = streetWords(street, profile).filter(word => !types.has(word) && !DIRECTIONS.has(word))
  const asked = streetWords(input.line, profile)
  const found = named.filter(word => asked.some(other => sameWord(word, other))).length
  if (named.length > 0 && found * 2 < named.length)
    return 'street'

  const wantNumber = lineHouseNumber(input.line, profile)
  // Written `s/n`, asked for as the register's `S-N` (#292).
  const gotNumber = typeof props.housenumber === 'string' ? foldHouseNumber(props.housenumber === 's/n' ? NO_NUMBER : profile?.numberParts === 'lot' ? lotForm(foldText(props.housenumber)) : props.housenumber) : ''
  // Where houses have two numbers, `10` and `677` both ask for `677/10` (#241).
  const gotNumbers = profile?.registryNumbers ? houseNumberForms(gotNumber) : [gotNumber]
  // `2a` and `5-1` are answered as 2 with a unit A, and 5 with a unit 1 (#277).
  if (gotNumber && typeof props.unit === 'string' && props.unit)
    gotNumbers.push(foldHouseNumber(`${gotNumber}${props.unit}`), foldHouseNumber(`${gotNumber}-${props.unit}`))
  if (wantNumber && gotNumber && !gotNumbers.includes(wantNumber))
    return 'house-number'
  return localityConflict(props, input, profile)
}

function cityForms(city: string, profile: CountryProfile | undefined): string[] {
  const folded = foldText(city)
  if (!folded)
    return []
  const out = new Set<string>(placeNameForms(city, profile))
  out.add(folded)
  const register = profile?.townNames.get(folded)
  if (register)
    out.add(register)
  const region = profile?.regionShortForms.get(folded)
  if (region)
    out.add(region)
  return [...out]
}

function cityAgreement(want: string, got: string, profile: CountryProfile | undefined): 'exact' | 'partial' | 'none' {
  const wantForms = cityForms(want, profile)
  const gotForms = cityForms(got, profile)
  if (!wantForms.length || !gotForms.length)
    return 'none'
  if (wantForms.some(w => gotForms.includes(w)))
    return 'exact'
  if (wantForms.some(w => w.length >= 3 && gotForms.some(g => g.length >= 3 && (g.includes(w) || w.includes(g)))))
    return 'partial'
  return 'none'
}

/** `locality` when the postcode and the city both disagree. */
function localityConflict(props: NonNullable<MapsHqResult['properties']>, input: VerifyAddressInput, profile: CountryProfile | undefined): string | null {
  const wantPc = compactCode(input.postalCode)
  const gotPc = compactCode(props.postcode as string | undefined)
  const wantCity = foldText(input.city)
  const gotCity = foldText(String(props.city ?? ''))
  const postcodeDiffers = Boolean(wantPc && gotPc && wantPc !== gotPc)
  const cityDiffers = Boolean(wantCity && gotCity && cityAgreement(input.city, String(props.city ?? ''), profile) === 'none')
  if (postcodeDiffers && cityDiffers)
    return 'locality'
  return null
}

/** Score how closely a candidate result agrees with the structured input. */
function agreementScore(result: MapsHqResult, input: VerifyAddressInput): number {
  const props = result.properties ?? {}
  const country = typeof props.country_code === 'string' ? props.country_code.toUpperCase() : ''
  const profile = profileFor(country || input.country || '')
  let score = result.relevance ?? 0

  const wantPc = compactCode(input.postalCode)
  const gotPc = compactCode(props.postcode as string | undefined)
  if (wantPc && gotPc) {
    if (wantPc === gotPc)
      score += 0.45
    else if (gotPc.startsWith(wantPc.slice(0, 3)) || wantPc.startsWith(gotPc.slice(0, 3)))
      score += 0.15
    else
      score -= 0.25
  }

  const cityMatch = cityAgreement(input.city, String(props.city ?? ''), profile)
  if (cityMatch === 'exact')
    score += 0.35
  else if (cityMatch === 'partial')
    score += 0.15

  if (input.region) {
    const wantRegion = foldText(input.region)
    const gotRegion = foldText(String(props.state ?? ''))
    if (wantRegion && gotRegion && (wantRegion === gotRegion || gotRegion.includes(wantRegion)))
      score += 0.1
  }

  const conf = props.confidence as ResultConfidence | undefined
  if (conf === 'rooftop')
    score += 0.35
  else if (conf === 'interpolated')
    score += 0.2
  else if (conf === 'street')
    score += 0.05

  return score
}

/** Format a verified street line from the matched result, preserving house number and unit. */
function buildLine(result: MapsHqResult, input: VerifyAddressInput, country: string | undefined): string {
  const props = result.properties ?? {}
  const street = typeof props.street === 'string' ? props.street.trim() : ''
  if (!street)
    return input.line.trim()
  // A street-level answer keeps the number asked about: it is the address's, on the street found.
  const profile = country ? profileFor(country) : undefined
  const houseNumber = (typeof props.housenumber === 'string' && props.housenumber.trim())
    || (profile && numberPartsIn(input.line, profile))
    || lineHouseNumber(input.line, profile)
    || ''
  const unit = typeof props.unit === 'string' ? props.unit.trim() : ''
  if (!profile)
    return [houseNumber, street, unit].filter(Boolean).join(' ')
  // `Tohvri` in the city `Laeva küla`, which is the street too.
  if (street === props.city && isHouseName(houseNumber, profile))
    return houseNumber
  return standardLine(profile, street, houseNumber || undefined, unit || undefined)
}

const now = (): number => performance.now()

function inputCountry(input: VerifyAddressInput): string | undefined {
  if (input.country && /^[a-z]{2}$/i.test(input.country.trim()))
    return input.country.trim().toUpperCase()
  return input.countries?.length === 1 ? input.countries[0]!.toUpperCase() : undefined
}

/** Whether a street's locality is the city asked for (including shortened words, register aliases, or district containment). */
function localityAgrees(doc: StreetDocument, city: string, profile: CountryProfile | undefined): boolean {
  const names = [...doc.locality, ...(doc.display?.locality ? cityForms(doc.display.locality, profile) : [])].filter(Boolean)
  const wanted = cityForms(city, profile)
  return names.some(name => wanted.some(w => name === w || (w.length >= 3 && name.length >= 3 && (name.includes(w) || w.includes(name)))))
}

/** The standardized first line: the street as the release writes it, the number in the country's position. */
function standardLine(profile: CountryProfile, street: string, houseNumber: string | undefined, unit: string | undefined): string {
  return formatAddress({ number: houseNumber ?? null, street, unit: unit ?? null }, profile)
}

/** The standardized postcode: the country's display form when it is a full code, else as given. */
function standardPostcode(country: string, code: string): string {
  return isPostcode(country, code) ? formatPostcode(country, code) : code.trim()
}

interface KeyCandidate {
  doc: StreetDocument
  resolution: Resolution
}

type KeyAttempt =
  | { status: 'answer', result: VerifiedAddress | null, source?: string, degraded: boolean, release?: string }
  | { status: 'miss', degraded: boolean, release?: string }

/** Exactly one candidate, or none: the uniqueness rule. */
function unique<T>(list: readonly T[]): T | null {
  return list.length === 1 ? list[0]! : null
}

/**
 * The deterministic way in: the line read with the country's profile, its
 * street and the full postcode looked up in the Tier 2 key index, the city
 * checked, the number resolved. A miss hands over to the search.
 */
async function verifyByKey(input: VerifyAddressInput, country: string, deps: SuggestDeps, config: SuggestConfig, timings: Partial<Record<SuggestStage, number>>): Promise<KeyAttempt> {
  const store = deps.store
  const profile = profileFor(country)
  if (!store?.lookupStreetKey || !profile)
    return { status: 'miss', degraded: false }

  let t = now()
  // A trailing space: every word of the line is complete, none is matched as a prefix.
  const [reading] = buildHypotheses(`${input.line.trim()} `, { countries: [country] })
  const words = (reading?.words ?? '').split(' ').filter(word => word && word !== reading?.postcodeWord)
  const key = verifyKeyOf(country, input.postalCode, words.join(' '))
  timings.parse = (timings.parse ?? 0) + now() - t
  if (!reading || !key)
    return { status: 'miss', degraded: false }

  t = now()
  const hits = await store.lookupStreetKey(country, key.postcode, key.name)
  timings.tier2 = (timings.tier2 ?? 0) + now() - t
  if (hits.status !== 'ok')
    return { status: 'miss', degraded: true }
  if (!hits.supported || !hits.ids.length)
    return { status: 'miss', degraded: false, release: hits.release || undefined }

  t = now()
  const docs = (await deps.index.get(hits.ids)).filter(doc => doc.kind === 'street' && doc.country === country)
  timings.tier1 = (timings.tier1 ?? 0) + now() - t
  if (!docs.length)
    return { status: 'miss', degraded: false, release: hits.release || undefined }

  // The city narrows the streets to the ones in it; when none is, the city may
  // be the one thing wrong (a postal town for its village), and the postcode
  // with the street still decide, if they name one street.
  const city = foldText(input.city)
  const inCity = city ? docs.filter(doc => localityAgrees(doc, input.city, profile)) : docs
  const streets = inCity.length ? inCity : docs

  const houseNumber = reading.houseNumber ? reading.houseNumber.number + reading.houseNumber.suffix : undefined
  const requestedUnitRaw = input.unit?.trim() || (reading.unit?.value ? `${reading.unit.designator} ${reading.unit.value}`.trim() : undefined)
  const unitText = requestedUnitRaw ? normalizeUnit(requestedUnitRaw) : undefined
  const release = hits.release || undefined
  const answer = (picked: KeyCandidate | null, degraded = false): KeyAttempt => {
    if (!picked)
      return { status: 'answer', result: null, degraded, ...(release ? { release } : {}) }
    const { doc, resolution } = picked
    const unitLookup = requestedUnitRaw && resolution.entry?.units?.length
      ? matchUnit(resolution.entry.units, country === 'PT' ? flatForm(foldText(requestedUnitRaw)) : requestedUnitRaw).exact
      : undefined
    const resolvedUnit = unitLookup?.unit ?? unitText ?? resolution.unit?.unit
    const location = unitLookup ? { lat: toDegrees(unitLookup.latE6), lng: toDegrees(unitLookup.lngE6) } : (resolution.location ?? doc.location)
    const number = resolution.numberHit === 'none' ? houseNumber : (resolution.houseNumber ?? houseNumber)
    const source = resolution.sources[0] ?? doc.source ?? 'mapshq'
    const region = doc.display?.region ?? input.region?.trim()
    // When the building has known units in Tier 2 and the requested unit is absent,
    // downgrade rooftop to interpolated so callers know the unit itself was not confirmed (#147).
    const unitConfirmed = !requestedUnitRaw || !resolution.entry?.units?.length || Boolean(unitLookup)
    const confidence: VerifiedConfidence = !unitConfirmed && resolution.confidence === 'rooftop'
      ? 'interpolated'
      : resolution.confidence
    const result: VerifiedAddress = {
      line: standardLine(profile, doc.display?.street ?? doc.name, number, resolvedUnit),
      ...(resolvedUnit ? { unit: resolvedUnit } : {}),
      city: doc.display?.locality ?? input.city.trim(),
      postalCode: standardPostcode(country, resolution.postcode ?? input.postalCode),
      latitude: location.lat,
      longitude: location.lng,
      source,
      confidence,
      ...(region ? { region } : {}),
      country,
    }
    return { status: 'answer', result, source, degraded, ...(release ? { release } : {}) }
  }

  if (!houseNumber) {
    const doc = unique(streets)
    return answer(doc ? { doc, resolution: resolveHouseNumber({ street: doc.location, maxInterpolationGapMeters: config.maxInterpolationGapMeters }) } : null)
  }

  t = now()
  const lookup = await store.lookupStreets(streets.map(doc => ({ id: doc.id, country, houseNumber })))
  timings.tier2 = (timings.tier2 ?? 0) + now() - t
  if (lookup.status !== 'ok') {
    // The numbers cannot be read: one street is still an answer, at street level.
    const doc = unique(streets)
    return answer(doc ? { doc, resolution: resolveHouseNumber({ houseNumber, street: doc.location, maxInterpolationGapMeters: config.maxInterpolationGapMeters }) } : null, true)
  }
  const candidates: KeyCandidate[] = streets.map((doc, i) => {
    const found = lookup.streets[i]
    return {
      doc,
      resolution: resolveHouseNumber({ match: found?.found ? found.match ?? null : null, houseNumber, hasUnit: !!requestedUnitRaw, hyphenedFlats: profile.unitStyle === 'flat', street: doc.location, geometry: found?.geometry, streetBbox: doc.bbox, maxInterpolationGapMeters: config.maxInterpolationGapMeters, maxNeighbourGapMeters: profile.maxInterpolationGapMeters }),
    }
  })
  // The number written on exactly one of the streets is the address; on two, it is ambiguous.
  const exact = candidates.filter(c => c.resolution.numberHit === 'exact')
  if (exact.length)
    return answer(unique(exact))
  if (candidates.length === 1)
    return answer(candidates[0]!)
  return answer(unique(candidates.filter(c => c.resolution.numberHit === 'interpolated')))
}

/** A line folded for comparing, a letter joined to its number: `10a`, `10 A` and `10-A` are one address, `5-1` and `51` are not. Nor is `SN` a correction of `s/n`. */
function foldLine(line: string): string {
  return foldText(line).replace(/(\d) +(?=[a-z])/g, '$1').replace(/ (?:sn|s[ei][mn] numero)$/, ' s n')
}

export function assessDeliverability(input: VerifyAddressInput, result: VerifiedAddress | null): DeliverabilityReport {
  const profile = profileFor(result?.country ?? input.country ?? '')
  if (!result) {
    const missing: string[] = []
    if (!lineHouseNumber(input.line, profile))
      missing.push('house_number')
    return {
      verdict: 'undeliverable',
      corrected_fields: [],
      missing_components: missing,
      unconfirmed_components: ['line', 'city', 'postalCode'],
    }
  }

  const corrected: string[] = []
  if (foldLine(input.line) !== foldLine(result.line))
    corrected.push('line')
  if (foldText(input.city) !== foldText(result.city))
    corrected.push('city')
  if (compactCode(input.postalCode) !== compactCode(result.postalCode))
    corrected.push('postalCode')
  if (input.region && result.region && foldText(input.region) !== foldText(result.region))
    corrected.push('region')
  if (input.unit && result.unit && foldText(input.unit) !== foldText(result.unit))
    corrected.push('unit')

  const missing: string[] = []
  // A house with a name has no number, and only the house itself is better than its village.
  const named = profile?.namedHouses && result.confidence !== 'street'
  if (!named && !lineHouseNumber(input.line, profile) && !lineHouseNumber(result.line, profile))
    missing.push('house_number')

  const unconfirmed: string[] = []
  if (result.confidence === 'street' && lineHouseNumber(input.line, profile))
    unconfirmed.push('house_number')
  if (input.unit && result.confidence !== 'rooftop')
    unconfirmed.push('unit')

  const verdict: DeliverabilityVerdict = result.confidence === 'rooftop' && missing.length === 0 && unconfirmed.length === 0
    ? 'deliverable'
    : 'partial'

  return {
    verdict,
    corrected_fields: corrected,
    missing_components: missing,
    unconfirmed_components: unconfirmed,
  }
}

/** Verify a structured postal address against the active search release. */
export async function verifyAddress(
  input: VerifyAddressInput,
  deps: SuggestDeps,
  config: SuggestConfig = DEFAULT_SUGGEST_CONFIG,
): Promise<VerifyOutcome> {
  const timings: Partial<Record<SuggestStage, number>> = {}
  const country = inputCountry(input)
  let keyDegraded = false
  if (country) {
    const keyed = await verifyByKey(input, country, deps, config, timings)
    if (keyed.status === 'answer') {
      return {
        result: keyed.result,
        attribution: deps.attribution(keyed.source ? [keyed.source] : []),
        timings,
        degraded: keyed.degraded,
        method: 'key',
        ...(keyed.release ? { release: keyed.release } : deps.release ? { release: deps.release } : {}),
      }
    }
    keyDegraded = keyed.degraded
  }
  const searched = await verifyBySearch(input, country, deps, config)
  for (const [stage, ms] of Object.entries(searched.timings) as Array<[SuggestStage, number]>) timings[stage] = (timings[stage] ?? 0) + ms
  return { ...searched, timings, degraded: searched.degraded || keyDegraded }
}

/**
 * The search fallback: suggest over the whole address, then the candidate
 * that agrees with the input best among those nothing contradicts, when no
 * other agrees as well.
 */
async function verifyBySearch(input: VerifyAddressInput, country: string | undefined, deps: SuggestDeps, config: SuggestConfig): Promise<VerifyOutcome> {
  const parts = [input.line.trim(), input.city.trim(), input.region?.trim(), input.postalCode.trim()].filter(Boolean)
  const q = parts.join(', ')
  const countries = input.countries?.length
    ? input.countries.map(c => c.toUpperCase())
    : country ? [country] : undefined

  const params: GeoParams = {
    limit: 5,
    ...(countries ? { countries } : {}),
    ...(input.bbox ? { bbox: input.bbox } : {}),
    ...(input.language ? { language: input.language } : {}),
  }

  const outcome = await suggest({ q, params, complete: true }, deps, config)
  const none = (): VerifyOutcome => ({
    result: null,
    attribution: outcome.body.attribution,
    timings: outcome.timings,
    degraded: outcome.degraded,
    method: 'search',
    ...(outcome.release ? { release: outcome.release } : {}),
  })

  const scored = outcome.body.results
    .filter(candidate => !verifyConflict(candidate, input))
    .map(candidate => ({ candidate, score: agreementScore(candidate, input) }))
    .sort((a, b) => b.score - a.score)
  const [first, second] = scored
  // Nothing agrees, or two agree as well as each other: no answer.
  if (!first || (second && first.score - second.score < VERIFY_TIE_MARGIN))
    return none()
  const best = first.candidate

  const props = best.properties ?? {}
  const confidence = mapConfidence(props.confidence as ResultConfidence | undefined)
  const city = (typeof props.city === 'string' && props.city.trim()) || input.city.trim()
  const postalCode = (typeof props.postcode === 'string' && props.postcode.trim()) || input.postalCode.trim()
  const region = (typeof props.state === 'string' && props.state.trim()) || input.region?.trim() || undefined
  const resultCountry = (typeof props.country_code === 'string' && props.country_code.trim().toUpperCase()) || country

  const unitProp = typeof props.unit === 'string' && props.unit.trim() ? props.unit.trim() : (input.unit?.trim() ? normalizeUnit(input.unit) : undefined)
  const verified: VerifiedAddress = {
    line: buildLine(best, input, resultCountry),
    ...(unitProp ? { unit: unitProp } : {}),
    city,
    postalCode: resultCountry ? standardPostcode(resultCountry, postalCode) : postalCode,
    latitude: best.center.lat,
    longitude: best.center.lng,
    source: (typeof props.source === 'string' && props.source.trim()) || 'mapshq',
    confidence,
    ...(region ? { region } : {}),
    ...(resultCountry ? { country: resultCountry } : {}),
  }

  return {
    result: verified,
    attribution: outcome.body.attribution,
    timings: outcome.timings,
    degraded: outcome.degraded,
    method: 'search',
    ...(outcome.release ? { release: outcome.release } : {}),
  }
}
