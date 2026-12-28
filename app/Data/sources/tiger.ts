/**
 * US Census TIGER/Line files: where a vintage's layers are, and how to name
 * them. `TigerDownload.ts` fetches them. Three layers are read:
 *
 * - ADDRFEAT, address ranges (#28): one shapefile per county,
 *   `tl_<vintage>_<county FIPS>_addrfeat.zip`. Each record is one street edge
 *   under one of its names (an edge with an alternate name appears once per
 *   name), with a from and to house number, a parity and a ZIP code for each
 *   side, and the edge's line (NAD83). The from number belongs to the edge's
 *   first vertex.
 * - PLACE, municipalities (#29): one shapefile per state,
 *   `tl_<vintage>_<state FIPS>_place.zip`, with every incorporated place and
 *   census-designated place as a polygon. Places of one state never overlap.
 * - ZCTA520, ZIP code areas (#407): one shapefile for the whole country,
 *   `tl_<vintage>_us_zcta520.zip`: the census blocks of 2020 whose addresses
 *   mostly have one ZIP code, as a polygon. Where nobody lives there is none.
 */

import { join } from 'node:path'

export const TIGER_BASE_URL = 'https://www2.census.gov/geo/tiger'

/** The `DataSource` TIGER/Line data is recorded under (database/data/coverage-matrix.json, ADR 0003 S34). */
export const TIGER_SOURCE_SLUG = 'tiger-us'

export type TigerLayer = 'ADDRFEAT' | 'PLACE' | 'ZCTA520'

/** What one file of a layer covers: a county (5-digit FIPS), a state (2-digit FIPS) or the country (`us`). */
const LAYERS: Readonly<Record<TigerLayer, { suffix: string, code: string, unit: string }>> = {
  ADDRFEAT: { suffix: 'addrfeat', code: '\\d{5}', unit: 'county' },
  PLACE: { suffix: 'place', code: '\\d{2}', unit: 'state' },
  ZCTA520: { suffix: 'zcta520', code: 'us', unit: 'country' },
}

/** `county 48091`, for a message. */
export const tigerFileUnit = (layer: TigerLayer, code: string): string => `${LAYERS[layer].unit} ${code}`

/** The directory of a vintage's files of one layer. */
export function tigerLayerDir(vintage: string, layer: TigerLayer): string {
  return `${TIGER_BASE_URL}/TIGER${assertVintage(vintage)}/${layer}/`
}

/** The file name of one county's (ADDRFEAT), one state's (PLACE) or the country's (ZCTA520) file. */
export function tigerFileName(vintage: string, layer: TigerLayer, code: string): string {
  const { suffix, code: pattern, unit } = LAYERS[layer]
  if (!new RegExp(`^${pattern}$`).test(code))
    throw new Error(`Not a ${unit} FIPS code: ${code}`)
  return `tl_${assertVintage(vintage)}_${code}_${suffix}.zip`
}

/** The name our copy of a layer's directory listing is kept under. */
export const tigerListingName = (layer: TigerLayer): string => `${LAYERS[layer].suffix}.html`

/** The FIPS codes a vintage's directory listing of one layer links to, sorted. */
export function codesInListing(html: string, vintage: string, layer: TigerLayer): string[] {
  const { suffix, code } = LAYERS[layer]
  const pattern = new RegExp(`href="tl_${assertVintage(vintage)}_(${code})_${suffix}\\.zip"`, 'g')
  return [...new Set([...html.matchAll(pattern)].map(match => match[1]!))].sort()
}

/** The USPS code of a state or territory, by its FIPS code (the first two digits of a county's). */
export const STATE_BY_FIPS: Readonly<Record<string, string>> = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC',
  '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY',
  '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT',
  '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH',
  '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT',
  '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY',
  '60': 'AS', '66': 'GU', '69': 'MP', '72': 'PR', '78': 'VI',
}

/** The FIPS codes in `codes` (counties or states) that belong to `states` (USPS codes); every one when `states` is empty. */
export function codesOfStates(codes: readonly string[], states: readonly string[]): string[] {
  if (!states.length)
    return [...codes]
  const wanted = new Set(states.map(s => s.trim().toUpperCase()))
  const unknown = [...wanted].filter(code => !Object.values(STATE_BY_FIPS).includes(code))
  if (unknown.length)
    throw new Error(`Not US state or territory codes: ${unknown.join(', ')}`)
  return codes.filter(code => wanted.has(STATE_BY_FIPS[code.slice(0, 2)] ?? ''))
}

/** Where a vintage's files of one layer are kept between builds: `<build root>/sources/tiger/<vintage>/<layer>`. */
export function tigerCacheDir(buildRoot: string, vintage: string, layer: TigerLayer): string {
  return join(buildRoot, 'sources', 'tiger', assertVintage(vintage), LAYERS[layer].suffix)
}

function assertVintage(vintage: string): string {
  if (!/^\d{4}$/.test(vintage))
    throw new Error(`Not a TIGER vintage (a year): ${vintage}`)
  return vintage
}
