/**
 * Structured address verification (`POST /v1/verify`, ADR 0004): normalizes
 * and verifies a structured postal address (`line`, `city`, `postalCode`,
 * optional `region`, `country`) against the active Tier 1 + Tier 2 release,
 * returning the `VerifiedAddress` shape ts-maps' `MapsHQAddressVerifier` reads.
 */

import type { GeoParams } from './params'
import type { SuggestConfig, SuggestDeps, SuggestStage } from './suggest'
import type { MapsHqResult, ResultConfidence } from './types'
import type { CountryProfile } from './CountryProfile'
import { foldText } from './normalize'
import { profileFor } from './profiles'
import { DEFAULT_SUGGEST_CONFIG, suggest } from './suggest'

export type VerifiedConfidence = 'rooftop' | 'interpolated' | 'street'

export interface VerifyAddressInput {
  line: string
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
  city: string
  postalCode: string
  latitude: number
  longitude: number
  source: string
  confidence: VerifiedConfidence
  region?: string
  country?: string
}

export interface VerifyOutcome {
  result: VerifiedAddress | null
  attribution: string
  timings: Partial<Record<SuggestStage, number>>
  degraded: boolean
  release?: string
}

function compactCode(value: string | null | undefined): string {
  return String(value ?? '').replace(/[\s-]+/g, '').toLowerCase()
}

function mapConfidence(confidence: ResultConfidence | undefined, hasHouseNumber: boolean): VerifiedConfidence {
  if (confidence === 'rooftop')
    return 'rooftop'
  if (confidence === 'interpolated')
    return 'interpolated'
  if (confidence === 'street')
    return 'street'
  return hasHouseNumber ? 'rooftop' : 'street'
}

const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'north', 'south', 'east', 'west', 'northeast', 'northwest', 'southeast', 'southwest'])

/** Folded words of a street line, numbers dropped, street types and short forms made canonical. */
function streetWords(text: string, profile: CountryProfile | undefined): string[] {
  return foldText(text).split(/[^\p{L}\p{N}]+/u)
    .filter(word => word && !/^\d/.test(word))
    .map(word => profile?.streetTypes.get(word) ?? profile?.words.get(word) ?? word)
}

