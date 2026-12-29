/**
 * Bounding boxes of the launch countries, used at staging (#21) to drop
 * points that a source geocoded outside the country it claims.
 *
 * Boxes are `[minLon, minLat, maxLon, maxLat]` in WGS 84 with a margin of
 * roughly 0.1 to 0.5 degrees, so they reject gross errors (swapped
 * coordinates, 0/0, a point on the wrong continent) and never a real border
 * address. A country with overseas parts has one box per part: France
 * includes its overseas departments and collectivities, which the Base
 * Adresse Nationale covers, Spain the Canaries, Ceuta and Melilla, Portugal
 * the Azores and Madeira, the United States Alaska, Hawaii and the
 * territories, Norway Svalbard.
 */

export type BBox = readonly [minLon: number, minLat: number, maxLon: number, maxLat: number]

export const COUNTRY_BOUNDS: Readonly<Record<string, readonly BBox[]>> = {
  // North America
  US: [
    [-125.0, 24.3, -66.8, 49.5], // contiguous states
    [-179.3, 51.0, -129.9, 71.6], // Alaska
    [172.0, 51.0, 180.0, 53.1], // western Aleutians
    [-160.6, 18.8, -154.6, 22.4], // Hawaii
    [-67.5, 17.6, -64.4, 18.7], // Puerto Rico and the US Virgin Islands
    [144.5, 13.1, 146.2, 20.7], // Guam and the Northern Mariana Islands
    [-171.2, -14.7, -168.0, -10.9], // American Samoa
  ],
  CA: [[-141.1, 41.6, -52.5, 83.2]],
  MX: [[-118.5, 14.4, -86.6, 32.8]],
  GL: [[-73.5, 59.7, -11.2, 83.7]],

  // Europe
  AT: [[9.4, 46.3, 17.2, 49.1]],
  BE: [[2.5, 49.4, 6.5, 51.6]],
  BG: [[22.3, 41.2, 28.7, 44.3]],
  CH: [[5.9, 45.8, 10.6, 47.9]],
  CY: [[32.2, 34.5, 34.7, 35.8]],
  CZ: [[12.0, 48.5, 19.0, 51.1]],
  DE: [[5.8, 47.2, 15.1, 55.1]],
  DK: [[7.9, 54.5, 15.3, 57.9]],
  EE: [[21.7, 57.5, 28.3, 59.8]],
  ES: [
    [-9.4, 35.9, 4.4, 43.9], // mainland and the Balearics
    [-18.3, 27.5, -13.3, 29.5], // Canary Islands
    [-5.5, 35.8, -5.2, 35.95], // Ceuta
    [-3.1, 35.2, -2.8, 35.4], // Melilla
  ],
  FI: [[19.0, 59.6, 31.7, 70.2]],
  FO: [[-7.8, 61.3, -6.2, 62.5]],
  FR: [
    [-5.3, 41.2, 9.7, 51.2], // metropolitan France and Corsica
    [-61.9, 15.8, -60.9, 16.6], // Guadeloupe
    [-63.2, 17.8, -62.7, 18.2], // Saint-Martin and Saint-Barthélemy
    [-61.3, 14.3, -60.7, 15.0], // Martinique
    [-54.7, 2.0, -51.5, 6.0], // French Guiana
    [55.1, -21.5, 55.9, -20.8], // Réunion
    [44.9, -13.1, 45.4, -12.5], // Mayotte
    [-56.6, 46.7, -56.1, 47.2], // Saint-Pierre-et-Miquelon
  ],
  GB: [[-8.8, 49.8, 2.0, 60.9]],
  GR: [[19.3, 34.7, 29.7, 41.8]],
  HR: [[13.4, 42.3, 19.5, 46.6]],
  HU: [[16.1, 45.7, 23.0, 48.6]],
  IE: [[-10.7, 51.4, -5.9, 55.4]],
  IS: [[-24.6, 63.2, -13.4, 66.6]],
  IT: [[6.6, 35.4, 18.6, 47.1]],
  LI: [[9.4, 47.0, 9.7, 47.3]],
  LT: [[20.9, 53.8, 26.9, 56.5]],
  LU: [[5.7, 49.4, 6.6, 50.2]],
  LV: [[20.9, 55.6, 28.3, 58.1]],
  MT: [[14.1, 35.7, 14.7, 36.1]],
  NL: [[3.3, 50.7, 7.3, 53.6]],
  NO: [
    [4.4, 57.9, 31.2, 71.3], // mainland
    [10.4, 76.3, 33.6, 80.9], // Svalbard
  ],
  PL: [[14.1, 49.0, 24.2, 54.9]],
  PT: [
    [-9.6, 36.9, -6.1, 42.2], // mainland
    [-31.4, 36.8, -24.9, 39.8], // Azores
    [-17.4, 32.3, -16.2, 33.2], // Madeira
  ],
  RO: [[20.2, 43.6, 29.8, 48.3]],
  RS: [[18.8, 42.2, 23.1, 46.2]],
  SE: [[10.9, 55.3, 24.2, 69.1]],
  SI: [[13.3, 45.4, 16.6, 46.9]],
  SK: [[16.8, 47.7, 22.6, 49.6]],

  // Asia-Pacific
  PH: [[116.8, 4.5, 126.7, 21.2]],
}

