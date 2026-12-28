/**
 * The golden-query suite (#59): does search find what it should?
 *
 * A golden row names a query and what must come back (a feature id, or
 * text the result must contain) within a maximum rank. Rows come in three
 * classes per country: `clean` full addresses, `prefix` (the address cut
 * while typing) and `typo` (one deterministic edit). `evaluateGolden` runs
 * every row through any `search` function (the in-process pipeline or the
 * HTTP API) and reports recall@1, recall@5 and the median keystrokes a
 * person needs before the expected result reaches the top five.
 *
 * Pure apart from the `search` callback, so the CI job on the sample data,
 * the builder's release gate (#40) and `buddy maps:golden` share it.
 */

import type { ResultType } from './params'
import { foldText } from './normalize'

export type GoldenClass = 'clean' | 'prefix' | 'typo'

export interface GoldenRow {
  q: string
  class: GoldenClass
  /** Upper-case ISO country the row belongs to. */
  country: string
  proximity?: { lat: number, lng: number }
  countries?: string[]
  /** Result types to ask for (`poi` for the points-of-interest rows, #145); the default types when absent. */
  types?: ResultType[]
  /** The feature id that must come back… */
  expectId?: string
  /** …or any one of these, for a query that honestly means more than one (1600 Pennsylvania Ave in Washington is NW and SE)… */
  expectIds?: string[]
  /** …or text the result's `text` must contain, compared folded (case, accents and script: `svetog save` finds `Светог Саве`). Without a postcode of its own it says nothing about the answer's. */
  expectText?: string
  /** Texts that are right as well: the house or street, once a release has it, where an older one can only answer its town. */
  orText?: string[]
  /** Highest acceptable rank, 1-based. Default 1. */
  maxRank?: number
  /** Must pass regardless of thresholds (the ADR reference queries). */
  pinned?: boolean
  /** Asked only as written: no prefix or typo row is made from it, and it is in no class's recall, which is of the sampled rows. Pinned, it fails a run by itself. */
  asWritten?: boolean
}

export interface GoldenHit { id?: string, text: string }
export type GoldenSearch = (row: { q: string, proximity?: GoldenRow['proximity'], countries?: string[], types?: ResultType[] }) => Promise<GoldenHit[]>

export interface ClassScore { rows: number, recallAt1: number, recallAt5: number }

export interface GoldenReport {
  country: string
  byClass: Partial<Record<GoldenClass, ClassScore>>
  /** Median characters typed before the expected result is in the top five, over clean rows. */
  medianKeystrokes: number | null
  /**
   * Each row that missed: its rank (null when not in the results), what it
   * expected, and the results that came back (up to three), so a miss can be
   * read without the release that produced it.
   */
  failures: Array<{ q: string, class: GoldenClass, rank: number | null, pinned: boolean, expected?: string, got?: GoldenHit[] }>
  pinnedFailures: number
  /** Queries whose feature the release does not have (`EvaluateOptions.inRelease`). In no class's recall: search cannot find them. */
  absent?: string[]
}

export interface GoldenThresholds {
  /** Minimum recall@1 on clean rows (0..1). */
  clean: number
  /** Minimum recall@1 on one-typo rows (0..1). */
  typo: number
}

export const DEFAULT_GOLDEN_THRESHOLDS: GoldenThresholds = { clean: 0.95, typo: 0.85 }

/** Folded text with every ordinal as its number: `350 5th Avenue` is the answer `350 5 Avenue` was (#372). */
const comparable = (text: string): string => foldText(text).replace(/\b(\d+)(?:st|nd|rd|th)\b/g, '$1')

/** A postcode between the street and its place: `, 20121 Milano`, `, 114 55 Stockholm`, `, LV-1010 Rīga`. */
const PLACE_POSTCODE = /, (?:[A-Z]{1,2}-)?\d{2,3}[ -]?\d{2,3}(?= \p{L})/gu

/** Whether an answer has the expected text. One that names no postcode is met by an answer that has one. */
function hasText(answer: string, expected: string): boolean {
  const wanted = comparable(expected)
  return comparable(answer).includes(wanted) || comparable(answer.replace(PLACE_POSTCODE, ',')).includes(wanted)
}

function matches(hit: GoldenHit, row: GoldenRow): boolean {
  if (row.orText?.some(text => foldText(hit.text).includes(foldText(text))))
    return true
  if (row.expectId)
    return hit.id === row.expectId
  if (row.expectIds?.length)
    return !!hit.id && row.expectIds.includes(hit.id)
  return !!row.expectText && hasText(hit.text, row.expectText)
}

/** 1-based rank of the expected result, or null when absent. */
export function rankOf(hits: readonly GoldenHit[], row: GoldenRow): number | null {
  const i = hits.findIndex(h => matches(h, row))
  return i < 0 ? null : i + 1
}

