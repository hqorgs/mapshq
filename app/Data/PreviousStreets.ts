/**
 * The ids the previous release gave a country's streets (#263).
 *
 * Two streets of one name in one city share a street key, so the key alone
 * cannot say which of them an id means. Clustering asks here where the
 * previous release had an id, and gives each street the one it had.
 *
 * Kept as sorted columns, 24 bytes a street: the United States has millions,
 * and their clustering runs beside DuckDB on the build machine.
 */

import type { RedirectFile } from '../Search/redirects'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { openRedirects, REDIRECTS_FILE } from '../Search/redirects'
import { releaseDir } from '../Search/release'
import { fetchRelease } from './Artifacts'
import { duckdbRows } from './duckdb'
import { previousRelease } from './Publish'
import { assertCountry, quoteSql } from './Staging'

/** [minLng, minLat, maxLng, maxLat] */
export type Extent = readonly [number, number, number, number]

/** What clustering asks of the previous release. */
export interface PreviousStreetIds {
  readonly release: string
  /** Where the previous release had this id; undefined when it did not serve it. */
  extent: (id: bigint) => Extent | undefined
  /** Whether the id left the data in the previous release or before: it must not come back as another street. */
  retired: (id: bigint) => boolean
}

export class PreviousStreets implements PreviousStreetIds {
  private constructor(
    readonly release: string,
    private readonly ids: BigUint64Array,
    private readonly extents: Float32Array,
    private readonly redirects: RedirectFile | null,
  ) {}

  /** Read `country`'s streets from a release directory that holds its shard. */
  static async read(release: string, dir: string, shard: string, country: string): Promise<PreviousStreets> {
    const cc = assertCountry(country)
    const name = readdirSync(dir).find(f => f === `streets-${shard}.jsonl.zst` || f === `streets-${shard}.jsonl`)
    let ids = new BigUint64Array(1024)
    let extents = new Float32Array(4096)
    let count = 0
    // A shard the previous release did not have is a country it did not cover.
    if (name) {
      const columns = '{id: \'VARCHAR\', country: \'VARCHAR\', bbox: \'DOUBLE[]\'}'
      const sql = `SELECT id, bbox FROM read_json(${quoteSql(join(dir, name))}, format = 'newline_delimited', columns = ${columns}) WHERE country = ${quoteSql(cc)} ORDER BY CAST(id AS UBIGINT)`
      for await (const row of duckdbRows<{ id: string, bbox: [number, number, number, number] }>(sql)) {
        if (count === ids.length) {
          const moreIds = new BigUint64Array(count * 2)
          moreIds.set(ids)
          ids = moreIds
          const moreExtents = new Float32Array(count * 8)
          moreExtents.set(extents)
          extents = moreExtents
        }
        ids[count] = BigInt(row.id)
        extents.set(row.bbox, count * 4)
        count++
      }
    }
    const redirects = join(dir, REDIRECTS_FILE)
    return new PreviousStreets(release, ids.slice(0, count), extents.slice(0, count * 4), existsSync(redirects) ? openRedirects(redirects) : null)
  }

  get size(): number {
    return this.ids.length
  }

  extent(id: bigint): Extent | undefined {
    let lo = 0
    let hi = this.ids.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      const at = this.ids[mid]!
      if (at === id)
        return this.extents.subarray(mid * 4, mid * 4 + 4) as unknown as Extent
      if (at < id) lo = mid + 1
      else hi = mid - 1
    }
    return undefined
  }

  retired(id: bigint): boolean {
    return this.redirects?.get(id.toString()) !== undefined
  }

  close(): void {
    this.redirects?.close()
  }
}

/**
 * The previous release's street ids for one country of a build: read from the
 * local copy of that release when there is one, else from its shard in the
 * bucket, fetched into `work` and removed again. Countries are built side by
 * side, so each has a `work` directory of its own. Null for a first release.
 */
export async function previousStreets(build: Parameters<typeof previousRelease>[0], shard: string, country: string, work: string): Promise<PreviousStreets | null> {
  const previous = await previousRelease(build)
  if (!previous || previous.release === build.release)
    return null
  const local = releaseDir(previous.release)
  if (existsSync(join(local, 'manifest.json')) || existsSync(join(local, 'release.json')))
    return PreviousStreets.read(previous.release, local, shard, country)
  if (!previous.manifest)
    throw new Error(`the previous release ${previous.release} is neither on this machine (${local}) nor in the artifacts bucket, so its street ids cannot be kept (#263)`)
  try {
    await fetchRelease(previous.release, work, ['streets', 'redirects'], file => file.kind !== 'streets' || new RegExp(`^streets-${shard}\\.jsonl(\\.zst)?$`).test(file.path))
    return await PreviousStreets.read(previous.release, work, shard, country)
  }
  finally {
    // On Linux and macOS the open redirect table stays readable until it is closed.
    rmSync(work, { recursive: true, force: true })
  }
}
