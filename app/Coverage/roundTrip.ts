/**
 * Round-trip coverage QA (#43): can what a release holds be found?
 *
 * Counts say how much data a country has; a round trip says whether search
 * returns it. For each country a deterministic sample of real records is
 * taken from the release, written the way a person types them (the country
 * profile's address template, app/Search/CountryProfile.ts), and queried
 * through `suggest` exactly as the API runs it. A record is found when its own
 * stable feature id comes back first (top 1) or among the first five (top 5).
 *
 * What is sampled follows the country's level: address points (from the Tier
 * 2 store) for `rooftop` and `interpolated`, streets for `street`, postcode
 * areas for `postcode`, places for `place`. Addresses and streets are also
 * queried as variants people type: without the postcode, without the
 * locality, and with the street type shortened (`ave` for `avenue`, `str` for
 * `straße`). Thresholds apply to the full form; the variants are reported.
 *
 * A country's stated level is verified when the full form clears its level's
 * thresholds and, for address levels, the found addresses resolve as the level
 * says: mostly on the building for `rooftop`, mostly on the building or along
 * the street for `interpolated`.
 */

import type { CoverageLevel } from '../Models/CountryCoverage'
import type { CountryProfile } from '../Search/CountryProfile'
import type { StreetDocument } from '../Search/StreetIndex'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { formatAddress } from '../Search/CountryProfile'
import { encodeFeatureId } from '../Search/FeatureId'
import { mapLimited } from '../Search/golden'
import { foldText } from '../Search/normalize'
import { MIN_COMPOUND_STEM, STREET_TYPES } from '../Search/profiles/languages'
import { profileFor } from '../Search/profiles'
import { streamStreetDocuments } from '../Search/release'
import { decodeStreet } from '../Search/tier2/codec'
import { openStoreFile } from '../Search/tier2/reader'

export const ROUND_TRIP_VARIANTS = ['full', 'no_postcode', 'no_locality', 'abbreviated'] as const
export type RoundTripVariant = typeof ROUND_TRIP_VARIANTS[number]
export type SampleKind = 'address' | 'street' | 'postcode' | 'place'
export type Confidence = 'rooftop' | 'interpolated' | 'street'

export interface RoundTripSample {
  country: string
  kind: SampleKind
  expectId: string
  queries: Partial<Record<RoundTripVariant, string>>
}

export interface LevelThreshold { top1: number, top5: number }
export type RoundTripThresholds = Record<CoverageLevel, LevelThreshold>

export interface VariantScore {
  /** Samples this variant was asked for (a record without a postcode has no `no_postcode` form). */
  queries: number
  top1: number
  top5: number
}

export interface CountryRoundTrip {
  country: string
  level: CoverageLevel
  kind: SampleKind
  /** Records sampled; fewer than asked when the country has fewer. */
  sampled: number
  variants: Partial<Record<RoundTripVariant, VariantScore>>
  /** How the found addresses resolved (full form, top 1); empty for other kinds. */
  confidence: Partial<Record<Confidence, number>>
  threshold: LevelThreshold
  /** The full form clears the level's thresholds. */
  passed: boolean
  /** The full form clears its thresholds and the found records resolve as the level says. */
  levelVerified: boolean
  /** Up to five full-form queries that were not found, for a person to look at. */
  misses: Array<{ q: string, expectId: string }>
}

export interface RoundTripHit { id?: string, confidence?: string }
export type RoundTripSearch = (q: string, country: string) => Promise<RoundTripHit[]>

/** The kind of record a level is checked with. */
export function sampleKind(level: CoverageLevel): SampleKind {
  return level === 'rooftop' || level === 'interpolated' ? 'address' : level
}

