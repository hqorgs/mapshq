/**
 * Tier 1 on SQLite: the street index in one file per release, read through
 * the operating system's page cache instead of held in an engine's memory.
 *
 * Matching follows Typesense's rules as `TypesenseStreetIndex` configures
 * them (ADR 0001), and every hit is scored by the memory engine's own rules
 * (`scoreFieldTokens`), so ranking, `typos` and `matchedFields` agree with
 * the reference engine:
 *
 * - **Words are FTS5 tokens that keep their prefixes** (`ftsToken`). A
 *   contentless FTS5 table (`detail=column`, prefix indexes up to four
 *   characters) holds which documents have which word in which field; kind,
 *   country, 0.5° cell and public categories are tokens of a sixth,
 *   filter-only column. `terms` lists every word with the best rank of a
 *   document holding it, for typo corrections.
 * - **Rowids are importance order.** A document's rowid grows as its
 *   importance falls, so `LIMIT` takes the most important matches and stops.
 * - **The last word is a prefix** in every field but `region`, matched by
 *   FTS5 together with the other words, so it stands for the words that
 *   occur with them (Typesense expands a prefix within the documents the
 *   words before it matched).
 * - **Typos only when nothing matches**, as `typo_tokens_threshold: 1`: one
 *   edit (Damerau) from five characters, never in numbers, `maxCandidates`
 *   corrections per word, those holding the most important documents
 *   (Typesense `max_candidates`); a typed prefix may lack a letter. Then,
 *   with `dropTokens`, the last word is dropped and the search runs again,
 *   as `drop_tokens_threshold: 1`.
 * - **Candidates, then the ranking rule.** Each attempt takes the most
 *   important `candidates` matches, the best `candidates` whose words all fall
 *   in the name fields, and with a proximity point the most important
 *   `candidates` in the nine 0.5° cells around it; they are scored and sorted
 *   by `compareHits`.
 * - **Releases are files** (`tier1-<release>.sqlite` in `dir`), written once by
 *   `import` and opened read-only; `pin` shares the open handles.
 */

import type { FieldToken } from './MemoryStreetIndex'
import type { ImportResult, IndexHealth, IndexStats, NearestQuery, SearchOptions, StreetDocument, StreetField, StreetHit, StreetHypothesis, StreetIndex, StreetKind } from './StreetIndex'
import { Database } from 'bun:sqlite'
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { leastKept } from './commonWords'
import { buildDocFieldTokens, fieldsFromMask, fieldsMaskOf, SCORE_OUT, scoreFieldTokens, tokenize, typoBudget } from './MemoryStreetIndex'
import { compareHits, DEFAULT_FIELD_WEIGHTS, haversineMeters, IndexUnavailableError, isInTown, STREET_FIELDS } from './StreetIndex'
import { cellsInBbox, geoCell, proximityCells } from './TypesenseStreetIndex'

export interface SqliteStreetIndexOptions {
  /** Where release files live. */
  dir: string
  /** Words a prefix or a typo may stand for (Typesense `max_candidates`). Default 8. */
  maxCandidates?: number
  /** Matches each candidate query takes before ranking. Default 200. */
  candidates?: number
  /** SQLite page cache per open release, in MiB; the rest is the OS page cache. Default 16. */
  cacheMb?: number
  /** Text-match bands before distance and importance (`compareHits`). Default 6. */
  buckets?: number
}

const FILE_PREFIX = 'tier1-'
const FILE_SUFFIX = '.sqlite'
const FORMAT = '2'

/** Importance is at most 2^24 - 1 and documents at most 2^28, so a rowid is exact in a double (2^52). */
const IMPORTANCE_SPAN = 2 ** 24
const SEQ_SPAN = 2 ** 28

/** Words of a prefix read to find its best document, when ranking typo corrections of a prefix. */
const PREFIX_RANK_SCAN = 4096

/** The file holding `release`. */
export function tier1FileName(release: string): string {
  if (!/^[\w.-]{1,100}$/.test(release))
    throw new Error(`not a release id: ${release}`)
  return `${FILE_PREFIX}${release}${FILE_SUFFIX}`
}

/**
 * What a finished release file says about itself: its document count, or an
 * error naming why it is not one this code can serve (unfinished, an older
 * format, another release).
 */
