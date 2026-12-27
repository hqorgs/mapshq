/**
 * Makes `database/data/greek-accents.json` (#386): the words of Greece's street
 * names with the accent most businesses write them with.
 *
 *   bun scripts/greek-accents.ts [overture release]
 *
 * Read are the street lines of Greek business addresses in Overture's places,
 * no names, and none of Foursquare's records (Apache-2.0); written are single words. Run it with a new OpenAddresses file, and
 * raise CLUSTERING_VERSION with a new list.
 */
import type { GreekAccentsFile } from '../app/Data/GreekNames'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { duckdbRows } from '../app/Data/duckdb'
import { agreedAccent, GREEK_WORD, greekAccents, greekAccentsFile, greekStreet, smallGreek, withoutAccents } from '../app/Data/GreekNames'
import { OPENADDRESSES_VERSION, prepareOpenAddresses } from '../app/Data/sources/openaddresses'
import { displayCase } from '../app/Search/displayCase'

const release = process.argv[2] ?? config.mapshq.build.overtureRelease
const dir = mkdtempSync(join(tmpdir(), 'greek-accents-'))
try {
  const register = await prepareOpenAddresses({ version: OPENADDRESSES_VERSION, dir })
  const streets: Array<{ street: string, n: number }> = []
  for await (const { street, n } of duckdbRows<{ street: string, n: number }>(`SELECT street, count(*)::INTEGER AS n FROM read_parquet('${register}') WHERE country = 'GR' AND street IS NOT NULL GROUP BY street`))
    streets.push({ street, n })
  const wanted = new Set(streets.flatMap(({ street }) => (street.match(GREEK_WORD) ?? []).map(word => withoutAccents(smallGreek(word)))))
  const written = new Map<string, Map<string, number>>()
  for await (const { line } of duckdbRows<{ line: string }>(`SELECT DISTINCT a.freeform AS line, a.locality FROM (SELECT unnest(addresses) AS a FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*', hive_partitioning = 0) WHERE bbox.xmin BETWEEN 19 AND 30 AND bbox.ymin BETWEEN 34 AND 42 AND len(list_filter(sources, lambda s: s.dataset ILIKE '%foursquare%')) = 0) WHERE a.country = 'GR' AND a.freeform IS NOT NULL`, { s3: true })) {
    for (const word of new Set((line.match(GREEK_WORD) ?? []).map(smallGreek))) {
      const plain = withoutAccents(word)
      if (wanted.has(plain)) {
        const forms = written.get(plain) ?? new Map<string, number>()
        written.set(plain, forms.set(word, (forms.get(word) ?? 0) + 1))
      }
    }
  }
  const words = [...written].flatMap(([word, forms]) => agreedAccent(word, forms) ?? []).sort()
  const about: Omit<GreekAccentsFile, 'words'> = { source: `https://overturemaps.org places ${release}, street lines of Greek addresses, one word each`, licence: 'CDLA-Permissive-2.0', release }
  await Bun.write(greekAccentsFile(), `${JSON.stringify(about).slice(0, -1)},"words":[\n${words.map(word => JSON.stringify(word)).join(',\n')}\n]}\n`)

  // How many streets and addresses are shown with every accent.
  const accents = greekAccents(words)
  const complete = [0, 0]
  const all = [0, 0]
  for (const { street, n } of streets) {
    const shown = greekStreet(displayCase(street, ['el']), accents)
    const bare = [...shown.matchAll(GREEK_WORD)].some(m => shown[m.index + m[0].length] !== '.' && m[0].length > 2 && smallGreek(m[0]) === withoutAccents(smallGreek(m[0])) && agreedAccent(smallGreek(m[0]), new Map([['x', 1e9]])))
    for (const [i, value] of [1, n].entries()) {
      all[i]! += value
      complete[i]! += bare ? 0 : value
    }
  }
  console.log(`${words.length} words; every accent on ${complete[0]} of ${all[0]} street names, ${complete[1]} of ${all[1]} addresses`)
}
finally {
  rmSync(dir, { recursive: true, force: true })
}