// --- deterministic typo variants --------------------------------------------

/** A small seeded PRNG (mulberry32), so a seed always gives the same variants. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'

/**
 * One edit (substitute, delete, insert or swap adjacent letters) inside a
 * word of five or more letters, the length from which ADR 0001 allows one
 * typo. House numbers and postcodes are never edited. Returns null when the
 * query has no such word.
 */
export function typoVariant(q: string, seed: number): string | null {
  const words = q.split(' ')
  const eligible = words.map((w, i) => ({ w, i })).filter(({ w }) => /^\p{L}{5,}$/u.test(w))
  if (!eligible.length)
    return null
  const rand = prng(seed)
  const { w, i } = eligible[Math.floor(rand() * eligible.length)]!
  // Never touch the first letter: prefix search keys on it.
  const pos = 1 + Math.floor(rand() * (w.length - 1))
  const letter = LETTERS[Math.floor(rand() * LETTERS.length)]!
  const op = Math.floor(rand() * 4)
  let edited: string
  if (op === 0) edited = w.slice(0, pos) + (letter === w[pos] ? (letter === 'a' ? 'b' : 'a') : letter) + w.slice(pos + 1)
  else if (op === 1) edited = w.slice(0, pos) + w.slice(pos + 1)
  else if (op === 2) edited = w.slice(0, pos) + letter + w.slice(pos)
  else edited = pos < w.length - 1 ? w.slice(0, pos) + w[pos + 1] + w[pos] + w.slice(pos + 2) : w.slice(0, pos - 1) + w[pos] + w[pos - 1]
  if (edited === w)
    edited = `${w}${letter}`
  const out = [...words]
  out[i] = edited
  return out.join(' ')
}

/** A number for a text (FNV-1a), the same wherever it is asked. */
function seedOf(text: string): number {
  let hash = 0x811C9DC5
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash >>> 0
}

/**
 * Expand clean rows into prefix and typo rows (seeded), keeping the clean
 * ones. A row's typo depends on the row alone, so adding rows or a country
 * leaves every other row's as it was and recall can be compared.
 */
export function expandRows(clean: readonly GoldenRow[], seed = 1): GoldenRow[] {
  const out: GoldenRow[] = []
  clean.forEach((row) => {
    out.push(row)
    if (row.class !== 'clean' || row.asWritten)
      return
    const words = row.q.split(' ')
    // Half of a place's region is still a query (`uppsala upp`); half of a two-word street is any street.
    if (words.length > 2 || (words.length === 2 && row.expectId?.startsWith('mhq:place:')))
      out.push({ ...row, class: 'prefix', q: `${words.slice(0, -1).join(' ')} ${words.at(-1)!.slice(0, Math.max(1, Math.ceil(words.at(-1)!.length / 2)))}`, maxRank: Math.max(row.maxRank ?? 1, 5), pinned: false })
    const typo = typoVariant(row.q, seedOf(`${seed} ${row.country} ${row.q}`))
    if (typo)
      out.push({ ...row, class: 'typo', q: typo, pinned: false })
  })
  return out
}

// --- evaluation ---------------------------------------------------------------

async function keystrokesToTop5(row: GoldenRow, search: GoldenSearch): Promise<number | null> {
  // Binary search over the typed prefix length: once the result is in the top
  // five it is assumed to stay there as more is typed.
  let lo = 1
  let hi = row.q.length
  let found: number | null = null
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const hits = await search({ q: row.q.slice(0, mid), proximity: row.proximity, countries: row.countries, types: row.types })
    const rank = rankOf(hits, row)
    if (rank !== null && rank <= 5) {
      found = mid
      hi = mid - 1
    }
    else {
      lo = mid + 1
    }
  }
  return found
}

export interface EvaluateOptions {
  /** Also find how much of each clean row has to be typed. Several more searches a row. */
  keystrokes?: boolean
  /** Rows searched at once. Default 1; the report is the same for any number. */
  concurrency?: number
  /**
   * Whether the release has a feature. Asked for each one a row wanted and did
   * not get: rows drawn from newer data name places an older release lacks.
   */
  inRelease?: (id: string) => Promise<boolean>
  /** Called with each country's report as soon as it is done. */
  onReport?: (report: GoldenReport) => void
}