export function readTier1File(file: string, release?: string): { documents: number, release: string | null } {
  if (!existsSync(file)) throw new Error(`${file} does not exist`)
  const db = new Database(file, { readonly: true })
  try {
    const meta = new Map((db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>).map(r => [r.key, r.value]))
    if (meta.get('state') !== 'ready' || meta.get('format') !== FORMAT)
      throw new Error(`${file} is not a finished tier-1 index (state ${meta.get('state') ?? 'none'}, format ${meta.get('format') ?? 'none'}, this code reads format ${FORMAT})`)
    const named = meta.get('release') ?? null
    if (release && named && named !== release)
      throw new Error(`${file} holds release ${named}, not ${release}`)
    return { documents: Number(meta.get('documents') ?? 0), release: named }
  }
  finally {
    db.close()
  }
}

/**
 * Write `documents` as `tier1-<release>.sqlite` in `dir` (#224): the builder
 * ships the file with the release, so a host on `MAPS_ENGINE=sqlite` adopts it
 * instead of importing (34 minutes and a 2.9 GiB peak for the launch countries).
 * The file appears under its name only once it is finished.
 */
export async function buildTier1File(dir: string, release: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>): Promise<ImportResult & { file: string }> {
  const file = join(dir, tier1FileName(release))
  const partial = `${file}.part`
  mkdirSync(dir, { recursive: true })
  for (const f of [file, partial]) rmSync(f, { force: true })
  const db = new Database(partial, { create: true })
  try {
    db.exec(SCHEMA)
    db.query('INSERT INTO meta (key, value) VALUES (?, ?)').run('state', 'empty')
    db.query('INSERT INTO meta (key, value) VALUES (?, ?)').run('release', release)
  }
  finally {
    db.close()
  }
  try {
    const result = await importDocuments(partial, documents)
    renameSync(partial, file)
    return { ...result, file }
  }
  catch (error) {
    rmSync(partial, { force: true })
    throw error
  }
}

function releaseOfFile(name: string): string | null {
  return name.startsWith(FILE_PREFIX) && name.endsWith(FILE_SUFFIX) ? name.slice(FILE_PREFIX.length, -FILE_SUFFIX.length) : null
}

const PREFIX_FIELDS: readonly StreetField[] = ['name', 'name_alt', 'locality', 'postcodes']

/**
 * A word as an FTS5 token (ASCII letters and digits) whose beginnings are
 * the tokens of the word's beginnings: digits and `a`–`y` stand for
 * themselves, any other character, `z` too, is `z` and six hex digits.
 */
export function ftsToken(word: string): string {
  let out = ''
  for (const ch of word) {
    if ((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'y')) out += ch
    else out += `z${ch.codePointAt(0)!.toString(16).padStart(6, '0')}`
  }
  return out
}

/** Tokens of the filter-only column. */
const filterTerm = {
  kind: (kind: string): string => `k${ftsToken(kind)}`,
  country: (country: string): string => `c${ftsToken(country.toLowerCase())}`,
  cell: (cell: number): string => `g${cell}`,
  category: (category: string): string => `y${ftsToken(category)}`,
}

const quoted = (token: string): string => `"${token}"`

interface Candidate { word: string, rank: number }

/** A document read for one call, with its words by field. */
interface CachedDoc { doc: StreetDocument, tokens: FieldToken[] }

/** One open release: its handle and the statements searches use. */
class ReleaseDb {
  readonly db: Database
  readonly documents: number
  readonly alphabet: string[]
  private readonly termStmt
  private readonly prefixStmt
  private readonly prefixRankStmt
  private readonly idStmt
  private readonly ftsCache = new Map<number, ReturnType<Database['query']>>()

  constructor(readonly file: string, cacheMb: number) {
    this.db = new Database(file, { readonly: true })
    this.db.exec(`PRAGMA query_only = ON; PRAGMA cache_size = -${Math.max(1, Math.round(cacheMb * 1024))}; PRAGMA temp_store = MEMORY;`)
    const meta = new Map((this.db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>).map(r => [r.key, r.value]))
    if (meta.get('state') !== 'ready' || meta.get('format') !== FORMAT)
      throw new Error(`${file} is not a finished tier-1 index (state ${meta.get('state') ?? 'none'}, format ${meta.get('format') ?? 'none'})`)
    this.documents = Number(meta.get('documents') ?? 0)
    this.alphabet = [...(meta.get('alphabet') ?? '')]
    this.termStmt = this.db.query('SELECT 1 FROM terms WHERE term = ?')
    this.prefixStmt = this.db.query('SELECT 1 FROM terms WHERE term >= ?1 AND term < ?1 || char(1114111) LIMIT 1')
    this.prefixRankStmt = this.db.query(`SELECT MIN(r) AS r FROM (SELECT r FROM terms WHERE term >= ?1 AND term < ?1 || char(1114111) LIMIT ${PREFIX_RANK_SCAN})`)
    this.idStmt = this.db.query('SELECT doc FROM docs WHERE id = ?')
  }

