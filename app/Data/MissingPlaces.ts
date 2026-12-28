/**
 * Places for staged addresses that name none (#242).
 *
 * Some registers leave the municipality out of part of their records:
 * 112,924 of Serbia's 2.7M in Overture 2026-11-18.0, spread over streets
 * whose other houses do name it. Without a place those houses are a second
 * copy of their street, found by no city.
 *
 * A record with no locality, no postal city and no postcode takes the place
 * of the nearest record that has one, in the same region: the nearest on the
 * same street within `SAME_STREET_M`, else the nearest of any street within
 * `ANY_STREET_M`. Tried on Serbian records that do name their municipality,
 * the neighbour's was the same for 99.7%. A record with a postcode keeps it
 * as its place (app/Data/Conflation.ts), except in Canada, where the area of
 * one is as large as a county (#331), and a country with municipality
 * polygons cleared for search (app/Data/LocalityTable.ts) uses those instead.
 *
 * A record that names no region either asks the nearest of any region, and
 * takes that along: 9,852 houses of Canada's register say neither province nor
 * town (`609 Main St` in St Isidore de Bellevue, Saskatchewan).
 *
 * The US has such polygons, but not for every house, and shows the town of the
 * post (#314): there a record takes its neighbour's post town and never its ZIP
 * code. Tried on US streets with a ZIP code of their own, the neighbour within
 * 500 m had the same one for 96.6%, and one 1 to 2 km away for 83%.
 *
 * The boundary index (#155) would answer too, but it is Overture divisions
 * under the ODbL and stays apart from search (docs/legal/data-licences.md,
 * S42 and S28); this uses only the address sources themselves.
 */

import { duckdbExec, duckdbRows } from './duckdb'
import { quoteSql } from './Staging'

/** A house on the same street this near names the place first. */
export const SAME_STREET_M = 250

/** Any house this near names it otherwise. */
export const ANY_STREET_M = 500

/** Grid cells as wide as the larger radius, so a neighbour is always in the 3 by 3 around a record. */
const CELL_DEG = ANY_STREET_M / 111_195

const METERS = (a: string, b: string): string => `111195 * sqrt(power(${a}.lat - ${b}.lat, 2) + power((${a}.lon - ${b}.lon) * cos(radians(${b}.lat)), 2))`
const cellY = (lat: string): string => `CAST(floor(${lat} / ${CELL_DEG}) AS INTEGER)`
const cellX = (lon: string, y: string): string => `CAST(floor(${lon} * cos(radians((${y} + 0.5) * ${CELL_DEG})) / ${CELL_DEG}) AS INTEGER)`

/** Whether a staged row names no place at all. */
export const placeless = (row: string): string => `${row}.locality IS NULL AND ${row}.postal_city IS NULL AND (${row}.postcode IS NULL OR ${row}.country = 'CA')`

/** The column a neighbour's place goes to. */
export type PlaceColumn = 'locality' | 'post_town'

/** The place a row can lend for `column`. */
const lent = (row: string, column: PlaceColumn): string =>
  column === 'locality' ? `coalesce(${row}.locality, ${row}.postal_city)` : `coalesce(${row}.postal_city, ${row}.post_town)`

/**
 * The DuckDB statements that write `(region, street, lat, lon, place, in_region)` for
 * each point of `rows` (a FROM clause) that names no place and has a
 * neighbour that does.
 */
