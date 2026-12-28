import type { ImportResult, IndexHealth, IndexStats, NearestQuery, SearchOptions, StreetDocument, StreetField, StreetHit, StreetHypothesis, StreetIndex } from './StreetIndex'
import { leastKept } from './commonWords'
import { compareHits, DEFAULT_FIELD_WEIGHTS, haversineMeters, IndexUnavailableError, isInTown, MIN_SHORT_TYPO_LETTERS, MIN_TYPO_LETTERS, STREET_FIELDS } from './StreetIndex'

const TOKEN_SEP = /[\s\-/'.,]+/

/** Token separators match the Typesense collection (`-`, `/`, `'`, `.`, `,`). */
export function tokenize(text: string): string[] {
  const len = text.length
  if (len === 0) return []
  // Fast ASCII path avoiding regex split + filter allocations on already-folded text.
  const out: string[] = []
  let start = -1
  let needsLower = false
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i)
    if (c >= 0x80) {
      // Non-ASCII: fall back to Unicode-aware lowercasing + separator split.
      const parts = text.toLowerCase().split(TOKEN_SEP)
      const filtered: string[] = []
      for (let j = 0; j < parts.length; j++) {
        if (parts[j]!.length > 0) filtered.push(parts[j]!)
      }
      return filtered
    }
    const isSep = c === 32 || (c >= 9 && c <= 13) || c === 45 || c === 47 || c === 39 || c === 46 || c === 44
    if (isSep) {
      if (start !== -1) {
        const piece = text.slice(start, i)
        out.push(needsLower ? piece.toLowerCase() : piece)
        start = -1
        needsLower = false
      }
    }
    else {
      if (start === -1) start = i
      if (c >= 65 && c <= 90) needsLower = true
    }
  }
  if (start !== -1) {
    const piece = text.slice(start, len)
    out.push(needsLower ? piece.toLowerCase() : piece)
  }
  return out
}

// Reusable scratch rows for Damerau-Levenshtein when `max > 1`.
let dlCap = 64
let dlBefore = new Int32Array(dlCap)
let dlPrev = new Int32Array(dlCap)
let dlCur = new Int32Array(dlCap)

function ensureDlCapacity(size: number): void {
  if (size <= dlCap) return
  dlCap = Math.max(size, dlCap * 2)
  dlBefore = new Int32Array(dlCap)
  dlPrev = new Int32Array(dlCap)
  dlCur = new Int32Array(dlCap)
}

function tailsEqual(a: string, ai: number, b: string, bi: number): boolean {
  const lenA = a.length
  while (ai < lenA) {
    if (a.charCodeAt(ai) !== b.charCodeAt(bi)) return false
    ai++
    bi++
  }
  return true
}