  /** Whether some document has `word`. */
  has(word: string): boolean {
    return this.termStmt.get(word) !== null
  }

  /** Whether some document has a word starting with `prefix`. */
  hasPrefix(prefix: string): boolean {
    return this.prefixStmt.get(prefix) !== null
  }

  /** Words of `words` that exist, with their best rank, in one statement. */
  terms(words: readonly string[]): Candidate[] {
    if (!words.length) return []
    const out: Candidate[] = []
    for (let i = 0; i < words.length; i += 900) {
      const chunk = words.slice(i, i + 900)
      const rows = this.db.query(`SELECT term, r FROM terms WHERE term IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as Array<{ term: string, r: number }>
      for (const row of rows) out.push({ word: row.term, rank: row.r })
    }
    return out
  }

  /** Prefixes of `prefixes` some word starts with, ranked by the best document of their first words. */
  prefixes(prefixes: readonly string[]): Candidate[] {
    const out: Candidate[] = []
    for (const prefix of prefixes) {
      if (!this.hasPrefix(prefix)) continue
      const row = this.prefixRankStmt.get(prefix) as { r: number | null }
      if (row.r !== null) out.push({ word: prefix, rank: row.r })
    }
    return out
  }

  /** Rowids matching an FTS5 expression, most important first. */
  match(expr: string, limit: number): number[] {
    let stmt = this.ftsCache.get(limit)
    if (!stmt) {
      stmt = this.db.query(`SELECT rowid AS r FROM fts WHERE fts MATCH ? ORDER BY rowid LIMIT ${limit}`)
      this.ftsCache.set(limit, stmt)
    }
    return (stmt.all(expr) as Array<{ r: number }>).map(row => row.r)
  }

  /** Documents by rowid, read once per call: `cache` holds those a call's earlier hypotheses read. */
  docs(rowids: readonly number[], cache: Map<number, CachedDoc>): CachedDoc[] {
    const missing = rowids.filter(r => !cache.has(r))
    for (let i = 0; i < missing.length; i += 500) {
      const chunk = missing.slice(i, i + 500)
      const rows = this.db.query(`SELECT rowid AS r, doc FROM docs WHERE rowid IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as Array<{ r: number, doc: string }>
      for (const row of rows) {
        const doc = JSON.parse(row.doc) as StreetDocument
        cache.set(row.r, { doc, tokens: buildDocFieldTokens(doc, STREET_FIELDS) })
      }
    }
    const out: CachedDoc[] = []
    for (const r of rowids) {
      const hit = cache.get(r)
      if (hit) out.push(hit)
    }
    return out
  }

  byId(id: string): StreetDocument | null {
    const row = this.idStmt.get(id) as { doc: string } | null
    return row ? JSON.parse(row.doc) as StreetDocument : null
  }

  close(): void {
    this.db.close()
  }
}

/** Every string one edit (Damerau) from `word` over `alphabet`. */
function oneEdit(word: string, alphabet: readonly string[]): string[] {
  const out = new Set<string>()
  const chars = [...word]
  const n = chars.length
  for (let i = 0; i < n; i++) {
    out.add(chars.slice(0, i).join('') + chars.slice(i + 1).join(''))
    if (i + 1 < n && chars[i] !== chars[i + 1])
      out.add(chars.slice(0, i).join('') + chars[i + 1] + chars[i] + chars.slice(i + 2).join(''))
    for (const c of alphabet) {
      if (c !== chars[i]) out.add(chars.slice(0, i).join('') + c + chars.slice(i + 1).join(''))
    }
  }
  for (let i = 0; i <= n; i++) {
    for (const c of alphabet) out.add(chars.slice(0, i).join('') + c + chars.slice(i).join(''))
  }
  out.delete(word)
  return [...out]
}

/** The `limit` candidates holding the most important documents. */
function bestCandidates(list: readonly Candidate[], limit: number): string[] {
  return [...list].sort((a, b) => a.rank - b.rank || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0)).slice(0, limit).map(c => c.word)
}

const cols = (fields: readonly string[]): string => `{${fields.join(' ')}}`
const anyOf = (tokens: readonly string[]): string => tokens.length === 1 ? tokens[0]! : `(${tokens.join(' OR ')})`

/** What one query word may match in one attempt. */
interface WordCandidates {
  /** Matched as whole words, in the hypothesis's fields. */
  whole: string[]
  /** Beginnings of the words matched, in the fields a prefix searches. */
  prefixed: string[]
}

/** Documents with one of the filter-only `tokens`. */
const filterOf = (tokens: readonly string[]): string => `f : ${anyOf(tokens.map(quoted))}`

