import { defineProfile } from '../CountryProfile'

/**
 * Strip administrative title prefixes ("City of Makati" -> "Makati",
 * "Municipality of Pateros" -> "Pateros") while preserving cities whose
 * everyday name keeps "City" ("Quezon City", "Cebu City", "Davao City").
 */
function townName(name: string): string {
  const trimmed = name.trim()
  const match = /^(?:city|municipality) of (\S.*)$/i.exec(trimmed)
  return match ? match[1]! : trimmed
}

/**
 * Philippines (#406).
 *
 * Addresses combine English, Filipino/Tagalog and Spanish conventions:
 * optional unit/floor/building, house number or Blk/Lot, street or
 * subdivision/village, Barangay (Brgy./Bgy.), City/Municipality, Province
 * (or Metro Manila / NCR), and a 4-digit postal code (1000-9811).
 */
export default defineProfile({
  code: 'PH',
  name: 'Philippines',
  languages: ['en', 'tl', 'es'],
  numberPosition: 'first',
  numberParts: 'lot',
  numberedStreets: true,
  neighbourhoods: true,
  template: '{unit}, {number} {street}, {district}, {city}, {state} {postcode}',
  townName,
  words: {
    barangay: 'brgy',
    bgy: 'brgy',
    subdivision: 'subd',
    village: 'vil',
    vill: 'vil',
    pob: 'poblacion',
    corner: 'cor',
    extension: 'ext',
    extn: 'ext',
    sta: 'santa',
    sto: 'santo',
    natl: 'national',
    cmpd: 'compound',
    cpd: 'compound',
    bldg: 'building',
    flr: 'floor',
    ctr: 'center',
    prk: 'purok',
    hiway: 'hwy',
    hway: 'hwy',
    sen: 'senator',
    pres: 'president',
    gen: 'general',
    gov: 'governor',
    col: 'colonel',
    capt: 'captain',
  },
  // Non-colliding region and province abbreviations; full names live in PSGC.
  regions: {
    NCR: 'Metro Manila',
    MM: 'Metro Manila',
    CAR: 'Cordillera Administrative Region',
    CALABARZON: 'Calabarzon',
    MIMAROPA: 'Mimaropa',
    BARMM: 'Bangsamoro Autonomous Region in Muslim Mindanao',
    NIR: 'Negros Island Region',
  },
  regionShortForms: {
    ncr: 'metro manila',
    mm: 'metro manila',
    qc: 'quezon city',
    bgc: 'bonifacio global city',
    car: 'cordillera administrative region',
    barmm: 'bangsamoro autonomous region in muslim mindanao',
    nir: 'negros island region',
    cav: 'cavite',
    lag: 'laguna',
    riz: 'rizal',
    bul: 'bulacan',
    pam: 'pampanga',
    ceb: 'cebu',
    dvo: 'davao del sur',
    ilo: 'iloilo',
    btg: 'batangas',
    pang: 'pangasinan',
  },
  cityRegions: {
    NCR: 'Metro Manila',
    'METRO MANILA': 'Metro Manila',
  },
  cityDistricts: [
    {
      names: ['Metro Manila', 'NCR', 'National Capital Region'],
      districts: [
        'Manila', 'Quezon City', 'Makati', 'Taguig', 'Pasig', 'Mandaluyong',
        'Pasay', 'Parañaque', 'Paranaque', 'Las Piñas', 'Las Pinas',
        'Muntinlupa', 'Marikina', 'San Juan', 'Caloocan', 'Malabon',
        'Navotas', 'Valenzuela', 'Pateros',
      ],
      box: [120.89, 14.34, 121.14, 14.79],
    },
    {
      names: ['Taguig', 'Taguig City'],
      districts: ['Bonifacio Global City', 'BGC', 'Fort Bonifacio'],
      box: [121.02, 14.48, 121.10, 14.57],
    },
    {
      names: ['Pasig', 'Pasig City'],
      districts: ['Ortigas Center', 'Ortigas', 'Kapitolyo'],
      box: [121.05, 14.55, 121.12, 14.62],
    },
    {
      names: ['Muntinlupa', 'Muntinlupa City'],
      districts: ['Alabang', 'Filinvest City', 'Ayala Alabang'],
      box: [121.00, 14.37, 121.06, 14.45],
    },
    {
      names: ['Cebu City', 'Cebu'],
      districts: ['Cebu Business Park', 'Cebu IT Park', 'Lahug', 'Banilad', 'Mabolo'],
      box: [123.80, 10.25, 123.96, 10.42],
    },
    {
      names: ['Davao City', 'Davao'],
      districts: ['Poblacion District', 'Buhangin', 'Talomo', 'Lanang', 'Matina'],
      box: [125.45, 7.00, 125.70, 7.20],
    },
  ],
  townNames: {
    'Quezon City': ['QC', 'Q.C.'],
    'Bonifacio Global City': ['BGC', 'Fort Bonifacio', 'Global City'],
    'Metro Manila': ['NCR', 'National Capital Region'],
    'Makati': ['Makati City'],
    'Taguig': ['Taguig City'],
    'Pasig': ['Pasig City'],
    'Manila': ['City of Manila', 'Maynila'],
    'Cebu City': ['Cebu', 'Lungsod ng Cebu'],
    'Davao City': ['Davao', 'Lungsod ng Davao'],
    'Parañaque': ['Paranaque City', 'Parañaque City'],
    'Muntinlupa': ['Muntinlupa City'],
    'Mandaluyong': ['Mandaluyong City'],
    'Pasay': ['Pasay City'],
    'Las Piñas': ['Las Pinas City', 'Las Piñas City'],
    'Marikina': ['Marikina City'],
    'Caloocan': ['Caloocan City'],
    'Valenzuela': ['Valenzuela City'],
    'San Juan': ['San Juan City'],
    'Malabon': ['Malabon City'],
    'Navotas': ['Navotas City'],
    'Cagayan de Oro': ['CDO', 'Cagayan de Oro City'],
    'Iloilo City': ['Iloilo'],
    'Baguio': ['Baguio City'],
    'Bacolod': ['Bacolod City'],
    'General Santos': ['GenSan', 'General Santos City'],
    'Zamboanga City': ['Zamboanga'],
  },
})
