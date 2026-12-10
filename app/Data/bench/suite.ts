/**
 * Unified MapsHQ micro & meso benchmark suite.
 *
 * Measures every core in-process MapsHQ hot path with zero external services
 * (no Typesense, DuckDB, or network calls): text normalization, query
 * tokenization & hypothesis building, spatial point-to-country lookup,
 * multi-hypothesis ranking, result cache keying, feature ID encode/decode,
 * in-memory street index & Damerau-Levenshtein matching, Tier-2 street codec &
 * curved-centreline house-number interpolation, Tilequery MVT geometry prep &
 * spatial query, IANA timezone offset calculation, and IP parsing.
 *
 * Run via `bun run bench` (`buddy bench:suite`) or verified in CI via
 * `tests/perf/benchmarks.test.ts`.
 */

import type { RankCandidate } from '../../Search/rank'
import type { LatLng, StreetDocument } from '../../Search/StreetIndex'
import type { AddressInput, HouseNumberEntry } from '../../Search/tier2/codec'
import type { DecodedFeature, DecodedLayer, DecodedTile, PreparedTile, QueriedTile } from '../../Tiles/FeatureQuery'
import process from 'node:process'
import { decodeFeatureId, decodePointId, encodeFeatureId, encodePointId } from '../../Search/FeatureId'
import { parseAt, zoneOffset } from '../../Search/Lookup/timezoneOffset'
import { editDistance, MemoryStreetIndex, tokenMatch } from '../../Search/MemoryStreetIndex'
import { foldText } from '../../Search/normalize'
import { countryAt } from '../../Search/Query/countryAt'
import { buildHypotheses } from '../../Search/Query/hypotheses'
import { tokenize } from '../../Search/Query/tokenize'
import { rank } from '../../Search/rank'
import { cacheableQuery, resultCacheKey } from '../../Search/ResultCache'
import { decodeStreet, encodeStreet, scanHouseNumber } from '../../Search/tier2/codec'
import { decodePolyline, encodePolyline, interpolateHouseNumber } from '../../Search/tier2/Interpolate'
import { ipv6Bytes, locatable, parseIp, specialPurpose } from '../../Support/ipAddress'
import { prepareTile, queryTiles } from '../../Tiles/FeatureQuery'

export type BenchSuiteName
  = | 'normalize'
    | 'query'
    | 'geo'
    | 'ranking'
    | 'cache'
    | 'featureId'
    | 'streetIndex'
    | 'tier2'
    | 'tilequery'
    | 'timezone'
    | 'ip'

export interface BenchCase {
  /** Stable unique identifier (`<suite>/<name>`). */
  id: string
  suite: BenchSuiteName
  name: string
  /** Number of inner calls per timed batch (keeps sub-microsecond ops accurate). */
  batchSize: number
  /** Upper bound for mean latency per single operation in microseconds (CI budget). */
  budgetMeanUs: number
  setup?: () => void | Promise<void>
  fn: () => unknown | Promise<unknown>
  teardown?: () => void | Promise<void>
}

export interface BenchCaseResult {
  id: string
  suite: BenchSuiteName
  name: string
  samples: number
  batchSize: number
  opsPerSec: number
  meanUs: number
  p50Us: number
  p95Us: number
  p99Us: number
  minUs: number
  maxUs: number
  budgetMeanUs: number
  passedBudget: boolean
}

export interface BenchSuiteReport {
  generatedAt: string
  runtime: string
  platform: string
  arch: string
  cpuCount: number
  results: BenchCaseResult[]
  failures: string[]
  passedBudgets: boolean
}

export interface BenchComparisonRow {
  id: string
  baselineMeanUs: number
  currentMeanUs: number
  deltaPct: number
  speedup: number
  regressed: boolean
}

export interface BenchComparison {
  thresholdPct: number
  rows: BenchComparisonRow[]
  regressions: BenchComparisonRow[]
  improvements: BenchComparisonRow[]
  passed: boolean
}

export interface RunSuiteOptions {
  /** Only run cases belonging to this suite. */
  suite?: string
  /** Substring filter matched case-insensitively against `case.id`. */
  filter?: string
  /** Number of timed batch samples per benchmark case (default 40). */
  samples?: number
  /** Warmup batch count before measuring (default 6). */
  warmup?: number
  /** Multiplier applied to `budgetMeanUs` (e.g., 1.5 on shared CI VMs). */
  budgetScale?: number
}

function nowNs(): number {
  if (typeof Bun !== 'undefined' && typeof Bun.nanoseconds === 'function')
    return Bun.nanoseconds()
  return performance.now() * 1_000_000
}

function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length)
    return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]!
}

function round(n: number, places = 3): number {
  const f = 10 ** places
  return Math.round(n * f) / f
}