function wordExpr(word: WordCandidates, fields: readonly string[], prefixFields: readonly string[]): string | null {
  const parts: string[] = []
  if (word.whole.length) parts.push(`${cols(fields)} : ${anyOf(word.whole.map(w => quoted(ftsToken(w))))}`)
  if (word.prefixed.length && prefixFields.length) parts.push(`${cols(prefixFields)} : ${anyOf(word.prefixed.map(w => `${quoted(ftsToken(w))}*`))}`)
  if (!parts.length) return null
  return parts.length === 1 ? parts[0]! : `(${parts.join(' OR ')})`
}

export class SqliteStreetIndex implements StreetIndex {
  readonly engine = 'sqlite'
  readonly streetsByDistance = true
  private readonly dir: string
  private readonly maxCandidates: number
  private readonly candidates: number
  private readonly cacheMb: number
  private readonly buckets: number
  /** Open releases, shared by every pinned view. */
  private readonly open: Map<string, ReleaseDb>
  private active: string | null

  constructor(options: SqliteStreetIndexOptions, shared?: { open: Map<string, ReleaseDb>, release: string | null }) {
    this.dir = options.dir
    this.maxCandidates = options.maxCandidates ?? 8
    this.candidates = options.candidates ?? 200
    this.cacheMb = options.cacheMb ?? 16
    this.buckets = options.buckets ?? 6
    this.open = shared?.open ?? new Map()
    this.active = shared?.release ?? null
  }

  private options(): SqliteStreetIndexOptions {
    return { dir: this.dir, maxCandidates: this.maxCandidates, candidates: this.candidates, cacheMb: this.cacheMb, buckets: this.buckets }
  }

  private file(release: string): string {
    return join(this.dir, tier1FileName(release))
  }

  private release(release: string): ReleaseDb {
    let db = this.open.get(release)
    if (!db) {
      const file = this.file(release)
      if (!existsSync(file)) throw new IndexUnavailableError(`Release ${release} is not in ${this.dir}`)
      db = new ReleaseDb(file, this.cacheMb)
      this.open.set(release, db)
    }
    return db
  }

  private requireActive(): ReleaseDb {
    if (!this.active) throw new IndexUnavailableError()
    return this.release(this.active)
  }

  async search(hypotheses: StreetHypothesis[], options: SearchOptions = {}): Promise<StreetHit[][]> {
    const db = this.requireActive()
    const cache = new Map<number, CachedDoc>()
    return hypotheses.map((h) => {
      options.signal?.throwIfAborted()
      return this.searchOne(db, h, options.explain === true, cache)
    })
  }

  private filterExpr(h: StreetHypothesis): string | null {
    const parts: string[] = []
    if (h.kinds?.length) parts.push(filterOf(h.kinds.map(filterTerm.kind)))
    if (h.town !== undefined) {
      parts.push(filterOf([filterTerm.kind('street')]))
      for (const word of tokenize(h.town))
        parts.push(`locality : ${quoted(ftsToken(word))}`)
    }
    if (h.countries?.length) parts.push(filterOf(h.countries.map(filterTerm.country)))
    if (h.categories?.length) parts.push(filterOf(h.categories.map(filterTerm.category)))
    if (h.bbox) {
      const cells = cellsInBbox(h.bbox)
      if (cells) parts.push(filterOf(cells.map(filterTerm.cell)))
    }
    return parts.length ? parts.join(' AND ') : null
  }

