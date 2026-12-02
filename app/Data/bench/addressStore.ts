/**
 * Benchmark B5 (#8): Tier 2 house-number store size and lookup latency.
 *
 * One country is built straight from the Overture addresses theme with the
 * production builder (`app/Search/tier2/build.ts`) and the shared street key
 * (`app/Data/StreetKey.ts`), then measured: bytes per address, blob size
 * distribution, and the latency of one lookup (primary-key read, decode,
 * binary search) with the page cache warm, cold, and partly warm.
 */

import type { HouseNumberMatch } from '../../Search/tier2/codec'
import { overturePath } from './streets'

/** Overture addresses in the launch countries (docs/benchmarks/b0.md). */
export const B0_ADDRESSES = 323_991_459
/** Distinct street keys for the same countries (B0, provisional fold). */
export const B0_STREET_KEYS = 14_058_427
/** Addresses B0 estimates for launch countries Overture lacks (UK, IE, SE, HU, RO, GR, Bavaria). */
export const B0_GAP_ADDRESSES = 59_700_000
/** Page cache left on each box after everything else (ADR 0001 memory budget). */
export const PAGE_CACHE_BYTES = { 'm7g.large (8 GiB)': 2.0e9, 'm7g.xlarge (16 GiB)': 9.8e9 } as const

/** The #8 gates. */
export const GATES = { bytesPerAddress: 10, hotP95Ms: 1 } as const

const country = (code: string): string => {
  if (!/^[A-Z]{2}$/.test(code)) throw new Error(`Not an ISO country code: ${code}`)
  return code
}
const quote = (s: string): string => `'${s.replaceAll('\'', '\'\'')}'`

/** The columns one country needs, from Overture to a local Parquet (read once from S3). */
export function extractSql(release: string, code: string, out: string): string {
  return `COPY (
  SELECT
    coalesce(address_levels[1].value, '') AS region,
    coalesce(postal_city, address_levels[len(address_levels)].value, '') AS locality,
    street,
    number,
    unit,
    postcode,
    CAST(round(bbox.ymin * 1e6) AS INTEGER) AS lat_e6,
    CAST(round(bbox.xmin * 1e6) AS INTEGER) AS lng_e6,
    sources[1].dataset AS dataset
  FROM read_parquet('${overturePath(release)}')
  WHERE country = '${country(code)}'
) TO ${quote(out)} (FORMAT parquet, COMPRESSION zstd)`
}

/** Rows Tier 2 can key: a street and a house number. */
const KEYABLE = `street IS NOT NULL AND trim(street) <> '' AND number IS NOT NULL AND number <> ''`

/** Distinct raw (region, locality, street) tuples, numbered, for keying in Bun. */
export function keysSql(extract: string, out: string): string {
  return `COPY (
  SELECT row_number() OVER () - 1 AS k, region, locality, street
  FROM (SELECT DISTINCT region, locality, street FROM read_parquet(${quote(extract)}) WHERE ${KEYABLE})
) TO ${quote(out)} (FORMAT parquet, COMPRESSION zstd)`
}

export function keyRowsSql(keys: string): string {
  return `SELECT k, region, locality, street FROM read_parquet(${quote(keys)})`
}

/**
 * The staging Parquet the build job reads: every keyable address with its
 * street id. Overture carries no placement, so every point is `rooftop`
 * here; size does not depend on it (one flag byte either way).
 */
export function stagingSql(extract: string, keys: string, map: string, out: string): string {
  return `COPY (
  SELECT
    m.street_id,
    a.number AS house_number,
    a.unit,
    a.postcode,
    a.lat_e6,
    a.lng_e6,
    'rooftop' AS placement,
    coalesce(a.dataset, 'overture') AS source,
    CAST(NULL AS INTEGER) AS range_end,
    CAST(NULL AS VARCHAR) AS range_parity,
    CAST(NULL AS INTEGER) AS range_end_lat_e6,
    CAST(NULL AS INTEGER) AS range_end_lng_e6
  FROM read_parquet(${quote(extract)}) a
  JOIN read_parquet(${quote(keys)}) k USING (region, locality, street)
  JOIN read_csv(${quote(map)}, header = true, columns = {'k': 'BIGINT', 'street_id': 'BIGINT'}) m USING (k)
  WHERE ${KEYABLE.replaceAll('street', 'a.street').replaceAll('number', 'a.number')}
) TO ${quote(out)} (FORMAT parquet, COMPRESSION zstd)`
}