export function countryBounds(country: string): readonly BBox[] {
  const boxes = COUNTRY_BOUNDS[country.toUpperCase()]
  if (!boxes)
    throw new Error(`No bounding box for country ${country}; add it to app/Data/CountryBounds.ts`)
  return boxes
}

/** A DuckDB predicate: the point (`lon`, `lat`) lies in one of the country's boxes. */
export function insideCountrySql(country: string, lon = 'lon', lat = 'lat'): string {
  return `(${countryBounds(country).map(([x0, y0, x1, y1]) => `(${lon} BETWEEN ${x0} AND ${x1} AND ${lat} BETWEEN ${y0} AND ${y1})`).join(' OR ')})`
}

export function insideCountry(country: string, lon: number, lat: number): boolean {
  return countryBounds(country).some(([x0, y0, x1, y1]) => lon >= x0 && lon <= x1 && lat >= y0 && lat <= y1)
}

/**
 * Italy's regions as boxes, by how their name begins: south, north, west, east. Its register
 * gives a municipality without house positions some around Rome: nearly all of Lampedusa and of
 * Stalettì in Calabria, 16,801 houses of 123 municipalities in all (#420).
 */
const REGION_BOXES: Readonly<Record<string, Readonly<Record<string, readonly [number, number, number, number]>>>> = {
  IT: {
    'Piemonte': [44, 46.5, 6.6, 9.3],
    'Valle d\'Aosta': [45.4, 46, 6.8, 8],
    'Lombardia': [44.6, 46.7, 8.4, 11.5],
    'Trentino': [45.6, 47.1, 10.3, 12.5],
    'Veneto': [44.7, 46.7, 10.6, 13.2],
    'Friuli': [45.5, 46.7, 12.3, 14],
    'Liguria': [43.7, 44.7, 7.4, 10.1],
    'Emilia': [43.7, 45.2, 9.1, 12.8],
    'Toscana': [42.2, 44.5, 9.6, 12.4],
    'Umbria': [42.3, 43.7, 11.8, 13.3],
    'Marche': [42.6, 44, 12.1, 14],
    'Lazio': [40.7, 42.9, 11.4, 14.1],
    'Abruzzo': [41.6, 42.9, 13, 14.8],
    'Molise': [41.3, 42.1, 13.9, 15.2],
    'Campania': [39.9, 41.6, 13.7, 15.9],
    'Puglia': [39.7, 42.3, 14.9, 18.6],
    'Basilicata': [39.8, 41.2, 15.3, 16.9],
    'Calabria': [37.8, 40.2, 15.6, 17.3],
    'Sicilia': [35.4, 38.9, 11.9, 15.7],
    'Sardegna': [38.8, 41.4, 8, 9.9],
  },
}

/** Whether `(lon, lat)` falls outside the checked region box of `country` (#420). */
export function outsideRegion(country: string, region: string | null | undefined, lon: number, lat: number): boolean {
  const boxes = REGION_BOXES[country.toUpperCase()]
  const value = region?.trim().toLowerCase()
  if (!boxes || !value)
    return false
  for (const [name, [south, north, west, east]] of Object.entries(boxes)) {
    if (value.startsWith(name.toLowerCase()))
      return lat < south || lat > north || lon < west || lon > east
  }
  return false
}

/** SQL for a position outside the region the row says it is in, or undefined where no region is checked. */
export function outsideRegionSql(country: string, region = 'region', lon = 'lon', lat = 'lat'): string | undefined {
  const boxes = REGION_BOXES[country.toUpperCase()]
  return boxes && `(${Object.entries(boxes).map(([name, [south, north, west, east]]) =>
    `(starts_with(lower(trim(${region})), '${name.toLowerCase().replaceAll('\'', '\'\'')}') AND NOT (${lat} BETWEEN ${south} AND ${north} AND ${lon} BETWEEN ${west} AND ${east}))`).join(' OR ')})`
}
