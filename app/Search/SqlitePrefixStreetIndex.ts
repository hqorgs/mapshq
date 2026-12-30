/**
 * On-disk SQLite FTS5 prefix index for ADR 0002 degraded mode (#9).
 *
 * Built from the same release artifacts (`streets-*.jsonl.zst`,
 * `places.jsonl.zst`, `postcodes.jsonl.zst`) as `prefix-<release>.sqlite`,
 * sharing identical document IDs with Tier 1 so house-number lookups in
 * Tier 2 and formatting work unchanged while Typesense restarts.
 *
 * Prefix and exact token matching with field weights, distance tie-break, and
 * importance. A search that finds nothing is made again with its mistyped
 * words corrected (#224): one letter wrong, missing, too many, or two swapped,
 * in a word of five letters or more, as Typesense is set to. The corrections of
 * a word are a few hundred, and the ones that exist are looked up in `words`,
 * the file's own vocabulary (layout 3), so a mistake costs a few milliseconds
 * where comparing it with every word costs hundreds. Before a search gives up
 * a word (`dropTokens`), it reads the last one as finished, so a letter too
 * many in it counts (`40 trinity place bosjton`), and corrects words of four
 * letters (`7 rue darcet pari 17e`). The list also says how
 * many documents have a word: a search with a rare one reads those documents
 * and checks the rest on them (`omak` in `north end omak lake rd`), where FTS5
 * would go through every street that has `north` or is in the country.
 *
 * While the engine restarts this file answers every request, from a disk, so
 * no search may read in proportion to what it matches: `vo` begins a word in
 * hundreds of thousands of streets. Rows are therefore written most important
 * first, a search reads its first few hundred matches in that order and ranks
 * those, and what it filters on (country, kind, category, one-degree cell) is
 * indexed as terms rather than checked row by row (layout 2). Files built
 * before that (layout 1: places, then streets by country) are searched under
 * the same limits, so they answer in time with the matches they come to first.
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
import { leastKept } from './commonWords'
import { placeNameForms } from './CountryProfile'
import { PROFILES } from './profiles'
import { FRENCH_DIRECTIONALS, NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'
import {
  compareHits,
  DEFAULT_FIELD_WEIGHTS,
  haversineMeters,
  IndexTimeoutError,
  IndexUnavailableError,
  MIN_SHORT_TYPO_LETTERS,
  MIN_TYPO_LETTERS,
  STREET_FIELDS,
} from './StreetIndex'

/** The countries where a street that lists `town` is in it, whatever it is shown in (`ownTowns`), as an SQL list. */
function listedIsIn(town: string): string {
  return PROFILES.filter(profile => !profile.districtIsPlace || profile.cities.has(town)).map(profile => `'${profile.code}'`).join(', ')
}

/** A town as a street may list it first: `north york` is `n york` in Canada. */
function firstForms(town: string): string[] {
  return [...new Set([town, ...PROFILES.flatMap(profile => placeNameForms(town, profile).slice(0, 1))])]
}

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

/** The layout `buildPrefixIndex` writes; a file without one is layout 1. */
const LAYOUT = 3
/** A word in no more documents than this is searched alone, and all else checked on them. */
const RARE_WORD = 500
/** Corrections of one word that are searched, the commonest words first. */
const MAX_CORRECTIONS = 24
/** Words whose corrections are kept: the readings of one text, and the next letter typed, share most of theirs. */
const REMEMBERED_WORDS = 5000
/** How long a search that has an answer goes on looking for better ones while others wait for its worker (ms): most take less than 50. */
const SHARE_MS = 300
/** What a corrected word takes off the text score. */
const TYPO_SCORE = 0.9
/** Matches read for one search before ranking, at least. */
const MIN_CANDIDATES = 100
/** Matches looked at when some of a search's filters can only be checked on the document itself. */
const MAX_SCANNED = 1000
/** Matches read for the words before a lone last letter. */
const LETTER_CANDIDATES = 500
/** One-degree cells a box or radius is searched as; a wider one is checked on the document. */
const MAX_CELLS = 36