  private searchOne(db: ReleaseDb, h: StreetHypothesis, explain: boolean, cache: Map<number, CachedDoc>): StreetHit[] {
    const limit = h.limit ?? 30
    const tokens = tokenize(h.text)
    const filter = this.filterExpr(h)
    if (!tokens.length)
      return h.categories?.length ? this.browse(db, h, filter, limit, cache) : []

    const fields = h.fields?.length ? STREET_FIELDS.filter(f => h.fields!.includes(f)) : [...STREET_FIELDS]
    const prefixFields = PREFIX_FIELDS.filter(f => fields.includes(f))
    const nameFields: StreetField[] = fields.filter(f => f === 'name' || f === 'name_alt')
    const budgets = tokens.map(token => h.typos === false ? 0 : typoBudget(token, h.shortTypos))
    const fieldMask = fieldsMaskOf(fields)
    // A word's candidates are the same at every level of dropping that keeps it.
    const memo = new Map<string, WordCandidates>()
    const candidatesOf = (i: number, prefix: boolean, typos: boolean): WordCandidates => {
      const key = `${i}|${prefix}|${typos}`
      let found = memo.get(key)
      if (!found) {
        found = this.wordCandidates(db, tokens[i]!, budgets[i]!, prefix, typos)
        memo.set(key, found)
      }
      return found
    }
    const attempts = h.dropTokens ? tokens.length - leastKept(tokens) + 1 : 1
    for (let dropped = 0; dropped < attempts; dropped++) {
      const kept = tokens.length - dropped
      const prefix = dropped === 0 && (h.prefix ?? true)
      const words = tokens.slice(0, kept)
      for (const typos of [false, true]) {
        if (typos && !words.some((w, i) => budgets[i]! > 0)) break
        const candidates: WordCandidates[] = []
        for (let i = 0; i < kept; i++) candidates.push(candidatesOf(i, prefix && i === kept - 1, typos))
        if (candidates.some(c => !c.whole.length && !c.prefixed.length)) continue
        const exprs = candidates.map(c => wordExpr(c, fields, prefixFields))
        if (exprs.some(e => e === null)) continue
        const text = exprs.join(' AND ')
        const all = db.match(filter ? `${text} AND ${filter}` : text, this.candidates)
        const rowids = new Set(all)
        // Fewer than asked for is every match: the narrower queries would add nothing.
        const complete = all.length < this.candidates
        if (!complete && nameFields.length) {
          const named = candidates.map(c => wordExpr(c, nameFields, prefixFields.filter(f => nameFields.includes(f))))
          if (named.every(e => e !== null)) {
            for (const r of db.match(`${named.join(' AND ')}${filter ? ` AND ${filter}` : ''}`, this.candidates)) rowids.add(r)
          }
        }
        // The ranking counts dropped words a document has, so take the best of those documents too.
        if (!complete && dropped) {
          const extra = tokens.slice(kept).filter(w => db.has(w)).map(w => quoted(ftsToken(w)))
          if (extra.length) {
            for (const r of db.match(`${text} AND ${cols(fields)} : ${anyOf(extra)}${filter ? ` AND ${filter}` : ''}`, this.candidates)) rowids.add(r)
          }
        }
        if (!complete && h.proximity) {
          const cells = filterOf(proximityCells(h.proximity.lat, h.proximity.lng).map(filterTerm.cell))
          for (const r of db.match(`${text} AND ${cells}${filter ? ` AND ${filter}` : ''}`, this.candidates)) rowids.add(r)
        }
        if (!rowids.size) continue
        const hits = this.rank(db.docs([...rowids], cache), h, tokens, budgets, kept, fieldMask, prefix, dropped, explain)
        if (hits.length)
          return hits.slice(0, limit)
      }
    }
    return []
  }

  /** What `word` may match: whole words, a prefix's words, and with `typos` the words one edit away. */
  private wordCandidates(db: ReleaseDb, word: string, budget: number, prefix: boolean, typos: boolean): WordCandidates {
    const whole = db.has(word) ? [word] : []
    const prefixed = prefix && db.hasPrefix(word) ? [word] : []
    if (typos && budget > 0) {
      const edits = oneEdit(word, db.alphabet)
      whole.push(...bestCandidates(db.terms(edits), this.maxCandidates))
      // A typed prefix with a letter wrong, swapped or left out (`fuzzyPrefixOf`).
      if (prefix) {
        const length = [...word].length
        prefixed.push(...bestCandidates(db.prefixes(edits.filter(e => [...e].length >= length)), this.maxCandidates))
      }
    }
    return { whole, prefixed }
  }

  private rank(docs: CachedDoc[], h: StreetHypothesis, tokens: string[], budgets: number[], kept: number, fieldMask: number, prefix: boolean, dropped: number, explain: boolean): StreetHit[] {
    const invDenom = 1 / (tokens.length * DEFAULT_FIELD_WEIGHTS.name)
    const wantedCats = h.categories?.length ? new Set(h.categories) : null
    const hits: StreetHit[] = []
    for (const { doc, tokens: fieldTokens } of docs) {
      if (wantedCats && !(doc.categories ?? []).some(c => wantedCats.has(c))) continue
      if (h.bbox && !inBbox(doc, h.bbox)) continue
      if (h.town !== undefined && !isInTown(doc, h.town)) continue
      if (!scoreFieldTokens(fieldTokens, tokens, budgets, kept, fieldMask, prefix)) continue
      const distanceMeters = h.proximity ? haversineMeters(h.proximity, doc.location) : undefined
      if (distanceMeters !== undefined && h.radiusMeters !== undefined && doc.kind !== 'street' && distanceMeters > h.radiusMeters) continue
      const textScore = SCORE_OUT.score * invDenom
      hits.push({
        document: doc,
        textScore: textScore > 1 ? 1 : textScore,
        typos: SCORE_OUT.typos,
        ...(explain ? { matchedFields: fieldsFromMask(SCORE_OUT.mask) } : {}),
        ...(dropped ? { droppedTokens: dropped } : {}),
        ...(distanceMeters !== undefined ? { distanceMeters } : {}),
      })
    }
    return hits.sort((a, b) => compareHits(a, b, this.buckets))
  }