export function missingPlacesSql(rows: string, out: string, column: PlaceColumn = 'locality'): string {
  return `CREATE TEMP TABLE missing AS
  SELECT DISTINCT coalesce(s.region, '') AS region, coalesce(s.street, '') AS street, s.lat, s.lon FROM ${rows} s WHERE ${placeless('s')};
CREATE TEMP TABLE around AS
  SELECT m.*, y.y, ${cellX('m.lon', 'y.y')} + dx.v AS x
  FROM missing m, LATERAL (SELECT ${cellY('m.lat')} + dy.v AS y FROM (VALUES (-1), (0), (1)) dy(v)) y, (VALUES (-1), (0), (1)) dx(v);
-- By the cell alone; the joins below ask for the region. A semi join on anything but equalities compares every row with every other.
CREATE TEMP TABLE lenders AS
  SELECT n.* FROM (
    SELECT *, ${cellX('lon', 'y')} AS x FROM (
      SELECT coalesce(s.region, '') AS region, lower(coalesce(s.street, '')) AS street, ${lent('s', column)} AS place, s.lat, s.lon, ${cellY('s.lat')} AS y
      FROM ${rows} s WHERE ${lent('s', column)} IS NOT NULL
    )
  ) n SEMI JOIN around a ON a.y = n.y AND a.x = n.x;
-- Under its own region, and under none for the points that name none.
CREATE TEMP TABLE named AS
  SELECT *, region AS in_region FROM lenders
  UNION ALL SELECT * REPLACE ('' AS region), region AS in_region FROM lenders WHERE region <> '' AND EXISTS (SELECT 1 FROM missing WHERE region = '');
-- One point per place and 50 m or so: whichever street is nearest, the place is what counts.
CREATE TEMP TABLE spots AS
  SELECT DISTINCT region, in_region, place, y, x, round(lat * 2000) / 2000 AS lat, round(lon * 2000) / 2000 AS lon FROM named;
CREATE TEMP TABLE same_street AS
  SELECT a.region, a.street, a.lat, a.lon, min({'d': round(${METERS('n', 'a')}), 'place': n.place, 'in_region': n.in_region}) AS best
  FROM around a JOIN named n ON n.region = a.region AND n.y = a.y AND n.x = a.x AND n.street = lower(a.street)
  WHERE a.street <> '' AND ${METERS('n', 'a')} <= ${SAME_STREET_M}
  GROUP BY ALL;
CREATE TEMP TABLE any_street AS
  SELECT a.region, a.street, a.lat, a.lon, min({'d': round(${METERS('n', 'a')}), 'place': n.place, 'in_region': n.in_region}) AS best
  FROM (SELECT * FROM around ANTI JOIN same_street USING (region, street, lat, lon)) a JOIN spots n ON n.region = a.region AND n.y = a.y AND n.x = a.x
  WHERE ${METERS('n', 'a')} <= ${ANY_STREET_M}
  GROUP BY ALL;
COPY (
  SELECT region, street, lat, lon, best.place AS place, nullif(best.in_region, '') AS in_region FROM (SELECT * FROM same_street UNION ALL SELECT * FROM any_street)
  ORDER BY region, street, lat, lon
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd);`
}

/** `rows` with the places `missingPlacesSql` wrote to `places` filled in. Equalities only, as in `postTownRowsSql`: a row with a place has no key. */
export function placedRowsSql(rows: string, places: string, column: PlaceColumn = 'locality'): string {
  return `(SELECT s.* REPLACE (coalesce(s.${column}, p.place) AS ${column}, coalesce(s.region, p.in_region) AS region) FROM ${rows} s LEFT JOIN read_parquet(${quoteSql(places)}) p
    ON p.region = CASE WHEN ${placeless('s')} THEN coalesce(s.region, '') END AND p.street = coalesce(s.street, '') AND p.lat = s.lat AND p.lon = s.lon)`
}

/** How many rows name no place, and how many of them `places` names one for. Writes `places` only when there are any. */
export async function findMissingPlaces(rows: string, places: string, column: PlaceColumn = 'locality'): Promise<{ missing: number, placed: number }> {
  const count = async (from: string): Promise<number> => {
    const [row] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM ${from} s WHERE ${placeless('s')} AND s.${column} IS NULL`))
    return Number(row!.n)
  }
  const missing = await count(rows)
  if (!missing)
    return { missing: 0, placed: 0 }
  await duckdbExec(missingPlacesSql(rows, places, column))
  return { missing, placed: missing - await count(placedRowsSql(rows, places, column)) }
}
