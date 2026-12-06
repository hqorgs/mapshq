/**
 * Enumeration and scraping detection (#67): keys harvesting the index through
 * typeahead, with alphabetical prefix sweeps, house-number walks along a
 * street or a proximity point dragged across a map, while staying under their
 * rate limit.
 *
 * Every `/v1` geocoding request is reduced to a few features (`featuresOf`)
 * and counted per key and window in the shared cache (`recordQuery`), after
 * the response is sent. What is kept is what the signals need and no more
 * (#112): a hash of the first three folded characters, a hash of the street
 * text beside a house number, the number, a coarse proximity cell, and
 * counts. The query text itself is never stored, and nothing outlives the
 * window by more than one more.
 *
 * `DetectEnumerationJob` reads each active key's last completed window
 * (`windowCounts`), scores it (`scoreWindow`) and acts on the score
 * (`app/Security/abuse.ts`).
 */

import { createHash } from 'node:crypto'
import { cache } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { foldText } from '../Search/normalize'

export type GeocodeEndpoint = 'suggest' | 'search' | 'reverse' | 'retrieve'

export interface QueryFeatures {
  endpoint: GeocodeEndpoint
  /** Hash of the first three folded characters of `q`, when it has three. */
  prefix?: string
  /** The same three characters as a number (base 37, letters and digits), for telling whether prefixes step in order. */
  prefixOrdinal?: number
  /** A house number at the start or end of `q`, and a hash of the rest. */
  houseNumber?: { street: string, number: number }
  /** The proximity point rounded to a 0.05° cell. */
  cell?: string
  /** Suggest with a `session_token`. */
  session: boolean
}

export interface WindowCounts {
  requests: number
  suggests: number
  suggestsWithoutSession: number
  retrieves: number
  /** Requests whose prefix was the first of its kind in the window. */
  newPrefixes: number
  prefixed: number
  /** Requests whose prefix came shortly after the key's previous one in the alphabet. */
  prefixSteps: number
  /** Distinct street and house-number pairs whose number is one or two above one already asked on the same street. */
  walkSteps: number
  /** Distinct street and house-number pairs asked. */
  numbered: number
  newCells: number
  withProximity: number
}

export type SignalName = 'distinctPrefixes' | 'prefixSequence' | 'houseNumberWalk' | 'proximitySweep' | 'noSession'