  /** Category search with no words (#151): by distance from the proximity point, else importance. */
  private browse(db: ReleaseDb, h: StreetHypothesis, filter: string | null, limit: number, cache: Map<number, CachedDoc>): StreetHit[] {
    let expr = filter
    if (h.proximity && h.radiusMeters !== undefined) {
      const cells = cellsInRadius(h.proximity.lat, h.proximity.lng, h.radiusMeters)
      if (!cells.length) return []
      expr = `${expr ? `${expr} AND ` : ''}${filterOf(cells.map(filterTerm.cell))}`
    }
    if (!expr) return []
    const rowids = db.match(expr, h.proximity ? 5_000 : limit * 4)
    const hits: StreetHit[] = []
    for (const { doc } of db.docs(rowids, cache)) {
      if (h.bbox && !inBbox(doc, h.bbox)) continue
      const distanceMeters = h.proximity ? haversineMeters(h.proximity, doc.location) : undefined
      if (distanceMeters !== undefined && h.radiusMeters !== undefined && distanceMeters > h.radiusMeters) continue
      hits.push({ document: doc, textScore: 1, typos: 0, ...(distanceMeters !== undefined ? { distanceMeters } : {}) })
    }
    return hits.sort((a, b) => ((a.distanceMeters ?? 0) - (b.distanceMeters ?? 0)) || b.document.importance - a.document.importance || a.document.id.localeCompare(b.document.id)).slice(0, limit)
  }

  async get(ids: readonly string[], options: SearchOptions = {}): Promise<StreetDocument[]> {
    const db = this.requireActive()
    options.signal?.throwIfAborted()
    return ids.map(id => db.byId(id)).filter((d): d is StreetDocument => !!d)
  }

  async largestTowns(countries: readonly string[], limit: number): Promise<StreetDocument[]> {
    const db = this.requireActive()
    if (limit <= 0 || !countries.length)
      return []
    const cache = new Map<number, CachedDoc>()
    const place = filterOf([filterTerm.kind('place')])
    const out: StreetDocument[] = []
    for (const country of countries) {
      const rowids = db.match(`${place} AND ${filterOf([filterTerm.country(country)])}`, limit)
      for (const { doc } of db.docs(rowids, cache))
        out.push(doc)
    }
    return out
  }

  async nearest(query: NearestQuery, options: SearchOptions = {}): Promise<StreetHit[]> {
    const db = this.requireActive()
    options.signal?.throwIfAborted()
    const limit = query.limit ?? 5
    const kinds = query.kinds?.length ? new Set<StreetKind>(query.kinds) : null
    const countries = query.countries?.length ? new Set(query.countries.map(c => c.toUpperCase())) : null
    const categories = query.categories?.length ? new Set(query.categories) : null
    const { lat, lng } = query.point
    const stmt = db.db.query('SELECT d.rowid AS r, d.doc FROM geo g JOIN docs d ON d.rowid = g.id WHERE g.minLat <= ?1 AND g.maxLat >= ?2 AND g.minLng <= ?3 AND g.maxLng >= ?4')
    // Boxes of growing half-size: done once `limit` hits lie within the circle the box holds.
    const maxMeters = query.maxMeters ?? 20_000_000
    for (let meters = Math.min(1_000, maxMeters); ; meters = Math.min(meters * 4, maxMeters)) {
      const dLat = meters / 111_320
      const dLng = Math.min(180, dLat / Math.max(0.01, Math.cos(lat * Math.PI / 180)))
      const rows = stmt.all(lat + dLat, lat - dLat, lng + dLng, lng - dLng) as Array<{ r: number, doc: string }>
      const hits: StreetHit[] = []
      for (const row of rows) {
        const doc = JSON.parse(row.doc) as StreetDocument
        if (kinds && !kinds.has(doc.kind)) continue
        if (countries && !countries.has(doc.country)) continue
        if (categories && !(doc.categories ?? []).some(c => categories.has(c))) continue
        const distanceMeters = haversineMeters(query.point, doc.location)
        if (distanceMeters > meters || (query.maxMeters !== undefined && distanceMeters > query.maxMeters)) continue
        hits.push({ document: doc, textScore: 0, typos: 0, distanceMeters })
      }
      if (hits.length >= limit || meters >= maxMeters || dLng >= 180) {
        return hits.sort((a, b) => a.distanceMeters! - b.distanceMeters! || b.document.importance - a.document.importance || a.document.id.localeCompare(b.document.id)).slice(0, limit)
      }
    }
  }

