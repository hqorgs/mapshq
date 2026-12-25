/**
 * Two engines as one (#224): the index on disk answers, and the main engine is
 * asked only for the readings in which it found nothing.
 *
 * The index on disk (ADR 0002) reads a bounded number of rows, so it meets the
 * typing budget where Typesense does not. It is asked for exact matches only,
 * and a mistake is what leaves it empty-handed, so only those readings pay for
 * the main engine. That is still too many: this met the budget in none of 16
 * cells (docs/benchmarks/b2.md), which is why the index on disk now corrects
 * mistakes itself.
 *
 * For measuring: `buddy bench:latency --engine disk-first` for the time and
 * `scripts/bench-street-engines.ts --engine disk-first` for the answers.
 * Production does not use it, and doing so is a decision for a new ADR (#3).
 */

import type { ImportResult, IndexHealth, IndexStats, NearestQuery, SearchOptions, StreetDocument, StreetHit, StreetHypothesis, StreetIndex } from './StreetIndex'
import { IndexTimeoutError, IndexUnavailableError } from './StreetIndex'

export class DiskFirstStreetIndex implements StreetIndex {
  readonly engine = 'disk-first'

  /** Readings searched, and how many of them went on to the main engine. */
  readonly asked = { readings: 0, main: 0 }

  constructor(private readonly disk: StreetIndex, private readonly main: StreetIndex) {}

  get streetsByDistance(): boolean {
    return this.main.streetsByDistance
  }

  get largestTowns(): StreetIndex['largestTowns'] {
    return this.main.largestTowns?.bind(this.main)
  }

  async search(hypotheses: StreetHypothesis[], options: SearchOptions = {}): Promise<StreetHit[][]> {
    this.asked.readings += hypotheses.length
    let found: StreetHit[][]
    try {
      // Every word has to match as typed: leaving one out would answer a mistyped word with whatever the others find.
      found = await this.disk.search(hypotheses.map(h => ({ ...h, dropTokens: false, typos: false })), options)
    }
    catch (error) {
      if (!(error instanceof IndexUnavailableError || error instanceof IndexTimeoutError))
        throw error
      this.asked.main += hypotheses.length
      return this.main.search(hypotheses, options)
    }

    // A reading that allows no mistake and may leave out no word has its answer: nothing.
    const missing = hypotheses.flatMap((h, i) => found[i]!.length === 0 && (h.typos !== false || h.dropTokens) ? [i] : [])
    if (!missing.length)
      return found
    this.asked.main += missing.length
    try {
      const corrected = await this.main.search(missing.map(i => hypotheses[i]!), options)
      missing.forEach((i, at) => { found[i] = corrected[at] ?? [] })
      return found
    }
    catch (error) {
      // The main engine is busy or gone: what the disk found still stands, but it is not the whole answer.
      if (!(error instanceof IndexUnavailableError || error instanceof IndexTimeoutError) || found.every(hits => !hits.length))
        throw error
      options.onPartial?.()
      return found
    }
  }

  get(ids: readonly string[], options?: SearchOptions): Promise<StreetDocument[]> {
    return this.main.get(ids, options)
  }

  nearest(query: NearestQuery, options?: SearchOptions): Promise<StreetHit[]> {
    return this.main.nearest(query, options)
  }

  health(): Promise<IndexHealth> {
    return this.main.health()
  }

  stats(): Promise<IndexStats> {
    return this.main.stats()
  }

  createRelease(release: string): Promise<void> {
    return this.main.createRelease(release)
  }

  import(release: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>): Promise<ImportResult> {
    return this.main.import(release, documents)
  }

  activate(release: string): Promise<void> {
    return this.main.activate(release)
  }

  drop(release: string): Promise<void> {
    return this.main.drop(release)
  }

  /** The disk's file is one release's already; only the main engine has several. */
  pin(release: string): StreetIndex {
    return new DiskFirstStreetIndex(this.disk, this.main.pin(release))
  }
}
