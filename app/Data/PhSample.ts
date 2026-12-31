/**
 * Compact real Philippines (PH) sample dataset (#406), mirroring Paris 8e in
 * `tests/fixtures/sample.ts`: real Tier 1 street, place, and PSGC barangay
 * documents plus a Tier 2 address store backed by the real codec.
 *
 * Used both by the unit/integration test suite and by
 * `./buddy maps:sample --preset ph --load` so local development can exercise
 * Philippine addresses, barangays, and Blk/Lot numbers without downloading
 * full-country datasets or exceeding local RAM.
 */

import type { StreetLookup, StreetRef } from '../Search/AddressStore'
import type { StreetDocument } from '../Search/StreetIndex'
import type { StreetAddresses } from '../Search/tier2/build'
import type { AddressInput, Placement } from '../Search/tier2/codec'
import type { StreetImportDocument } from './StreetDocument'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalStreet } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import phProfile from '../Search/profiles/ph'
import { writeReleaseInfo } from '../Search/release'
import { buildAddressStore } from '../Search/tier2/build'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../Search/tier2/codec'
import { freshWriter } from './sink'
import { parsePsgcRow, psgcBarangayDocument } from './sources/ph-psgc'

export interface PhSampleStreet {
  id: string
  street: string
  streetAlt?: string[]
  district?: string
  locality: string
  extraLocalities?: string[]
  region: string
  postcode: string
  lat: number
  lng: number
  importance: number
  numbers: Array<[houseNumber: string, placement: Placement, northMeters: number]>
}

export const PH_SAMPLE_SOURCE = 'overture-business-ph'
export const PH_PSGC_SOURCE = 'psgc-ph'
export const PH_PLACES_SOURCE = 'geonames-ph'