/** `work` over every item, at most `limit` at once, with the answers in the items' order. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = Array.from<R>({ length: items.length })
  let next = 0
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++)
      out[i] = await work(items[i]!)
  }))
  return out
}

export async function evaluateGolden(rows: readonly GoldenRow[], search: GoldenSearch, options: EvaluateOptions = {}): Promise<GoldenReport[]> {
  const byCountry = new Map<string, GoldenRow[]>()
  for (const row of rows) byCountry.set(row.country, [...(byCountry.get(row.country) ?? []), row])
  const reports: GoldenReport[] = []
  const known = new Map<string, Promise<boolean>>()
  const missing = async (row: GoldenRow, hits: readonly GoldenHit[]): Promise<boolean> => {
    const ids = row.expectId ? [row.expectId] : row.expectIds ?? []
    if (!options.inRelease || !ids.length || rankOf(hits, row) !== null) return false
    for (const id of ids) {
      if (!known.has(id)) known.set(id, options.inRelease(id))
      if (await known.get(id)) return false
    }
    return true
  }
  for (const [country, list] of [...byCountry.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const tally: Partial<Record<GoldenClass, { rows: number, at1: number, at5: number }>> = {}
    const failures: GoldenReport['failures'] = []
    const keystrokes: number[] = []
    const absent: string[] = []
    const answers = await mapLimited(list, options.concurrency ?? 1, async (row) => {
      const hits = await search({ q: row.q, proximity: row.proximity, countries: row.countries, types: row.types })
      const gone = await missing(row, hits)
      return { row, hits, gone, typed: options.keystrokes && !gone && row.class === 'clean' ? await keystrokesToTop5(row, search) : null }
    })
    for (const { row, hits, typed, gone } of answers) {
      if (gone && !row.pinned) {
        if (row.class === 'clean') absent.push(row.q)
        continue
      }
      const rank = rankOf(hits, row)
      if (!row.asWritten) {
        const t = tally[row.class] ??= { rows: 0, at1: 0, at5: 0 }
        t.rows++
        if (rank === 1) t.at1++
        if (rank !== null && rank <= 5) t.at5++
      }
      if (rank === null || rank > (row.maxRank ?? 1))
        failures.push({ q: row.q, class: row.class, rank, pinned: !!row.pinned, expected: row.expectId ?? row.expectIds?.join(' or ') ?? row.expectText, got: hits.slice(0, 3).map(h => ({ id: h.id, text: h.text })) })
      if (typed !== null) keystrokes.push(typed)
    }
    const byClass: GoldenReport['byClass'] = {}
    for (const [cls, t] of Object.entries(tally) as Array<[GoldenClass, { rows: number, at1: number, at5: number }]>)
      byClass[cls] = { rows: t.rows, recallAt1: t.at1 / t.rows, recallAt5: t.at5 / t.rows }
    keystrokes.sort((a, b) => a - b)
    const report: GoldenReport = {
      country,
      byClass,
      medianKeystrokes: keystrokes.length ? keystrokes[Math.floor((keystrokes.length - 1) / 2)]! : null,
      failures,
      pinnedFailures: failures.filter(f => f.pinned).length,
      ...(absent.length ? { absent } : {}),
    }
    reports.push(report)
    options.onReport?.(report)
  }
  return reports
}

/** The share of a country's clean rows a release may lack before that is a fault in the release, not its age. */
const MAX_ABSENT = 0.1

export interface GoldenVerdict { ok: boolean, reasons: string[] }

/**
 * Pass or fail: thresholds on clean and typo recall@1, every pinned row,
 * a release that has what the rows name (`MAX_ABSENT`), and no drop below the committed baseline by more than `tolerance`.
 */
export function judgeGolden(reports: readonly GoldenReport[], thresholds: GoldenThresholds = DEFAULT_GOLDEN_THRESHOLDS, baseline: Record<string, Partial<Record<GoldenClass, number>>> = {}, tolerance = 0.01): GoldenVerdict {
  const reasons: string[] = []
  for (const r of reports) {
    if (r.pinnedFailures)
      reasons.push(`${r.country}: ${r.pinnedFailures} pinned row(s) failed`)
    const absent = r.absent?.length ?? 0
    const named = absent + (r.byClass.clean?.rows ?? 0)
    if (absent > named * MAX_ABSENT)
      reasons.push(`${r.country}: the release lacks ${absent} of the ${named} features its rows name`)
    const clean = r.byClass.clean?.recallAt1
    const typo = r.byClass.typo?.recallAt1
    if (clean !== undefined && clean < thresholds.clean)
      reasons.push(`${r.country}: clean recall@1 ${(clean * 100).toFixed(1)}% < ${(thresholds.clean * 100).toFixed(0)}%`)
    if (typo !== undefined && typo < thresholds.typo)
      reasons.push(`${r.country}: typo recall@1 ${(typo * 100).toFixed(1)}% < ${(thresholds.typo * 100).toFixed(0)}%`)
    for (const [cls, base] of Object.entries(baseline[r.country] ?? {}) as Array<[GoldenClass, number]>) {
      const now = r.byClass[cls]?.recallAt1
      if (now !== undefined && now < base - tolerance)
        reasons.push(`${r.country}: ${cls} recall@1 dropped from ${(base * 100).toFixed(1)}% to ${(now * 100).toFixed(1)}%`)
    }
  }
  return { ok: reasons.length === 0, reasons }
}