export function extractCountsSql(extract: string): string {
  return `SELECT count(*) AS rows, count(*) FILTER (WHERE NOT (${KEYABLE})) AS unkeyable FROM read_parquet(${quote(extract)})`
}

// --- statistics --------------------------------------------------------------

export interface Percentiles { p50: number, p95: number, p99: number, max: number, mean: number, n: number }

/** Nearest-rank percentiles; sorts a copy. */
export function percentiles(values: ArrayLike<number>): Percentiles {
  const sorted = Float64Array.from(values).sort()
  const n = sorted.length
  if (!n) return { p50: 0, p95: 0, p99: 0, max: 0, mean: 0, n: 0 }
  const at = (p: number): number => sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))]!
  let sum = 0
  for (const v of sorted) sum += v
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted[n - 1]!, mean: sum / n, n }
}

export type Confidence = 'rooftop' | 'interpolated' | 'street'

/**
 * Confidence as #50 is expected to assign it, enough to classify the
 * benchmark's lookups: an exact rooftop or entrance point is `rooftop`; an
 * exact parcel centroid, a covering range or a same-parity bracket is
 * `interpolated`; anything else falls back to the street.
 */
export function confidenceOf(match: HouseNumberMatch): Confidence {
  const exact = match.exact.find(e => e.isAddress && e.placement !== 'range')
  if (exact) return exact.placement === 'parcel' ? 'interpolated' : 'rooftop'
  if (match.range || (match.below && match.above)) return 'interpolated'
  return 'street'
}

export interface SizeModel {
  /** Bytes that scale with streets: SQLite row, cell and page overhead plus the blob header. */
  perStreet: number
  /** Bytes that scale with addresses: the blob entries. */
  perAddress: number
}

/** Split the file into per-street and per-address cost. */
export function sizeModel(input: { fileBytes: number, blobBytes: number, headerBytes: number, streets: number, addresses: number }): SizeModel {
  const entryBytes = input.blobBytes - input.headerBytes
  return { perStreet: (input.fileBytes - entryBytes) / input.streets, perAddress: entryBytes / input.addresses }
}

/** The store for all of NA + EU under a size model, and at one country's flat rate. */
export function projectStore(model: SizeModel, bytesPerAddress: number): { modelled: number, flat: number, withGaps: number } {
  const modelled = model.perStreet * B0_STREET_KEYS + model.perAddress * B0_ADDRESSES
  const perAddressAll = modelled / B0_ADDRESSES
  return { modelled, flat: bytesPerAddress * B0_ADDRESSES, withGaps: modelled + perAddressAll * B0_GAP_ADDRESSES }
}

// --- report ------------------------------------------------------------------

export interface LatencyRow { label: string, resident?: number, stats: Percentiles }

export interface B5Report {
  release: string
  country: string
  measuredAt: string
  platform: string
  extractRows: number
  unkeyable: number
  manifest: { bytes: number, streets: number, addresses: number, sources: number, quickCheck: string, quickCheckMs: number, pageSize: number }
  blobBytes: number
  headerBytes: number
  blobSizes: Percentiles
  pages: { internal: number, leaf: number, overflow: number }
  verified: number
  confidence: Record<Confidence, number>
  hot: Percentiles
  hotScan: Percentiles
  cold: Percentiles
  partial: LatencyRow[]
  coldFirst: number
  /** A raw 4 KiB read at a random offset just after evicting the file: what one page-cache miss costs on this device. */
  device: Percentiles
  loop: { mainMaxMs: number, mainP99Ms: number, workerMaxMs: number, workerP99Ms: number, requests: number, lookupsPerRequest: number, resident: number }
  overflowPagesPerLookup: number
  command: string
}

const ms = (v: number): string => v < 0.1 ? v.toFixed(3) : v < 10 ? v.toFixed(2) : v.toFixed(0)
const int = (n: number): string => Math.round(n).toLocaleString('en-US')
const gb = (b: number): string => `${(b / 1e9).toFixed(2)} GB`
const pct = (f: number): string => `${(f * 100).toFixed(0)}%`

function latencyLine(label: string, s: Percentiles, extra = ''): string {
  return `| ${label}${extra} | ${int(s.n)} | ${ms(s.p50)} | ${ms(s.p95)} | ${ms(s.p99)} | ${ms(s.max)} |`
}