/** Deterministic PRNG (Mulberry32) so synthetic fixtures never drift between runs. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Deterministic synthetic fixtures (built lazily per suite)
// ---------------------------------------------------------------------------

const ASCII_ALREADY_FOLDED = [
  '1600 pennsylvania ave nw washington dc 20500',
  '221b baker street london nw1 6xe',
  'rue de rivoli 75001 paris',
  'friedrichstrasse 43 berlin 10117',
  'main street boston ma 02108',
  'market st san francisco ca 94103',
  'queen street west toronto on',
  'damrak 1 amsterdam 1012 lg',
]

const ASCII_MIXED_INPUTS = [
  '1600 Pennsylvania Ave. NW, Washington, DC 20500',
  '221B Baker St, London NW1 6XE',
  '10 Downing St., Westminster, London',
  '350 Fifth Ave, Suite 4200, New York, NY 10118',
  '1234 N. Main St. Apt #4B, Springfield, IL',
  '42-44 King\'s Road, Chelsea, London',
  '742 Evergreen Terrace, Springfield, OR 97477',
  '1 Infinite Loop, Cupertino, CA 95014',
]

const UNICODE_INPUTS = [
  'Champs-Élysées 75008 Paris, Île-de-France',
  'Friedrichstraße 123, 10117 Berlin, Deutschland',
  'Świętokrzyska 18, 00-052 Warszawa',
  'Østergade 15, 1100 København K',
  'Laugavegur 22, 101 Reykjavík, Ísland',
  'Кнез Михаилова 10, 11000 Београд',
  'Λεωφόρος Βασιλίσσης Σοφίας 45, Αθήνα',
  'Cœur de Lion, Rue Saint-Honoré, Québec',
]

const QUERY_SAMPLES: ReadonlyArray<{ q: string, proximity?: LatLng, countries?: string[], ipCountry?: string }> = [
  { q: '1600 Pennsylvania Ave NW, Washington DC 20500', proximity: { lat: 38.8977, lng: -77.0365 } },
  { q: '221B Baker Street, London NW1 6XE', proximity: { lat: 51.5237, lng: -0.1585 } },
  { q: 'Friedrichstraße 43, 10117 Berlin', proximity: { lat: 52.5074, lng: 13.3904 } },
  { q: '16 Rue de la Paix, 75002 Paris', ipCountry: 'FR' },
  { q: 'Damrak 1, 1012 LG Amsterdam', countries: ['NL'] },
  { q: '1234 Main St Apt 4B, Boston MA', countries: ['US'] },
  { q: '100 Queen St W, Toronto ON M5H 2N2', countries: ['CA'] },
  { q: 'Via del Corso 120, 00186 Roma', proximity: { lat: 41.9028, lng: 12.4964 } },
  { q: '350 5th Ave #4200, New York', proximity: { lat: 40.7484, lng: -73.9857 } },
  { q: '12/3 Marszałkowska, 00-590 Warszawa', ipCountry: 'PL' },
]

const COUNTRY_POINTS: readonly LatLng[] = [
  { lat: 40.7536, lng: -73.9832 }, // US (NYC)
  { lat: 51.5007, lng: -0.1246 }, // GB (London)
  { lat: 48.8566, lng: 2.3522 }, // FR (Paris)
  { lat: 52.52, lng: 13.405 }, // DE (Berlin)
  { lat: 43.6532, lng: -79.3832 }, // CA (Toronto)
  { lat: 41.9028, lng: 12.4964 }, // IT (Rome)
  { lat: 40.4168, lng: -3.7038 }, // ES (Madrid)
  { lat: 59.9139, lng: 10.7522 }, // NO (Oslo)
  { lat: 64.1466, lng: -21.9426 }, // IS (Reykjavik - coastal)
  { lat: 37.7749, lng: -122.4194 }, // US (SF - coastal)
  { lat: 35.6762, lng: 139.6503 }, // JP (Tokyo)
  { lat: 32.0, lng: -40.0 }, // Open Atlantic Ocean (miss)
]

function buildRankCandidates(count: number): RankCandidate[] {
  const rand = mulberry32(42)
  const out: RankCandidate[] = []
  const countries = ['US', 'GB', 'FR', 'DE', 'CA', 'NL']
  for (let i = 0; i < count; i++) {
    const idNum = 10_000_000 + (i % Math.floor(count * 0.8)) // ~20% duplicates across hypotheses
    const isStreet = i % 4 !== 0
    const numberHit = isStreet ? (i % 3 === 0 ? 'exact' : i % 3 === 1 ? 'interpolated' : 'none') : 'none'
    out.push({
      hit: {
        document: {
          id: String(idNum),
          kind: isStreet ? 'street' : 'place',
          name: `street ${idNum}`,
          locality: ['metropolis'],
          country: countries[i % countries.length]!,
          location: { lat: 40.7 + rand() * 0.2, lng: -74.0 + rand() * 0.2 },
          importance: Math.floor(rand() * 250_000),
        },
        textScore: 0.4 + rand() * 0.6,
        typos: i % 7 === 0 ? 1 : 0,
        distanceMeters: rand() * 80_000,
      },
      resolution: isStreet
        ? {
            numberHit,
            houseNumber: numberHit === 'none' ? undefined : String(10 + (i % 400)),
            location: { lat: 40.75, lng: -73.98 },
            confidence: numberHit === 'exact' ? 'rooftop' : numberHit === 'interpolated' ? 'interpolated' : 'street',
            accuracy: numberHit === 'exact' ? 'rooftop' : numberHit === 'interpolated' ? 'interpolated' : 'centroid',
            sources: ['overture'],
          }
        : undefined,
      hypothesis: i % 2,
    })
  }
  return out
}

function buildStreetDocuments(count: number): StreetDocument[] {
  const rand = mulberry32(1337)
  const prefixes = ['main', 'oak', 'maple', 'washington', 'broadway', 'park', 'high', 'king', 'queen', 'church', 'victoria', 'station', 'friedrich', 'haupt', 'rivoli', 'saint', 'charles', 'market', 'mission', 'lincoln']
  const suffixes = ['street', 'avenue', 'boulevard', 'road', 'lane', 'drive', 'platz', 'strasse', 'rue', 'weg']
  const cities = ['boston', 'london', 'paris', 'berlin', 'toronto', 'amsterdam', 'madrid', 'rome', 'zurich', 'oslo']
  const countries = ['US', 'GB', 'FR', 'DE', 'CA', 'NL', 'ES', 'IT', 'CH', 'NO']
  const docs: StreetDocument[] = []
  for (let i = 0; i < count; i++) {
    const cIdx = i % countries.length
    const p1 = prefixes[Math.floor(rand() * prefixes.length)]!
    const p2 = suffixes[Math.floor(rand() * suffixes.length)]!
    docs.push({
      id: String(1_000_000 + i),
      kind: i % 10 === 0 ? 'place' : 'street',
      name: `${p1} ${p2}`,
      name_alt: i % 5 === 0 ? [`old ${p1} ${p2}`] : undefined,
      locality: [cities[cIdx]!],
      region: ['central'],
      postcodes: [String(10000 + (i % 89999))],
      country: countries[cIdx]!,
      location: { lat: 40 + rand() * 15, lng: -75 + rand() * 90 },
      importance: Math.floor(rand() * 100_000),
    })
  }
  // Ensure deterministic hits for benchmark queries.
  docs[0] = {
    id: '9000001',
    kind: 'street',
    name: 'pennsylvania avenue',
    name_alt: ['pennsylvania ave'],
    locality: ['washington'],
    region: ['dc'],
    postcodes: ['20500'],
    country: 'US',
    location: { lat: 38.8977, lng: -77.0365 },
    importance: 95_000,
  }
  docs[1] = {
    id: '9000002',
    kind: 'street',
    name: 'baker street',
    locality: ['london'],
    region: ['england'],
    postcodes: ['nw16xe'],
    country: 'GB',
    location: { lat: 51.5237, lng: -0.1585 },
    importance: 88_000,
  }
  return docs
}

function buildCurvedPolyline(vertices: number): LatLng[] {
  const pts: LatLng[] = []
  for (let i = 0; i < vertices; i++) {
    const t = i / (vertices - 1)
    pts.push({
      lat: 51.500 + t * 0.004 + Math.sin(t * Math.PI * 2) * 0.0003,
      lng: -0.128 + t * 0.006 + Math.cos(t * Math.PI * 1.5) * 0.00025,
    })
  }
  return pts
}

function buildTier2Addresses(count: number): AddressInput[] {
  const out: AddressInput[] = []
  for (let i = 1; i <= count; i++) {
    out.push({
      houseNumber: i % 17 === 0 ? `${i * 2}B` : String(i * 2),
      latE6: 40_750_000 + i * 20,
      lngE6: -73_990_000 + i * 20,
      placement: i % 5 === 0 ? 'entrance' : 'rooftop',
      postcode: '10001',
      sourceId: 0,
    })
  }
  return out
}

function buildSyntheticDecodedTile(featureCount: number): DecodedTile {
  const rand = mulberry32(2026)
  const extent = 4096

  const makeFeatures = (count: number, type: 1 | 2 | 3, layerName: string): DecodedFeature[] => {
    const list: DecodedFeature[] = []
    for (let i = 0; i < count; i++) {
      const cx = Math.floor(rand() * extent)
      const cy = Math.floor(rand() * extent)
      let geom: Array<Array<{ x: number, y: number }>>
      if (type === 1) {
        geom = [[{ x: cx, y: cy }]]
      }
      else if (type === 2) {
        const len = 80 + Math.floor(rand() * 240)
        const angle = rand() * Math.PI * 2
        const mx = Math.round(cx + Math.cos(angle) * len * 0.5)
        const my = Math.round(cy + Math.sin(angle) * len * 0.5)
        const ex = Math.round(cx + Math.cos(angle) * len)
        const ey = Math.round(cy + Math.sin(angle) * len)
        geom = [[{ x: cx, y: cy }, { x: mx, y: my }, { x: ex, y: ey }]]
      }
      else {
        const w = 30 + Math.floor(rand() * 90)
        const h = 30 + Math.floor(rand() * 90)
        geom = [[
          { x: cx, y: cy },
          { x: cx + w, y: cy },
          { x: cx + w, y: cy + h },
          { x: cx, y: cy + h },
          { x: cx, y: cy },
        ]]
      }
      list.push({
        id: i % 5 === 0 ? undefined : i + 1,
        type,
        properties: { class: layerName, name: `${layerName}_${i}`, rank: i % 10 },
        loadGeometry: () => geom,
      })
    }
    return list
  }

  const buildingCount = Math.floor(featureCount * 0.5)
  const roadCount = Math.floor(featureCount * 0.3)
  const poiCount = featureCount - buildingCount - roadCount

  const toLayer = (features: DecodedFeature[]): DecodedLayer => ({
    extent,
    length: features.length,
    feature: (i: number) => features[i]!,
  })

  return {
    layers: {
      building: toLayer(makeFeatures(buildingCount, 3, 'building')),
      transportation: toLayer(makeFeatures(roadCount, 2, 'road')),
      poi: toLayer(makeFeatures(poiCount, 1, 'poi')),
    },
  }
}

// ---------------------------------------------------------------------------
// Suite registry
// ---------------------------------------------------------------------------

export function createBenchmarkSuite(): BenchCase[] {
  let rankCandidates: RankCandidate[] = []
  let streetIndex: MemoryStreetIndex | null = null
  let streetDocs: StreetDocument[] = []
  let polylinePts: LatLng[] = []
  let polylineBlob: Uint8Array = new Uint8Array(0)
  let belowEntry: HouseNumberEntry
  let aboveEntry: HouseNumberEntry
  let rangeEntry: HouseNumberEntry
  let tier2Addresses: AddressInput[] = []
  let tier2Blob: Uint8Array = new Uint8Array(0)
  let rawTile: DecodedTile
  let preparedTile: PreparedTile
  let queriedTiles: QueriedTile[] = []

  const featureRefs = [
    { kind: 'street' as const, id: '1844674407370955161' },
    { kind: 'address' as const, id: '9001234567', number: '221B', unit: 'Apt 4/A' },
    { kind: 'postcode' as const, id: '77123456', postcode: 'SW1A2AA' },
    { kind: 'poi' as const, id: '4455667788' },
  ]
  const encodedIds = featureRefs.map(encodeFeatureId)
  const pointSamples = [
    { lat: 51.500712, lng: -0.124625 },
    { lat: 40.753611, lng: -73.983244 },
    { lat: 48.856614, lng: 2.352222 },
  ]
  const encodedPointIds = pointSamples.map(encodePointId)

  const tzZones = ['America/New_York', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Asia/Tokyo', 'Australia/Sydney', 'America/Toronto', 'Europe/Dublin']
  const tzDates = [
    new Date('2026-01-15T12:00:00Z'),
    new Date('2026-07-15T12:00:00Z'),
    new Date('2026-03-29T01:30:00Z'),
    new Date('2026-10-25T01:30:00Z'),
  ]
  const tzParseInputs = ['2026-03-08T07:00:00Z', '2026-07-15T14:30:00+02:00', '1772953200', '2026-12-10T18:04:06.123Z']
  const ipInputs = ['8.8.8.8', '1.1.1.1', '192.168.1.1', '2001:4860:4860::8888', '2606:4700:4700::1111', '::ffff:8.8.4.4', 'fe80::1', '198.51.100.42']

  let sink = 0
  const touch = (v: unknown): void => {
    if (typeof v === 'number')
      sink ^= v | 0
    else if (typeof v === 'string')
      sink ^= v.length
    else if (Array.isArray(v))
      sink ^= v.length
    else if (v)
      sink ^= 1
  }

  return [
    // --- 1. Normalization ---
    {
      id: 'normalize/foldText-ascii-clean',
      suite: 'normalize',
      name: 'foldText (already-folded ASCII)',
      batchSize: 500,
      budgetMeanUs: 4,
      fn: () => {
        for (let i = 0; i < ASCII_ALREADY_FOLDED.length; i++)
          touch(foldText(ASCII_ALREADY_FOLDED[i]!))
      },
    },
    {
      id: 'normalize/foldText-ascii-mixed',
      suite: 'normalize',
      name: 'foldText (mixed-case ASCII + punctuation)',
      batchSize: 500,
      budgetMeanUs: 8,
      fn: () => {
        for (let i = 0; i < ASCII_MIXED_INPUTS.length; i++)
          touch(foldText(ASCII_MIXED_INPUTS[i]!))
      },
    },
    {
      id: 'normalize/foldText-unicode',
      suite: 'normalize',
      name: 'foldText (EU diacritics + Cyrillic + Greek)',
      batchSize: 150,
      budgetMeanUs: 55,
      fn: () => {
        for (let i = 0; i < UNICODE_INPUTS.length; i++)
          touch(foldText(UNICODE_INPUTS[i]!))
      },
    },

    // --- 2. Query pipeline (tokenize + classify + hypotheses) ---
    {
      id: 'query/tokenize',
      suite: 'query',
      name: 'tokenize (10 international queries)',
      batchSize: 100,
      budgetMeanUs: 60,
      fn: () => {
        for (let i = 0; i < QUERY_SAMPLES.length; i++)
          touch(tokenize(QUERY_SAMPLES[i]!.q).tokens.length)
      },
    },
    {
      id: 'query/buildHypotheses',
      suite: 'query',
      name: 'buildHypotheses (10 queries w/ proximity & profiles)',
      batchSize: 25,
      budgetMeanUs: 300,
      fn: () => {
        for (let i = 0; i < QUERY_SAMPLES.length; i++) {
          const s = QUERY_SAMPLES[i]!
          touch(buildHypotheses(s.q, { proximity: s.proximity, countries: s.countries, ipCountry: s.ipCountry }).length)
        }
      },
    },

    // --- 3. Spatial point-to-country lookup ---
    {
      id: 'geo/countryAt-global',
      suite: 'geo',
      name: 'countryAt (12 global/coastal/ocean points)',
      batchSize: 50,
      budgetMeanUs: 40,
      fn: () => {
        for (let i = 0; i < COUNTRY_POINTS.length; i++)
          touch(countryAt(COUNTRY_POINTS[i]!))
      },
    },

    // --- 4. Search Ranking ---
    {
      id: 'ranking/rank-120',
      suite: 'ranking',
      name: 'rank (120 candidates -> top 10, dedupe + proximity)',
      batchSize: 100,
      budgetMeanUs: 90,
      setup: () => {
        rankCandidates = buildRankCandidates(120)
      },
      fn: () => {
        touch(rank(rankCandidates, { hasNumber: true, hasProximity: true, limit: 10 }).length)
      },
    },
    {
      id: 'ranking/rank-120-debug',
      suite: 'ranking',
      name: 'rank (120 candidates -> top 10, debug breakdown)',
      batchSize: 100,
      budgetMeanUs: 100,
      setup: () => {
        if (!rankCandidates.length)
          rankCandidates = buildRankCandidates(120)
      },
      fn: () => {
        touch(rank(rankCandidates, { hasNumber: true, hasProximity: true, limit: 10, debug: true }).length)
      },
    },

    // --- 5. Result cache key normalization ---
    {
      id: 'cache/resultCacheKey',
      suite: 'cache',
      name: 'cacheableQuery + resultCacheKey (suggest/search)',
      batchSize: 500,
      budgetMeanUs: 6,
      fn: () => {
        const cq = cacheableQuery('  1600 Pennsylvania   Ave NW  ', {
          proximity: { lat: 38.89771, lng: -77.03652 },
          countries: ['US', 'CA'],
          types: ['address', 'street'],
          limit: 5,
          language: 'en',
        })
        touch(resultCacheKey('suggest', cq, '2026-12-10-global'))
      },
    },

    // --- 6. Feature IDs ---
    {
      id: 'featureId/encode-decode',
      suite: 'featureId',
      name: 'encode/decode FeatureId + PointId (7 ids)',
      batchSize: 200,
      budgetMeanUs: 25,
      fn: () => {
        for (let i = 0; i < featureRefs.length; i++) {
          touch(encodeFeatureId(featureRefs[i]!))
          touch(decodeFeatureId(encodedIds[i]!).id)
        }
        for (let i = 0; i < pointSamples.length; i++) {
          touch(encodePointId(pointSamples[i]!))
          touch(decodePointId(encodedPointIds[i]!)?.lat ?? 0)
        }
      },
    },

    // --- 7. Street Index & Fuzzy Matching ---
    {
      id: 'streetIndex/editDistance-max1',
      suite: 'streetIndex',
      name: 'editDistance (Damerau-Levenshtein max=1, 8 pairs)',
      batchSize: 500,
      budgetMeanUs: 4,
      fn: () => {
        touch(editDistance('pennsylvania', 'pensylvania', 1))
        touch(editDistance('friedrichstrasse', 'freidrichstrasse', 1))
        touch(editDistance('washington', 'washngton', 1))
        touch(editDistance('westminster', 'westminstre', 1))
        touch(editDistance('boulevard', 'boulevards', 1))
        touch(editDistance('amsterdam', 'amsterdan', 1))
        touch(editDistance('california', 'massachusetts', 1))
        touch(editDistance('baker', 'bakers', 1))
      },
    },
    {
      id: 'streetIndex/memory-search-2k',
      suite: 'streetIndex',
      name: 'MemoryStreetIndex.search (2,000 docs, prefix + typo)',
      batchSize: 5,
      budgetMeanUs: 450,
      setup: async () => {
        streetDocs = buildStreetDocuments(2000)
        streetIndex = new MemoryStreetIndex()
        await streetIndex.createRelease('bench')
        await streetIndex.import('bench', streetDocs)
        await streetIndex.activate('bench')
      },
      fn: async () => {
        const res = await streetIndex!.search([
          { text: 'pensylvania ave', countries: ['US'], proximity: { lat: 38.8977, lng: -77.0365 }, limit: 10 },
          { text: 'baker str', countries: ['GB'], proximity: { lat: 51.5237, lng: -0.1585 }, limit: 10 },
        ])
        touch(res[0]!.length + res[1]!.length)
      },
    },
    {
      id: 'streetIndex/tokenMatch',
      suite: 'streetIndex',
      name: 'tokenMatch (20 docs × 3 tokens)',
      batchSize: 100,
      budgetMeanUs: 50,
      setup: () => {
        if (!streetDocs.length)
          streetDocs = buildStreetDocuments(100)
      },
      fn: () => {
        const fields = ['name', 'name_alt', 'locality', 'postcodes', 'region'] as const
        for (let i = 0; i < 20; i++)
          touch(tokenMatch(streetDocs[i]!, ['pensylvania', 'avenue', 'wash'], fields, true)?.typos ?? -1)
      },
    },

    // --- 8. Tier-2 codec & interpolation ---
    {
      id: 'tier2/codec-encode-decode-scan',
      suite: 'tier2',
      name: 'Tier-2 encodeStreet + decodeStreet + scanHouseNumber (250 pts)',
      batchSize: 20,
      budgetMeanUs: 500,
      setup: () => {
        tier2Addresses = buildTier2Addresses(250)
        tier2Blob = encodeStreet(tier2Addresses)
      },
      fn: () => {
        const blob = encodeStreet(tier2Addresses)
        const decoded = decodeStreet(blob)
        const hit = scanHouseNumber(tier2Blob, '248')
        touch(decoded.entries.length + (hit.exact[0]?.number ?? 0))
      },
    },
    {
      id: 'tier2/polyline-codec',
      suite: 'tier2',
      name: 'encodePolyline + decodePolyline (32 vertices)',
      batchSize: 200,
      budgetMeanUs: 20,
      setup: () => {
        polylinePts = buildCurvedPolyline(32)
        polylineBlob = encodePolyline(polylinePts)
      },
      fn: () => {
        const b = encodePolyline(polylinePts)
        const pts = decodePolyline(polylineBlob)
        touch(b.byteLength + pts.length)
      },
    },
    {
      id: 'tier2/interpolate-curved-street',
      suite: 'tier2',
      name: 'interpolateHouseNumber (32-vertex curved centreline + range)',
      batchSize: 100,
      budgetMeanUs: 25,
      setup: () => {
        polylinePts = buildCurvedPolyline(32)
        const a = polylinePts[4]!
        const b = polylinePts[26]!
        belowEntry = {
          number: 10,
          suffix: '',
          houseNumber: '10',
          latE6: Math.round(a.lat * 1e6),
          lngE6: Math.round(a.lng * 1e6),
          placement: 'rooftop',
          sourceId: 0,
          postcode: 'SW1A',
          source: 'overture',
          isAddress: true,
        }
        aboveEntry = {
          number: 50,
          suffix: '',
          houseNumber: '50',
          latE6: Math.round(b.lat * 1e6),
          lngE6: Math.round(b.lng * 1e6),
          placement: 'rooftop',
          sourceId: 0,
          postcode: 'SW1A',
          source: 'overture',
          isAddress: true,
        }
        rangeEntry = {
          number: 10,
          suffix: '',
          houseNumber: '10',
          latE6: Math.round(a.lat * 1e6),
          lngE6: Math.round(a.lng * 1e6),
          placement: 'range',
          sourceId: 1,
          postcode: 'SW1A',
          source: 'tiger',
          isAddress: true,
          range: {
            end: 50,
            parity: 'even',
            endLatE6: Math.round(b.lat * 1e6),
            endLngE6: Math.round(b.lng * 1e6),
          },
        }
      },
      fn: () => {
        const r1 = interpolateHouseNumber({
          number: 28,
          below: belowEntry,
          above: aboveEntry,
          geometry: polylinePts,
          maxGapMeters: 1500,
        })
        const r2 = interpolateHouseNumber({
          number: 34,
          range: rangeEntry,
          geometry: polylinePts,
          side: 'right',
          sideOffsetMeters: 8,
          maxGapMeters: 1500,
        })
        touch((r1?.location.lat ?? 0) + (r2?.location.lng ?? 0))
      },
    },

    // --- 9. Tilequery geometry prep & spatial query ---
    {
      id: 'tilequery/prepareTile-1500',
      suite: 'tilequery',
      name: 'prepareTile (1,500 MVT buildings/roads/POIs)',
      batchSize: 5,
      budgetMeanUs: 700,
      setup: () => {
        rawTile = buildSyntheticDecodedTile(1500)
      },
      fn: () => {
        touch(prepareTile(rawTile).bytes)
      },
    },
    {
      id: 'tilequery/queryTiles-dense',
      suite: 'tilequery',
      name: 'queryTiles (1,500 features, 250m radius, dedupe, limit 10)',
      batchSize: 20,
      budgetMeanUs: 350,
      setup: () => {
        rawTile = rawTile ?? buildSyntheticDecodedTile(1500)
        preparedTile = prepareTile(rawTile)
        queriedTiles = [
          { address: { z: 14, x: 8186, y: 5448, fetchX: 8186 }, tile: preparedTile },
          { address: { z: 14, x: 8187, y: 5448, fetchX: 8187 }, tile: preparedTile },
        ]
      },
      fn: () => {
        const hits = queryTiles(-0.1246, 51.5007, queriedTiles, {
          radius: 250,
          limit: 10,
          dedupe: true,
        })
        touch(hits.length)
      },
    },

    // --- 10. Timezone offset & timestamp parsing ---
    {
      id: 'timezone/zoneOffset-warm',
      suite: 'timezone',
      name: 'zoneOffset (8 global IANA zones × winter/summer)',
      batchSize: 25,
      budgetMeanUs: 10,
      setup: () => {
        // Warm ICU formatters before measuring steady-state latency.
        for (const z of tzZones)
          zoneOffset(z, tzDates[0]!)
      },
      fn: () => {
        for (let i = 0; i < tzZones.length; i++)
          touch(zoneOffset(tzZones[i]!, tzDates[i % tzDates.length]!).utcOffsetSeconds)
      },
    },
    {
      id: 'timezone/parseAt',
      suite: 'timezone',
      name: 'parseAt (ISO-8601 + Unix seconds, 4 inputs)',
      batchSize: 200,
      budgetMeanUs: 12,
      fn: () => {
        for (let i = 0; i < tzParseInputs.length; i++)
          touch(parseAt(tzParseInputs[i]!).getTime())
      },
    },

    // --- 11. IP address parsing & classification ---
    {
      id: 'ip/parse-classify-bytes',
      suite: 'ip',
      name: 'parseIp + specialPurpose + locatable + ipv6Bytes (8 IPs)',
      batchSize: 200,
      budgetMeanUs: 35,
      fn: () => {
        for (let i = 0; i < ipInputs.length; i++) {
          const parsed = parseIp(ipInputs[i]!)
          if (parsed) {
            touch(specialPurpose(parsed))
            const loc = locatable(parsed)
            if (loc.family === 6)
              touch(ipv6Bytes(loc.value).byteLength)
          }
        }
      },
    },
  ]
}

// ---------------------------------------------------------------------------
// Runner, Comparison & Formatting
// ---------------------------------------------------------------------------

export async function runBenchmarkCase(bench: BenchCase, options: Pick<RunSuiteOptions, 'samples' | 'warmup' | 'budgetScale'> = {}): Promise<BenchCaseResult> {
  const samplesCount = Math.max(5, options.samples ?? 40)
  const warmupCount = Math.max(1, options.warmup ?? 6)
  const budgetScale = options.budgetScale ?? 1
  const batch = Math.max(1, bench.batchSize)

  if (bench.setup)
    await bench.setup()

  try {
    for (let w = 0; w < warmupCount; w++) {
      for (let b = 0; b < batch; b++)
        await bench.fn()
    }

    const perOpUs: number[] = Array.from({ length: samplesCount })
    let sumUs = 0
    for (let s = 0; s < samplesCount; s++) {
      const start = nowNs()
      for (let b = 0; b < batch; b++)
        await bench.fn()
      const elapsedUs = (nowNs() - start) / 1000 / batch
      perOpUs[s] = elapsedUs
      sumUs += elapsedUs
    }

    perOpUs.sort((a, b) => a - b)
    const meanUs = sumUs / samplesCount
    const p50Us = percentile(perOpUs, 50)
    const opsPerSec = p50Us > 0 ? 1_000_000 / p50Us : Number.POSITIVE_INFINITY
    const effectiveBudget = bench.budgetMeanUs * budgetScale

    return {
      id: bench.id,
      suite: bench.suite,
      name: bench.name,
      samples: samplesCount,
      batchSize: batch,
      opsPerSec: Math.round(opsPerSec),
      meanUs: round(meanUs, 3),
      p50Us: round(p50Us, 3),
      p95Us: round(percentile(perOpUs, 95), 3),
      p99Us: round(percentile(perOpUs, 99), 3),
      minUs: round(perOpUs[0]!, 3),
      maxUs: round(perOpUs[perOpUs.length - 1]!, 3),
      budgetMeanUs: round(effectiveBudget, 2),
      passedBudget: p50Us <= effectiveBudget,
    }
  }
  finally {
    if (bench.teardown)
      await bench.teardown()
  }
}

export async function runBenchmarkSuite(options: RunSuiteOptions = {}): Promise<BenchSuiteReport> {
  const filter = options.filter?.trim().toLowerCase()
  const suiteFilter = options.suite?.trim().toLowerCase()
  const cases = createBenchmarkSuite().filter((c) => {
    if (suiteFilter && c.suite.toLowerCase() !== suiteFilter)
      return false
    if (filter && !c.id.toLowerCase().includes(filter) && !c.name.toLowerCase().includes(filter))
      return false
    return true
  })

  const results: BenchCaseResult[] = []
  const failures: string[] = []

  for (const bench of cases) {
    const result = await runBenchmarkCase(bench, options)
    results.push(result)
    if (!result.passedBudget)
      failures.push(`${result.id}: p50 ${result.p50Us} µs exceeded budget ${result.budgetMeanUs} µs`)
  }

  return {
    generatedAt: new Date().toISOString(),
    runtime: typeof Bun !== 'undefined' ? `bun ${Bun.version}` : `node ${process.version}`,
    platform: process.platform,
    arch: process.arch,
    cpuCount: typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 0,
    results,
    failures,
    passedBudgets: failures.length === 0,
  }
}

export function compareSuiteReports(baseline: BenchSuiteReport, current: BenchSuiteReport, thresholdPct = 20): BenchComparison {
  const baseById = new Map(baseline.results.map(r => [r.id, r]))
  const rows: BenchComparisonRow[] = []
  for (const cur of current.results) {
    const base = baseById.get(cur.id)
    if (!base || base.p50Us <= 0)
      continue
    const deltaPct = ((cur.p50Us - base.p50Us) / base.p50Us) * 100
    const speedup = base.p50Us / Math.max(cur.p50Us, 0.001)
    rows.push({
      id: cur.id,
      baselineMeanUs: base.p50Us,
      currentMeanUs: cur.p50Us,
      deltaPct: round(deltaPct, 1),
      speedup: round(speedup, 2),
      regressed: deltaPct > thresholdPct,
    })
  }
  const regressions = rows.filter(r => r.regressed)
  const improvements = rows.filter(r => r.deltaPct <= -10)
  return {
    thresholdPct,
    rows,
    regressions,
    improvements,
    passed: regressions.length === 0,
  }
}

export function formatSuiteMarkdown(report: BenchSuiteReport, comparison?: BenchComparison): string {
  const cmpById = new Map(comparison?.rows.map(r => [r.id, r]) ?? [])
  const lines: string[] = [
    `# MapsHQ Benchmark Suite (${report.runtime}, ${report.platform}/${report.arch})`,
    '',
    comparison
      ? '| Benchmark | ops/sec | mean (µs) | p50 (µs) | p95 (µs) | budget (µs) | vs baseline | Status |'
      : '| Benchmark | ops/sec | mean (µs) | p50 (µs) | p95 (µs) | budget (µs) | Status |',
    comparison
      ? '| --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |'
      : '| --- | ---: | ---: | ---: | ---: | ---: | :---: |',
  ]

  for (const r of report.results) {
    const status = r.passedBudget ? 'PASS' : 'FAIL'
    if (comparison) {
      const cmp = cmpById.get(r.id)
      const vs = cmp
        ? `${cmp.deltaPct > 0 ? '+' : ''}${cmp.deltaPct}% (${cmp.speedup}x)`
        : '—'
      lines.push(`| \`${r.id}\` | ${r.opsPerSec.toLocaleString('en-US')} | ${r.meanUs} | ${r.p50Us} | ${r.p95Us} | ${r.budgetMeanUs} | ${vs} | ${status} |`)
    }
    else {
      lines.push(`| \`${r.id}\` | ${r.opsPerSec.toLocaleString('en-US')} | ${r.meanUs} | ${r.p50Us} | ${r.p95Us} | ${r.budgetMeanUs} | ${status} |`)
    }
  }

  lines.push('')
  lines.push(`Budgets: ${report.passedBudgets ? 'ALL PASSED' : `${report.failures.length} FAILED`} (${report.results.length} benchmarks)`)
  if (comparison)
    lines.push(`Baseline comparison (>${comparison.thresholdPct}% regression threshold): ${comparison.passed ? 'PASSED' : `${comparison.regressions.length} REGRESSION(S)`}, ${comparison.improvements.length} improvement(s) >= 10%`)

  return lines.join('\n')
}