export const PH_SAMPLE_STREETS: readonly PhSampleStreet[] = [
  {
    id: '9001',
    street: 'Ayala Avenue',
    district: 'Brgy. San Lorenzo',
    locality: 'Makati',
    extraLocalities: ['Makati City', 'Brgy. San Lorenzo', 'San Lorenzo', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1226',
    lat: 14.5547,
    lng: 121.0244,
    importance: 9000,
    numbers: [
      ['6766', 'rooftop', 0],
      ['6750', 'rooftop', -80],
      ['6780', 'entrance', 70],
    ],
  },
  {
    id: '9002',
    street: 'Paseo de Roxas',
    district: 'Brgy. San Lorenzo',
    locality: 'Makati',
    extraLocalities: ['Legaspi Village', 'Legaspi Vil', 'Brgy. San Lorenzo', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1229',
    lat: 14.5566,
    lng: 121.0203,
    importance: 7500,
    numbers: [
      ['150', 'rooftop', 0],
      ['154', 'rooftop', 30],
    ],
  },
  {
    id: '9003',
    street: 'Chino Roces Avenue Extension',
    streetAlt: ['pasong tamo ext', 'chino roces ave ext'],
    district: 'Brgy. Magallanes',
    locality: 'Makati',
    extraLocalities: ['Brgy. Magallanes', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1231',
    lat: 14.5349,
    lng: 121.0219,
    importance: 6000,
    numbers: [
      ['450', 'rooftop', 0],
      ['2281', 'parcel', 90],
    ],
  },
  {
    id: '9004',
    street: '32nd Street',
    streetAlt: ['32nd st bgc', 'thirty second st'],
    district: 'Brgy. Fort Bonifacio',
    locality: 'Taguig',
    extraLocalities: ['Bonifacio Global City', 'BGC', 'Fort Bonifacio', 'Taguig City', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1634',
    lat: 14.5515,
    lng: 121.0510,
    importance: 8800,
    numbers: [
      ['1', 'rooftop', 0],
      ['9', 'rooftop', 40],
      ['28', 'entrance', 110],
    ],
  },
  {
    id: '9005',
    street: '26th Street',
    streetAlt: ['high street south', '26th st bgc'],
    district: 'Brgy. Fort Bonifacio',
    locality: 'Taguig',
    extraLocalities: ['Bonifacio Global City', 'BGC', 'Fort Bonifacio', 'Taguig City', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1634',
    lat: 14.5491,
    lng: 121.0493,
    importance: 8200,
    numbers: [
      ['5', 'rooftop', 0],
      ['11', 'rooftop', 35],
    ],
  },
  {
    id: '9006',
    street: 'Katipunan Avenue',
    district: 'Brgy. Loyola Heights',
    locality: 'Quezon City',
    extraLocalities: ['QC', 'Loyola Heights', 'Brgy. Loyola Heights', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1108',
    lat: 14.6396,
    lng: 121.0746,
    importance: 8500,
    numbers: [
      ['299', 'rooftop', 0],
      ['315', 'rooftop', 55],
    ],
  },
  {
    id: '9007',
    street: 'Epifanio de los Santos Avenue',
    streetAlt: ['edsa', 'edsa quezon city'],
    district: 'Brgy. Socorro',
    locality: 'Quezon City',
    extraLocalities: ['QC', 'Cubao', 'Brgy. Socorro', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1109',
    lat: 14.6209,
    lng: 121.0525,
    importance: 9500,
    numbers: [
      ['2400', 'rooftop', 0],
      ['2410', 'parcel', 60],
    ],
  },
  {
    id: '9008',
    street: 'Rizal Avenue',
    streetAlt: ['rizal ave'],
    district: 'Brgy. 310, Sta. Cruz',
    locality: 'Manila',
    extraLocalities: ['Sta. Cruz', 'Santa Cruz', 'City of Manila', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1003',
    lat: 14.6038,
    lng: 120.9822,
    importance: 8600,
    numbers: [
      ['123', 'rooftop', 0],
      ['125', 'rooftop', 25],
    ],
  },
  {
    id: '9009',
    street: 'Emerald Avenue',
    streetAlt: ['f ortigas jr rd', 'emerald ave ortigas'],
    district: 'Brgy. San Antonio',
    locality: 'Pasig',
    extraLocalities: ['Ortigas Center', 'Ortigas', 'Pasig City', 'Brgy. San Antonio', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1605',
    lat: 14.5867,
    lng: 121.0615,
    importance: 7800,
    numbers: [
      ['16', 'rooftop', 0],
      ['22', 'rooftop', 35],
    ],
  },
  {
    id: '9010',
    street: 'Sampaguita Street',
    streetAlt: ['sampaguita st bf homes subd'],
    district: 'Brgy. BF Homes',
    locality: 'Parañaque',
    extraLocalities: ['BF Homes Subdivision', 'BF Homes Subd', 'Brgy. BF Homes', 'Paranaque City', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1720',
    lat: 14.4550,
    lng: 121.0250,
    importance: 5500,
    numbers: [
      ['Blk 5 Lot 12', 'rooftop', 0],
      ['Blk 5 Lot 14', 'rooftop', 25],
    ],
  },
  {
    id: '9011',
    street: 'Kalye Mabini',
    district: 'Brgy. Poblacion',
    locality: 'Makati',
    extraLocalities: ['Brgy. Poblacion', 'Poblacion', 'Metro Manila'],
    region: 'Metro Manila',
    postcode: '1210',
    lat: 14.5651,
    lng: 121.0315,
    importance: 5200,
    numbers: [
      ['88', 'rooftop', 0],
      ['90', 'rooftop', 20],
    ],
  },
  {
    id: '9012',
    street: 'Osmeña Boulevard',
    streetAlt: ['jones ave', 'osmena blvd'],
    district: 'Brgy. Capitol Site',
    locality: 'Cebu City',
    extraLocalities: ['Cebu', 'Brgy. Capitol Site', 'Capitol Site'],
    region: 'Cebu',
    postcode: '6000',
    lat: 10.3157,
    lng: 123.8854,
    importance: 8400,
    numbers: [
      ['100', 'rooftop', 0],
      ['108', 'rooftop', 40],
    ],
  },
  {
    id: '9013',
    street: 'J.P. Laurel Avenue',
    streetAlt: ['jose p laurel ave', 'jp laurel ave'],
    district: 'Brgy. Bajada',
    locality: 'Davao City',
    extraLocalities: ['Davao', 'Bajada', 'Brgy. Bajada'],
    region: 'Davao del Sur',
    postcode: '8000',
    lat: 7.0906,
    lng: 125.6128,
    importance: 8300,
    numbers: [
      ['200', 'rooftop', 0],
      ['208', 'rooftop', 45],
    ],
  },
]

const PH_SAMPLE_PLACES: readonly StreetDocument[] = [
  {
    id: '9501',
    kind: 'place',
    name: 'makati',
    name_alt: ['makati city', 'city of makati'],
    locality: ['makati', 'metro manila'],
    region: ['metro manila', 'ncr'],
    postcodes: ['1200', '1226'],
    country: 'PH',
    location: { lat: 14.5547, lng: 121.0244 },
    importance: 630_000,
    display: { street: 'Makati', locality: 'Makati', region: 'Metro Manila' },
    source: PH_PLACES_SOURCE,
  },
  {
    id: '9502',
    kind: 'place',
    name: 'quezon city',
    name_alt: ['qc'],
    locality: ['quezon city', 'metro manila'],
    region: ['metro manila', 'ncr'],
    postcodes: ['1100'],
    country: 'PH',
    location: { lat: 14.6760, lng: 121.0437 },
    importance: 2_960_000,
    display: { street: 'Quezon City', locality: 'Quezon City', region: 'Metro Manila' },
    source: PH_PLACES_SOURCE,
  },
  {
    id: '9503',
    kind: 'place',
    name: 'manila',
    name_alt: ['city of manila', 'maynila'],
    locality: ['manila', 'metro manila'],
    region: ['metro manila', 'ncr'],
    postcodes: ['1000'],
    country: 'PH',
    location: { lat: 14.5995, lng: 120.9842 },
    importance: 1_846_000,
    display: { street: 'Manila', locality: 'Manila', region: 'Metro Manila' },
    source: PH_PLACES_SOURCE,
  },
  {
    id: '9504',
    kind: 'place',
    name: 'taguig',
    name_alt: ['taguig city', 'bgc', 'bonifacio global city'],
    locality: ['taguig', 'bonifacio global city', 'metro manila'],
    region: ['metro manila', 'ncr'],
    postcodes: ['1630', '1634'],
    country: 'PH',
    location: { lat: 14.5176, lng: 121.0509 },
    importance: 886_000,
    display: { street: 'Taguig', locality: 'Taguig', region: 'Metro Manila' },
    source: PH_PLACES_SOURCE,
  },
  {
    id: '9505',
    kind: 'place',
    name: 'pasig',
    name_alt: ['pasig city', 'ortigas'],
    locality: ['pasig', 'metro manila'],
    region: ['metro manila', 'ncr'],
    postcodes: ['1600'],
    country: 'PH',
    location: { lat: 14.5764, lng: 121.0851 },
    importance: 803_000,
    display: { street: 'Pasig', locality: 'Pasig', region: 'Metro Manila' },
    source: PH_PLACES_SOURCE,
  },
  {
    id: '9506',
    kind: 'place',
    name: 'cebu city',
    name_alt: ['cebu'],
    locality: ['cebu city', 'cebu'],
    region: ['cebu', 'central visayas'],
    postcodes: ['6000'],
    country: 'PH',
    location: { lat: 10.3157, lng: 123.8854 },
    importance: 964_000,
    display: { street: 'Cebu City', locality: 'Cebu City', region: 'Cebu' },
    source: PH_PLACES_SOURCE,
  },
  {
    id: '9507',
    kind: 'place',
    name: 'davao city',
    name_alt: ['davao'],
    locality: ['davao city', 'davao del sur'],
    region: ['davao del sur', 'davao region'],
    postcodes: ['8000'],
    country: 'PH',
    location: { lat: 7.1907, lng: 125.4553 },
    importance: 1_776_000,
    display: { street: 'Davao City', locality: 'Davao City', region: 'Davao del Sur' },
    source: PH_PLACES_SOURCE,
  },
]

const PH_SAMPLE_BARANGAYS = [
  { code: '1380300023', name: 'Barangay Poblacion', geographicLevel: 'Bgy', city: 'Makati', province: 'Metro Manila', postcode: '1210', lat: 14.5653, lng: 121.0318, population: 16_700 },
  { code: '1380300027', name: 'Barangay San Lorenzo', geographicLevel: 'Bgy', city: 'Makati', province: 'Metro Manila', postcode: '1223', lat: 14.5529, lng: 121.0226, population: 14_000 },
  { code: '1380500023', name: 'Barangay Poblacion', geographicLevel: 'Bgy', city: 'Mandaluyong', province: 'Metro Manila', postcode: '1550', lat: 14.5767, lng: 121.0312, population: 16_300 },
  { code: '1381300062', name: 'Barangay Loyola Heights', geographicLevel: 'Bgy', city: 'Quezon City', province: 'Metro Manila', postcode: '1108', lat: 14.6396, lng: 121.0746, population: 21_200 },
  { code: '1380600310', name: 'Barangay Sta. Cruz', geographicLevel: 'Bgy', city: 'Manila', province: 'Metro Manila', postcode: '1003', lat: 14.6038, lng: 120.9822, population: 18_500 },
  { code: '0730600004', name: 'Barangay Apas', geographicLevel: 'Bgy', city: 'Cebu City', province: 'Cebu', postcode: '6000', lat: 10.3389, lng: 123.9044, population: 24_500 },
  { code: '0730600043', name: 'Barangay Lahug', geographicLevel: 'Bgy', city: 'Cebu City', province: 'Cebu', postcode: '6000', lat: 10.3312, lng: 123.9014, population: 45_800 },
  { code: '1130700026', name: 'Barangay Buhangin', geographicLevel: 'Bgy', city: 'Davao City', province: 'Davao del Sur', postcode: '8000', lat: 7.1103, lng: 125.6122, population: 67_500 },
  { code: '0701242010', name: 'Barangay Poblacion', geographicLevel: 'Bgy', city: 'Valencia', province: 'Bohol', postcode: '6306', lat: 9.6085, lng: 124.2089, population: 3_500 },
] as const

export function phSampleDocuments(): StreetDocument[] {
  const streetDocs: StreetDocument[] = PH_SAMPLE_STREETS.map((s) => {
    const { name, alt } = canonicalStreet(s.street, phProfile)
    const nameAlt = [...new Set([...alt, ...(s.streetAlt ?? []).map(a => canonicalStreet(a, phProfile).name), ...(s.streetAlt ?? []).map(foldText)])].filter(a => a && a !== name)
    const localities = [...new Set([
      foldText(s.locality),
      ...(s.district ? [foldText(s.district), canonicalStreet(s.district, phProfile).name] : []),
      ...(s.extraLocalities ?? []).flatMap(l => [foldText(l), canonicalStreet(l, phProfile).name]),
    ].filter(Boolean))]
    return {
      id: s.id,
      kind: 'street',
      name,
      name_alt: nameAlt,
      locality: localities,
      region: [...new Set([foldText(s.region), ...(s.region === 'Metro Manila' ? ['ncr'] : [])])],
      postcodes: [s.postcode],
      country: 'PH',
      location: { lat: s.lat, lng: s.lng },
      importance: s.importance,
      display: {
        street: s.street,
        ...(s.district ? { district: s.district } : {}),
        locality: s.locality,
        region: s.region,
        postcode: s.postcode,
      },
      addresses: s.numbers.length,
      source: PH_SAMPLE_SOURCE,
    }
  })

  const barangayDocs: StreetDocument[] = PH_SAMPLE_BARANGAYS
    .map(row => parsePsgcRow(row))
    .filter((unit): unit is NonNullable<typeof unit> => unit !== null)
    .map(unit => psgcBarangayDocument(unit, PH_PSGC_SOURCE))
    .filter((doc): doc is StreetDocument => doc !== null)

  return [...streetDocs, ...PH_SAMPLE_PLACES, ...barangayDocs]
}

function toImportDoc(doc: StreetDocument): StreetImportDocument {
  const lat = doc.location.lat
  const lng = doc.location.lng
  const pad = doc.kind === 'place' ? 0.02 : 0.002
  return {
    id: doc.id,
    kind: doc.kind ?? 'street',
    name: doc.name,
    name_alt: [...new Set((doc.name_alt ?? []).filter(Boolean))],
    locality: [...new Set((doc.locality ?? []).filter(Boolean))],
    region: [...new Set((doc.region ?? []).filter(Boolean))],
    postcodes: [...new Set((doc.postcodes ?? []).filter(Boolean))],
    country: doc.country,
    location: [lat, lng],
    bbox: [lng - pad, lat - pad, lng + pad, lat + pad],
    importance: Math.round(doc.importance),
    n_addr: doc.addresses ?? 0,
    d_street: doc.display?.street ?? doc.name,
    d_locality: doc.display?.locality ?? '',
    d_region: doc.display?.region ?? '',
    ...(doc.display?.district ? { d_district: doc.display.district } : {}),
    d_postcode: doc.display?.postcode ?? '',
    source: doc.source ?? PH_SAMPLE_SOURCE,
  }
}

/** Tier 1 JSONL import documents split into street and place/barangay streams. */
export function phSampleImportDocuments(): { streets: StreetImportDocument[], places: StreetImportDocument[] } {
  const all = phSampleDocuments().map(toImportDoc)
  return {
    streets: all.filter(d => d.kind === 'street'),
    places: all.filter(d => d.kind === 'place'),
  }
}

/** Tier 2 street address lists for `buildAddressStore`. */
export function phSampleAddressStreets(): StreetAddresses[] {
  return PH_SAMPLE_STREETS
    .map(s => ({
      id: BigInt(s.id),
      addresses: s.numbers.map(([houseNumber, placement, north]) => ({
        houseNumber,
        placement,
        latE6: fromDegrees(s.lat + north / 111_320),
        lngE6: fromDegrees(s.lng),
        postcode: s.postcode,
        source: PH_SAMPLE_SOURCE,
        street: s.street,
      })),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
}

async function writeZstJsonl(file: string, docs: readonly StreetImportDocument[]): Promise<void> {
  const payload = `${docs.map(d => JSON.stringify(d)).join('\n')}\n`
  const compressed = Bun.zstdCompressSync(Buffer.from(payload, 'utf8'))
  const writer = freshWriter(file)
  writer.write(compressed)
  await writer.end()
}

export interface PhSampleReleaseSummary {
  streets: number
  addresses: number
  places: number
  postcodes: number
  sources: string[]
}

/**
 * Write a complete, loadable local PH sample release (`streets-ap-sea.jsonl.zst`,
 * `places-ap-sea.jsonl.zst`, `addr-ph.sqlite`, and `release.json`) with zero
 * network or DuckDB requirements.
 */
export async function writePhSampleRelease(outDir: string, release: string): Promise<PhSampleReleaseSummary> {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })

  const { streets, places } = phSampleImportDocuments()
  await writeZstJsonl(join(outDir, 'streets-ap-sea.jsonl.zst'), streets)
  await writeZstJsonl(join(outDir, 'places-ap-sea.jsonl.zst'), places)

  const { manifest } = await buildAddressStore(phSampleAddressStreets(), {
    outDir,
    shard: 'ph',
    release,
  })

  const today = new Date().toISOString().slice(0, 10)
  const sources = [PH_SAMPLE_SOURCE, PH_PLACES_SOURCE, PH_PSGC_SOURCE]
  writeReleaseInfo(outDir, {
    release,
    builtAt: new Date().toISOString(),
    sources: Object.fromEntries(sources.map(slug => [slug, { version: 'ph-sample', downloaded: today }])),
  })

  const postcodes = new Set(PH_SAMPLE_STREETS.map(s => s.postcode)).size
  return {
    streets: manifest.streets,
    addresses: manifest.addresses,
    places: places.length,
    postcodes,
    sources,
  }
}

/** An in-process Tier 2 address store backed by the real codec for the compact PH sample. */
export function phSampleStore(): {
  lookupStreets: (refs: ReadonlyArray<StreetRef>) => Promise<StreetLookup>
  lookupReverseCells: (point: { lat: number, lng: number }, opts: { radiusMeters: number, limit: number }) => Promise<{
    status: 'ok'
    supported: true
    hits: Array<{ streetId: string, houseNumber: string, latE6: number, lngE6: number, placement: Placement, source: string, postcode?: string, distanceMeters: number }>
  }>
} {
  const blobs = new Map<string, Uint8Array>()
  const points: Array<{ streetId: string, houseNumber: string, lat: number, lng: number, latE6: number, lngE6: number, placement: Placement, source: string, postcode: string }> = []
  for (const s of PH_SAMPLE_STREETS) {
    const input: AddressInput[] = s.numbers.map(([houseNumber, placement, north]) => {
      const lat = s.lat + north / 111_320
      const lng = s.lng
      const latE6 = fromDegrees(lat)
      const lngE6 = fromDegrees(lng)
      points.push({ streetId: s.id, houseNumber, lat, lng, latE6, lngE6, placement, source: PH_SAMPLE_SOURCE, postcode: s.postcode })
      return { houseNumber, placement, sourceId: 0, latE6, lngE6, postcode: s.postcode }
    })
    blobs.set(s.id, encodeStreet(input))
  }
  return {
    async lookupStreets(refs) {
      return {
        status: 'ok',
        release: 'ph-sample',
        streets: refs.map((r) => {
          const id = String(r.id)
          const blob = blobs.get(id)
          if (!blob)
            return { id, found: false }
          const street = decodeStreet(blob, [PH_SAMPLE_SOURCE])
          return {
            id,
            found: true,
            addresses: street.entries.length,
            ...(r.houseNumber ? { match: findHouseNumber(street, r.houseNumber) } : { entries: street.entries }),
          }
        }),
      }
    },
    async lookupReverseCells(point, opts) {
      const hits = points
        .map((p) => {
          const dLat = (p.lat - point.lat) * 111_320
          const dLng = (p.lng - point.lng) * 111_320 * Math.cos((point.lat * Math.PI) / 180)
          const distanceMeters = Math.hypot(dLat, dLng)
          return { ...p, distanceMeters }
        })
        .filter(p => p.distanceMeters <= opts.radiusMeters)
        .sort((a, b) => a.distanceMeters - b.distanceMeters)
        .slice(0, opts.limit)
        .map(p => ({
          streetId: p.streetId,
          houseNumber: p.houseNumber,
          latE6: p.latE6,
          lngE6: p.lngE6,
          placement: p.placement,
          source: p.source,
          postcode: p.postcode,
          distanceMeters: p.distanceMeters,
        }))
      return { status: 'ok', supported: true, hits }
    },
  }
}
