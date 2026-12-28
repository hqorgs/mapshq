/**
 * Philippine Standard Geographic Code (PSGC, PSA, licence row S90) and PhilGIS
 * (licence row S91) administrative hierarchy (#406):
 *
 *   Region (2 digits) -> Province / HUC (3 digits) -> City / Municipality (2 digits) -> Barangay (3 digits)
 *
 * PSA publishes the 10-digit PSGC table quarterly; PhilGIS publishes open
 * barangay and administrative boundaries derived from PSA and NAMRIA data.
 * Local development uses compact fixtures; full-country ingestion runs on the
 * 16 GB Hetzner builder.
 */

import type { StreetDocument } from '../../Search/StreetIndex'
import { canonicalText, placeNameForms } from '../../Search/CountryProfile'
import { foldText } from '../../Search/normalize'
import phProfile from '../../Search/profiles/ph'
import { streetIdOfKey } from '../StreetKey'

export const PSGC_SOURCE_SLUG = 'psgc-ph'
export const PHILGIS_SOURCE_SLUG = 'philgis-ph'
export const PSGC_REFERENCE_URL = 'https://psa.gov.ph/classification/psgc'
export const PHILGIS_REFERENCE_URL = 'https://philgis.org/'

export type PsgcLevel = 'region' | 'province' | 'huc' | 'city' | 'municipality' | 'sub_municipality' | 'barangay'

export interface PsgcRegion {
  /** 2-digit PSGC region prefix (e.g. `13` for NCR, `07` for Central Visayas). */
  readonly code: string
  /** Standard short code (`NCR`, `CAR`, `IV-A`, `VII`, `XI`, `BARMM`, `NIR`). */
  readonly shortCode: string
  /** Official PSA name. */
  readonly name: string
  /** Everyday aliases (`Metro Manila`, `CALABARZON`, `Central Visayas`, ...). */
  readonly aliases: readonly string[]
}

export interface PsgcUnit {
  /** 10-digit PSGC code (`RRPPPMMBBB`). */
  code: string
  name: string
  level: PsgcLevel
  regionCode: string
  provinceCode: string
  cityMunCode: string
  barangayCode: string
  /** Parent city/municipality display name (for barangays). */
  city?: string
  /** Parent province or Metro Manila display name. */
  province?: string
  /** Parent region short code or name. */
  region?: string
  postcode?: string
  lat?: number
  lng?: number
  population?: number
}

/** All 18 official Philippine regions (PSA PSGC, including NIR). */
export const PH_REGIONS: readonly PsgcRegion[] = [
  { code: '13', shortCode: 'NCR', name: 'National Capital Region', aliases: ['Metro Manila', 'NCR', 'MM'] },
  { code: '14', shortCode: 'CAR', name: 'Cordillera Administrative Region', aliases: ['CAR', 'Cordillera'] },
  { code: '01', shortCode: 'I', name: 'Ilocos Region', aliases: ['Region I', 'Region 1'] },
  { code: '02', shortCode: 'II', name: 'Cagayan Valley', aliases: ['Region II', 'Region 2'] },
  { code: '03', shortCode: 'III', name: 'Central Luzon', aliases: ['Region III', 'Region 3'] },
  { code: '04', shortCode: 'IV-A', name: 'CALABARZON', aliases: ['Region IV-A', 'Region 4A', 'Calabarzon'] },
  { code: '17', shortCode: 'MIMAROPA', name: 'MIMAROPA Region', aliases: ['Region IV-B', 'Region 4B', 'Mimaropa'] },
  { code: '05', shortCode: 'V', name: 'Bicol Region', aliases: ['Region V', 'Region 5'] },
  { code: '06', shortCode: 'VI', name: 'Western Visayas', aliases: ['Region VI', 'Region 6'] },
  { code: '07', shortCode: 'VII', name: 'Central Visayas', aliases: ['Region VII', 'Region 7'] },
  { code: '08', shortCode: 'VIII', name: 'Eastern Visayas', aliases: ['Region VIII', 'Region 8'] },
  { code: '09', shortCode: 'IX', name: 'Zamboanga Peninsula', aliases: ['Region IX', 'Region 9'] },
  { code: '10', shortCode: 'X', name: 'Northern Mindanao', aliases: ['Region X', 'Region 10'] },
  { code: '11', shortCode: 'XI', name: 'Davao Region', aliases: ['Region XI', 'Region 11'] },
  { code: '12', shortCode: 'XII', name: 'SOCCSKSARGEN', aliases: ['Region XII', 'Region 12', 'Soccsksargen'] },
  { code: '16', shortCode: 'XIII', name: 'Caraga', aliases: ['Region XIII', 'Region 13'] },
  { code: '19', shortCode: 'BARMM', name: 'Bangsamoro Autonomous Region in Muslim Mindanao', aliases: ['BARMM', 'Bangsamoro'] },
  { code: '18', shortCode: 'NIR', name: 'Negros Island Region', aliases: ['NIR'] },
]