  async health(): Promise<IndexHealth> {
    if (!this.active) return { ok: true, ready: false, detail: 'no active release' }
    try {
      this.requireActive()
      return { ok: true, ready: true, detail: `release ${this.active}` }
    }
    catch (error) {
      return { ok: false, ready: false, detail: error instanceof Error ? error.message : String(error) }
    }
  }

  async stats(): Promise<IndexStats> {
    const releases = existsSync(this.dir) ? readdirSync(this.dir).map(releaseOfFile).filter((r): r is string => r !== null).sort() : []
    let documents = 0
    if (this.active) {
      try {
        documents = this.release(this.active).documents
      }
      catch {}
    }
    return { activeRelease: this.active, releases, documents }
  }

  async createRelease(release: string): Promise<void> {
    const file = this.file(release)
    if (existsSync(file)) throw new Error(`Release ${release} already exists`)
    mkdirSync(this.dir, { recursive: true })
    const db = new Database(file, { create: true })
    try {
      db.exec(SCHEMA)
      db.query('INSERT INTO meta (key, value) VALUES (?, ?)').run('state', 'empty')
    }
    finally {
      db.close()
    }
  }

  async import(release: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>): Promise<ImportResult> {
    if (release === this.active) throw new Error(`Release ${release} is active; import into a new release`)
    const file = this.file(release)
    if (!existsSync(file)) throw new Error(`Release ${release} does not exist`)
    this.open.get(release)?.close()
    this.open.delete(release)
    return importDocuments(file, documents)
  }

  /**
   * Take a release file built elsewhere (`buildTier1File`, shipped with the
   * release) as `release`, instead of importing its documents. The file is
   * hard-linked into `dir` when both are on one file system, so the release
   * directory and the engine share its blocks, and copied otherwise.
   */
  async adopt(release: string, source: string): Promise<{ documents: number }> {
    if (release === this.active) throw new Error(`Release ${release} is active; adopt into a new release`)
    const { documents } = readTier1File(source, release)
    const file = this.file(release)
    if (existsSync(file)) throw new Error(`Release ${release} already exists`)
    mkdirSync(this.dir, { recursive: true })
    const partial = join(dirname(file), `.${basename(file)}.part`)
    rmSync(partial, { force: true })
    try {
      linkSync(source, partial)
    }
    catch {
      copyFileSync(source, partial)
    }
    renameSync(partial, file)
    return { documents }
  }

  async activate(release: string): Promise<void> {
    if (!existsSync(this.file(release))) throw new Error(`Release ${release} does not exist`)
    this.release(release)
    this.active = release
  }

  async drop(release: string): Promise<void> {
    if (release === this.active) throw new Error(`Release ${release} is active and cannot be dropped`)
    const file = this.file(release)
    if (!existsSync(file)) throw new Error(`Release ${release} does not exist`)
    this.open.get(release)?.close()
    this.open.delete(release)
    rmSync(file, { force: true })
    for (const suffix of ['-wal', '-shm', '-journal']) rmSync(`${file}${suffix}`, { force: true })
  }

  pin(release: string): SqliteStreetIndex {
    return new SqliteStreetIndex(this.options(), { open: this.open, release })
  }

  /** Bytes the active release takes on disk. */
  fileBytes(release = this.active): number {
    return release && existsSync(this.file(release)) ? statSync(this.file(release)).size : 0
  }

  /** Close every open release. */
  close(): void {
    for (const db of this.open.values()) db.close()
    this.open.clear()
  }
}

function inBbox(doc: StreetDocument, bbox: readonly [number, number, number, number]): boolean {
  const [w, s, e, n] = bbox
  const { lat, lng } = doc.location
  if (lat < s || lat > n) return false
  return w <= e ? lng >= w && lng <= e : lng >= w || lng <= e
}

/** The 0.5° cells a circle overlaps (as `TypesenseStreetIndex` filters category search). */
function cellsInRadius(lat: number, lng: number, radiusMeters: number): number[] {
  const dLat = radiusMeters / 111_320
  const dLng = Math.min(180, dLat / Math.max(0.05, Math.cos(lat * Math.PI / 180)))
  return cellsInBbox([lng - dLng, Math.max(-90, lat - dLat), lng + dLng, Math.min(90, lat + dLat)]) ?? []
}

const SCHEMA = `
  PRAGMA page_size = 8192;
  PRAGMA journal_mode = OFF;
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE docs (rowid INTEGER PRIMARY KEY, id TEXT NOT NULL, doc TEXT NOT NULL);
  CREATE TABLE terms (term TEXT PRIMARY KEY, r INTEGER NOT NULL, n INTEGER NOT NULL) WITHOUT ROWID;
  CREATE VIRTUAL TABLE fts USING fts5(name, name_alt, locality, postcodes, region, f, content='', detail=column, columnsize=0, tokenize='ascii', prefix='1 2 3 4');
  CREATE VIRTUAL TABLE geo USING rtree(id, minLat, maxLat, minLng, maxLng);
`