/** How far around the caller a search with more matches than it ranks looks again. */
const NEAR_METERS = 50_000

interface Candidate { r: number, doc_json: string }

/** What one typed word is searched as: itself, or the words it may be a mistake for. */
type Word = readonly string[]

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'

/**
 * Every text one mistake away from `word`. For a word still being typed
 * (`prefix`) a letter too many is none of them, as in Typesense's fuzzy prefix
 * search, nor one added at the end, which it already stands for.
 */
export function oneMistakeAway(word: string, prefix = false): string[] {
  const out = new Set<string>()
  for (let i = 0; i <= word.length; i++) {
    const head = word.slice(0, i)
    const tail = word.slice(i)
    if (tail && !prefix)
      out.add(head + tail.slice(1))
    if (tail.length > 1)
      out.add(head + tail[1] + tail[0] + tail.slice(2))
    for (const letter of LETTERS) {
      if (tail)
        out.add(head + letter + tail.slice(1))
      if (tail || !prefix)
        out.add(head + letter + tail)
    }
  }
  out.delete(word)
  return [...out]
}

type Bbox = [west: number, south: number, east: number, north: number]

const countryTag = (country: string): string => `c${country.toLowerCase()}`
const kindTag = (kind: string): string => `k${kind}`
const categoryTag = (category: string): string => `t${category.toLowerCase().replace(/[^a-z0-9]/g, '')}`
const cellTag = (lat: number, lng: number): string => `g${Math.floor(lat) + 90}x${Math.floor(lng) + 180}`

/** The terms a document is filtered by, in the `tags` column. */
function tagsOf(doc: StreetDocument): string {
  return [
    countryTag(doc.country),
    kindTag(doc.kind),
    cellTag(doc.location.lat, doc.location.lng),
    ...(doc.categories ?? []).map(categoryTag),
  ].join(' ')
}

/** The cells covering a box, or null for more than `MAX_CELLS`. A box across the antimeridian has west > east. */
function cellsOf([west, south, east, north]: Bbox): string[] | null {
  const spans = west <= east ? [[west, east]] : [[west, 180], [-180, east]]
  const cells: string[] = []
  for (let lat = Math.floor(Math.max(-90, south)); lat <= Math.min(90, north); lat++) {
    for (const [from, to] of spans) {
      for (let lng = Math.floor(from!); lng <= to!; lng++) {
        if (cells.push(cellTag(lat, lng)) > MAX_CELLS)
          return null
      }
    }
  }
  return cells
}

/** A box reaching `meters` from a point, or null near the poles, where one is no use. */
function boxAround({ lat, lng }: { lat: number, lng: number }, meters: number): Bbox | null {
  const dLat = meters / 111_000
  const cos = Math.cos((Math.abs(lat) + dLat) * Math.PI / 180)
  if (cos < 0.05)
    return null
  const dLng = dLat / cos
  const wrap = (x: number): number => x < -180 ? x + 360 : x > 180 ? x - 360 : x
  return dLng >= 180 ? null : [wrap(lng - dLng), lat - dLat, wrap(lng + dLng), lat + dLat]
}

const anyOf = (tags: readonly string[]): string => `tags : (${tags.map(t => `"${t}"`).join(' OR ')})`

function wordsQuery(typed: readonly Word[], fields: readonly StreetField[], prefixLast: boolean): string {
  const words = typed.map((word, i) => {
    const terms = word.map(term => `"${term}"${prefixLast && i === typed.length - 1 ? '*' : ''}`)
    return terms.length === 1 ? terms[0]! : `(${terms.join(' OR ')})`
  })
  return `{${fields.join(' ')}} : (${words.join(' AND ')})`
}

