/**
 * Makes `database/data/portuguese-names.json` (#413): the names of Portugal's
 * streets that most businesses write with small words the register leaves out.
 *
 *   bun scripts/portuguese-names.ts [overture release]
 *
 * Read are the street lines of Portuguese business addresses in Overture's
 * places, up to the first digit: no names of businesses, none of Foursquare's
 * records (Apache-2.0) and none of the accuracy run's. Raise
 * CLUSTERING_VERSION with a new list.
 *
 * It ends with how well the list does on postcode areas it was not made from.
 */
import type { PortugueseNamesFile } from '../app/Data/PortugueseNames'
import { config } from '@stacksjs/config'
import { duckdbRows } from '../app/Data/duckdb'
import { agreedWords, nameParts, portugueseNames, portugueseNamesFile, portugueseStreet } from '../app/Data/PortugueseNames'

const release = process.argv[2] ?? config.mapshq.build.overtureRelease
const theme = `s3://overturemaps-us-west-2/release/${release}`
const s3 = { s3: true }

type Written = Map<string, Map<string, number>>
const count = (into: Written, key: string, form: string, n: number): void => {
  const forms = into.get(key) ?? new Map<string, number>()
  into.set(key, forms.set(form, (forms.get(form) ?? 0) + n))
}
const formOf = (street: string): [key: string, form: string] | undefined => {
  const parsed = nameParts(street)
  return parsed && [parsed.key, parsed.parts.map(part => part.small).join('|')]
}

const streets: Array<{ street: string, areas: string[], n: number }> = []
for await (const row of duckdbRows<{ street: string, areas: string[], n: number }>(`SELECT street, list(DISTINCT left(postcode, 4)) AS areas, count(*)::INTEGER AS n FROM read_parquet('${theme}/theme=addresses/type=address/*') WHERE country = 'PT' AND street IS NOT NULL GROUP BY street`, s3))
  streets.push(row)
const wanted = new Set(streets.flatMap(({ street }) => nameParts(street)?.key ?? []))

const everywhere: Written = new Map()
/** The even half of the postcode areas makes the trial list, the odd half judges it. */
const half: Written = new Map()
const judges: Written = new Map()
for await (const { line, area, n } of duckdbRows<{ line: string, area: string, n: number }>(`SELECT line, area, least(count(*), 5)::INTEGER AS n FROM (
    SELECT trim(regexp_replace(regexp_replace(a.freeform, '[ ,]+(n\\.?[ºo°]? ?)?\\d.*$', '', 'i'), '\\s+', ' ', 'g')) AS line, regexp_extract(a.postcode, '^\\d{4}') AS area
    FROM (SELECT addresses[1] AS a FROM read_parquet('${theme}/theme=places/type=place/*') WHERE addresses[1].country = 'PT' AND NOT md5(id) < '08' AND NOT list_contains(list_transform(sources, lambda s: lower(s.dataset)), 'foursquare'))
  ) WHERE line LIKE '% %' GROUP BY line, area`, s3)) {
  const [key, form] = formOf(line) ?? []
  if (!key || form === undefined || !wanted.has(key))
    continue
  count(everywhere, key, form, n)
  if (Number(area) % 2 === 0)
    count(half, key, form, n)
  else if (area)
    count(judges, `${area} ${key}`, form, n)
}

const namesOf = (written: Written): string[] => [...written].flatMap(([key, forms]) => {
  const small = agreedWords(forms)
  return small?.some(Boolean) ? key.split(' ').map((word, i) => small[i] ? `${small[i]} ${word}` : word).join(' ') : []
}).sort()

const names = namesOf(everywhere)
const about: Omit<PortugueseNamesFile, 'names'> = { source: `https://overturemaps.org places ${release}, street lines of Portuguese addresses, one name each`, licence: 'CDLA-Permissive-2.0', release }
await Bun.write(portugueseNamesFile(), `${JSON.stringify(about).slice(0, -1)},"names":[\n${names.map(name => JSON.stringify(name)).join(',\n')}\n]}\n`)

const list = portugueseNames(names)
const trial = portugueseNames(namesOf(half))
const changed = { streets: 0, addresses: 0 }
const right = { asked: 0, before: 0, after: 0 }
for (const { street, areas, n } of streets) {
  if (portugueseStreet(street, list) !== street) {
    changed.streets++
    changed.addresses += n
  }
  const [key, before] = formOf(street) ?? []
  const after = formOf(portugueseStreet(street, trial))?.[1]
  for (const area of key ? areas : []) {
    const judged = agreedWords(judges.get(`${area} ${key}`) ?? new Map())?.join('|')
    if (judged === undefined)
      continue
    right.asked++
    right.before += Number(judged === before)
    right.after += Number(judged === after)
  }
}
console.log(`${names.length} names; ${changed.streets} street names and ${changed.addresses} addresses change`)
console.log(`Written as the businesses of areas the trial list has not seen: ${(100 * right.before / right.asked).toFixed(1)}% before, ${(100 * right.after / right.asked).toFixed(1)}% after, of ${right.asked}`)
