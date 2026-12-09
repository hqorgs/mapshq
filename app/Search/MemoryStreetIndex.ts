import type { ImportResult, IndexHealth, IndexStats, NearestQuery, SearchOptions, StreetDocument, StreetField, StreetHit, StreetHypothesis, StreetIndex } from './StreetIndex'
import { compareHits, DEFAULT_FIELD_WEIGHTS, haversineMeters, IndexUnavailableError, STREET_FIELDS } from './StreetIndex'

/** Token separators match the Typesense collection (`-`, `/`, `'`, `.`, `,`). */
export function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[\s\-/'.,]+/).filter(Boolean)
}

/**
 * Damerau-Levenshtein distance (optimal string alignment: two adjacent letters
 * swapped are one edit, as Typesense counts typos), capped at `max + 1`.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let before: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d = Math.min(d, before[j - 2]! + 1)
      cur[j] = d
      best = Math.min(best, d)
    }
    // A swap from two rows back costs at least the row between: no later row comes back under.
    if (best > max) return max + 1
    before = prev
    prev = cur
  }
  return Math.min(prev[b.length]!, max + 1)
}

/** One typo is allowed from five characters (ADR: num_typos=1, min_len_1typo=5); numbers never get typos. */
function typoBudget(token: string): number {
  return token.length >= 5 && !/^\d+$/.test(token) ? 1 : 0
}

type Match = { kind: 'exact' | 'prefix' | 'typo', weight: number, field: StreetField }

function matchToken(token: string, isLast: boolean, prefix: boolean, fieldTokens: Array<{ field: StreetField, token: string }>): Match | null {
  let best: Match | null = null
  const consider = (m: Match): void => {
    const rank = (x: Match): number => (x.kind === 'typo' ? 0 : 1) * 100 + x.weight
    if (!best || rank(m) > rank(best)) best = m
  }
  for (const { field, token: candidate } of fieldTokens) {
    const weight = DEFAULT_FIELD_WEIGHTS[field]
    if (candidate === token) consider({ kind: 'exact', weight, field })
    else if (isLast && prefix && candidate.startsWith(token)) consider({ kind: 'prefix', weight, field })
    else {
      const budget = typoBudget(token)
      if (budget > 0) {
        const target = isLast && prefix && candidate.length > token.length ? candidate.slice(0, token.length) : candidate
        if (editDistance(token, target, budget) <= budget) consider({ kind: 'typo', weight, field })
      }
    }
  }
  return best
}

/** The fields a set of token matches landed in, in `STREET_FIELDS` order. */
function fieldsOf(matches: readonly Match[]): StreetField[] {
  const hit = new Set(matches.map(m => m.field))
  return STREET_FIELDS.filter(field => hit.has(field))
}

function documentTokens(doc: StreetDocument, fields: readonly StreetField[]): Array<{ field: StreetField, token: string }> {
  return fields.flatMap((field) => {
    const value = doc[field]
    const values = Array.isArray(value) ? value : value ? [value] : []
    return values.flatMap(v => tokenize(v).map(token => ({ field, token })))
  })
}

/**
 * How a document matches query tokens under the contract's rules: null when
 * a token matches nothing, else how many tokens needed a typo and the fields
 * the tokens matched in. Engines that match natively (Typesense) use it to
 * report `typos` and `matchedFields` the way this one does.
 */
export function tokenMatch(doc: StreetDocument, tokens: readonly string[], fields: readonly StreetField[], prefix: boolean): { typos: number, fields: StreetField[] } | null {
  const fieldTokens = documentTokens(doc, fields)
  const matches: Match[] = []
  for (let i = 0; i < tokens.length; i++) {
    const m = matchToken(tokens[i]!, i === tokens.length - 1, prefix, fieldTokens)
    if (!m) return null
    matches.push(m)
  }
  return { typos: matches.filter(m => m.kind === 'typo').length, fields: fieldsOf(matches) }
}

/** {@link tokenMatch}'s typo count alone. */
export function tokenTypos(doc: StreetDocument, tokens: readonly string[], fields: readonly StreetField[], prefix: boolean): number | null {
  return tokenMatch(doc, tokens, fields, prefix)?.typos ?? null
}

/**
 * Reference implementation of `StreetIndex` for tests and offline local
 * development. Linear scan: fine for fixtures and a one-county sample, not for
 * production volumes.
 */
export class MemoryStreetIndex implements StreetIndex {
  readonly engine = 'memory'
  private releases = new Map<string, StreetDocument[]>()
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
      const fields = h.fields ?? [...STREET_FIELDS]
      if (!tokens.length && h.categories?.length) {
        // Pure category search (#151): match by category filter and rank by distance from proximity, then importance.
        const hits: StreetHit[] = []
        for (const doc of docs) {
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
      const attempts = h.dropTokens ? tokens.length : 1
      for (let dropped = 0; dropped < attempts; dropped++) {
        const hits = this.scan(docs, h, tokens.slice(0, tokens.length - dropped), fields, dropped === 0 ? (h.prefix ?? true) : false, dropped, tokens.length)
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
    for (const doc of docs) {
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

  /** Documents matching every one of `tokens`; scores are scaled by the share of the query's `total` tokens kept. */
  private scan(docs: StreetDocument[], h: StreetHypothesis, tokens: string[], fields: StreetField[], prefix: boolean, dropped: number, total: number): StreetHit[] {
    const hits: StreetHit[] = []
    for (const doc of docs) {
      if (h.countries?.length && !h.countries.includes(doc.country)) continue
      if (h.kinds?.length && !h.kinds.includes(doc.kind)) continue
      if (h.categories?.length) {
        const docCats = doc.categories ?? []
        if (!h.categories.some(c => docCats.includes(c))) continue
      }
      if (h.bbox) {
        const [w, s, e, n] = h.bbox
        const { lat, lng } = doc.location
        if (lat < s || lat > n) continue
        if (w <= e ? (lng < w || lng > e) : (lng < w && lng > e)) continue
      }
      const fieldTokens = documentTokens(doc, fields)
      let score = 0
      let typos = 0
      let matched = true
      const matches: Match[] = []
      for (let i = 0; i < tokens.length; i++) {
        const m = matchToken(tokens[i]!, i === tokens.length - 1, prefix, fieldTokens)
        if (!m) { matched = false; break }
        matches.push(m)
        if (m.kind === 'typo') typos++
        score += m.weight * (m.kind === 'exact' ? 1 : m.kind === 'prefix' ? 0.9 : 0.6)
      }
      if (!matched) continue
      const distanceMeters = h.proximity ? haversineMeters(h.proximity, doc.location) : undefined
      if (distanceMeters !== undefined && h.radiusMeters !== undefined && doc.kind !== 'street' && distanceMeters > h.radiusMeters) continue
      const textScore = score / (total * DEFAULT_FIELD_WEIGHTS.name)
      hits.push({
        document: doc,
        textScore: Math.min(1, textScore),
        typos,
        matchedFields: fieldsOf(matches),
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
      target.push(doc)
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
    const view = new MemoryStreetIndex()
    view.releases = this.releases
    view.byId = this.byId
    view.active = release
    return view
  }
}
