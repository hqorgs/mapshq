/**
 * The answers that took the engine long, on disk beside the release they are
 * about (#393). A process collects them for a quarter of an hour (`warm.ts`),
 * and a deploy threw them away: the searches of the first minute then all went
 * to the engine at once, and some ran out of time.
 *
 * What the engine answers depends on the release and on what it is asked, and
 * both are in the key, so a new version may use what the last one was told.
 * Two versions share the file while one takes over from the other.
 *
 * It is a cache: nothing is waited for on disk (`synchronous = OFF`), a file
 * that cannot be read is begun again, and one that cannot be written costs
 * the next version its start and this one nothing.
 */

import { rmSync } from 'node:fs'
import { Database } from 'bun:sqlite'

export interface KeptAnswersOptions {
  /** Answers kept, at most: those used last. */
  maxEntries: number
  /** Bytes read back, at most. */
  maxBytes: number
  /** How long an answer is of use, in case the engine itself changes. */
  maxAgeMs: number
  now?: () => number
}

/** Rows read back before others get their turn. */
const ROWS_AT_ONCE = 200

/** Answers that wait to be written, at most: a disk that takes none must not fill the memory instead. */
const MAX_WAITING = 1_000

export class KeptAnswers {
  private db: Database
  private readonly now: () => number
  private readonly added = new Map<string, Uint8Array>()
  private readonly used = new Set<string>()

  /** Throws when the file cannot be opened, not even a new one. */
  constructor(private readonly file: string, private readonly options: KeptAnswersOptions) {
    this.now = options.now ?? Date.now
    try {
      this.db = open(file)
    }
    catch (error) {
      if (!isDamaged(error)) throw error
      this.db = this.beginAgain()
    }
  }

  private beginAgain(): Database {
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${this.file}${suffix}`, { force: true })
    return open(this.file)
  }

  /** Runs `work`; a damaged file is begun again, so that it does not fail each start from now on. */
  private guarded<T>(work: () => T, otherwise: T): T {
    try {
      return work()
    }
    catch (error) {
      if (!isDamaged(error)) throw error
      this.db.close()
      this.db = this.beginAgain()
      return otherwise
    }
  }

  /** Hands over what is kept, the answer used last at the end, as a least-recently-used cache wants them. */
  async recall(each: (key: string, answer: Uint8Array) => unknown): Promise<number> {
    const since = this.now() - this.options.maxAgeMs
    // Which of them first: a row is some 3 KB, and only those that fit are read.
    const rows = this.guarded(() => this.db.query('SELECT rowid AS id, length(answer) AS size FROM answers WHERE made >= ? ORDER BY used DESC, rowid DESC LIMIT ?').all(since, this.options.maxEntries) as Array<{ id: number, size: number }>, [])
    let bytes = 0
    const end = rows.findIndex(({ size }) => (bytes += size) > this.options.maxBytes)
    const wanted = (end < 0 ? rows : rows.slice(0, end)).reverse()
    let count = 0
    for (const [i, { id }] of wanted.entries()) {
      if (i && i % ROWS_AT_ONCE === 0) await Bun.sleep(0)
      const kept = this.guarded(() => this.db.query('SELECT key, answer FROM answers WHERE rowid = ?').get(id) as { key: string, answer: Uint8Array } | null, null)
      if (!kept) continue
      await each(kept.key, kept.answer)
      count++
    }
    return count
  }

  /** Notes an answer for the next `flush`. */
  add(key: string, answer: Uint8Array): void {
    if (this.added.size < MAX_WAITING) this.added.set(key, answer)
  }

  /** Notes that an answer was of use. */
  touch(key: string): void {
    if (this.used.size < MAX_WAITING && !this.added.has(key)) this.used.add(key)
  }

  /** Writes what was noted since the last time. When another process holds the file, it is tried again next time. */
  flush(): void {
    if (!this.added.size && !this.used.size) return
    this.guarded(() => this.write(this.now()), undefined)
    this.added.clear()
    this.used.clear()
  }

  private write(now: number): void {
    const add = this.db.query('INSERT INTO answers (key, answer, made, used) VALUES (?1, ?2, ?3, ?3) ON CONFLICT (key) DO UPDATE SET answer = ?2, made = ?3, used = ?3')
    const use = this.db.query('UPDATE answers SET used = ? WHERE key = ?')
    this.db.transaction(() => {
      for (const [key, answer] of this.added) add.run(key, answer, now)
      for (const key of this.used) use.run(now, key)
      if (this.added.size)
        this.db.query('DELETE FROM answers WHERE made < ? OR rowid IN (SELECT rowid FROM answers ORDER BY used DESC, rowid DESC LIMIT -1 OFFSET ?)').run(now - this.options.maxAgeMs, this.options.maxEntries)
    }).immediate()
  }

  close(): void {
    this.db.close()
  }
}

/** The file is no database, or a broken one. One that is locked, or on a full disk, is left alone. */
function isDamaged(error: unknown): boolean {
  return /^SQLITE_(?:CORRUPT|NOTADB)/.test(String((error as { code?: unknown } | null)?.code ?? ''))
}

function open(file: string): Database {
  const db = new Database(file, { create: true })
  try {
    // The other version's turn takes a few milliseconds, and searches wait meanwhile.
    db.run('PRAGMA busy_timeout = 50')
    db.run('PRAGMA journal_mode = WAL')
    db.run('PRAGMA synchronous = OFF')
    db.run('CREATE TABLE IF NOT EXISTS answers (key TEXT PRIMARY KEY, answer BLOB NOT NULL, made INTEGER NOT NULL, used INTEGER NOT NULL)')
    db.run('CREATE INDEX IF NOT EXISTS answers_used ON answers (used)')
    return db
  }
  catch (error) {
    db.close()
    throw error
  }
}