/**
 * Damerau-Levenshtein distance (optimal string alignment: two adjacent letters
 * swapped are one edit, as Typesense counts typos), capped at `max + 1`.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0
  const lenA = a.length
  const lenB = b.length
  const diff = lenA - lenB
  if (diff > max || diff < -max) return max + 1
  if (max <= 0) return 1

  // Zero-allocation O(n) fast path for max === 1 (covers all Typesense 1-typo checks).
  if (max === 1) {
    const minLen = lenA < lenB ? lenA : lenB
    let i = 0
    while (i < minLen && a.charCodeAt(i) === b.charCodeAt(i)) i++
    if (i === minLen) return 1 // one trailing insertion/deletion
    if (lenA === lenB) {
      // Single substitution at i
      if (tailsEqual(a, i + 1, b, i + 1)) return 1
      // Adjacent transposition at i, i + 1
      if (
        i + 1 < lenA
        && a.charCodeAt(i) === b.charCodeAt(i + 1)
        && a.charCodeAt(i + 1) === b.charCodeAt(i)
        && tailsEqual(a, i + 2, b, i + 2)
      ) {
        return 1
      }
      return 2
    }
    if (lenA > lenB) {
      // Single deletion of a[i]
      return tailsEqual(a, i + 1, b, i) ? 1 : 2
    }
    // Single insertion of b[i]
    return tailsEqual(a, i, b, i + 1) ? 1 : 2
  }

  ensureDlCapacity(lenB + 1)
  let before = dlBefore
  let prev = dlPrev
  let cur = dlCur
  for (let j = 0; j <= lenB; j++) prev[j] = j
  for (let i = 1; i <= lenA; i++) {
    const ca = a.charCodeAt(i - 1)
    const caPrev = i > 1 ? a.charCodeAt(i - 2) : -1
    cur[0] = i
    let best = i
    for (let j = 1; j <= lenB; j++) {
      const cb = b.charCodeAt(j - 1)
      let d = prev[j]! + 1
      const ins = cur[j - 1]! + 1
      if (ins < d) d = ins
      const sub = prev[j - 1]! + (ca === cb ? 0 : 1)
      if (sub < d) d = sub
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && caPrev === cb) {
        const trans = before[j - 2]! + 1
        if (trans < d) d = trans
      }
      cur[j] = d
      if (d < best) best = d
    }
    // A swap from two rows back costs at least the row between: no later row comes back under.
    if (best > max) return max + 1
    const tmp = before
    before = prev
    prev = cur
    cur = tmp
  }
  const ans = prev[lenB]!
  return ans <= max ? ans : max + 1
}

/** One typo is allowed from five characters, or from four (`StreetHypothesis.shortTypos`); numbers never get typos. */
export function typoBudget(token: string, short = false): number {
  const len = token.length
  if (len < (short ? MIN_SHORT_TYPO_LETTERS : MIN_TYPO_LETTERS)) return 0
  for (let i = 0; i < len; i++) {
    const c = token.charCodeAt(i)
    if (c < 48 || c > 57) return 1
  }
  return 0
}

const FIELD_BIT: Record<StreetField, number> = {
  name: 1,
  name_alt: 2,
  locality: 4,
  postcodes: 8,
  region: 16,
}

const ALL_FIELDS_MASK = 1 | 2 | 4 | 8 | 16

export function fieldsMaskOf(fields: readonly StreetField[]): number {
  let mask = 0
  for (let i = 0; i < fields.length; i++) mask |= FIELD_BIT[fields[i]!]
  return mask
}

export function fieldsFromMask(mask: number): StreetField[] {
  const out: StreetField[] = []
  for (let i = 0; i < STREET_FIELDS.length; i++) {
    const field = STREET_FIELDS[i]!
    if (mask & FIELD_BIT[field]) out.push(field)
  }
  return out
}

export interface FieldToken {
  field: StreetField
  bit: number
  weight: number
  token: string
}

/**
 * Whether a beginning of `word` is within `budget` edits of the typed
 * `prefix`: as long as the prefix or up to `budget` letters longer, so a
 * letter left out or a wrong one is a typo but one typed too many is not
 * (Typesense 30's fuzzy prefix search does the same).
 */
export function fuzzyPrefixOf(prefix: string, word: string, budget: number): boolean {
  const from = prefix.length
  const to = Math.min(word.length, prefix.length + budget)
  for (let length = from; length <= to; length++) {
    if (editDistance(prefix, word.slice(0, length), budget) <= budget)
      return true
  }
  return false
}

// Scratch result returned by matchTokenIn (avoiding per-token object allocations in inner loops).
const MATCH_OUT = { kind: 0, weight: 0, bit: 0 } // kind: 0=none, 1=typo, 2=prefix, 3=exact