const REGION_BY_CODE = new Map(PH_REGIONS.map(r => [r.code, r]))

/** Folded city name -> everyday aliases from `phProfile.townNames` (`quezon city` -> `['qc']`, `makati` -> `['makati city']`). */
const PH_CITY_ALIASES: ReadonlyMap<string, readonly string[]> = (() => {
  const byCity = new Map<string, Set<string>>()
  const link = (a: string, b: string): void => {
    if (!a || !b || a === b) return
    let set = byCity.get(a)
    if (!set) byCity.set(a, set = new Set())
    set.add(b)
  }
  for (const [alias, canonical] of phProfile.townNames) {
    link(canonical, alias)
    link(alias, canonical)
  }
  return new Map([...byCity.entries()].map(([k, v]) => [k, [...v]]))
})()

/** All 17 local government units of Metro Manila (NCR) with primary PSGC prefixes and postcodes. */
export const NCR_LGUS: ReadonlyArray<{ psgcPrefix: string, name: string, aliases: readonly string[], postcode: string, lat: number, lng: number }> = [
  { psgcPrefix: '13806', name: 'Manila', aliases: ['City of Manila', 'Maynila'], postcode: '1000', lat: 14.5995, lng: 120.9842 },
  { psgcPrefix: '13813', name: 'Quezon City', aliases: ['QC', 'Q.C.'], postcode: '1100', lat: 14.6760, lng: 121.0437 },
  { psgcPrefix: '13803', name: 'Makati', aliases: ['City of Makati', 'Makati City'], postcode: '1200', lat: 14.5547, lng: 121.0244 },
  { psgcPrefix: '13815', name: 'Taguig', aliases: ['City of Taguig', 'Taguig City', 'BGC', 'Bonifacio Global City'], postcode: '1630', lat: 14.5176, lng: 121.0509 },
  { psgcPrefix: '13812', name: 'Pasig', aliases: ['City of Pasig', 'Pasig City', 'Ortigas'], postcode: '1600', lat: 14.5764, lng: 121.0851 },
  { psgcPrefix: '13805', name: 'Mandaluyong', aliases: ['City of Mandaluyong', 'Mandaluyong City'], postcode: '1550', lat: 14.5794, lng: 121.0359 },
  { psgcPrefix: '13811', name: 'Pasay', aliases: ['City of Pasay', 'Pasay City'], postcode: '1300', lat: 14.5378, lng: 121.0014 },
  { psgcPrefix: '13810', name: 'Parañaque', aliases: ['City of Parañaque', 'Paranaque', 'Parañaque City'], postcode: '1700', lat: 14.4793, lng: 121.0198 },
  { psgcPrefix: '13802', name: 'Las Piñas', aliases: ['City of Las Piñas', 'Las Pinas', 'Las Piñas City'], postcode: '1740', lat: 14.4445, lng: 120.9939 },
  { psgcPrefix: '13808', name: 'Muntinlupa', aliases: ['City of Muntinlupa', 'Muntinlupa City', 'Alabang'], postcode: '1770', lat: 14.4081, lng: 121.0415 },
  { psgcPrefix: '13807', name: 'Marikina', aliases: ['City of Marikina', 'Marikina City'], postcode: '1800', lat: 14.6507, lng: 121.1029 },
  { psgcPrefix: '13814', name: 'San Juan', aliases: ['City of San Juan', 'San Juan City'], postcode: '1500', lat: 14.6019, lng: 121.0355 },
  { psgcPrefix: '13801', name: 'Caloocan', aliases: ['City of Caloocan', 'Caloocan City'], postcode: '1400', lat: 14.6570, lng: 120.9840 },
  { psgcPrefix: '13804', name: 'Malabon', aliases: ['City of Malabon', 'Malabon City'], postcode: '1470', lat: 14.6625, lng: 120.9567 },
  { psgcPrefix: '13809', name: 'Navotas', aliases: ['City of Navotas', 'Navotas City'], postcode: '1485', lat: 14.6667, lng: 120.9417 },
  { psgcPrefix: '13816', name: 'Valenzuela', aliases: ['City of Valenzuela', 'Valenzuela City'], postcode: '1440', lat: 14.7011, lng: 120.9830 },
  { psgcPrefix: '13817', name: 'Pateros', aliases: ['Municipality of Pateros'], postcode: '1620', lat: 14.5446, lng: 121.0668 },
]