/** Whether a word other than the ones already typed whole starts with the last letter, or is it: `veliapolio k veliapolio k`. */
function hasLetterWord(doc: StreetDocument, words: readonly Word[], fields: readonly StreetField[]): boolean {
  const letter = words.at(-1)![0]!
  const typed = new Set(words.slice(0, -1).flat())
  const held = fields.flatMap(field => fieldValues(doc, field)).flatMap(ftsTokens)
  return held.some(word => word === letter || (word.startsWith(letter) && !typed.has(word)))
}

/** Whether a document has every typed word, as `wordsQuery` asks it of FTS5. */
function hasWords(doc: StreetDocument, words: readonly Word[], fields: readonly StreetField[], prefixLast: boolean): boolean {
  const held = new Set(fields.flatMap(field => fieldValues(doc, field)).flatMap(ftsTokens))
  return words.every((word, i) => word.some(term => held.has(term))
    || (prefixLast && i === words.length - 1 && word.some(term => [...held].some(h => h.startsWith(term)))))
}

/** The words of a document that answer the typed ones: for a corrected word, the correction it holds. */
function wordsIn(doc: StreetDocument, words: readonly Word[], fields: readonly StreetField[], prefixLast: boolean): string[] {
  if (words.every(word => word.length === 1))
    return words.map(word => word[0]!)
  const held = fields.flatMap(field => fieldValues(doc, field)).flatMap(ftsTokens)
  return words.map((word, i) => word.find(term => held.includes(term))
    ?? (prefixLast && i === words.length - 1 ? word.find(term => held.some(h => h.startsWith(term))) : undefined)
    ?? word[0]!)
}

/** What a name typed in full adds to a score: one of the bands `compareHits` and `rank` cut scores into. */
const WHOLE_NAME = 1 / 6
/** What each word given up takes off a score: enough that a street without it comes a band after one that has every word. */
const GIVEN_UP = 0.32

/** Compass words that end a street's name, and that people leave out: `Pennsylvania Avenue Northwest`, `rue Sainte-Catherine O`. */
const COMPASS_WORDS: ReadonlySet<string> = new Set([NORTH_AMERICAN_DIRECTIONALS, FRENCH_DIRECTIONALS].flatMap(words => Object.entries(words).flat()))

/**
 * Whether every word of a document's name, or of another of its names, was
 * typed: `Broadway` for `broadway boston`, not `West Broadway`. A compass word
 * at the end may be missing.
 */
function isNameTyped(doc: StreetDocument, tokens: readonly string[], fields: readonly StreetField[], prefixLast: boolean): boolean {
  const typed = new Set(tokens)
  const last = prefixLast ? tokens.at(-1) : undefined
  return fields.filter(field => field === 'name' || field === 'name_alt').flatMap(field => fieldValues(doc, field)).some((name) => {
    const words = ftsTokens(name)
    return words.length > 0 && words.every((word, i) => typed.has(word) || (last !== undefined && word.startsWith(last)) || (i > 0 && i === words.length - 1 && COMPASS_WORDS.has(word)))
  })
}

/** Computes a normalized 0..1 text score and matched fields from document text and query tokens; `allTyped` is false when some of the text was given up. */
function scoreDocument(
  doc: StreetDocument,
  tokens: readonly string[],
  fields: readonly StreetField[],
  prefixLast: boolean,
  allTyped = true,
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
    textScore: Math.max(0.05, Math.round((raw * (1 - WHOLE_NAME) + (allTyped && isNameTyped(doc, tokens, fields, prefixLast) ? WHOLE_NAME : 0)) * 1000) / 1000),
    matchedFields,
  }
}

/**
 * Builds a read-only `prefix-<release>.sqlite` FTS5 artifact from Tier 1
 * documents. They come in any order and are written most important first, so
 * they go through a file beside the result, removed afterwards.
 */
