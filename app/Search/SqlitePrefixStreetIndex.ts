/**
 * On-disk SQLite FTS5 prefix index for ADR 0002 degraded mode (#9).
 *
 * Built from the same release artifacts (`streets-*.jsonl.zst`,
 * `places.jsonl.zst`, `postcodes.jsonl.zst`) as `prefix-<release>.sqlite`,
 * sharing identical document IDs with Tier 1 so house-number lookups in
 * Tier 2 and formatting work unchanged while Typesense restarts.
 *
 * Trade-off per ADR 0002: prefix and exact token matching with field weights,
 * distance tie-break, and importance — no typo tolerance.
 */

import type {
  ImportResult,
  IndexHealth,
  IndexStats,
  NearestQuery,
  SearchOptions,
  StreetDocument,
  StreetField,
  StreetHit,
  StreetHypothesis,
  StreetIndex,
} from './StreetIndex'
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  compareHits,
  DEFAULT_FIELD_WEIGHTS,
  haversineMeters,
  IndexUnavailableError,
  STREET_FIELDS,
} from './StreetIndex'

const FTS_COLUMN_INDEX: Record<StreetField, number> = {
  name: 0,
  name_alt: 1,
  locality: 2,
  postcodes: 3,
  region: 4,
}

/** Extracts safe alphanumeric/Unicode tokens for FTS5 MATCH queries. */
function ftsTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map(t => t.trim())
    .filter(Boolean)
}

function fieldValues(doc: StreetDocument, field: StreetField): string[] {
  if (field === 'name')
    return doc.name ? [doc.name] : []
  const raw = doc[field]
  return Array.isArray(raw) ? raw.filter(Boolean) : []
}

/** Standard artifact file name for a release's degraded prefix index (ADR 0002). */
export function prefixIndexFileName(release: string): string {
  return `prefix-${release}.sqlite`
}

/** Finds a release directory's degraded prefix index file, if present. */
export function findPrefixIndexPath(dir: string, release?: string): string | null {
  if (!existsSync(dir))
    return null
  if (release) {
    const exact = join(dir, prefixIndexFileName(release))
    if (existsSync(exact))
      return exact
  }
  const plain = join(dir, 'prefix.sqlite')
  if (existsSync(plain))
    return plain
  try {
    const match = readdirSync(dir).find(name => /^prefix-[\w.-]+\.sqlite$/.test(name))
    return match ? join(dir, match) : null
  }
  catch {
    return null
  }
}