/** Normalize a 9-digit (legacy) or 10-digit PSA PSGC code into 10 digits (`RRPPPMMBBB`), or null if invalid. */
export function normalizePsgcCode(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  if (digits.length === 10)
    return digits
  if (digits.length === 9)
    return `${digits.slice(0, 2)}0${digits.slice(2)}`
  return null
}

/** Infer the PSA PSGC administrative level from a normalized 10-digit code and optional PSA geographic level tag. */
export function inferPsgcLevel(code10: string, geographicLevel?: string | null): PsgcLevel {
  const tag = (geographicLevel ?? '').trim().toLowerCase()
  if (tag === 'reg' || tag === 'region') return 'region'
  if (tag === 'prov' || tag === 'province') return 'province'
  if (tag === 'huc') return 'huc'
  if (tag === 'city' || tag === 'cc' || tag === 'icc') return 'city'
  if (tag === 'mun' || tag === 'municipality') return 'municipality'
  if (tag === 'submun' || tag === 'sub-municipality') return 'sub_municipality'
  if (tag === 'bgy' || tag === 'brgy' || tag === 'barangay') return 'barangay'
  if (code10.endsWith('00000000')) return 'region'
  if (code10.endsWith('00000')) return 'province'
  if (code10.endsWith('000')) return 'municipality'
  return 'barangay'
}

/** Look up a Philippine region by its 2-digit PSGC prefix. */
export function regionForPsgc(code: string): PsgcRegion | undefined {
  const norm = normalizePsgcCode(code)
  if (!norm)
    return undefined
  return REGION_BY_CODE.get(norm.slice(0, 2))
}

/**
 * Normalize a Philippine barangay display name: strips redundant prefixes and
 * expands `Pob.` -> `Poblacion`, returning both the clean bare name and the
 * `Brgy. <Name>` display label.
 */
export function normalizeBarangayName(raw: string): { bare: string, display: string } {
  const cleaned = raw
    .trim()
    .replace(/^(?:barangay|brgy\.?|bgy\.?)\s+/i, '')
    .replace(/\bPob\.?(?=$|[\s),;/])/gi, 'Poblacion')
    .replace(/\s+/g, ' ')
    .trim()
  return {
    bare: cleaned,
    display: cleaned ? `Brgy. ${cleaned}` : '',
  }
}