function matchTokenIn(
  token: string,
  budget: number,
  isPrefix: boolean,
  fieldTokens: readonly FieldToken[],
  fieldMask: number,
): boolean {
  let bestKind = 0
  let bestRank = -1
  let bestWeight = 0
  let bestBit = 0
  const tokenLen = token.length

  for (let i = 0; i < fieldTokens.length; i++) {
    const ft = fieldTokens[i]!
    if ((ft.bit & fieldMask) === 0) continue
    const candidate = ft.token
    const weight = ft.weight

    // A region is matched as a whole word, never by its beginning (ADR 0001).
    const begins = isPrefix && ft.bit !== FIELD_BIT.region
    let kind = 0
    if (candidate === token) {
      kind = 3
    }
    else if (begins && candidate.startsWith(token)) {
      kind = 2
    }
    else if (budget > 0) {
      // Skip editDistance immediately if even a typo can't beat current bestRank.
      if (weight <= bestRank) continue
      const candLen = candidate.length
      if (begins && candLen >= tokenLen) {
        // A typed prefix with a typo: some beginning of the word is within the
        // budget, a letter left out ("boson" for "boston") as much as a wrong
        // one, as Typesense's fuzzy prefix search.
        if (fuzzyPrefixOf(token, candidate, budget))
          kind = 1
      }
      else {
        const lenDiff = candLen - tokenLen
        if (lenDiff >= -budget && lenDiff <= budget && editDistance(token, candidate, budget) <= budget)
          kind = 1
      }
    }

    if (kind > 0) {
      const rank = (kind === 1 ? 0 : 100) + weight
      if (rank > bestRank) {
        bestRank = rank
        bestKind = kind
        bestWeight = weight
        bestBit = ft.bit
      }
    }
  }

  if (bestKind === 0) return false
  MATCH_OUT.kind = bestKind
  MATCH_OUT.weight = bestWeight
  MATCH_OUT.bit = bestBit
  return true
}

export function buildDocFieldTokens(doc: StreetDocument, fields: readonly StreetField[]): FieldToken[] {
  const out: FieldToken[] = []
  for (let fi = 0; fi < fields.length; fi++) {
    const field = fields[fi]!
    const value = doc[field]
    if (!value) continue
    const bit = FIELD_BIT[field]
    const weight = DEFAULT_FIELD_WEIGHTS[field]
    if (Array.isArray(value)) {
      for (let vi = 0; vi < value.length; vi++) {
        const toks = tokenize(value[vi]!)
        for (let ti = 0; ti < toks.length; ti++)
          out.push({ field, bit, weight, token: toks[ti]! })
      }
    }
    else {
      const toks = tokenize(value)
      for (let ti = 0; ti < toks.length; ti++)
        out.push({ field, bit, weight, token: toks[ti]! })
    }
  }
  return out
}

/**
 * How a document matches query tokens under the contract's rules: null when
 * a token matches nothing, else how many tokens needed a typo and the fields
 * the tokens matched in. Engines that match natively (Typesense) use it to
 * report `typos` and `matchedFields` the way this one does.
 */
export function tokenMatch(doc: StreetDocument, tokens: readonly string[], fields: readonly StreetField[], prefix: boolean, short = false): { typos: number, fields: StreetField[] } | null {
  const fieldTokens = buildDocFieldTokens(doc, fields)
  const mask = ALL_FIELDS_MASK
  let typos = 0
  let hitMask = 0
  const lastIdx = tokens.length - 1
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (!matchTokenIn(tok, typoBudget(tok, short), prefix && i === lastIdx, fieldTokens, mask))
      return null
    if (MATCH_OUT.kind === 1) typos++
    hitMask |= MATCH_OUT.bit
  }
  return { typos, fields: fieldsFromMask(hitMask) }
}

/** {@link tokenMatch}'s typo count alone. */
export function tokenTypos(doc: StreetDocument, tokens: readonly string[], fields: readonly StreetField[], prefix: boolean): number | null {
  return tokenMatch(doc, tokens, fields, prefix)?.typos ?? null
}

/** Scratch result of {@link scoreFieldTokens}. */
export const SCORE_OUT = { score: 0, typos: 0, mask: 0 }

/**
 * How a document's tokens match `tokens[0..kept-1]` under the contract's
 * rules, written to `SCORE_OUT`: the weighted score (a field's weight for an
 * exact word, 0.9 of it for a prefix, 0.6 for a typo, and the weight of each
 * dropped token the document has exactly), the typo count and the bit mask
 * of matched fields. False when a kept token matches nothing. Every
 * engine that scores in process (this one, the SQLite engine) ranks with it.
 */
