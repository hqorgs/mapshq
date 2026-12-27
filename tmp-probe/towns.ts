import { mkdirSync } from 'node:fs'
import { countryPlaces } from '../app/Data/GeoNames'
import { duckdbRows } from '../app/Data/duckdb'
import { prepareBusinessStreets } from '../app/Data/sources/business-streets'
import { foldText } from '../app/Search/normalize'
import { haversineMeters } from '../app/Search/StreetIndex'

interface Row { street: string, number: string, locality: string, postal_city: string | null, postcode: string | null, lat: number, lon: number }
for (const country of ['CY', 'BG', 'MT', 'IE', 'RO', 'HU', 'SE']) {
  mkdirSync('/tmp/now', { recursive: true })
  const file = await prepareBusinessStreets({ version: '2026-12-16.0', dir: '/tmp/now', country })
  const { places } = await countryPlaces('/tmp/geonames', country)
  const key = (name: string): string => foldText(name).replace(/[^\p{L}\p{N}]+/gu, '')
  const byName = new Map<string, Array<{ lat: number, lng: number }>>()
  for (const p of places) {
    for (const name of new Set([p.name, p.asciiName, ...(p.alternateNames ?? [])].filter(Boolean).map(n => key(n as string)))) byName.set(name, [...byName.get(name) ?? [], p])
  }
  const towns = new Map<string, { n: number, streets: Set<string>, near: Record<string, number>, lat: number, lon: number, sample: string, codes: Set<string> }>()
  let houses = 0
  const total: Record<string, number> = {}
  for await (const row of duckdbRows<Row>(`SELECT * FROM read_parquet('${file}')`)) {
    houses++
    const known = [row.locality, row.postal_city].filter(Boolean).flatMap(name => byName.get(key(name!)) ?? [])
    const d = known.length ? Math.min(...known.map(p => haversineMeters({ lat: row.lat, lng: row.lon }, p))) / 1000 : Infinity
    const band = d === Infinity ? 'unknown' : d <= 5 ? '5' : d <= 10 ? '10' : d <= 20 ? '20' : 'far'
    total[band] = (total[band] ?? 0) + 1
    if (band === 'unknown' || band === 'far') {
      const t = towns.get(`${band} ${row.locality}`) ?? { n: 0, streets: new Set(), near: {}, lat: row.lat, lon: row.lon, sample: `${row.street} ${row.number}`, codes: new Set() }
      t.n++
      t.streets.add(row.street)
      t.codes.add(row.postcode ?? '')
      towns.set(`${band} ${row.locality}`, t)
    }
  }
  console.log(`| ${country} | houses ${houses} | ${Object.entries(total).map(([k, n]) => `${k}: ${n} (${(100 * n / houses).toFixed(1)}%)`).join(', ')} | towns not known ${towns.size} |`)
  const sorted = [...towns].sort((a, b) => b[1].n - a[1].n)
  for (const [name, t] of [...sorted.slice(0, 14), ...sorted.slice(14).sort((a, b) => Bun.hash(a[0]) < Bun.hash(b[0]) ? -1 : 1).slice(0, 14)]) console.log(`| ${country} ${name} | ${t.n} | ${t.streets.size} | ${t.codes.size} codes | ${t.sample} | ${t.lat.toFixed(4)}, ${t.lon.toFixed(4)} |`)
  for await (const r of duckdbRows(`WITH s AS (SELECT locality, street, count(*) AS n, count(DISTINCT postcode) AS codes FROM read_parquet('${file}') GROUP BY ALL) SELECT count(*) AS streets, round(100 * avg((n = 1)::INT), 1) AS one_house, round(100 * avg((codes > 1)::INT), 1) AS several_codes FROM s`)) console.log(`| ${country} streets | ${Object.values(r as object).join(' | ')} |`)
  for await (const r of duckdbRows(`WITH s AS (SELECT locality, regexp_replace(lower(strip_accents(street)), '[^\\p{L}\\d]', '', 'g') AS k, street FROM read_parquet('${file}') GROUP BY ALL), p AS (SELECT a.locality, a.street AS a, b.street AS b FROM s a JOIN s b ON a.locality = b.locality AND a.k < b.k AND abs(length(a.k) - length(b.k)) <= 1 AND length(a.k) >= 8 AND left(a.k, 3) = left(b.k, 3) AND damerau_levenshtein(a.k, b.k) = 1) SELECT count(*) OVER () AS nearly_same, locality, a, b FROM p ORDER BY hash(a, b) LIMIT 8`)) console.log(`| ${country} twice | ${Object.values(r as object).join(' | ')} |`)
}
