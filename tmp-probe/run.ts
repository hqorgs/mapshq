import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { COUNTRY_BOUNDS } from '../app/Data/CountryBounds'
import { duckdbExec, duckdbRows } from '../app/Data/duckdb'
import { misplacedPoisSql, poiRowsSql } from '../app/Data/Pois'
import * as now from '../app/Data/sources/business-streets'
import * as before from '../app/Data/sources/business-streets-before'

const PLACES = 's3://overturemaps-us-west-2/release/2026-12-16.0/theme=places/type=place/*'
if (process.argv[2] === 'streets') {
  for (const country of ['CY', 'BG', 'MT', 'IE', 'RO', 'HU', 'SE']) {
    const files: string[] = []
    for (const [name, step] of [['before', before], ['now', now]] as const) {
      const dir = join('/tmp', name)
      mkdirSync(dir, { recursive: true })
      files.push(await step.prepareBusinessStreets({ version: '2026-12-16.0', dir, country }))
    }
    const [a, b] = files.map(f => `read_parquet('${f}')`)
    for await (const row of duckdbRows(`SELECT '${country}' AS cc, (SELECT count(*) FROM ${a}) AS before, (SELECT count(*) FROM ${b}) AS now, (SELECT count(DISTINCT (locality, street)) FROM ${a}) AS streets_before, (SELECT count(DISTINCT (locality, street)) FROM ${b}) AS streets_now`)) console.log(`| ${Object.values(row as object).join(' | ')} |`)
    for await (const row of duckdbRows(`SELECT '${country}' AS cc, street, number, locality, lat, lon FROM ${a} x WHERE NOT EXISTS (SELECT 1 FROM ${b} y WHERE y.source_id = x.source_id) ORDER BY hash(source_id) LIMIT 5`)) console.log(`| gone ${Object.values(row as object).join(' | ')} |`)
  }
}
else {
  const all = 'US CA MX GL GB IE FR DE IT ES PT NL BE LU AT CH LI DK NO SE FI IS PL CZ SK HU SI HR RS RO BG GR CY MT EE LV LT'.split(' ').filter(c => COUNTRY_BOUNDS[c])
  const rows = poiRowsSql(PLACES, all, 0.6)
  const slim = `SELECT id, addresses[1].freeform AS street_line, addresses[1].locality AS locality, addresses[1].postcode AS postcode, upper(addresses[1].country) AS country, bbox.ymin::DOUBLE AS lat, bbox.xmin::DOUBLE AS lng ${rows.slice(rows.indexOf('FROM read_parquet'))}`
  await duckdbExec(`SET memory_limit='10GB'; SET preserve_insertion_order=false; COPY (${misplacedPoisSql(slim)}) TO '/tmp/r.parquet'`, { s3: true })
  const show = async (sql: string): Promise<void> => { for await (const row of duckdbRows(sql)) console.log(`| ${Object.values(row as object).join(' | ')} |`) }
  await show(`SELECT 'ALL' AS k, count(*) AS n, count(*) FILTER (WHERE misplaced) AS misplaced, count(*) FILTER (WHERE misplaced AND postcode='64823') AS umstadt FROM '/tmp/r.parquet'`)
  await show(`SELECT country, count(*) FILTER (WHERE misplaced) AS misplaced FROM '/tmp/r.parquet' GROUP BY 1 HAVING count(*) FILTER (WHERE misplaced) >= 100 ORDER BY 2 DESC`)
  await show(`SELECT 'whole code' AS k, country, postcode, mode(locality) AS town, count(*) AS n, count(DISTINCT street_line) AS lines FROM '/tmp/r.parquet' WHERE postcode <> '' GROUP BY ALL HAVING bool_and(misplaced) AND count(*) >= 100 ORDER BY n DESC LIMIT 12`)
  await show(`SELECT 'point' AS k, country, mode(locality) AS town, count(*) AS n, count(DISTINCT postcode) AS codes, round(lat, 5) AS y, round(lng, 5) AS x, array_to_string((array_agg(street_line ORDER BY hash(id)) FILTER (WHERE street_line <> ''))[1:6], ' ~ ') AS lines FROM '/tmp/r.parquet' WHERE misplaced AND country IN ('US', 'GB', 'FR', 'IT', 'ES', 'CA', 'NL') GROUP BY country, y, x ORDER BY hash(y, x) LIMIT 45`)
}