export function scoreFieldTokens(fieldTokens: readonly FieldToken[], tokens: readonly string[], budgets: readonly number[], kept: number, fieldMask: number, prefix: boolean): boolean {
  let score = 0
  let typos = 0
  let hitMask = 0
  const lastIdx = kept - 1
  for (let i = 0; i < kept; i++) {
    if (!matchTokenIn(tokens[i]!, budgets[i]!, prefix && i === lastIdx, fieldTokens, fieldMask))
      return false
    const kind = MATCH_OUT.kind
    hitMask |= MATCH_OUT.bit
    if (kind === 1) {
      typos++
      score += MATCH_OUT.weight * 0.6
    }
    else if (kind === 2) {
      score += MATCH_OUT.weight * 0.9
    }
    else {
      score += MATCH_OUT.weight
    }
  }
  // Dropped words the document has as typed still count, as in Typesense,
  // which scores what dropping found against every word of the query: of the
  // "rue newton" streets "rue newton pari 16e arrondissement" finds, the one
  // in "paris 16e arrondissement" ranks first.
  for (let i = kept; i < tokens.length; i++) {
    if (matchTokenIn(tokens[i]!, 0, false, fieldTokens, fieldMask)) {
      hitMask |= MATCH_OUT.bit
      score += MATCH_OUT.weight
    }
  }
  SCORE_OUT.score = score
  SCORE_OUT.typos = typos
  SCORE_OUT.mask = hitMask
  return true
}

interface IndexedDoc {
  doc: StreetDocument
  tokens: FieldToken[]
}

/**
 * The most documents one release of the memory engine takes. Every search
 * scans all of them, so past this a query takes seconds and a release gate's
 * tens of thousands of queries take days (#38); a whole-country or larger
 * release belongs in Typesense (`MAPS_ENGINE=typesense`).
 */
export const MEMORY_INDEX_MAX_DOCUMENTS = 1_000_000

/**
 * Reference implementation of `StreetIndex` for tests and offline local
 * development. Linear scan: fine for fixtures and a one-county sample, not for
 * production volumes, which it refuses (`MEMORY_INDEX_MAX_DOCUMENTS`).
 */
export class MemoryStreetIndex implements StreetIndex {
  readonly engine = 'memory'
  readonly streetsByDistance = true
  constructor(private readonly maxDocuments = MEMORY_INDEX_MAX_DOCUMENTS) {}
  private releases = new Map<string, IndexedDoc[]>()
  private byId = new Map<string, Map<string, StreetDocument>>()
  private active: string | null = null