export async function buildPrefixIndex(
  filePath: string,
  documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>,
  release: string,
): Promise<{ imported: number, release: string, filePath: string }> {
  mkdirSync(dirname(filePath), { recursive: true })
  const stagedPath = `${filePath}.staged`
  rmSync(filePath, { force: true })
  rmSync(stagedPath, { force: true })

  const staged = new Database(stagedPath)
  let db: Database | undefined
  try {
    staged.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      CREATE TABLE staged (importance REAL NOT NULL, id TEXT NOT NULL, doc_json TEXT NOT NULL);
      BEGIN;
    `)
    const stage = staged.prepare('INSERT INTO staged (importance, id, doc_json) VALUES (?, ?, ?)')
    for await (const doc of documents)
      stage.run(doc.importance, doc.id, JSON.stringify(doc))
    staged.exec('COMMIT')

    db = new Database(filePath)
    // The words are searched here and read from `doc_json`, so FTS5 keeps no
    // copy of them, no positions and no lengths. The prefixes are the ones
    // typed first, which match most.
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE docs (
        rowid INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        country TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        doc_json TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE docs_fts USING fts5(
        name, name_alt, locality, postcodes, region, tags,
        content='', columnsize=0, detail=column, prefix='1 2 3',
        tokenize='unicode61 remove_diacritics 0'
      );
      CREATE TABLE words (word TEXT PRIMARY KEY, docs INTEGER NOT NULL) WITHOUT ROWID;
    `)

    const insertDoc = db.prepare('INSERT INTO docs (rowid, id, kind, country, lat, lng, doc_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const insertFts = db.prepare('INSERT INTO docs_fts (rowid, name, name_alt, locality, postcodes, region, tags) VALUES (?, ?, ?, ?, ?, ?, ?)')

    let imported = 0
    db.exec('BEGIN')
    const byImportance = staged.query('SELECT doc_json FROM staged ORDER BY importance DESC, id')
    for (const row of byImportance.iterate() as IterableIterator<{ doc_json: string }>) {
      const doc = JSON.parse(row.doc_json) as StreetDocument
      const rowid = ++imported
      insertDoc.run(rowid, doc.id, doc.kind, doc.country.toUpperCase(), doc.location.lat, doc.location.lng, row.doc_json)
      insertFts.run(
        rowid,
        doc.name,
        (doc.name_alt ?? []).join(' '),
        (doc.locality ?? []).join(' '),
        (doc.postcodes ?? []).join(' '),
        (doc.region ?? []).join(' '),
        tagsOf(doc),
      )
    }
    const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    meta.run('release', release)
    meta.run('documents', String(imported))
    meta.run('layout', String(LAYOUT))
    db.exec('CREATE INDEX idx_docs_lat_lng ON docs (lat, lng)')
    db.exec('COMMIT')

    db.exec(`INSERT INTO docs_fts(docs_fts) VALUES('optimize');`)
    // Every column a word is in counts, so `docs` is never less than the documents that have it.
    db.exec(`
      CREATE VIRTUAL TABLE temp.vocabulary USING fts5vocab(main, docs_fts, 'col');
      INSERT INTO words SELECT term, sum(doc) FROM temp.vocabulary WHERE col <> 'tags' GROUP BY term;
      DROP TABLE temp.vocabulary;
    `)
    return { imported, release, filePath }
  }
  finally {
    db?.close()
    staged.close()
    rmSync(stagedPath, { force: true })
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
  /** When the caller of the search that runs stops waiting (epoch ms). */
  private deadline = Infinity
  /** When its share of the time is up, if others wait for this index (epoch ms). */
  private shareEnds = Infinity
  private othersWait: () => boolean = () => false
  /** Whether it has an answer already, if not its best one. */
  private hasAnswer = false
  /** Whether its time was up before it had read all it wanted. */
  private cutShort = false
  private readonly corrections = new Map<string, { known: boolean, words: string[] }>()

  private constructor(db: Database, releaseName: string, docCount: number, private readonly layout: number) {
    this.db = db
    this.releaseName = releaseName
    this.docCount = docCount
  }

  /** True from layout 2 on. */
  get boundedReads(): boolean {
    return this.layout >= 2
  }

  /** Whether the file is in the layout `buildPrefixIndex` writes, so that it can do all this class does. */
  get inCurrentLayout(): boolean {
    return this.layout === LAYOUT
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
    return new SqlitePrefixStreetIndex(db, releaseName, docCount, Number(meta.get('layout') ?? 1))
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

  /**
   * A search that is not done by its `deadline` (epoch ms) stops there, as others wait for its worker. What was found and
   * read by then is the answer, as the engine's is that ran out of time (`onPartial`); with nothing found it throws.
   * Once it has an answer it stops after `SHARE_MS` already while `othersWait`.
   */
  async search(hypotheses: StreetHypothesis[], options: SearchOptions & { deadline?: number, othersWait?: () => boolean } = {}): Promise<StreetHit[][]> {
    if (this.closed)
      throw new IndexUnavailableError('Degraded prefix index is closed')
    this.deadline = options.deadline ?? Infinity
    this.shareEnds = options.othersWait ? Date.now() + SHARE_MS : Infinity
    this.othersWait = options.othersWait ?? (() => false)
    this.hasAnswer = false
    this.cutShort = false
    const lists: StreetHit[][] = []
    for (const h of hypotheses) {
      const hits = this.unlessLate(() => this.searchOne(h, options))
      if (!hits) break
      lists.push(hits)
    }
    if (!this.cutShort)
      return lists
    if (!lists.some(hits => hits.length))
      throw new IndexTimeoutError('The degraded prefix index ran out of time')
    options.onPartial?.()
    return hypotheses.map((_, i) => lists[i] ?? [])
  }

  private isLate(): boolean {
    const now = Date.now()
    if (now > this.deadline || (this.hasAnswer && now > this.shareEnds && this.othersWait()))
      this.cutShort = true
    return this.cutShort
  }

  private stopWhenLate(): void {
    if (this.isLate())
      throw new IndexTimeoutError('The degraded prefix index ran out of time')
  }

  /** What `read` gives, or nothing when the time is up before it has: what was found before it is still an answer. */
  private unlessLate<T>(read: () => T): T | undefined {
    try {
      return read()
    }
    catch (error) {
      if (error instanceof IndexTimeoutError) return undefined
      throw error
    }
  }

  private searchOne(h: StreetHypothesis, options: SearchOptions): StreetHit[] {
    this.stopWhenLate()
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

    const attempt = (words: readonly string[], prefix: boolean, dropped: number): StreetHit[] => {
      const exact = this.runFtsAttempt(words.map(word => [word]), fields, prefix, h, limit, options, dropped, 0)
      return exact.length || h.typos === false ? exact : this.runCorrected(words, fields, prefix, h, limit, options, dropped, h.shortTypos ? MIN_SHORT_TYPO_LETTERS : MIN_TYPO_LETTERS)
    }
    let hits = attempt(tokens, allowPrefix, 0)
    // A letter too many is no mistake in a word still being typed. Alone and typed to its end, as `balzakn` for Balzan, it is one.
    if (!hits.length && allowPrefix && tokens.length === 1 && h.typos !== false)
      hits = this.runCorrected(tokens, fields, false, h, limit, options, 0, MIN_TYPO_LETTERS)
    if (hits.length === 0 && h.dropTokens && tokens.length > 1) {
      // Before a word is given up a short one is corrected too: the other words must match beside it.
      if (h.typos !== false)
        hits = this.runCorrected(tokens, fields, false, h, limit, options, 0, MIN_SHORT_TYPO_LETTERS)
      if (hits.length)
        return hits
      const maxDrop = Math.min(2, tokens.length - leastKept(tokens))
      for (let drop = 1; drop <= maxDrop; drop++) {
        hits = attempt(tokens.slice(0, tokens.length - drop), false, drop)
        if (hits.length > 0)
          break
      }
    }
    return hits
  }

  private browseFiltered(h: StreetHypothesis, limit: number): StreetHit[] {
    return this.finalizeHits(this.candidates([], [], false, h, Math.max(limit * 4, MIN_CANDIDATES)), [], [], false, h, limit, false, 0, 0)
  }

  /** The documents a word is in, at most; for several terms, those of all of them. */
  private documentsWith(word: Word): number {
    const count = this.db.query<{ docs: number }, [string]>('SELECT docs FROM words WHERE word = ?')
    return word.reduce((sum, term) => sum + (count.get(term)?.docs ?? 0), 0)
  }

  /** Whether the file holds a word, or one starting with it, and the ones it holds that are one mistake away; the commonest first. */
  private correctionsOf(word: string, prefix: boolean, minLetters: number): { known: boolean, words: string[] } {
    const corrected = word.length >= minLetters
    const key = `${word}${prefix ? '*' : ''}${corrected ? '' : '='}`
    let found = this.corrections.get(key)
    if (!found) {
      this.stopWhenLate()
      const after = `${word}\u{10FFFF}`
      const known = prefix
        ? this.db.query('SELECT 1 FROM words WHERE word >= ? AND word < ? LIMIT 1').get(word, after) !== null
        : this.db.query('SELECT 1 FROM words WHERE word = ?').get(word) !== null
      const near = corrected ? JSON.stringify(oneMistakeAway(word, prefix)) : null
      const rows = near === null
        ? []
        : this.db.query(prefix
          ? `SELECT j.value AS word FROM json_each(?) j CROSS JOIN words w ON w.word >= j.value AND w.word < j.value || char(1114111) GROUP BY j.value ORDER BY sum(w.docs) DESC, j.value LIMIT ${MAX_CORRECTIONS}`
          : `SELECT w.word FROM json_each(?) j CROSS JOIN words w ON w.word = j.value ORDER BY w.docs DESC, w.word LIMIT ${MAX_CORRECTIONS}`).all(near) as Array<{ word: string }>
      found = { known, words: rows.map(row => row.word) }
      if (this.corrections.size >= REMEMBERED_WORDS)
        this.corrections.delete(this.corrections.keys().next().value!)
      this.corrections.set(key, found)
    }
    return found
  }

  /**
   * The search with its mistyped words corrected: every word the file does not
   * hold, and if they all exist, or that finds nothing either, one more, since a
   * mistake can make another word (`pari`, `mite`).
   */
  private runCorrected(tokens: readonly string[], fields: readonly StreetField[], prefixLast: boolean, h: StreetHypothesis, limit: number, options: SearchOptions, droppedTokens: number, minLetters: number): StreetHit[] {
    if (this.layout < 3)
      return []
    const read = tokens.map((token, i) => /\d/.test(token)
      ? { known: true, words: [] }
      : this.correctionsOf(token, prefixLast && i === tokens.length - 1, minLetters))
    if (read.some(word => !word.known && !word.words.length))
      return []
    const words = tokens.map((token, i): Word => read[i]!.known ? [token] : read[i]!.words)
    const wrong = read.filter(word => !word.known).length
    if (wrong) {
      const hits = this.runFtsAttempt(words, fields, prefixLast, h, limit, options, droppedTokens, wrong)
      if (hits.length)
        return hits
    }
    const hits = new Map<string, StreetHit>()
    read.forEach((word, i) => {
      if (!word.known || !word.words.length)
        return
      for (const hit of this.unlessLate(() => this.runFtsAttempt(words.with(i, word.words), fields, prefixLast, h, limit, options, droppedTokens, wrong + 1)) ?? [])
        hits.set(hit.document.id, hits.get(hit.document.id) ?? hit)
    })
    return [...hits.values()].sort((a, b) => compareHits(a, b)).slice(0, limit)
  }

  private runFtsAttempt(
    tokens: readonly Word[],
    fields: readonly StreetField[],
    prefixLast: boolean,
    h: StreetHypothesis,
    limit: number,
    options: SearchOptions,
    droppedTokens: number,
    typos: number,
  ): StreetHit[] {
    const letter = prefixLast && tokens.length > 1 && /^\p{L}$/u.test(tokens.at(-1)![0]!)
    if (letter) {
      // A lone last letter begins a word in most documents, and finding which
      // reads all of those: search the words before it, and look for the letter
      // in what they find. The first matches decide when there are too many.
      const found = this.candidates(tokens.slice(0, -1), fields, false, h, LETTER_CANDIDATES)
        .filter(row => hasLetterWord(JSON.parse(row.doc_json) as StreetDocument, tokens, fields))
      return this.finalizeHits(found, tokens, fields, prefixLast, h, limit, Boolean(options.explain), droppedTokens, typos)
    }
    const wanted = Math.max(limit * 5, MIN_CANDIDATES)
    const rows = new Map(this.candidates(tokens, fields, prefixLast, h, wanted).map(row => [row.r, row]))
    this.hasAnswer ||= rows.size > 0
    if (rows.size >= wanted) {
      // More matches than are ranked: make sure of the ones named so, which a
      // town's more important streets would crowd out, and of the near ones.
      const add = (more: Candidate[]): void => more.forEach(row => rows.set(row.r, row))
      const named = fields.filter(f => f === 'name' || f === 'name_alt')
      if (named.length && named.length < fields.length)
        add(this.unlessLate(() => this.candidates(tokens, named, prefixLast, h, wanted)) ?? [])
      const near = h.proximity && !h.bbox && h.radiusMeters === undefined && boxAround(h.proximity, NEAR_METERS)
      if (near && this.layout >= 2)
        add(this.unlessLate(() => this.candidates(tokens, fields, prefixLast, { ...h, bbox: near }, wanted)) ?? [])
    }
    return this.finalizeHits([...rows.values()], tokens, fields, prefixLast, h, limit, Boolean(options.explain), droppedTokens, typos)
  }

  /** The first `wanted` documents matching the words and filters: the most important ones, in a layout 2 file. */
  private candidates(tokens: readonly Word[], fields: readonly StreetField[], prefixLast: boolean, h: StreetHypothesis, wanted: number): Candidate[] {
    const whole = prefixLast ? tokens.slice(0, -1) : tokens
    let rare: { word: Word, docs: number } | null = null
    if (this.layout >= 3) {
      for (const word of whole) {
        const docs = this.documentsWith(word)
        if (docs === 0)
          return []
        if (docs <= RARE_WORD && (!rare || docs < rare.docs))
          rare = { word, docs }
      }
    }
    if (rare) {
      const rows = this.matching([wordsQuery([rare.word], fields, false)], h, rare.docs, false)
      return rows.filter(row => hasWords(JSON.parse(row.doc_json) as StreetDocument, tokens, fields, prefixLast)).slice(0, wanted)
    }
    return this.matching(tokens.length ? [wordsQuery(tokens, fields, prefixLast)] : [], h, wanted, this.layout >= 2)
  }

  /** The first `wanted` documents matching the FTS5 terms and the filters, which are terms as well when `tagged`. */
  private matching(match: string[], h: StreetHypothesis, wanted: number, tagged: boolean): Candidate[] {
    this.stopWhenLate()
    const clauses: string[] = []
    const binds: (string | number)[] = []
    const among = (column: string, values: readonly string[]): void => {
      clauses.push(`${column} IN (${values.map(() => '?').join(', ')})`)
      binds.push(...values)
    }

    if (h.countries?.length) {
      if (tagged) match.push(anyOf(h.countries.map(countryTag)))
      else among('d.country', h.countries.map(c => c.toUpperCase()))
    }
    if (h.kinds?.length) {
      if (tagged) match.push(anyOf(h.kinds.map(kindTag)))
      else among('d.kind', h.kinds)
    }
    // `finalizeHits` checks categories and the radius on the document, in either layout.
    let checked = h.radiusMeters !== undefined || (!tagged && Boolean(h.categories?.length))
    if (tagged && h.categories?.length)
      match.push(anyOf(h.categories.map(categoryTag)))
    if (h.town !== undefined) {
      const town = ftsTokens(h.town)
      if (town.length)
        match.push(wordsQuery(town.map(word => [word]), ['locality'], false))
      if (tagged)
        match.push(anyOf([kindTag('street')]))
      // The towns a street is in itself (`ownTowns`).
      const first = firstForms(h.town)
      clauses.push(`d.kind = 'street' AND (json_extract(d.doc_json, '$.locality[0]') IN (${first.map(() => '?').join(', ')}) OR (json_extract(d.doc_json, '$.country') IN (${listedIsIn(h.town)})
        AND EXISTS (SELECT 1 FROM json_each(d.doc_json, '$.locality') WHERE value = ?)))`)
      binds.push(...first, h.town)
    }
    const box = h.bbox ?? (h.proximity && h.radiusMeters !== undefined ? boxAround(h.proximity, h.radiusMeters) : null)
    const cells = tagged && box ? cellsOf(box) : null
    if (cells?.length)
      match.push(anyOf(cells))
    if (h.bbox) {
      const [west, south, east, north] = h.bbox
      clauses.push(`d.lat >= ? AND d.lat <= ? AND (d.lng >= ? ${west <= east ? 'AND' : 'OR'} d.lng <= ?)`)
      binds.push(south, north, west, east)
    }
    checked ||= clauses.length > 0

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const scanned = checked ? Math.max(wanted, MAX_SCANNED) : wanted
    // Without words, a layout 1 file has no terms to filter by: its first rows are looked at.
    const from = match.length
      ? 'SELECT rowid AS r FROM docs_fts WHERE docs_fts MATCH ? ORDER BY rowid LIMIT ?'
      : 'SELECT rowid AS r FROM docs ORDER BY rowid LIMIT ?'
    try {
      const rows = this.db
        .query(`SELECT m.r, d.doc_json FROM (${from}) m CROSS JOIN docs d ON d.rowid = m.r ${where} LIMIT ?`)
        .iterate(...(match.length ? [match.join(' AND ')] : []), scanned, ...binds, h.radiusMeters !== undefined || h.categories?.length ? scanned : wanted) as IterableIterator<Candidate>
      // Each row is a read of its own, and they come most important first: on a busy disk the ones read in time are kept (#41).
      const read: Candidate[] = []
      for (const row of rows) {
        read.push(row)
        if (this.isLate()) break
      }
      return read
    }
    catch (error) {
      // A letter newer than SQLite's Unicode tables splits a word into a phrase, which this index does not keep.
      if (/^fts5: /.test((error as Error).message))
        return []
      throw error
    }
  }

  private finalizeHits(
    rows: Array<{ doc_json: string }>,
    tokens: readonly Word[],
    fields: readonly StreetField[],
    prefixLast: boolean,
    h: StreetHypothesis,
    limit: number,
    explain: boolean,
    droppedTokens: number,
    typos: number,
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
        ? scoreDocument(doc, wordsIn(doc, tokens, fields, prefixLast), fields, prefixLast, droppedTokens === 0)
        : { textScore: 1, matchedFields: [] as StreetField[] }
      const penalty = Math.max(0.2, 1 - droppedTokens * GIVEN_UP) * TYPO_SCORE ** typos
      const hit: StreetHit = {
        document: doc,
        textScore: Math.round(scored.textScore * penalty * 1000) / 1000,
        typos,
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
