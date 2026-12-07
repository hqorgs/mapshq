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
import { getSharedRedis } from '../Support/redis'

export type GeocodeEndpoint = 'suggest' | 'search' | 'reverse' | 'retrieve' | 'postcode'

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
const MAX_TRACKED_KEYS = 10_000
const PREFIX_STEP = 64
/** Cap per-window Redis Sets so an enumeration scraper cannot bloat Redis RAM past ~200 KB/key. */
const MAX_REDIS_SET_MEMBERS = 4096

/**
 * Atomic single-RTT update for Redis: stores all 11 counters in one Hash
 * (`KEYS[1]`) and tracks unique prefixes (`KEYS[2]`), house numbers (`KEYS[3]`)
 * and proximity cells (`KEYS[4]`) in capped Sets.
 */
const RECORD_QUERY_LUA = `
local hkey, pkey, hnkey, ckey = KEYS[1], KEYS[2], KEYS[3], KEYS[4]
local ttl = tonumber(ARGV[1])
local isSuggest = ARGV[2] == '1'
local noSession = ARGV[3] == '1'
local isRetrieve = ARGV[4] == '1'
local prefix = ARGV[5]
local prefixStep = ARGV[6] == '1'
local hnCur = ARGV[7]
local cell = ARGV[12]
local cap = tonumber(ARGV[13])

local function addCapped(skey, member)
  if redis.call('SISMEMBER', skey, member) == 1 then return 0 end
  local n = redis.call('SCARD', skey)
  if n < cap then
    redis.call('SADD', skey, member)
    if n == 0 then redis.call('EXPIRE', skey, ttl) end
  end
  return 1
end

local reqs = redis.call('HINCRBY', hkey, 'requests', 1)
if reqs == 1 then redis.call('EXPIRE', hkey, ttl) end
if isSuggest then
  redis.call('HINCRBY', hkey, 'suggests', 1)
  if noSession then redis.call('HINCRBY', hkey, 'suggestsWithoutSession', 1) end
end
if isRetrieve then redis.call('HINCRBY', hkey, 'retrieves', 1) end
if prefix ~= '' then
  redis.call('HINCRBY', hkey, 'prefixed', 1)
  if addCapped(pkey, prefix) == 1 then redis.call('HINCRBY', hkey, 'newPrefixes', 1) end
end
if prefixStep then redis.call('HINCRBY', hkey, 'prefixSteps', 1) end
if hnCur ~= '' then
  if addCapped(hnkey, hnCur) == 1 then
    redis.call('HINCRBY', hkey, 'numbered', 1)
    -- ARGV[8..11]: the numbers one and two below and above, '' where there are none.
    for i = 8, 11 do
      if ARGV[i] ~= '' and redis.call('SISMEMBER', hnkey, ARGV[i]) == 1 then
        redis.call('HINCRBY', hkey, 'walkSteps', 1)
        break
      end
    end
  end
end
if cell ~= '' then
  redis.call('HINCRBY', hkey, 'withProximity', 1)
  if addCapped(ckey, cell) == 1 then redis.call('HINCRBY', hkey, 'newCells', 1) end
end
return 1
`

/** Count one request's features in the key's current window. */
export async function recordQuery(keyId: number, features: QueryFeatures, at = Date.now()): Promise<void> {
  const window = windowStart(at)
  // Two windows: the one being scored and the one being filled.
  const ttl = config.mapshq.abuse.windowMinutes * 60 * 2 + 60

  let isPrefixStep = false
  if (features.prefixOrdinal !== undefined) {
    const previous = lastOrdinal.get(keyId)
    // Either way: a sweep can run down the alphabet as well as up it.
    const delta = previous !== undefined ? Math.abs(features.prefixOrdinal - previous) : 0
    if (previous !== undefined && delta > 0 && delta <= PREFIX_STEP)
      isPrefixStep = true
    lastOrdinal.delete(keyId)
    lastOrdinal.set(keyId, features.prefixOrdinal)
    if (lastOrdinal.size > MAX_TRACKED_KEYS)
      lastOrdinal.delete(lastOrdinal.keys().next().value!)
  }

  const redis = getSharedRedis()
  if (redis) {
    const base = `${redis.prefix}abuse:${keyId}:${window}`
    const hn = features.houseNumber
    await redis.client.send('EVAL', [
      RECORD_QUERY_LUA,
      '4',
      `${base}:c`,
      `${base}:p`,
      `${base}:h`,
      `${base}:g`,
      String(ttl),
      features.endpoint === 'suggest' ? '1' : '0',
      features.endpoint === 'suggest' && !features.session ? '1' : '0',
      features.endpoint === 'retrieve' ? '1' : '0',
      features.prefix ?? '',
      isPrefixStep ? '1' : '0',
      hn ? `${hn.street}:${hn.number}` : '',
      // One or two above or below: catches ascending and descending walks, every number or one side.
      ...[-2, -1, 1, 2].map(step => hn && hn.number + step > 0 ? `${hn.street}:${hn.number + step}` : ''),
      features.cell ?? '',
      String(MAX_REDIS_SET_MEMBERS),
    ])
    return
  }

  const bump = async (counter: keyof WindowCounts): Promise<void> => {
    const key = counterKey(keyId, window, counter)
    const n = await cache.increment(key)
    if (n === 1)
      await cache.ttl(key, ttl)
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
  if (isPrefixStep)
    work.push(bump('prefixSteps'))
  if (features.houseNumber) {
    const { street, number } = features.houseNumber
    work.push((async () => {
      // Each pair once: retyping the same address is not a step.
      if (!await isNew(`h:${street}:${number}`))
        return
      await bump('numbered')
      // One or two above or below: catches ascending and descending walks, every number or one side.
      const adjacent = await Promise.all([-2, -1, 1, 2].map(step => number + step > 0 ? cache.has(counterKey(keyId, window, `h:${street}:${number + step}`)) : false))
      if (adjacent.some(Boolean))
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
  const redis = getSharedRedis()
  if (redis) {
    const raw = (await redis.client.hgetall(`${redis.prefix}abuse:${keyId}:${window}:c`)) as Record<string, string> | null
    const counts = {} as Record<keyof WindowCounts, number>
    for (const counter of COUNTERS) {
      const v = Number(raw?.[counter] ?? 0)
      counts[counter] = Number.isFinite(v) ? v : 0
    }
    return counts
  }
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