function buildFtsMatchQuery(tokens: readonly string[], fields: readonly StreetField[], prefixLast: boolean): string {
  const parts = tokens.map((tok, i) => {
    const escaped = tok.replace(/"/g, '')
    const isLast = i === tokens.length - 1
    return prefixLast && isLast ? `${escaped}*` : `"${escaped}"`
  })
  const expr = parts.join(' ')
  return fields.length === STREET_FIELDS.length ? expr : `{${fields.join(' ')}} : (${expr})`
}

/** Computes a normalized 0..1 text score and matched fields from document text and query tokens. */
function scoreDocument(
  doc: StreetDocument,
  tokens: readonly string[],
  fields: readonly StreetField[],
  prefixLast: boolean,
): { textScore: number, matchedFields: StreetField[] } {
  const matchedFields: StreetField[] = []
  let weightedHits = 0
  let maxPossible = 0

  for (const field of fields) {
    const vals = fieldValues(doc, field).map(v => v.toLowerCase())
    if (!vals.length)
      continue
    const weight = DEFAULT_FIELD_WEIGHTS[field]
    const fieldToks = vals.flatMap(v => ftsTokens(v))
    let fieldMatched = false
    for (let i = 0; i < tokens.length; i++) {
      const qTok = tokens[i]!
      const allowPrefix = prefixLast && i === tokens.length - 1
      const exact = fieldToks.includes(qTok)
      const pref = !exact && allowPrefix && fieldToks.some(ft => ft.startsWith(qTok))
      if (exact || pref) {
        fieldMatched = true
        weightedHits += weight * (exact ? 1 : 0.85)
      }
    }
    if (fieldMatched)
      matchedFields.push(field)
  }

  for (let i = 0; i < tokens.length; i++)
    maxPossible += DEFAULT_FIELD_WEIGHTS.name

  const raw = maxPossible > 0 ? Math.min(1, weightedHits / (maxPossible * 1.15)) : 0
  return {
    textScore: Math.max(0.05, Math.round(raw * 1000) / 1000),
    matchedFields,
  }
}

/** Builds a read-only `prefix-<release>.sqlite` FTS5 artifact from Tier 1 documents. */
export async function buildPrefixIndex(
  filePath: string,
  documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>,
  release: string,
): Promise<{ imported: number, release: string, filePath: string }> {
  mkdirSync(dirname(filePath), { recursive: true })
  rmSync(filePath, { force: true })

  const db = new Database(filePath)
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE docs (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        country TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        importance REAL NOT NULL,
        categories TEXT,
        name TEXT NOT NULL,
        name_alt TEXT NOT NULL,
        locality TEXT NOT NULL,
        postcodes TEXT NOT NULL,
        region TEXT NOT NULL,
        doc_json TEXT NOT NULL
      );
      CREATE INDEX idx_docs_kind_country ON docs (kind, country);
      CREATE INDEX idx_docs_lat_lng ON docs (lat, lng);
      CREATE VIRTUAL TABLE docs_fts USING fts5(
        name, name_alt, locality, postcodes, region,
        content='docs',
        content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 0'
      );
    `)

    const insertDoc = db.prepare(`
      INSERT INTO docs (id, kind, country, lat, lng, importance, categories, name, name_alt, locality, postcodes, region, doc_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertFts = db.prepare(`
      INSERT INTO docs_fts (rowid, name, name_alt, locality, postcodes, region)
      VALUES (?, ?, ?, ?, ?, ?)
    `)

    let imported = 0
    db.exec('BEGIN')
    try {
      for await (const doc of documents) {
        const nameAlt = (doc.name_alt ?? []).join(' ')
        const locality = (doc.locality ?? []).join(' ')
        const postcodes = (doc.postcodes ?? []).join(' ')
        const region = (doc.region ?? []).join(' ')
        const categories = doc.categories?.length ? JSON.stringify(doc.categories) : null
        const info = insertDoc.run(
          doc.id,
          doc.kind,
          doc.country.toUpperCase(),
          doc.location.lat,
          doc.location.lng,
          doc.importance,
          categories,
          doc.name,
          nameAlt,
          locality,
          postcodes,
          region,
          JSON.stringify(doc),
        )
        insertFts.run(Number(info.lastInsertRowid), doc.name, nameAlt, locality, postcodes, region)
        imported++
      }
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('release', release)
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('documents', String(imported))
      db.exec('COMMIT')
    }
    catch (err) {
      db.exec('ROLLBACK')
      throw err
    }

    db.exec(`INSERT INTO docs_fts(docs_fts) VALUES('optimize');`)
    return { imported, release, filePath }
  }
  finally {
    db.close()
  }
}

/**
 * Read-only SQLite FTS5 `StreetIndex` serving ADR 0002 degraded mode while
 * Typesense is unavailable or warming up.
 */
export class SqlitePrefixStreetIndex implements StreetIndex {
  readonly engine = 'sqlite-prefix'
  readonly streetsByDistance = true
  private db: Database
  private releaseName: string
  private docCount: number
  private closed = false

  private constructor(db: Database, releaseName: string, docCount: number) {
    this.db = db
    this.releaseName = releaseName
    this.docCount = docCount
  }

  /** Opens an existing `prefix-<release>.sqlite` file in read-only mode. */
  static open(filePath: string, fallbackRelease = 'unknown'): SqlitePrefixStreetIndex {
    if (!existsSync(filePath))
      throw new IndexUnavailableError(`Degraded prefix index not found at ${filePath}`)
    const db = new Database(filePath, { readonly: true })
    db.exec('PRAGMA query_only = ON;')
    const meta = new Map<string, string>()
    try {
      for (const row of db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>)
        meta.set(row.key, row.value)
    }
    catch {}
    const releaseName = meta.get('release') ?? fallbackRelease
    const docCount = Number(meta.get('documents') ?? 0)
    return new SqlitePrefixStreetIndex(db, releaseName, docCount)
  }

  close(): void {
    if (this.closed)
      return
    this.closed = true
    this.db.close()
  }

  async health(): Promise<IndexHealth> {
    if (this.closed)
      return { ok: false, ready: false, detail: 'closed' }
    return { ok: true, ready: true, detail: `degraded sqlite-prefix (${this.releaseName})` }
  }

  async stats(): Promise<IndexStats> {
    return {
      activeRelease: this.closed ? null : this.releaseName,
      releases: this.closed ? [] : [this.releaseName],
      documents: this.docCount,
    }
  }

  async search(hypotheses: StreetHypothesis[], options: SearchOptions = {}): Promise<StreetHit[][]> {
    if (this.closed)
      throw new IndexUnavailableError('Degraded prefix index is closed')
    return hypotheses.map(h => this.searchOne(h, options))
  }

  private searchOne(h: StreetHypothesis, options: SearchOptions): StreetHit[] {
    const limit = Math.max(1, Math.min(200, h.limit ?? 30))
    const fields = h.fields?.length ? h.fields : [...STREET_FIELDS]
    const tokens = ftsTokens(h.text)
    const allowPrefix = h.prefix !== false

    // Pure category/proximity browse with empty text (e.g. `coffee near me`)
    if (tokens.length === 0) {
      if (!h.categories?.length && !h.kinds?.length)
        return []
      return this.browseFiltered(h, limit)
    }

    let hits = this.runFtsAttempt(tokens, fields, allowPrefix, h, limit, options, 0)
    if (hits.length === 0 && h.dropTokens && tokens.length > 1) {
      const maxDrop = Math.min(2, tokens.length - 1)
      for (let drop = 1; drop <= maxDrop; drop++) {
        const shorter = tokens.slice(0, tokens.length - drop)
        hits = this.runFtsAttempt(shorter, fields, false, h, limit, options, drop)
        if (hits.length > 0)
          break
      }
    }
    return hits
  }

  private browseFiltered(h: StreetHypothesis, limit: number): StreetHit[] {
    const clauses: string[] = []
    const binds: (string | number)[] = []
    this.appendFilterClauses(h, clauses, binds)
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db.query(`SELECT doc_json FROM docs ${where} ORDER BY importance DESC LIMIT ?`).all(...binds, Math.max(limit * 4, 100)) as Array<{ doc_json: string }>
    return this.finalizeHits(rows, [], [], false, h, limit, false, 0)
  }

  private runFtsAttempt(
    tokens: readonly string[],
    fields: readonly StreetField[],
    prefixLast: boolean,
    h: StreetHypothesis,
    limit: number,
    options: SearchOptions,
    droppedTokens: number,
  ): StreetHit[] {
    const matchExpr = buildFtsMatchQuery(tokens, fields, prefixLast)
    const clauses: string[] = ['docs_fts MATCH ?']
    const binds: (string | number)[] = [matchExpr]
    this.appendFilterClauses(h, clauses, binds)

    const weights = STREET_FIELDS.map(f => (fields.includes(f) ? DEFAULT_FIELD_WEIGHTS[f] : 0))
    const bm25Args = weights.join(', ')
    const fetchLimit = Math.max(limit * 5, 100)
    const sql = `
      SELECT d.doc_json
      FROM docs_fts
      JOIN docs d ON d.rowid = docs_fts.rowid
      WHERE ${clauses.join(' AND ')}
      ORDER BY bm25(docs_fts, ${bm25Args}), d.importance DESC
      LIMIT ?
    `
    let rows: Array<{ doc_json: string }>
    try {
      rows = this.db.query(sql).all(...binds, fetchLimit) as Array<{ doc_json: string }>
    }
    catch {
      return []
    }
    return this.finalizeHits(rows, tokens, fields, prefixLast, h, limit, Boolean(options.explain), droppedTokens)
  }

  private appendFilterClauses(h: StreetHypothesis, clauses: string[], binds: (string | number)[]): void {
    if (h.countries?.length) {
      const upper = h.countries.map(c => c.toUpperCase())
      clauses.push(`d.country IN (${upper.map(() => '?').join(', ')})`)
      binds.push(...upper)
    }
    if (h.kinds?.length) {
      clauses.push(`d.kind IN (${h.kinds.map(() => '?').join(', ')})`)
      binds.push(...h.kinds)
    }
    if (h.town !== undefined) {
      clauses.push('d.kind = \'street\' AND json_extract(d.doc_json, \'$.locality[0]\') = ?')
      binds.push(h.town)
    }
    if (h.bbox) {
      const [west, south, east, north] = h.bbox
      clauses.push('d.lng >= ? AND d.lng <= ? AND d.lat >= ? AND d.lat <= ?')
      binds.push(west, east, south, north)
    }
  }

  private finalizeHits(
    rows: Array<{ doc_json: string }>,
    tokens: readonly string[],
    fields: readonly StreetField[],
    prefixLast: boolean,
    h: StreetHypothesis,
    limit: number,
    explain: boolean,
    droppedTokens: number,
  ): StreetHit[] {
    const wantedCats = h.categories?.length ? new Set(h.categories) : null
    const hits: StreetHit[] = []

    for (const row of rows) {
      const doc = JSON.parse(row.doc_json) as StreetDocument
      if (wantedCats && !(doc.categories ?? []).some(c => wantedCats.has(c)))
        continue

      let distanceMeters: number | undefined
      if (h.proximity) {
        distanceMeters = haversineMeters(h.proximity, doc.location)
        if (h.radiusMeters !== undefined && distanceMeters > h.radiusMeters)
          continue
      }

      const scored = tokens.length > 0
        ? scoreDocument(doc, tokens, fields, prefixLast)
        : { textScore: 1, matchedFields: [] as StreetField[] }
      const penalty = droppedTokens > 0 ? Math.max(0.2, 1 - droppedTokens * 0.25) : 1
      const hit: StreetHit = {
        document: doc,
        textScore: Math.round(scored.textScore * penalty * 1000) / 1000,
        typos: 0,
        ...(distanceMeters !== undefined ? { distanceMeters } : {}),
        ...(droppedTokens > 0 ? { droppedTokens } : {}),
        ...(explain ? { matchedFields: scored.matchedFields.sort((a, b) => FTS_COLUMN_INDEX[a] - FTS_COLUMN_INDEX[b]) } : {}),
      }
      hits.push(hit)
    }

    return hits.sort((a, b) => compareHits(a, b)).slice(0, limit)
  }

  async get(ids: readonly string[]): Promise<StreetDocument[]> {
    if (this.closed || ids.length === 0)
      return []
    const unique = [...new Set(ids)]
    const rows = this.db
      .query(`SELECT id, doc_json FROM docs WHERE id IN (${unique.map(() => '?').join(', ')})`)
      .all(...unique) as Array<{ id: string, doc_json: string }>
    const byId = new Map(rows.map(r => [r.id, JSON.parse(r.doc_json) as StreetDocument]))
    return ids.flatMap(id => (byId.has(id) ? [byId.get(id)!] : []))
  }

  async nearest(query: NearestQuery): Promise<StreetHit[]> {
    if (this.closed)
      throw new IndexUnavailableError('Degraded prefix index is closed')
    const limit = Math.max(1, query.limit ?? 5)
    const maxMeters = query.maxMeters ?? 50_000
    const latDelta = maxMeters / 111_000
    const lngDelta = latDelta / Math.max(0.1, Math.cos(query.point.lat * Math.PI / 180))

    const clauses: string[] = ['lat >= ? AND lat <= ? AND lng >= ? AND lng <= ?']
    const binds: (string | number)[] = [
      query.point.lat - latDelta,
      query.point.lat + latDelta,
      query.point.lng - lngDelta,
      query.point.lng + lngDelta,
    ]
    if (query.kinds?.length) {
      clauses.push(`kind IN (${query.kinds.map(() => '?').join(', ')})`)
      binds.push(...query.kinds)
    }
    if (query.countries?.length) {
      const upper = query.countries.map(c => c.toUpperCase())
      clauses.push(`country IN (${upper.map(() => '?').join(', ')})`)
      binds.push(...upper)
    }

    const rows = this.db
      .query(`SELECT doc_json FROM docs WHERE ${clauses.join(' AND ')} ORDER BY ((lat - ?) * (lat - ?) + (lng - ?) * (lng - ?)) ASC LIMIT 500`)
      .all(...binds, query.point.lat, query.point.lat, query.point.lng, query.point.lng) as Array<{ doc_json: string }>
    const wantedCats = query.categories?.length ? new Set(query.categories) : null
    const out: StreetHit[] = []
    for (const row of rows) {
      const doc = JSON.parse(row.doc_json) as StreetDocument
      if (wantedCats && !(doc.categories ?? []).some(c => wantedCats.has(c)))
        continue
      const distanceMeters = haversineMeters(query.point, doc.location)
      if (distanceMeters > maxMeters)
        continue
      out.push({ document: doc, textScore: 1, distanceMeters, typos: 0 })
    }
    return out.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0)).slice(0, limit)
  }

  pin(): StreetIndex {
    return this
  }

  async createRelease(): Promise<void> {
    throw new Error('SqlitePrefixStreetIndex is read-only; build with buildPrefixIndex()')
  }

  async import(): Promise<ImportResult> {
    throw new Error('SqlitePrefixStreetIndex is read-only; build with buildPrefixIndex()')
  }

  async activate(): Promise<void> {}

  async drop(): Promise<void> {
    throw new Error('SqlitePrefixStreetIndex is read-only; remove the file directly')
  }
}
