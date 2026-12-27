import { duckdbRows } from '../app/Data/duckdb'
const A = `read_parquet('s3://overturemaps-us-west-2/release/2026-12-16.0/theme=addresses/type=address/*')`
const show = async (title: string, sql: string) => { console.log(`| ## ${title} |`); for await (const r of duckdbRows(sql, { s3: true })) console.log(`| ${Object.values(r as object).join(' | ')} |`) }
const shape = (c: string) => `regexp_replace(regexp_replace(upper(trim(${c})), '\\d+', '9', 'g'), '\\s+', ' ', 'g')`
await show('PT units', `SELECT ${shape('unit')} AS s, count(*) AS n, min(unit) AS a, max(unit) AS b FROM ${A} WHERE country = 'PT' AND trim(unit) <> '' GROUP BY 1 ORDER BY n DESC LIMIT 60`)
await show('PT numbers', `SELECT ${shape('number')} AS s, count(*) AS n, min(number) AS a, max(number) AS b FROM ${A} WHERE country = 'PT' GROUP BY 1 ORDER BY n DESC LIMIT 90`)
await show('PT units held', `SELECT count(*) AS n, count(nullif(trim(unit), '')) AS u FROM ${A} WHERE country = 'PT'`)
