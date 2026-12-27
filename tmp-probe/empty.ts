import { mkdirSync } from 'node:fs'
import { duckdbRows } from '../app/Data/duckdb'
mkdirSync('/tmp/g', { recursive: true })
await Bun.write('/tmp/g/c.zip', await fetch('https://download.geonames.org/export/dump/cities15000.zip'))
Bun.spawnSync(['unzip', '-q', '-o', '/tmp/g/c.zip', '-d', '/tmp/g'])
const cities = (await Bun.file('/tmp/g/cities15000.txt').text()).split('\n').map(l => l.split('\t')).filter(c => ['US', 'PR'].includes(c[8]!) && Number(c[14]) >= 30_000)
const A = `read_parquet('s3://overturemaps-us-west-2/release/2026-12-16.0/theme=addresses/type=address/*')`
const out: string[] = []
for await (const r of duckdbRows<{ city: number, n: number }>(`WITH cells AS (SELECT CAST(floor(bbox.ymin * 200) AS INTEGER) AS y, CAST(floor(bbox.xmin * 200) AS INTEGER) AS x, count(*) AS n FROM ${A} WHERE country IN ('US', 'PR') AND number IS NOT NULL GROUP BY ALL),
 cities(city, lat, lon) AS (VALUES ${cities.map((c, i) => `(${i}, ${c[4]}, ${c[5]})`).join(', ')})
 SELECT city, CAST(coalesce(sum(n), 0) AS BIGINT) AS n FROM cities LEFT JOIN cells ON y BETWEEN floor((lat - 0.025) * 200) AND floor((lat + 0.025) * 200) AND x BETWEEN floor((lon - 0.035) * 200) AND floor((lon + 0.035) * 200) GROUP BY city HAVING coalesce(sum(n), 0) < 500`, { s3: true } as never)) { const c = cities[Number(r.city)]!; out.push(`${String(c[14]).padStart(9)} | ${c[1]} | ${c[8]}-${c[10]} | ${r.n}`) }
console.log(`| ## ${cities.length} cities, ${out.length} empty |`)
for (const l of out.sort().reverse().slice(0, 75)) console.log(`| ${l.trim()} |`)
