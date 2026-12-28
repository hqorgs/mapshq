/**
 * Makes `database/data/street-accents.json` (#414): the words of Spain's,
 * France's, Portugal's and Mexico's street names with the accents most
 * businesses write them with, a list for each language.
 *
 *   bun scripts/street-accents.ts [overture release]
 *
 * Read are the street lines of business addresses in Overture's places, up to
 * the house number: no names of businesses, none of Foursquare's records
 * (Apache-2.0) and none of the accuracy run's; written are single words. Raise
 * CLUSTERING_VERSION with a new list.
 *
 * It ends with how well the lists do on postcodes they were not made from.
 */
import type { StreetAccentsFile } from '../app/Data/StreetAccents'
import { config } from '@stacksjs/config'
import { duckdbRows } from '../app/Data/duckdb'
import { withoutAccents } from '../app/Data/GreekNames'
import { ACCENT_WORD, ACCENTED_COUNTRIES, accentedStreet, accentList, agreedAccents, streetAccents, streetAccentsFile } from '../app/Data/StreetAccents'
import { foldText } from '../app/Search/normalize'

const release = process.argv[2] ?? config.mapshq.build.overtureRelease
const theme = `s3://overturemaps-us-west-2/release/${release}`

type Written = Map<string, Map<string, number>>
const count = (into: Written, key: string, form: string, n: number): void => {
  const forms = into.get(key) ?? new Map<string, number>()
  into.set(key, forms.set(form, (forms.get(form) ?? 0) + n))
}
const wordsOf = (street: string): string[] => [...new Set(street.normalize('NFC').toLowerCase().match(ACCENT_WORD) ?? [])]
/** Types people shorten, so that a business and the register mean one street. */
const LONG: Record<string, string> = { 'c': 'calle', 'cl': 'calle', 'av': 'avenida', 'avda': 'avenida', 'pza': 'plaza', 'r': 'rua', 'av.': 'avenida', 'ave': 'avenue', 'bd': 'boulevard' }
const streetKey = (country: string, postcode: string, street: string): string => {
  const [type = '', ...rest] = foldText(street).split(' ')
  return `${country}|${postcode}|${[LONG[type] ?? type, ...rest].join(' ')}`
}
const odd = (postcode: string): boolean => Number(postcode.at(-1)) % 2 === 1