/** FNV-1a over the text and seed: a stable order that is not the id order. */
function rank(text: string, seed: number): number {
  let h = 0x811C9DC5 ^ seed
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

/** Each street type's forms in the profile's own languages, by canonical form. */
const formsByProfile = new WeakMap<CountryProfile, Map<string, string[]>>()
function ownForms(profile: CountryProfile): Map<string, string[]> {
  let forms = formsByProfile.get(profile)
  if (!forms) {
    forms = new Map()
    for (const type of STREET_TYPES) {
      const own = [...new Set(profile.languages.flatMap(language => type.forms[language] ?? []))]
      if (own.length) forms.set(type.canonical, own)
    }
    formsByProfile.set(profile, forms)
  }
  return forms
}

/**
 * The shortest way the country writes street type `word` that is at least
 * `shorter` letters shorter (the canonical form first, when the country
 * writes it), among `allowed`; null when there is none.
 */
function shortForm(word: string, profile: CountryProfile, shorter: number, allowed: (form: string) => boolean): string | null {
  const canonical = profile.streetTypes.get(word)
  if (canonical === undefined) return null
  const fits = (form: string): boolean => form.length <= word.length - shorter && allowed(form)
  const own = ownForms(profile).get(canonical) ?? []
  if (own.includes(canonical) && fits(canonical)) return canonical
  const common = (form: string): number => {
    let n = 0
    while (n < form.length && form[n] === word[n]) n++
    return n
  }
  return own.filter(fits).sort((a, b) => common(b) - common(a) || a.length - b.length)[0] ?? null
}

/**
 * The street with its street type shortened the way people type it
 * (`Avenue de l'Opéra` → `ave de l'Opéra`, `Hauptstraße` → `hauptstr`,
 * `Meidoornplein` → `meidoornpln`), or null when it has no street type the
 * country shortens. Only forms of the country's own languages are used, and
 * a glued one only when the query side splits it off again: Icelandic
 * `Laugavegur` has no short form, so it is not typed as the Danish `laugavej`.
 */
export function abbreviateStreet(street: string, profile: CountryProfile): string | null {
  const words = street.split(/\s+/).filter(Boolean)
  for (let i = 0; i < words.length; i++) {
    const folded = foldText(words[i]!)
    const short = shortForm(folded, profile, 1, () => true)
    if (short !== null) {
      words[i] = short
      return words.join(' ')
    }
    for (const suffix of profile.compoundSuffixes) {
      if (folded.length - suffix.length < MIN_COMPOUND_STEM || !folded.endsWith(suffix)) continue
      const glued = shortForm(suffix, profile, 2, form => profile.compoundSuffixes.includes(form))
      if (glued !== null) {
        words[i] = folded.slice(0, -suffix.length) + glued
        return words.join(' ')
      }
    }
  }
  return null
}

/** The forms one record is queried in; a variant equal to an earlier one is left out. */
function variantsOf(parts: { number?: string, street?: string, postcode?: string, city?: string }, profile: CountryProfile): Partial<Record<RoundTripVariant, string>> {
  const out: Partial<Record<RoundTripVariant, string>> = {}
  const seen = new Set<string>()
  const add = (variant: RoundTripVariant, q: string): void => {
    const key = foldText(q)
    if (!key || seen.has(key)) return
    seen.add(key)
    out[variant] = q
  }
  add('full', formatAddress(parts, profile))
  if (parts.postcode) add('no_postcode', formatAddress({ ...parts, postcode: undefined }, profile))
  if (parts.city) add('no_locality', formatAddress({ ...parts, city: undefined }, profile))
  const short = parts.street ? abbreviateStreet(parts.street, profile) : null
  if (short) add('abbreviated', formatAddress({ ...parts, street: short }, profile))
  return out
}

/** Keeps the `limit` lowest-ranked items seen, cheaply, for any number of offers. */
class LowestRanked<T> {
  private items: Array<{ rank: number, item: T }> = []
  private cutoff = Number.POSITIVE_INFINITY
  constructor(private readonly limit: number) {}
  offer(r: number, item: T): void {
    if (r >= this.cutoff) return
    this.items.push({ rank: r, item })
    if (this.items.length >= this.limit * 2) this.trim()
  }

  private trim(): void {
    this.items.sort((a, b) => a.rank - b.rank)
    this.items.length = Math.min(this.items.length, this.limit)
    if (this.items.length === this.limit) this.cutoff = this.items.at(-1)!.rank
  }

  sorted(): T[] {
    this.trim()
    return this.items.map(i => i.item)
  }
}

export interface SampleOptions {
  /** Upper-case country to its level in this release. */
  levels: Readonly<Record<string, CoverageLevel>>
  /** Records per country. */
  count: number
  seed?: number
}

/** A place the way the list shows it (#377): dozens of villages are called `Hart`, and one is `Hart, Weiz, Styria`. */
function placeLine(doc: StreetDocument): string {
  const { locality, district, region } = doc.display ?? {}
  return [locality || doc.name, district, region].filter(Boolean).join(', ')
}

/**
 * Deterministic round-trip samples for every country of `levels`, read from
 * the release in `dir` in one pass over its Tier 1 documents: the same
 * release and seed always give the same samples.
 */
export async function sampleRoundTrips(dir: string, options: SampleOptions): Promise<Map<string, RoundTripSample[]>> {
  const seed = options.seed ?? 1
  const kinds = new Map(Object.entries(options.levels).map(([c, level]) => [c.toUpperCase(), sampleKind(level)]))
  // Addresses need a spare street for every one whose Tier 2 entry has no house number to use.
  const pools = new Map([...kinds.keys()].map(c => [c, new LowestRanked<StreetDocument>(options.count * (kinds.get(c) === 'address' ? 2 : 1))]))
  for await (const doc of streamStreetDocuments(dir)) {
    const kind = kinds.get(doc.country)
    if (!kind) continue
    const wanted = kind === 'address' ? 'street' : kind
    if (doc.kind !== wanted) continue
    if (kind === 'address' && !((doc.addresses ?? 0) > 0 && doc.display?.street)) continue
    if (kind === 'street' && !doc.display?.street) continue
    pools.get(doc.country)!.offer(rank(doc.id, seed), doc)
  }

  const out = new Map<string, RoundTripSample[]>()
  for (const [country, kind] of kinds) {
    const docs = pools.get(country)!.sorted()
    const samples: RoundTripSample[] = []
    if (kind === 'address') {
      const profile = typedProfile(country)
      const file = join(dir, `addr-${country.toLowerCase()}.sqlite`)
      if (!existsSync(file))
        throw new Error(`${country} is at an address level but the release has no addr-${country.toLowerCase()}.sqlite`)
      const store = openStoreFile(file)
      try {
        for (const doc of docs) {
          if (samples.length >= options.count) break
          const hit = store.street.get(BigInt(doc.id)) as { hn: Uint8Array } | null
          if (!hit) continue
          const entries = decodeStreet(hit.hn, store.sources).entries.filter(e => e.isAddress && !e.range && e.houseNumber)
          if (!entries.length) continue
          const entry = entries[rank(`${doc.id}#`, seed) % entries.length]!
          samples.push({
            country,
            kind,
            expectId: encodeFeatureId({ kind: 'address', id: doc.id, number: entry.houseNumber }),
            queries: variantsOf({ number: entry.houseNumber, street: doc.display!.street, postcode: entry.postcode ?? doc.display?.postcode, city: doc.display?.locality }, profile),
          })
        }
      }
      finally {
        store.close()
      }
    }
    else {
      // Places and postcodes are queried by name; only streets need the profile.
      const profile = kind === 'street' ? typedProfile(country) : undefined
      for (const doc of docs.slice(0, options.count)) {
        const queries = profile
          ? variantsOf({ street: doc.display!.street, postcode: doc.display?.postcode, city: doc.display?.locality }, profile)
          : { full: kind === 'postcode' ? (doc.display?.postcode ?? doc.name) : placeLine(doc) }
        if (queries.full)
          samples.push({ country, kind, expectId: encodeFeatureId({ kind, id: doc.id }), queries })
      }
    }
    out.set(country, samples)
  }
  return out
}

/**
 * How people write a country's addresses and streets. A country known only by
 * its places or postcodes needs none: those samples are queried by name.
 */
function typedProfile(country: string): CountryProfile {
  const profile = profileFor(country)
  if (!profile)
    throw new Error(`${country} has no country profile, so its records cannot be written as people type them`)
  return profile
}

/** Whether the found records resolve as the level says (address levels only). */
function resolvesAsLevel(level: CoverageLevel, confidence: Partial<Record<Confidence, number>>): boolean {
  const total = Object.values(confidence).reduce((a, b) => a + (b ?? 0), 0)
  if (level !== 'rooftop' && level !== 'interpolated') return true
  if (!total) return false
  const rooftop = confidence.rooftop ?? 0
  const placed = rooftop + (confidence.interpolated ?? 0)
  return level === 'rooftop' ? rooftop * 2 > total : placed * 2 > total
}

/** Runs one country's samples through `search` and scores them. */
export async function roundTripCountry(country: string, level: CoverageLevel, samples: readonly RoundTripSample[], search: RoundTripSearch, thresholds: RoundTripThresholds, concurrency = 1): Promise<CountryRoundTrip> {
  const variants: Partial<Record<RoundTripVariant, VariantScore>> = {}
  const confidence: Partial<Record<Confidence, number>> = {}
  const misses: CountryRoundTrip['misses'] = []
  const found: Partial<Record<RoundTripVariant, { top1: number, top5: number, queries: number }>> = {}
  // Asked several at once, scored in the samples' order, so the report is the same for any number.
  const asked = samples.flatMap(sample => ROUND_TRIP_VARIANTS.flatMap(variant => sample.queries[variant] ? [{ sample, variant, q: sample.queries[variant] }] : []))
  const answers = await mapLimited(asked, concurrency, ({ q }) => search(q, country))
  for (const [i, { sample, variant, q }] of asked.entries()) {
    const hits = answers[i]!
    const at = hits.findIndex(h => h.id === sample.expectId)
    const score = found[variant] ?? { top1: 0, top5: 0, queries: 0 }
    score.queries++
    if (at === 0) score.top1++
    if (at >= 0 && at < 5) score.top5++
    found[variant] = score
    if (variant === 'full') {
      if (at === 0 && sample.kind === 'address') {
        const c = (hits[0]!.confidence ?? 'street') as Confidence
        confidence[c] = (confidence[c] ?? 0) + 1
      }
      if ((at < 0 || at >= 5) && misses.length < 5) misses.push({ q, expectId: sample.expectId })
    }
  }
  for (const [variant, s] of Object.entries(found) as Array<[RoundTripVariant, { top1: number, top5: number, queries: number }]>)
    variants[variant] = { queries: s.queries, top1: s.queries ? s.top1 / s.queries : 0, top5: s.queries ? s.top5 / s.queries : 0 }
  const threshold = thresholds[level]
  const full = variants.full
  const passed = !!full && full.top1 >= threshold.top1 && full.top5 >= threshold.top5
  return {
    country,
    level,
    kind: sampleKind(level),
    sampled: samples.length,
    variants,
    confidence,
    threshold,
    passed,
    levelVerified: passed && resolvesAsLevel(level, confidence),
    misses,
  }
}

const pct = (n: number): string => `${(n * 100).toFixed(1)}%`

/** One plain sentence for a country below its threshold, or whose level the round trip does not bear out. */
export function roundTripProblem(r: CountryRoundTrip, name: string): string | null {
  const full = r.variants.full
  if (!r.sampled || !full)
    return `${name} (${r.country}) has no ${r.kind === 'address' ? 'address points' : `${r.kind}s`} to sample, so its ${r.level} level is not checked.`
  if (!r.passed)
    return `${name} (${r.country}) found ${pct(full.top1)} of ${r.sampled.toLocaleString()} sampled ${r.kind === 'address' ? 'addresses' : `${r.kind}s`} first and ${pct(full.top5)} in the top five, below the ${r.level} thresholds of ${pct(r.threshold.top1)} and ${pct(r.threshold.top5)}.`
  if (!r.levelVerified) {
    const total = Object.values(r.confidence).reduce((a, b) => a + (b ?? 0), 0)
    const rooftop = r.confidence.rooftop ?? 0
    if (r.level === 'rooftop')
      return `${name} (${r.country}) is stated as rooftop, but only ${pct(total ? rooftop / total : 0)} of the addresses it found resolved on the building.`
    const placed = rooftop + (r.confidence.interpolated ?? 0)
    return `${name} (${r.country}) is stated as interpolated, but only ${pct(total ? placed / total : 0)} of the addresses it found resolved on the building or along the street.`
  }
  return null
}
