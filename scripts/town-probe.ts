// Times the search for a street in a typed town by itself, on an engine that has just loaded the release (#273).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { BENCH_API_KEY, BENCH_PORT } from '../app/Data/bench/localTypesense'
import { benchKey } from '../app/Data/bench/benchKey'
import { LocalSwapStage } from '../app/Data/bench/swapStage'
import { canonicalStreet } from '../app/Search/CountryProfile'
import { foldText } from '../app/Search/normalize'
import { profileFor } from '../app/Search/profiles'
import { collectionName, proximityCells } from '../app/Search/TypesenseStreetIndex'

const release = process.argv[2]!
// street, town, country, a point in the town
const ASKED: Array<[string, string, string, number, number]> = [
  ['Kong Rings gate', 'Hønefoss', 'NO', 60.168, 10.258], ['Karl Johans gate', 'Oslo', 'NO', 59.913, 10.739], ['Klek', 'Trbovlje', 'SI', 46.155, 15.053], ['Dolenjska cesta', 'Ljubljana', 'SI', 46.03, 14.53],
  ['Rathausstraße', 'Neckarsulm', 'DE', 49.191, 9.224], ['Hauptstraße', 'Berlin', 'DE', 52.485, 13.35], ['Gartenstraße', 'Tübingen', 'DE', 48.52, 9.06], ['Calle Mayor', 'Corella', 'ES', 42.114, -1.786],
  ['Via Verdi', 'Milano', 'IT', 45.467, 9.189], ['Pramonės g.', 'Šiauliai', 'LT', 55.93, 23.31], ['Rue de Rivoli', 'Paris', 'FR', 48.86, 2.34], ['E Jefferson Ave', 'Detroit', 'US', 42.33, -83.03],
  ['Main St', 'Springfield', 'US', 39.8, -89.64], ['Goodyear Ave', 'Cartersville', 'US', 34.165, -84.8], ['5th Ave', 'New York', 'US', 40.76, -73.97],
]
const TOWNS: Array<[string, string]> = [['Hønefoss', 'NO'], ['Kempten', 'DE'], ['Springfield', 'US'], ['Paris', 'FR'], ['Trbovlje', 'SI'], ['Milano', 'IT'], ['Detroit', 'US'], ['Corella', 'ES']]
const stage = new LocalSwapStage({ dir: mkdtempSync(join(tmpdir(), 'town-')), releases: resolve(process.env.MAPS_ARTIFACTS_PATH!), port: BENCH_PORT + 20, key: await benchKey('town-probe') })
const t0 = performance.now()
await stage.open(release, 'load')
console.log(`loaded in ${Math.round((performance.now() - t0) / 1000)} s`)
const base = `http://127.0.0.1:${BENCH_PORT + 21}`
const headers = { 'X-TYPESENSE-API-KEY': BENCH_API_KEY, 'Content-Type': 'application/json' }
const collection = collectionName(release)
const info = await (await fetch(`${base}/collections/${collection}`, { headers })).json() as any
console.log(info.num_documents, 'documents; town field:', JSON.stringify(info.fields.find((f: any) => f.name === 'town')))

type Variant = (country: string, cells: number[]) => string | undefined
const VARIANTS: Record<string, Variant> = {
  'no filter': () => undefined,
  'country': c => `country:=[\`${c}\`]`,
  'cells': (_, cells) => `cell:=[${cells.join(',')}]`,
  'country and cells': (c, cells) => `country:=[\`${c}\`] && cell:=[${cells.join(',')}]`,
  'cells and country': (c, cells) => `cell:=[${cells.join(',')}] && country:=[\`${c}\`]`,
  'country, cells and kind': (c, cells) => `country:=[\`${c}\`] && cell:=[${cells.join(',')}] && kind:=[\`street\`]`,
  'cells and kind': (_, cells) => `cell:=[${cells.join(',')}] && kind:=[\`street\`]`,
}
const quantile = (v: number[], q: number): number => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(q * v.length))]!
const base1 = {
  collection, min_len_1typo: 5, min_len_2typo: 100, typo_tokens_threshold: 1, max_candidates: 8, prioritize_token_position: true, text_match_type: 'max_weight', per_page: 20,
  drop_tokens_threshold: 0, enable_typos_for_numerical_tokens: false, highlight_fields: 'none', exclude_fields: 'cell,town', use_cache: false, sort_by: '_text_match(buckets: 6):desc,importance:desc',
}
const FIELDS = { query_by: 'name,name_alt,locality,postcodes,region', query_by_weights: '8,6,4,4,2' }
async function time(label: string, rows: Array<{ name: string, search: Record<string, unknown> }>): Promise<void> {
  const times: number[] = []
  const detail: string[] = []
  for (const { name, search } of rows) {
    const own: number[] = []
    let found: unknown
    for (let i = 0; i < 3; i++) {
      const at = performance.now()
      const answer = await (await fetch(`${base}/multi_search`, { method: 'POST', headers, body: JSON.stringify({ searches: [{ ...base1, ...search }] }) })).json() as any
      own.push(performance.now() - at)
      found = answer.results?.[0]?.found ?? JSON.stringify(answer).slice(0, 200)
    }
    times.push(...own)
    detail.push(`${name}: ${quantile(own, 0.5).toFixed(0)} ms, ${found}`)
  }
  console.log(`\n## ${label}: median ${quantile(times, 0.5).toFixed(1)}, p95 ${quantile(times, 0.95).toFixed(1)}, most ${Math.max(...times).toFixed(1)} ms`)
  console.log(detail.map(d => `   ${d}`).join('\n'))
}
// A whole street and town; a street being typed; and the same with a letter wrong.
const FORMS: Record<string, (street: string, town: string) => { q: string, prefix: string, num_typos: number }> = {
  'street and town': (street, town) => ({ q: `${street} ${town}`, prefix: 'true,true,true,true,false', num_typos: 1 }),
  'being typed': street => ({ q: street.slice(0, Math.max(4, Math.ceil(street.length * 0.6))).trim(), prefix: 'true,true,true,true,false', num_typos: 1 }),
  'typed wrong': (street, town) => ({ q: `${street} ${town.slice(0, -2)}${town.at(-1)}${town.at(-2)}`, prefix: 'true,true,true,true,false', num_typos: 1 }),
}
for (const [form, make] of Object.entries(FORMS)) {
  for (const [variant, filter] of Object.entries(VARIANTS)) {
    await time(`${form} | ${variant}`, ASKED.map(([street, town, country, lat, lng]) => {
      const by = filter(country, proximityCells(lat, lng))
      return { name: `${street}, ${town}`, search: { ...FIELDS, ...make(canonicalStreet(street, profileFor(country)!).name, foldText(town)), ...(by ? { filter_by: by } : {}) } }
    }))
  }
}
const kinds: Record<string, (country: string) => string | undefined> = {
  'no filter': () => undefined, 'place': () => 'kind:=[`place`]', 'country and place': c => `country:=[\`${c}\`] && kind:=[\`place\`]`, 'country': c => `country:=[\`${c}\`]`,
}
for (const [variant, filter] of Object.entries(kinds))
  await time(`town | ${variant}`, TOWNS.map(([town, country]) => ({ name: town, search: { q: foldText(town), query_by: 'name,name_alt', query_by_weights: '8,6', prefix: 'false', num_typos: 0, ...(filter(country) ? { filter_by: filter(country) } : {}) } })))
await stage.close()
process.exit(0)
