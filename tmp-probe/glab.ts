import { mkdirSync } from 'node:fs'
import { duckdbRows } from '../app/Data/duckdb'
import { withPostalFile } from '../app/Data/PostTowns'
const A = `read_parquet('s3://overturemaps-us-west-2/release/2026-12-16.0/theme=addresses/type=address/*')`
const show = async (title: string, sql: string, s3 = true) => { console.log(`| ## ${title} |`); for await (const r of duckdbRows(sql, { s3 })) console.log(`| ${Object.values(r as object).join(' | ')} |`) }
mkdirSync('/tmp/pc', { recursive: true })
await withPostalFile({ country: 'GL', cacheDir: '/tmp/pc' }, rows => show('GL codes', `SELECT column01, column02, column03, column05 FROM ${rows} ORDER BY 1`, false))
await withPostalFile({ country: 'CA', cacheDir: '/tmp/pc' }, rows => show('AB codes', `SELECT column01, column02 FROM ${rows} WHERE column04 = 'AB' AND (column01 LIKE 'T_[A-Z]' OR true) ORDER BY 1`, false))
await show('GL levels', `SELECT address_levels[1].value AS a, address_levels[2].value AS b, postcode, postal_city, count(*) AS n FROM ${A} WHERE country = 'GL' GROUP BY ALL ORDER BY n DESC LIMIT 60`)
await show('AB counties', `SELECT address_levels[len(address_levels)].value AS town, left(postcode, 3) AS fsa, count(*) AS n FROM ${A} WHERE country = 'CA' AND address_levels[1].value = 'AB' AND regexp_matches(address_levels[len(address_levels)].value, '(county|district|no\\. ?\\d|municipal|region)', 'i') GROUP BY ALL ORDER BY n DESC LIMIT 80`)