/** The house number written in a street line (`1600 Pennsylvania Ave`, `Hauptstraße 12a`), folded, or null. */
function lineHouseNumber(line: string): string | null {
  for (const token of foldText(line).split(/[\s,]+/)) {
    if (/^\d+[a-z]?(?:[-/]\d+[a-z]?)?$/.test(token))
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
  // The words that name the street: not its type, and not a direction many streets share.
  const types = new Set(profile?.streetTypes.values() ?? [])
  const named = streetWords(street, profile).filter(word => !types.has(word) && !DIRECTIONS.has(word))
  const asked = streetWords(input.line, profile)
  const found = named.filter(word => asked.some(other => sameWord(word, other))).length
  if (named.length > 0 && found * 2 < named.length)
    return 'street'

  const wantNumber = lineHouseNumber(input.line)
  const gotNumber = typeof props.housenumber === 'string' ? foldText(props.housenumber).replace(/\s+/g, '') : ''
  if (wantNumber && gotNumber && wantNumber !== gotNumber)
    return 'house-number'

  const wantPc = compactCode(input.postalCode)
  const gotPc = compactCode(props.postcode as string | undefined)
  const wantCity = foldText(input.city)
  const gotCity = foldText(String(props.city ?? ''))
  const postcodeDiffers = Boolean(wantPc && gotPc && wantPc !== gotPc)
  const cityDiffers = Boolean(wantCity && gotCity && wantCity !== gotCity && !gotCity.includes(wantCity) && !wantCity.includes(gotCity))
  if (postcodeDiffers && cityDiffers)
    return 'locality'
  return null
}

/** Score how closely a candidate result agrees with the structured input. */
function agreementScore(result: MapsHqResult, input: VerifyAddressInput): number {
  const props = result.properties ?? {}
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

  const wantCity = foldText(input.city)
  const gotCity = foldText(String(props.city ?? ''))
  if (wantCity && gotCity) {
    if (wantCity === gotCity)
      score += 0.35
    else if (gotCity.includes(wantCity) || wantCity.includes(gotCity))
      score += 0.15
  }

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
function buildLine(result: MapsHqResult, fallbackLine: string): string {
  const props = result.properties ?? {}
  const houseNumber = typeof props.housenumber === 'string' ? props.housenumber.trim() : ''
  const street = typeof props.street === 'string' ? props.street.trim() : ''
  const unit = typeof props.unit === 'string' ? props.unit.trim() : ''
  const base = [houseNumber, street].filter(Boolean).join(' ')
  if (!base)
    return fallbackLine.trim()
  return unit ? `${base} ${unit}` : base
}

/** Verify a structured postal address against the active search release. */
export async function verifyAddress(
  input: VerifyAddressInput,
  deps: SuggestDeps,
  config: SuggestConfig = DEFAULT_SUGGEST_CONFIG,
): Promise<VerifyOutcome> {
  const parts = [input.line.trim(), input.city.trim(), input.region?.trim(), input.postalCode.trim()].filter(Boolean)
  const q = parts.join(', ')
  const countries = input.countries?.length
    ? input.countries.map(c => c.toUpperCase())
    : input.country && /^[a-z]{2}$/i.test(input.country.trim())
      ? [input.country.trim().toUpperCase()]
      : undefined

  const params: GeoParams = {
    limit: 5,
    ...(countries ? { countries } : {}),
    ...(input.bbox ? { bbox: input.bbox } : {}),
    ...(input.language ? { language: input.language } : {}),
  }

  const outcome = await suggest({ q, params, complete: true }, deps, config)
  const candidates = outcome.body.results
  if (!candidates.length) {
    return {
      result: null,
      attribution: outcome.body.attribution,
      timings: outcome.timings,
      degraded: outcome.degraded,
      ...(outcome.release ? { release: outcome.release } : {}),
    }
  }

  // The highest-agreement candidate among those nothing contradicts; none is `result: null`.
  let best: MapsHqResult | undefined
  let bestScore = Number.NEGATIVE_INFINITY
  for (const candidate of candidates) {
    if (verifyConflict(candidate, input))
      continue
    const score = agreementScore(candidate, input)
    if (score > bestScore) {
      best = candidate
      bestScore = score
    }
  }
  if (!best) {
    return {
      result: null,
      attribution: outcome.body.attribution,
      timings: outcome.timings,
      degraded: outcome.degraded,
      ...(outcome.release ? { release: outcome.release } : {}),
    }
  }

  const props = best.properties ?? {}
  const hasHouseNumber = typeof props.housenumber === 'string' && props.housenumber.trim().length > 0
  const confidence = mapConfidence(props.confidence as ResultConfidence | undefined, hasHouseNumber)
  const city = (typeof props.city === 'string' && props.city.trim()) || input.city.trim()
  const postalCode = (typeof props.postcode === 'string' && props.postcode.trim()) || input.postalCode.trim()
  const region = (typeof props.state === 'string' && props.state.trim()) || input.region?.trim() || undefined
  const country = (typeof props.country_code === 'string' && props.country_code.trim().toUpperCase()) || (input.country?.trim().toUpperCase() || undefined)

  const verified: VerifiedAddress = {
    line: buildLine(best, input.line),
    city,
    postalCode,
    latitude: best.center.lat,
    longitude: best.center.lng,
    source: (typeof props.source === 'string' && props.source.trim()) || 'mapshq',
    confidence,
    ...(region ? { region } : {}),
    ...(country ? { country } : {}),
  }

  return {
    result: verified,
    attribution: outcome.body.attribution,
    timings: outcome.timings,
    degraded: outcome.degraded,
    ...(outcome.release ? { release: outcome.release } : {}),
  }
}