interface TermStat { r: number, n: number }

/** Write `documents` into the empty release file `file`; it is opened read-only afterwards. */
async function importDocuments(file: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>): Promise<ImportResult> {
  const db = new Database(file)
  const result: ImportResult = { imported: 0, failed: 0, errors: [] }
  try {
    const state = (db.query('SELECT value FROM meta WHERE key = \'state\'').get() as { value: string } | null)?.value
    if (state !== 'empty') throw new Error(`${file} is not an empty release (state ${state ?? 'none'})`)
    db.exec('PRAGMA synchronous = OFF; PRAGMA journal_mode = OFF; PRAGMA cache_size = -1048576; PRAGMA temp_store = FILE;')
    db.exec(`INSERT INTO fts (fts, rank) VALUES ('pgsz', 8000)`)
    const terms = new Map<string, TermStat>()
    const noteTerm = (term: string, rowid: number): void => {
      const stat = terms.get(term)
      if (!stat) terms.set(term, { r: rowid, n: 1 })
      else {
        if (rowid < stat.r) stat.r = rowid
        stat.n++
      }
    }
    const insertDoc = db.prepare('INSERT INTO docs (rowid, id, doc) VALUES (?, ?, ?)')
    const insertFts = db.prepare('INSERT INTO fts (rowid, name, name_alt, locality, postcodes, region, f) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const insertGeo = db.prepare('INSERT INTO geo (id, minLat, maxLat, minLng, maxLng) VALUES (?, ?, ?, ?, ?)')
    const alphabet = new Set<string>()
    let seq = 0
    db.exec('BEGIN')
    for await (const doc of documents) {
      if (!doc.id || !doc.name || !doc.country || !Number.isFinite(doc.location?.lat) || !Number.isFinite(doc.location?.lng)) {
        result.failed++
        if (result.errors.length < 10) result.errors.push(`invalid document ${JSON.stringify(doc.id ?? null)}`)
        continue
      }
      if (seq >= SEQ_SPAN - 1) throw new Error(`a release takes at most ${SEQ_SPAN - 1} documents`)
      const importance = Math.max(0, Math.min(IMPORTANCE_SPAN - 1, Math.round(doc.importance)))
      const rowid = (IMPORTANCE_SPAN - 1 - importance) * SEQ_SPAN + seq++
      const columns = STREET_FIELDS.map((field) => {
        const value = doc[field]
        const words = new Set<string>()
        for (const text of Array.isArray(value) ? value : value ? [value] : []) {
          for (const word of tokenize(text)) words.add(word)
        }
        const out: string[] = []
        for (const word of words) {
          for (const c of word) alphabet.add(c)
          noteTerm(word, rowid)
          out.push(ftsToken(word))
        }
        return out.join(' ')
      })
      const filters = [filterTerm.kind(doc.kind), filterTerm.country(doc.country), filterTerm.cell(geoCell(doc.location.lat, doc.location.lng)), ...(doc.categories ?? []).map(filterTerm.category)]
      insertDoc.run(rowid, doc.id, JSON.stringify(doc))
      insertFts.run(rowid, ...columns, filters.join(' '))
      insertGeo.run(rowid, doc.location.lat, doc.location.lat, doc.location.lng, doc.location.lng)
      result.imported++
      if (result.imported % 200_000 === 0) {
        db.exec('COMMIT')
        db.exec('BEGIN')
      }
    }
    db.exec('COMMIT')

    db.exec('BEGIN')
    const words = [...terms.keys()].sort()
    const insertTerm = db.prepare('INSERT INTO terms (term, r, n) VALUES (?, ?, ?)')
    for (const word of words) {
      const stat = terms.get(word)!
      insertTerm.run(word, stat.r, stat.n)
    }
    const meta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
    meta.run('documents', String(result.imported))
    meta.run('terms', String(terms.size))
    meta.run('alphabet', [...alphabet].sort().join(''))
    meta.run('format', FORMAT)
    db.exec('COMMIT')
    terms.clear()
    db.exec('CREATE UNIQUE INDEX docs_id ON docs (id)')
    db.exec(`INSERT INTO fts (fts) VALUES ('optimize')`)
    db.exec('PRAGMA journal_mode = DELETE')
    db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (\'state\', \'ready\')').run()
    return result
  }
  finally {
    db.close()
  }
}