/** Parse one PSA PSGC or PhilGIS row into a typed `PsgcUnit`, or null if the code or name is invalid. */
export function parsePsgcRow(row: {
  code: string
  name: string
  geographicLevel?: string | null
  city?: string | null
  province?: string | null
  postcode?: string | null
  lat?: number | null
  lng?: number | null
  population?: number | null
}): PsgcUnit | null {
  const code = normalizePsgcCode(row.code)
  const rawName = row.name?.trim()
  if (!code || !rawName)
    return null
  const level = inferPsgcLevel(code, row.geographicLevel)
  const region = REGION_BY_CODE.get(code.slice(0, 2))
  const name = level === 'barangay'
    ? normalizeBarangayName(rawName).bare
    : rawName.replace(/^(?:City|Municipality) of /i, '').trim()
  return {
    code,
    name,
    level,
    regionCode: code.slice(0, 2),
    provinceCode: code.slice(2, 5),
    cityMunCode: code.slice(5, 7),
    barangayCode: code.slice(7, 10),
    ...(row.city?.trim() ? { city: row.city.trim().replace(/^(?:City|Municipality) of /i, '') } : {}),
    ...(row.province?.trim() ? { province: row.province.trim() } : region?.code === '13' ? { province: 'Metro Manila' } : {}),
    ...(region ? { region: region.shortCode } : {}),
    ...(row.postcode?.trim() ? { postcode: row.postcode.trim() } : {}),
    ...(typeof row.lat === 'number' && Number.isFinite(row.lat) ? { lat: row.lat } : {}),
    ...(typeof row.lng === 'number' && Number.isFinite(row.lng) ? { lng: row.lng } : {}),
    ...(typeof row.population === 'number' && Number.isFinite(row.population) ? { population: row.population } : {}),
  }
}

/**
 * Turn a PSGC barangay unit into a Tier 1 place/district document with
 * disambiguating parent city and province/Metro Manila metadata so
 * `Brgy. Poblacion, Makati` and `Brgy. Poblacion, Cebu City` never collide.
 */
export function psgcBarangayDocument(unit: PsgcUnit, source = PSGC_SOURCE_SLUG): StreetDocument | null {
  if (unit.level !== 'barangay' || unit.lat === undefined || unit.lng === undefined)
    return null
  const { bare, display } = normalizeBarangayName(unit.name)
  const foldedBare = foldText(bare)
  if (!foldedBare)
    return null
  // Canonicalize PSA abbreviations (`Sta. Cruz` -> `santa cruz`, `Sto. Niño` -> `santo nino`)
  // so barangay docs match queries canonicalized by `phProfile`.
  const canonicalBare = canonicalText(bare, phProfile) || foldedBare
  const city = unit.city ?? ''
  const province = unit.province ?? ''
  const key = `PH|${foldText(province)}|${foldText(city)}|brgy ${foldedBare}|${unit.code}`
  const canonicalName = `brgy ${canonicalBare}`
  const nameAlt = new Set<string>([
    canonicalBare,
    `barangay ${canonicalBare}`,
    `bgy ${canonicalBare}`,
    foldedBare,
    `barangay ${foldedBare}`,
    `bgy ${foldedBare}`,
    `brgy ${foldedBare}`,
  ])
  if (canonicalBare.startsWith('poblacion')) {
    nameAlt.add(canonicalBare.replace(/^poblacion/, 'pob'))
    nameAlt.add(`brgy ${canonicalBare.replace(/^poblacion/, 'pob')}`)
    nameAlt.add(`bgy ${canonicalBare.replace(/^poblacion/, 'pob')}`)
  }
  nameAlt.delete(canonicalName)
  const foldedCity = foldText(city)
  const cityForms = city ? [...placeNameForms(city, phProfile), ...(PH_CITY_ALIASES.get(foldedCity) ?? [])] : []
  const locality = [foldedCity, ...cityForms, canonicalName, canonicalBare, foldedBare].filter(Boolean)
  const regionEntry = REGION_BY_CODE.get(unit.regionCode)
  const region = [
    foldText(province),
    unit.region ? foldText(unit.region) : '',
    ...(regionEntry ? [foldText(regionEntry.name), ...regionEntry.aliases.map(foldText)] : []),
  ].filter(Boolean)
  return {
    id: streetIdOfKey(key).toString(),
    kind: 'place',
    name: canonicalName,
    name_alt: [...nameAlt],
    locality: [...new Set(locality)],
    ...(region.length ? { region: [...new Set(region)] } : {}),
    ...(unit.postcode ? { postcodes: [unit.postcode] } : {}),
    country: 'PH',
    location: { lat: unit.lat, lng: unit.lng },
    importance: Math.max(50, Math.round(unit.population ?? 500)),
    display: {
      street: display,
      locality: display,
      ...(city ? { district: city } : {}),
      ...(province ? { region: province } : {}),
      ...(unit.postcode ? { postcode: unit.postcode } : {}),
    },
    source,
  }
}