export interface WindowScore {
  /** 0 to 1. */
  score: number
  /** Each signal, 0 to 1, before weighting. */
  signals: Record<SignalName, number>
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** Hashes are keyed to the app, so the stored values mean nothing outside it. */
function hash(value: string): string {
  return createHash('sha256').update(`${config.app.key ?? ''}\u0000${value}`).digest('base64url').slice(0, 16)
}

function ordinal(prefix: string): number | undefined {
  let value = 0
  for (const char of prefix) {
    const digit = char === ' ' ? 0 : ALPHABET.indexOf(char) + 1
    if (digit === 0 && char !== ' ')
      return undefined
    value = value * 37 + digit
  }
  return value
}

// The street beside the number needs a few characters: two people typing
// "12 r" and "11 r" are not a walk.
const LEADING_NUMBER = /^(\d{1,5})[a-z]?\s+(\S.{3,})$/
const TRAILING_NUMBER = /^(\S.{3,}?)\s+(\d{1,5})[a-z]?$/

export function featuresOf(input: { endpoint: GeocodeEndpoint, q?: string | null, sessionToken?: string | null, proximity?: { lat: number, lng: number } | null }): QueryFeatures {
  const features: QueryFeatures = { endpoint: input.endpoint, session: !!input.sessionToken }
  const folded = input.q ? foldText(input.q) : ''
  if (folded.length >= 3) {
    const prefix = folded.slice(0, 3)
    features.prefix = hash(prefix)
    const value = ordinal(prefix)
    if (value !== undefined)
      features.prefixOrdinal = value
  }
  const leading = LEADING_NUMBER.exec(folded)
  const trailing = leading ? null : TRAILING_NUMBER.exec(folded)
  if (leading)
    features.houseNumber = { number: Number(leading[1]), street: hash(leading[2]!) }
  else if (trailing)
    features.houseNumber = { number: Number(trailing[2]), street: hash(trailing[1]!) }
  if (input.proximity && Number.isFinite(input.proximity.lat) && Number.isFinite(input.proximity.lng))
    features.cell = `${Math.floor(input.proximity.lat / 0.05)}:${Math.floor(input.proximity.lng / 0.05)}`
  return features
}

/** The start of the window `at` falls in, in ms. */
export function windowStart(at: number, minutes = config.mapshq.abuse.windowMinutes): number {
  const size = minutes * 60_000
  return Math.floor(at / size) * size
}

const COUNTERS: ReadonlyArray<keyof WindowCounts> = ['requests', 'suggests', 'suggestsWithoutSession', 'retrieves', 'newPrefixes', 'prefixed', 'prefixSteps', 'walkSteps', 'numbered', 'newCells', 'withProximity']

const counterKey = (keyId: number, window: number, counter: string): string => `abuse:${keyId}:${window}:${counter}`

/**
 * The key's previous prefix ordinal, in this process. A sweep sent through
 * several processes still steps forward in each of them, by about as many
 * places as there are processes, which `PREFIX_STEP` allows for.
 */
const lastOrdinal = new Map<number, number>()
const MAX_TRACKED_KEYS = 50_000
const PREFIX_STEP = 64

/** Count one request's features in the key's current window. */
export async function recordQuery(keyId: number, features: QueryFeatures, at = Date.now()): Promise<void> {
  const window = windowStart(at)
  // Two windows: the one being scored and the one being filled.
  const ttl = config.mapshq.abuse.windowMinutes * 60 * 2 + 60
  const bump = async (counter: keyof WindowCounts): Promise<void> => {
    const key = counterKey(keyId, window, counter)
    // Create it with its expiry first (only if absent), so no process can count into a key that never expires.
    await cache.add(key, 0, ttl)
    await cache.increment(key)
  }
  const isNew = async (name: string): Promise<boolean> => await cache.add(counterKey(keyId, window, name), 1, ttl)

  const work: Array<Promise<void>> = [bump('requests')]
  if (features.endpoint === 'suggest') {
    work.push(bump('suggests'))
    if (!features.session)
      work.push(bump('suggestsWithoutSession'))
  }
  if (features.endpoint === 'retrieve')
    work.push(bump('retrieves'))
  if (features.prefix) {
    work.push(bump('prefixed'))
    work.push(isNew(`p:${features.prefix}`).then(fresh => fresh ? bump('newPrefixes') : undefined))
  }
  if (features.prefixOrdinal !== undefined) {
    const previous = lastOrdinal.get(keyId)
    if (previous !== undefined && features.prefixOrdinal > previous && features.prefixOrdinal - previous <= PREFIX_STEP)
      work.push(bump('prefixSteps'))
    lastOrdinal.delete(keyId)
    lastOrdinal.set(keyId, features.prefixOrdinal)
    if (lastOrdinal.size > MAX_TRACKED_KEYS)
      lastOrdinal.delete(lastOrdinal.keys().next().value!)
  }
  if (features.houseNumber) {
    const { street, number } = features.houseNumber
    work.push((async () => {
      // Each pair once: retyping the same address is not a step.
      if (!await isNew(`h:${street}:${number}`))
        return
      await bump('numbered')
      // One or two below: walking every number, or one side of the street.
      const below = await Promise.all([1, 2].map(step => number - step > 0 ? cache.has(counterKey(keyId, window, `h:${street}:${number - step}`)) : false))
      if (below.some(Boolean))
        await bump('walkSteps')
    })())
  }
  if (features.cell) {
    work.push(bump('withProximity'))
    work.push(isNew(`c:${features.cell}`).then(fresh => fresh ? bump('newCells') : undefined))
  }
  await Promise.all(work)
}

/** The counters of one key's window. */
export async function windowCounts(keyId: number, window: number): Promise<WindowCounts> {
  const values = await Promise.all(COUNTERS.map(async counter => Number(await cache.get(counterKey(keyId, window, counter)) ?? 0)))
  return Object.fromEntries(COUNTERS.map((counter, i) => [counter, Number.isFinite(values[i]) ? values[i]! : 0])) as unknown as WindowCounts
}

/** Map `share` linearly from `low` (0) to `high` (1). */
const ramp = (share: number, low: number, high: number): number => Math.max(0, Math.min(1, (share - low) / (high - low)))
const share = (part: number, whole: number): number => whole > 0 ? part / whole : 0

/**
 * Score one window. Typing an address repeats its first three characters on
 * every keystroke and keeps its proximity point, so ordinary traffic, however
 * many people share the key, sits near a tenth on the prefix and proximity
 * signals; a sweep sits near one.
 */
export function scoreWindow(counts: WindowCounts, weights: Record<SignalName, number> = config.mapshq.abuse.weights): WindowScore {
  const signals: Record<SignalName, number> = {
    distinctPrefixes: counts.prefixed >= 20 ? ramp(share(counts.newPrefixes, counts.prefixed), 0.3, 0.9) : 0,
    prefixSequence: counts.prefixed >= 20 ? ramp(share(counts.prefixSteps, counts.prefixed), 0.1, 0.6) : 0,
    houseNumberWalk: counts.numbered >= 20 ? ramp(share(counts.walkSteps, counts.numbered), 0.2, 0.7) : 0,
    proximitySweep: counts.withProximity >= 20 ? ramp(share(counts.newCells, counts.withProximity), 0.4, 0.9) : 0,
    noSession: counts.suggests >= 20 ? ramp(share(counts.suggestsWithoutSession, counts.suggests), 0.8, 1) * (1 - Math.min(1, share(counts.retrieves, counts.suggests) * 20)) : 0,
  }
  let score = 0
  for (const name of Object.keys(signals) as SignalName[]) score += signals[name] * (weights[name] ?? 0)
  return { score: Math.min(1, Math.round(score * 1000) / 1000), signals }
}