/** The committed report, docs/benchmarks/b5.md. */
export function renderReport(r: B5Report): string {
  const m = r.manifest
  const perAddress = m.bytes / m.addresses
  const model = sizeModel({ fileBytes: m.bytes, blobBytes: r.blobBytes, headerBytes: r.headerBytes, streets: m.streets, addresses: m.addresses })
  const projection = projectStore(model, perAddress)
  const sizePass = perAddress <= GATES.bytesPerAddress
  const hotPass = r.hot.p95 < GATES.hotP95Ms
  const small = PAGE_CACHE_BYTES['m7g.large (8 GiB)']
  const cachedShare = Math.min(1, small / projection.modelled)
  const cachedShareGaps = Math.min(1, small / projection.withGaps)
  const totalConf = r.confidence.rooftop + r.confidence.interpolated + r.confidence.street
  const underTarget = r.partial.filter(p => p.resident !== undefined && p.stats.p95 < GATES.hotP95Ms).map(p => p.resident!)
  const lowestUnder = underTarget.length ? Math.min(...underTarget) : undefined
  const needed = (share: number): string => `${gb(share * projection.modelled)} (${gb(share * projection.withGaps)} with the gap countries)`
  const probes = 5
  const missingAtLeastOne = 1 - cachedShare ** probes
  const lines = [
    '# Benchmark B5: Tier 2 house-number store size and lookup latency',
    '',
    `Overture release \`${r.release}\`, ${r.country}, measured ${r.measuredAt} with \`${r.command}\` (#8) on ${r.platform}.`,
    '',
    '## Verdict',
    '',
    `- Store: **${perAddress.toFixed(2)} bytes per address** (${gb(m.bytes)} for ${int(m.addresses)} addresses on ${int(m.streets)} streets), against the gate of ${GATES.bytesPerAddress}: **${sizePass ? 'PASS' : 'FAIL'}**.`,
    `- Hot lookup (primary-key read, decode, binary search): p50 ${ms(r.hot.p50)} ms, **p95 ${ms(r.hot.p95)} ms**, p99 ${ms(r.hot.p99)} ms, against the gate of p95 under ${GATES.hotP95Ms} ms: **${hotPass ? 'PASS' : 'FAIL'}**.`,
    `- Cold lookup (file evicted from the page cache before every lookup, b-tree interior pages in SQLite's own cache): p50 ${ms(r.cold.p50)} ms, **p95 ${ms(r.cold.p95)} ms**, p99 ${ms(r.cold.p99)} ms on this machine, where a raw 4 KiB device read takes p50 ${ms(r.device.p50)} ms and p95 ${ms(r.device.p95)} ms.`,
    `- Page cache needed for p95 under ${GATES.hotP95Ms} ms: about ${pct(lowestUnder ?? 1)} of the store resident as measured here, 95% to be independent of the device; see the 8 GiB section.`,
    `- NA + EU projection: **${gb(projection.modelled)}** for the ${int(B0_ADDRESSES)} Overture addresses of B0 (${gb(projection.withGaps)} with the ${int(B0_GAP_ADDRESSES)} estimated addresses of the countries Overture lacks). At ${r.country}'s flat rate it would be ${gb(projection.flat)}; ${r.country} has the fewest addresses per street of any large country (B0), so the flat rate overstates.`,
    `- Lossless: every one of the ${int(r.verified)} addresses was decoded after encoding and compared field by field (house number, unit, point at 1e-6 degrees, postcode, source, placement). \`PRAGMA quick_check\`: ${m.quickCheck}, ${int(m.quickCheckMs)} ms for ${gb(m.bytes)}.`,
    `- Lookups must run in workers: a burst of requests on the main thread stalled the event loop for ${ms(r.loop.mainMaxMs)} ms, against ${ms(r.loop.workerMaxMs)} ms with the worker pool.`,
    '',
    '## What this means for the 8 GiB box',
    '',
    `ADR 0001 leaves about ${gb(small)} of page cache on \`m7g.large\` (8 GiB) and ${gb(PAGE_CACHE_BYTES['m7g.xlarge (16 GiB)'])} on \`m7g.xlarge\` (16 GiB). The projected store is ${gb(projection.modelled)}, ${gb(projection.withGaps)} with the countries Overture lacks.`,
    '',
    `- **16 GiB:** the whole store stays resident with room to spare, so every lookup is a hit: p95 is the hot figure, ${ms(r.hot.p95)} ms.`,
    `- **8 GiB:** at most ${pct(cachedShare)} of the store (${pct(cachedShareGaps)} with the gap countries) can be resident, and only if Tier 2 has the page cache to itself; during a restart the degraded-mode index (ADR 0002) competes for it.`,
    `- **What a miss costs.** A lookup that misses reads one leaf page: streets are short enough that overflow chains are negligible (${int(r.pages.overflow)} overflow pages in the whole file). A raw 4 KiB read just after eviction takes p50 ${ms(r.device.p50)} ms and p95 ${ms(r.device.p95)} ms on this machine, roughly the latency usually quoted for gp3 at low queue depth (not measured here), so the partial-cache rows below are a first estimate for the EC2 box; running the same command there replaces them.`,
    `- **Measured.** Lookup p95 stays under ${GATES.hotP95Ms} ms ${lowestUnder === undefined ? 'in none of the partial-cache runs' : `down to ${pct(lowestUnder)} of the file resident`}, and is ${ms(r.partial.find(p => (p.resident ?? 0) >= 0.85)?.stats.p95 ?? r.partial[0]?.stats.p95 ?? 0)} ms at about ${pct(r.partial.find(p => (p.resident ?? 0) >= 0.85)?.resident ?? r.partial[0]?.resident ?? 0)}. With lookups spread like addresses, that needs about ${needed(lowestUnder ?? 1)} of page cache.`,
    `- **Device-independent bound.** p95 is a hit only while fewer than 5% of lookups miss, which takes about 95% of the store resident: ${needed(0.95)} of page cache. That is more than the 8 GiB box has.`,
    `- **Per request.** A suggest probes several streets in one worker message; with ${probes} probes and ${pct(cachedShare)} resident, ${pct(missingAtLeastOne)} of requests include at least one miss.`,
    '',
    `Reading: **16 GiB keeps Tier 2 fully cached and is the safe size. 8 GiB is not ruled out, but it runs with no margin:** the store is slightly larger than the cache, so p95 per lookup sits at the cost of one device read (just under ${GATES.hotP95Ms} ms on this machine), and it holds only because real typeahead traffic is skewed towards populous areas, making the hot working set smaller than the store. B2 (#6) has to confirm that on \`m7g.large\` with the store on gp3 before 8 GiB is supported.`,
    '',
    '## Size',
    '',
    '| | Value |',
    '|---|---:|',
    `| Overture rows for ${r.country} | ${int(r.extractRows)} |`,
    `| Without a street or a house number (not in Tier 2) | ${int(r.unkeyable)} |`,
    `| Addresses stored | ${int(m.addresses)} |`,
    `| Streets (rows) | ${int(m.streets)} |`,
    `| Addresses per street | ${(m.addresses / m.streets).toFixed(1)} |`,
    `| Sources (per-blob source table entries point into ${int(m.sources)}) | ${int(m.sources)} |`,
    `| File size | ${gb(m.bytes)} |`,
    `| **Bytes per address (file)** | **${perAddress.toFixed(2)}** |`,
    `| Blob bytes per address (blobs only) | ${(r.blobBytes / m.addresses).toFixed(2)} |`,
    `| Of which blob headers (string and source tables) | ${(r.headerBytes / m.addresses).toFixed(2)} |`,
    `| SQLite overhead per address (row, cell, page slack, interior pages) | ${((m.bytes - r.blobBytes) / m.addresses).toFixed(2)} |`,
    `| Pages (${m.pageSize} bytes): interior / leaf / overflow | ${int(r.pages.internal)} / ${int(r.pages.leaf)} / ${int(r.pages.overflow)} |`,
    '',
    'Blob size distribution (bytes per street):',
    '',
    '| Median | p95 | p99 | Largest | Mean |',
    '|---:|---:|---:|---:|---:|',
    `| ${int(r.blobSizes.p50)} | ${int(r.blobSizes.p95)} | ${int(r.blobSizes.p99)} | ${int(r.blobSizes.max)} | ${r.blobSizes.mean.toFixed(0)} |`,
    '',
    '### Projection',
    '',
    `Per-street cost (SQLite row and page overhead plus the blob header) is ${model.perStreet.toFixed(1)} bytes and per-address cost (blob entries) is ${model.perAddress.toFixed(2)} bytes. Applied to B0's ${int(B0_STREET_KEYS)} street keys and ${int(B0_ADDRESSES)} addresses: **${gb(projection.modelled)}** (${(projection.modelled / B0_ADDRESSES).toFixed(2)} bytes per address). Countries with units (US, CA) add a unit list entry of about 3 bytes per unit that ${r.country} does not exercise; the planning estimate in #8 was 4.3 GB (3 to 8 GB).`,
    '',
    '## Lookup latency',
    '',
    `Lookups are drawn uniformly over addresses (so long streets are probed in proportion to their size): ${pct(0.9)} existing house numbers, ${pct(0.1)} numbers absent from the street. One lookup is \`SELECT hn FROM street WHERE id = ?\` on a read-only \`bun:sqlite\` handle (no mmap), \`decodeStreet\`, \`findHouseNumber\`. Times in milliseconds.`,
    '',
    '| Page cache | Lookups | p50 | p95 | p99 | Max |',
    '|---|---:|---:|---:|---:|---:|',
    latencyLine('Hot (warm)', r.hot),
    latencyLine('Hot, streaming scan (`scanHouseNumber`, no full decode)', r.hotScan),
    ...r.partial.map(p => latencyLine(p.resident === undefined ? p.label : `${pct(p.resident)} of the file resident`, p.stats)),
    latencyLine('Cold (file evicted before each lookup)', r.cold),
    '',
    `First lookup after evicting the file and opening a new connection (interior pages cold too): ${ms(r.coldFirst)} ms. Raw 4 KiB read right after eviction (no SQLite): p50 ${ms(r.device.p50)} ms, p95 ${ms(r.device.p95)} ms, p99 ${ms(r.device.p99)} ms over ${int(r.device.n)} reads.`,
    '',
    `Results of the hot run: ${pct(r.confidence.rooftop / totalConf)} rooftop, ${pct(r.confidence.interpolated / totalConf)} interpolated, ${pct(r.confidence.street / totalConf)} street (confidence as #50 is expected to assign it; Overture carries no placement, so every point counts as rooftop here).`,
    '',
    'Partial-cache rows evict the file, then read a random share of its pages back (all b-tree interior pages are in SQLite\'s cache throughout, as in a running server) and re-do that every few hundred lookups so the lookups themselves do not warm it. The resident share is measured with `mincore`, so readahead is accounted for.',
    '',
    '## Event loop',
    '',
    `${int(r.loop.requests)} simulated requests of ${r.loop.lookupsPerRequest} lookups each, issued in bursts of 50 concurrent requests, with ${pct(r.loop.resident)} of the file resident (a partly cached store, as on the 8 GiB box). A 1 ms interval timer measures how late the event loop runs it; a full garbage collection runs before each side, but collections during the run count.`,
    '',
    '| Lookups run | Max stall | p99 stall |',
    '|---|---:|---:|',
    `| On the main thread | ${ms(r.loop.mainMaxMs)} ms | ${ms(r.loop.mainP99Ms)} ms |`,
    `| In the worker pool (\`AddressStore\`, #49) | ${ms(r.loop.workerMaxMs)} ms | ${ms(r.loop.workerP99Ms)} ms |`,
    '',
    `**Lookups must run in workers.** \`bun:sqlite\` is synchronous: on the main thread every cache miss stalls every in-flight request, and a burst of requests stacks the misses into one stall. In the pool the main thread only posts messages. The stall grows with the miss cost and with the burst, so it only gets worse on a slower volume or under more load.`,
    '',
    '## Method',
    '',
    `- Extract: the needed columns of ${r.country} from \`${overturePath(r.release)}\`, once, to a local zstd Parquet.`,
    '- Street id: `streetId` from `app/Data/StreetKey.ts` (XXH64 of `country|region|locality|street` folded by `foldText`), the same function the Tier 1 build uses. Region is the first address level and locality the postal city or last level, as in B0.',
    '- Build: `buildAddressStore` from `app/Search/tier2/build.ts`, the code behind `BuildAddressStoreJob` (#35), with the round-trip check on.',
    '- Cold reads: the file is dropped from the page cache with `msync(MS_INVALIDATE)` on macOS and `posix_fadvise(DONTNEED)` on Linux (`app/Data/bench/pageCache.ts`), so the same command measures gp3 when run on the EC2 box.',
    '',
  ]
  return lines.join('\n')
}
