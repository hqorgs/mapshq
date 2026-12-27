import { mkdirSync } from 'node:fs'
import { duckdbExec, duckdbRows } from '../app/Data/duckdb'
import { postTownsFile } from '../app/Data/PostTowns'
const A = `read_parquet('s3://overturemaps-us-west-2/release/2026-12-16.0/theme=addresses/type=address/*')`
const show = async (title: string, sql: string) => { console.log(`| ## ${title} |`); for await (const r of duckdbRows(sql)) console.log(`| ${Object.values(r as object).join(' | ')} |`) }
mkdirSync('/tmp/pc', { recursive: true })
const towns = await postTownsFile({ country: 'CA', cacheDir: '/tmp/pc', approved: { has: () => true } as never })
await duckdbExec(`COPY (SELECT address_levels[1].value AS prov, trim(address_levels[len(address_levels)].value) AS town, replace(upper(postcode), ' ', '') AS code, postal_city, street, round(bbox.xmin, 2) AS lon, round(bbox.ymin, 2) AS lat, count(*)::INTEGER AS n FROM ${A} WHERE country = 'CA' GROUP BY ALL) TO '/tmp/ca.parquet' (FORMAT parquet)`, { s3: true } as never)
const D = `(regexp_matches(town, '( (county|parish|township|twp\\.?|borough|district)$)|^(county|township|municipality|district|municipal district|m\\.?d\\.?|regional municipality|r\\.?m\\.?) |county no|no\\. ?\\d', 'i'))`
await show('totals', `SELECT prov, sum(n), sum(n) FILTER (WHERE ${D}), sum(n) FILTER (WHERE ${D} AND code <> ''), sum(n) FILTER (WHERE ${D} AND len(code) = 6), sum(n) FILTER (WHERE town IS NULL OR town = ''), count(postal_city) FROM '/tmp/ca.parquet' GROUP BY 1 ORDER BY 2 DESC`)
await show('division names', `SELECT prov, town, sum(n) AS n FROM '/tmp/ca.parquet' WHERE ${D} GROUP BY ALL ORDER BY n DESC LIMIT 90`)
await duckdbExec(`COPY (SELECT code, arg_max(town, n) AS town, max(n) / sum(n) AS share, sum(n)::INTEGER AS n, count(*)::INTEGER AS towns FROM (SELECT code, town, sum(n) AS n FROM '/tmp/ca.parquet' WHERE len(code) = 6 AND town <> '' AND NOT ${D} GROUP BY ALL) GROUP BY code) TO '/tmp/codes.parquet' (FORMAT parquet)`)
const J = `(SELECT c.*, o.town AS own, o.share, o.n AS rows, t.town AS area FROM (SELECT * FROM '/tmp/ca.parquet' WHERE ${D}) c LEFT JOIN '/tmp/codes.parquet' o ON o.code = c.code LEFT JOIN read_parquet('${towns}') t ON t.postcode = left(c.code, 3))`
await show('named by', `SELECT prov, substr(code, 2, 1) = '0' AS rural, sum(n) AS n, sum(n) FILTER (WHERE own IS NOT NULL) AS own, sum(n) FILTER (WHERE share >= 0.9) AS own90, sum(n) FILTER (WHERE area IS NOT NULL) AS area, sum(n) FILTER (WHERE own IS NOT NULL AND area IS NOT NULL AND lower(own) = lower(area)) AS same, sum(n) FILTER (WHERE own IS NULL AND area IS NULL) AS neither FROM ${J} GROUP BY ALL ORDER BY n DESC LIMIT 24`)
await show('differ', `SELECT prov, town, own, area, round(any_value(share), 2), sum(n) AS n FROM ${J} WHERE own IS NOT NULL AND area IS NOT NULL AND lower(own) <> lower(area) GROUP BY prov, town, own, area ORDER BY n DESC LIMIT 50`)
await show('own', `SELECT prov, town, code, own, round(share, 2), rows, sum(n) AS n FROM ${J} WHERE own IS NOT NULL AND substr(code, 2, 1) = '0' GROUP BY ALL ORDER BY n DESC LIMIT 50`)
await show('area', `SELECT prov, town, area, sum(n) AS n FROM ${J} WHERE area IS NOT NULL GROUP BY ALL ORDER BY n DESC LIMIT 70`)
await show('streets', `SELECT street, count(DISTINCT coalesce(own, area)) AS towns, sum(n) AS n FROM ${J} WHERE prov = 'AB' GROUP BY ALL HAVING towns > 1 ORDER BY towns DESC LIMIT 25`)