const words: Record<string, string[]> = {}
const report: string[] = []
for (const country of ACCENTED_COUNTRIES) {
  const digits = country === 'PT' ? 4 : 5
  const everywhere: Written = new Map()
  /** The even postcodes make the trial list, the odd ones judge it. */
  const half: Written = new Map()
  const judges: Written = new Map()
  for await (const { line, postcode, n } of duckdbRows<{ line: string, postcode: string, n: number }>(`SELECT line, postcode, least(count(*), 5)::INTEGER AS n FROM (
      SELECT trim(regexp_replace(regexp_replace(regexp_replace(a.freeform, '^\\d+ ?((bis|ter|quater|[a-z])\\b)?[ ,]*', '', 'i'), '[ ,]+(n\\.?[ºo°]? ?)?\\d.*$', '', 'i'), '\\s+', ' ', 'g')) AS line, coalesce(regexp_extract(a.postcode, '^\\d{${digits}}'), '') AS postcode
      FROM (SELECT addresses[1] AS a FROM read_parquet('${theme}/theme=places/type=place/*') WHERE addresses[1].country = '${country}' AND NOT md5(id) < '08' AND NOT list_contains(list_transform(sources, lambda s: lower(s.dataset)), 'foursquare'))
    ) WHERE line LIKE '% %' GROUP BY line, postcode`, { s3: true })) {
    const list = accentList(country, line, postcode)!
    for (const word of wordsOf(line)) {
      const plain = withoutAccents(word)
      count(everywhere, `${list}|${plain}`, word, n)
      if (postcode && odd(postcode))
        count(judges, `${streetKey(country, postcode, line)}|${plain}`, word, n)
      else
        count(half, `${list}|${plain}`, word, n)
    }
  }
  const agreed = (written: Written, wanted?: ReadonlySet<string>): Record<string, string[]> => {
    const lists: Record<string, string[]> = {}
    for (const [key, forms] of written) {
      const word = !wanted || wanted.has(key) ? agreedAccents(forms) : undefined
      if (word)
        (lists[key.split('|', 1)[0]!] ??= []).push(word)
    }
    return lists
  }

  const trial = streetAccents(agreed(half))
  const all = streetAccents(agreed(everywhere))
  const wanted = new Set<string>()
  const changed = { streets: 0, addresses: 0 }
  const right = { asked: 0, before: 0, after: 0, added: 0, addedRight: 0 }
  const wrong = new Map<string, number>()
  for await (const { street, postcode, n } of duckdbRows<{ street: string, postcode: string, n: number }>(`SELECT street, coalesce(regexp_extract(postcode, '^\\d{${digits}}'), '') AS postcode, count(*)::INTEGER AS n FROM read_parquet('${theme}/theme=addresses/type=address/*') WHERE country = '${country}' AND street IS NOT NULL GROUP BY 1, 2`, { s3: true })) {
    const list = accentList(country, street, postcode)!
    if (accentedStreet(street, country, postcode, all) !== street) {
      changed.streets++
      changed.addresses += n
      for (const word of wordsOf(street)) wanted.add(`${list}|${withoutAccents(word)}`)
    }
    if (!postcode || !odd(postcode))
      continue
    const before = new Set(wordsOf(street))
    for (const word of wordsOf(accentedStreet(street, country, postcode, trial))) {
      const plain = withoutAccents(word)
      const forms = judges.get(`${streetKey(country, postcode, street)}|${plain}`)
      const total = [...forms?.values() ?? []].reduce((sum, m) => sum + m, 0)
      const [judged, m] = [...forms ?? []].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
      if (total < 2 || m < 0.6 * total)
        continue
      const was = before.has(word) ? word : [...before].find(b => withoutAccents(b) === plain)
      right.asked++
      right.before += Number(judged === was)
      right.after += Number(judged === word)
      if (was !== word) {
        right.added++
        right.addedRight += Number(judged === word)
        if (judged !== word)
          wrong.set(`${list} ${was}>${word}`, (wrong.get(`${list} ${was}>${word}`) ?? 0) + 1)
      }
    }
  }
  for (const [list, accented] of Object.entries(agreed(everywhere, wanted))) words[list] = accented.sort()
  const share = (n: number, of: number): string => `${(100 * n / of).toFixed(1)}%`
  report.push(`${country}: ${changed.streets} streets by postcode and ${changed.addresses} addresses change. On odd postcodes, with a list of the even ones: ${share(right.before, right.asked)} of ${right.asked} words as businesses write them before, ${share(right.after, right.asked)} after; of ${right.added} words given an accent ${share(right.addedRight, right.added)} are so`)
  report.push(`  most often otherwise: ${[...wrong].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([word, n]) => `${word} ${n}`).join(', ')}`)
}

const about: Omit<StreetAccentsFile, 'words'> = { source: `https://overturemaps.org places ${release}, street lines of addresses, one word each`, licence: 'CDLA-Permissive-2.0', release }
const lists = Object.entries(words).sort(([a], [b]) => a < b ? -1 : 1).map(([list, accented]) => `${JSON.stringify(list)}:[\n${accented.map(word => JSON.stringify(word)).join(',\n')}\n]`)
await Bun.write(streetAccentsFile(), `${JSON.stringify(about).slice(0, -1)},"words":{\n${lists.join(',\n')}\n}}\n`)
console.log(Object.entries(words).map(([list, accented]) => `${list}: ${accented.length} words`).join(', '))
console.log(report.join('\n'))
