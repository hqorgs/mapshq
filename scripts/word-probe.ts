// Times a search no record has every word of, its parts apart, on an engine that has just loaded the release (#262).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { BENCH_API_KEY, BENCH_PORT } from '../app/Data/bench/localTypesense'
import { benchKey } from '../app/Data/bench/benchKey'
import { LocalSwapStage } from '../app/Data/bench/swapStage'
import { canonicalStreet } from '../app/Search/CountryProfile'
import { profileFor } from '../app/Search/profiles'
import { collectionName } from '../app/Search/TypesenseStreetIndex'

const release = process.argv[2]!
const TEXTS = ['spring hill rd boise', 'long creek rd meridian', 'oak ridge dr meridian', 'vista south lyon', 'zebra creek rd meridian', 'main st wildwood', 'n 5th st boise', 'martin luther king blvd meridian']
const stage = new LocalSwapStage({ dir: mkdtempSync(join(tmpdir(), 'word-')), releases: resolve(process.env.MAPS_ARTIFACTS_PATH!), port: BENCH_PORT + 20, key: await benchKey('word-probe') })
const t0 = performance.now()
await stage.open(release, 'load')
console.log(`loaded in ${Math.round((performance.now() - t0) / 1000)} s`)
const base = `http://127.0.0.1:${BENCH_PORT + 21}`
const headers = { 'X-TYPESENSE-API-KEY': BENCH_API_KEY, 'Content-Type': 'application/json' }
const collection = collectionName(release)
const info = await (await fetch(`${base}/collections/${collection}`, { headers })).json() as any
console.log(info.num_documents, 'documents; town field:', JSON.stringify(info.fields.find((f: any) => f.name === 'town')))

const base1 = {
  collection, min_len_1typo: 5, min_len_2typo: 100, typo_tokens_threshold: 1, max_candidates: 8, prioritize_token_position: true, text_match_type: 'max_weight', limit: 20, drop_tokens_mode: 'right_to_left',
  enable_typos_for_numerical_tokens: false, highlight_fields: 'none', exclude_fields: 'cell,town', use_cache: false, sort_by: '_text_match(buckets: 6):desc,importance:desc', filter_by: 'country:=[`US`]',
  query_by: 'name,name_alt,locality,postcodes,region', query_by_weights: '8,6,4,4,2', prefix: 'true,true,true,true,false',
}
const NAMES = { query_by: 'name,name_alt,locality', query_by_weights: '8,6,4', prefix: 'true,true,true' }
const WHOLE = { prefix: 'false,false,false,false,false' }
const VARIANTS: Record<string, Record<string, unknown>> = {
  'A typos, words left out': { num_typos: 1, drop_tokens_threshold: 1 },
  'B neither': { num_typos: 0, drop_tokens_threshold: 0 },
  'C typos': { num_typos: 1, drop_tokens_threshold: 0 },
  'D words left out': { num_typos: 0, drop_tokens_threshold: 1 },
  'E typos, three fields': { num_typos: 1, drop_tokens_threshold: 0, ...NAMES },
  'F words left out, three fields': { num_typos: 0, drop_tokens_threshold: 1, ...NAMES },
  'G neither, whole words': { num_typos: 0, drop_tokens_threshold: 0, ...WHOLE },
  'H typos, whole words': { num_typos: 1, drop_tokens_threshold: 0, ...WHOLE },
  'I words left out, whole words': { num_typos: 0, drop_tokens_threshold: 1, ...WHOLE },
  'J typos, 4 candidates': { num_typos: 1, drop_tokens_threshold: 0, max_candidates: 4 },
  'K typos, 2 candidates': { num_typos: 1, drop_tokens_threshold: 0, max_candidates: 2 },
  'L typos, no filter': { num_typos: 1, drop_tokens_threshold: 0, filter_by: '' },
  'M words left out, no filter': { num_typos: 0, drop_tokens_threshold: 1, filter_by: '' },
}
for (const [label, settings] of Object.entries(VARIANTS)) {
  console.log(`\n## ${label}`)
  for (const text of TEXTS) {
    const q = canonicalStreet(text, profileFor('US')!).name
    const times: number[] = []
    let found: unknown
    for (let i = 0; i < 3; i++) {
      const at = performance.now()
      const answer = await (await fetch(`${base}/multi_search`, { method: 'POST', headers, body: JSON.stringify({ searches: [{ ...base1, ...settings, q }] }) })).json() as any
      times.push(performance.now() - at)
      const first = answer.results?.[0]
      found = first?.found === undefined ? JSON.stringify(answer).slice(0, 200) : `${first.found} found, first ${first.hits?.[0]?.document?.name ?? '-'}, ${first.hits?.[0]?.document?.d_locality ?? '-'}`
    }
    console.log(`   ${q}: ${times.map(t => t.toFixed(0)).join(' ')} ms; ${found}`)
  }
}
await stage.close()
process.exit(0)