  async search(hypotheses: StreetHypothesis[], options: SearchOptions = {}): Promise<StreetHit[][]> {
    // Read the active release once so a concurrent activate() cannot mix releases within one search.
    const docs = this.active === null ? undefined : this.releases.get(this.active)
    if (!docs) throw new IndexUnavailableError()
    return hypotheses.map((h) => {
      options.signal?.throwIfAborted()
      const tokens = tokenize(h.text)
      if (!tokens.length && !h.categories?.length) return []
      const fieldMask = h.fields ? fieldsMaskOf(h.fields) : ALL_FIELDS_MASK
      if (!tokens.length && h.categories?.length) {
        // Pure category search (#151): match by category filter and rank by distance from proximity, then importance.
        const hits: StreetHit[] = []
        for (let i = 0; i < docs.length; i++) {
          const doc = docs[i]!.doc
          if (h.countries?.length && !h.countries.includes(doc.country)) continue
          if (h.kinds?.length && !h.kinds.includes(doc.kind)) continue
          const docCats = doc.categories ?? []
          if (!h.categories.some(c => docCats.includes(c))) continue
          if (h.bbox) {
            const [w, s, e, n] = h.bbox
            const { lat, lng } = doc.location
            if (lat < s || lat > n) continue
            if (w <= e ? (lng < w || lng > e) : (lng < w && lng > e)) continue
          }
          const distanceMeters = h.proximity ? haversineMeters(h.proximity, doc.location) : undefined
          if (distanceMeters !== undefined && h.radiusMeters !== undefined && distanceMeters > h.radiusMeters) continue
          hits.push({ document: doc, textScore: 1, typos: 0, ...(distanceMeters !== undefined ? { distanceMeters } : {}) })
        }
        return hits.sort((a, b) => {
          if (a.distanceMeters !== undefined && b.distanceMeters !== undefined && a.distanceMeters !== b.distanceMeters)
            return a.distanceMeters - b.distanceMeters
          return b.document.importance - a.document.importance || a.document.id.localeCompare(b.document.id)
        }).slice(0, h.limit ?? 30)
      }
      const budgets = tokens.map(token => h.typos === false ? 0 : typoBudget(token, h.shortTypos))
      const attempts = h.dropTokens ? tokens.length - leastKept(tokens) + 1 : 1
      for (let dropped = 0; dropped < attempts; dropped++) {
        const kept = tokens.length - dropped
        const hits = this.scan(docs, h, tokens, budgets, kept, fieldMask, dropped === 0 ? (h.prefix ?? true) : false, dropped, tokens.length)
        if (hits.length || dropped === attempts - 1)
          return hits.sort((a, b) => compareHits(a, b)).slice(0, h.limit ?? 30)
      }
      return []
    })
  }

  async get(ids: readonly string[], options: SearchOptions = {}): Promise<StreetDocument[]> {
    const byId = this.active === null ? undefined : this.byId.get(this.active)
    if (!byId) throw new IndexUnavailableError()
    options.signal?.throwIfAborted()
    return ids.map(id => byId.get(id)).filter((d): d is StreetDocument => !!d)
  }

  async nearest(query: NearestQuery, options: SearchOptions = {}): Promise<StreetHit[]> {
    const docs = this.active === null ? undefined : this.releases.get(this.active)
    if (!docs) throw new IndexUnavailableError()
    options.signal?.throwIfAborted()
    const hits: StreetHit[] = []
    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i]!.doc
      if (query.kinds?.length && !query.kinds.includes(doc.kind)) continue
      if (query.countries?.length && !query.countries.includes(doc.country)) continue
      if (query.categories?.length && !query.categories.some(c => doc.categories?.includes(c))) continue
      const distanceMeters = haversineMeters(query.point, doc.location)
      if (query.maxMeters !== undefined && distanceMeters > query.maxMeters) continue
      hits.push({ document: doc, textScore: 0, typos: 0, distanceMeters })
    }
    return hits.sort((a, b) => a.distanceMeters! - b.distanceMeters! || b.document.importance - a.document.importance || a.document.id.localeCompare(b.document.id))
      .slice(0, query.limit ?? 5)
  }

  async largestTowns(countries: readonly string[], limit: number): Promise<StreetDocument[]> {
    const docs = this.active === null ? undefined : this.releases.get(this.active)
    if (!docs) throw new IndexUnavailableError()
    const places = docs.map(d => d.doc).filter(doc => doc.kind === 'place').sort((a, b) => b.importance - a.importance || a.id.localeCompare(b.id))
    return countries.flatMap(country => places.filter(doc => doc.country === country).slice(0, limit))
  }

  /** Documents matching every one of `tokens[0..kept-1]`; scores are scaled by the share of the query's `total` tokens kept. */
  private scan(
    docs: IndexedDoc[],
    h: StreetHypothesis,
    tokens: readonly string[],
    budgets: readonly number[],
    kept: number,
    fieldMask: number,
    prefix: boolean,
    dropped: number,
    total: number,
  ): StreetHit[] {
    const hits: StreetHit[] = []
    const countries = h.countries?.length ? h.countries : undefined
    const kinds = h.kinds?.length ? h.kinds : undefined
    const categories = h.categories?.length ? h.categories : undefined
    const bbox = h.bbox
    const proximity = h.proximity
    const radiusMeters = h.radiusMeters
    const invDenom = 1 / (total * DEFAULT_FIELD_WEIGHTS.name)

    for (let di = 0; di < docs.length; di++) {
      const entry = docs[di]!
      const doc = entry.doc
      if (countries && !countries.includes(doc.country)) continue
      if (kinds && !kinds.includes(doc.kind)) continue
      if (h.town !== undefined && !isInTown(doc, h.town)) continue
      if (categories) {
        const docCats = doc.categories
        if (!docCats || !categories.some(c => docCats.includes(c))) continue
      }
      if (bbox) {
        const [w, s, e, n] = bbox
        const { lat, lng } = doc.location
        if (lat < s || lat > n) continue
        if (w <= e ? (lng < w || lng > e) : (lng < w && lng > e)) continue
      }
      if (!scoreFieldTokens(entry.tokens, tokens, budgets, kept, fieldMask, prefix)) continue
      const distanceMeters = proximity ? haversineMeters(proximity, doc.location) : undefined
      if (distanceMeters !== undefined && radiusMeters !== undefined && doc.kind !== 'street' && distanceMeters > radiusMeters) continue
      const textScore = SCORE_OUT.score * invDenom
      hits.push({
        document: doc,
        textScore: textScore > 1 ? 1 : textScore,
        typos: SCORE_OUT.typos,
        matchedFields: fieldsFromMask(SCORE_OUT.mask),
        ...(dropped ? { droppedTokens: dropped } : {}),
        distanceMeters,
      })
    }
    return hits
  }

  async health(): Promise<IndexHealth> {
    return { ok: true, ready: this.active !== null, detail: this.active ? `release ${this.active}` : 'no active release' }
  }

  async stats(): Promise<IndexStats> {
    return {
      activeRelease: this.active,
      releases: [...this.releases.keys()].sort(),
      documents: this.active ? this.releases.get(this.active)!.length : 0,
    }
  }

  async createRelease(release: string): Promise<void> {
    if (this.releases.has(release)) throw new Error(`Release ${release} already exists`)
    this.releases.set(release, [])
    this.byId.set(release, new Map())
  }

  async import(release: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>): Promise<ImportResult> {
    const target = this.releases.get(release)
    const index = this.byId.get(release)
    if (!target || !index) throw new Error(`Release ${release} does not exist`)
    if (release === this.active) throw new Error(`Release ${release} is active; import into an inactive release`)
    const result: ImportResult = { imported: 0, failed: 0, errors: [] }
    for await (const doc of documents) {
      if (!doc.id || !doc.name || !doc.country) {
        result.failed++
        if (result.errors.length < 10) result.errors.push(`invalid document ${JSON.stringify(doc.id ?? null)}`)
        continue
      }
      if (target.length >= this.maxDocuments)
        throw new Error(`The memory engine scans every document per search and takes at most ${this.maxDocuments.toLocaleString('en')} (release ${release} has more); load a release this size into Typesense (MAPS_ENGINE=typesense)`)
      target.push({ doc, tokens: buildDocFieldTokens(doc, STREET_FIELDS) })
      index.set(doc.id, doc)
      result.imported++
    }
    return result
  }

  async activate(release: string): Promise<void> {
    if (!this.releases.has(release)) throw new Error(`Release ${release} does not exist`)
    this.active = release
  }

  async drop(release: string): Promise<void> {
    if (release === this.active) throw new Error(`Release ${release} is active and cannot be dropped`)
    if (!this.releases.delete(release)) throw new Error(`Release ${release} does not exist`)
    this.byId.delete(release)
  }

  pin(release: string): MemoryStreetIndex {
    if (!this.releases.has(release)) throw new Error(`Release ${release} does not exist`)
    const view = new MemoryStreetIndex(this.maxDocuments)
    view.releases = this.releases
    view.byId = this.byId
    view.active = release
    return view
  }
}
