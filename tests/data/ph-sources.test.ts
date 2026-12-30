import { describe, expect, it } from 'bun:test'
import { insideCountry } from '../../app/Data/CountryBounds'
import { BUSINESS_STREET_COUNTRIES, BUSINESS_STREET_SLUGS, businessStreetRules, matchKey, readBusinessLine, readBusinessTown } from '../../app/Data/sources/business-streets'
import { phOpenAddressesSql } from '../../app/Data/sources/openaddresses'
import { ASIA_GAP_COUNTRIES, GEOFABRIK_PH_PBF_URL, OSM_GAP_COUNTRIES, OSM_GAP_SLUGS, osmGapRulesForCountry } from '../../app/Data/sources/osm-gap'
import { inferPsgcLevel, NCR_LGUS, normalizeBarangayName, normalizePsgcCode, parsePsgcRow, PH_REGIONS, psgcBarangayDocument, regionForPsgc } from '../../app/Data/sources/ph-psgc'
import { dataSourceRow, loadCoverageMatrix, missingAttribution } from '../../database/seeders/DataSourceSeeder'

describe('Philippines (PH) open data sources and PSGC hierarchy (#406)', () => {
  it('encloses the Philippine archipelago inside CountryBounds', () => {
    expect(insideCountry('PH', 120.9842, 14.5995)).toBe(true) // Manila
    expect(insideCountry('PH', 123.8854, 10.3157)).toBe(true) // Cebu City
    expect(insideCountry('PH', 125.6128, 7.0906)).toBe(true) // Davao City
    expect(insideCountry('PH', 118.7353, 9.7392)).toBe(true) // Puerto Princesa
    expect(insideCountry('PH', 121.97, 20.45)).toBe(true) // Basco, Batanes
    expect(insideCountry('PH', 119.77, 5.03)).toBe(true) // Bongao, Tawi-Tawi
    expect(insideCountry('PH', 2.35, 48.86)).toBe(false) // Paris
    expect(insideCountry('PH', 0, 0)).toBe(false)
  })

  it('normalizes 9-digit and 10-digit PSGC codes and models all 18 PH regions and 17 NCR LGUs', () => {
    expect(PH_REGIONS).toHaveLength(18)
    expect(NCR_LGUS).toHaveLength(17)
    expect(normalizePsgcCode('1380300023')).toBe('1380300023')
    expect(normalizePsgcCode('137602023')).toBe('1307602023')
    expect(normalizePsgcCode('12345')).toBeNull()

    expect(inferPsgcLevel('1300000000')).toBe('region')
    expect(inferPsgcLevel('0702200000')).toBe('province')
    expect(inferPsgcLevel('0702217000')).toBe('municipality')
    expect(inferPsgcLevel('1380300023')).toBe('barangay')
    expect(inferPsgcLevel('1380300000', 'HUC')).toBe('huc')

    expect(regionForPsgc('1380300023')?.shortCode).toBe('NCR')
    expect(regionForPsgc('0730600059')?.shortCode).toBe('VII')
    expect(regionForPsgc('1130700101')?.shortCode).toBe('XI')
  })

  it('normalizes barangay names and builds disambiguated Tier 1 barangay documents', () => {
    expect(normalizeBarangayName('Barangay Pob.')).toEqual({ bare: 'Poblacion', display: 'Brgy. Poblacion' })
    expect(normalizeBarangayName('San Jose (Pob.)')).toEqual({ bare: 'San Jose (Poblacion)', display: 'Brgy. San Jose (Poblacion)' })
    expect(normalizeBarangayName('Brgy. San Lorenzo')).toEqual({ bare: 'San Lorenzo', display: 'Brgy. San Lorenzo' })
    expect(normalizeBarangayName('Bgy. BF Homes')).toEqual({ bare: 'BF Homes', display: 'Brgy. BF Homes' })

    const makatiPob = parsePsgcRow({
      code: '1380300023',
      name: 'Barangay Pob.',
      geographicLevel: 'Bgy',
      city: 'City of Makati',
      postcode: '1210',
      lat: 14.5653,
      lng: 121.0318,
      population: 16_700,
    })!
    expect(makatiPob.city).toBe('Makati')
    expect(makatiPob.province).toBe('Metro Manila')
    expect(makatiPob.region).toBe('NCR')

    const cebuApas = parsePsgcRow({
      code: '0730600004',
      name: 'Barangay Apas',
      geographicLevel: 'Bgy',
      city: 'Cebu City',
      province: 'Cebu',
      postcode: '6000',
      lat: 10.3389,
      lng: 123.9044,
      population: 24_500,
    })!

    const docMakati = psgcBarangayDocument(makatiPob)!
    const docCebu = psgcBarangayDocument(cebuApas)!
    expect(docMakati.id).not.toBe(docCebu.id)
    expect(docMakati.name).toBe('brgy poblacion')
    expect(docMakati.name_alt).toContain('barangay poblacion')
    expect(docMakati.name_alt).toContain('bgy poblacion')
    expect(docMakati.name_alt).toContain('brgy pob')
    expect(docMakati.locality).toContain('makati city')
    expect(docCebu.locality).toContain('cebu')
    expect(docCebu.region).toContain('central visayas')
    expect(docMakati.display).toMatchObject({ locality: 'Brgy. Poblacion', district: 'Makati', region: 'Metro Manila', postcode: '1210' })
    expect(docCebu.display).toMatchObject({ locality: 'Brgy. Apas', district: 'Cebu City', region: 'Cebu', postcode: '6000' })

    // PSA `Sta.` / `Sto.` barangay abbreviations canonicalize to match PH query forms and keep raw forms in `name_alt`.
    const staCruz = psgcBarangayDocument(parsePsgcRow({
      code: '1381300099',
      name: 'Barangay Sta. Cruz',
      geographicLevel: 'Bgy',
      city: 'Quezon City',
      postcode: '1104',
      lat: 14.6295,
      lng: 121.0226,
      population: 15_000,
    })!)!
    expect(staCruz.name).toBe('brgy santa cruz')
    expect(staCruz.name_alt).toEqual(expect.arrayContaining(['santa cruz', 'brgy sta cruz', 'sta cruz']))
    expect(staCruz.locality).toEqual(expect.arrayContaining(['quezon city', 'qc']))
  })

  it('parses Overture PH business street lines and normalizes Philippine city aliases', () => {
    expect(BUSINESS_STREET_COUNTRIES).toContain('PH')
    expect(BUSINESS_STREET_SLUGS).toContain('overture-business-ph')
    expect(businessStreetRules('PH')).toEqual([{ pattern: 'places/ph', slug: 'overture-business-ph' }])

    expect(readBusinessLine('PH', '6766 Ayala Ave.')).toEqual({ street: 'Ayala Avenue', number: '6766' })
    expect(readBusinessLine('PH', '6766 Ayala Ave, Makati')).toEqual({ street: 'Ayala Avenue', number: '6766' })
    expect(readBusinessLine('PH', '2400 EDSA, Quezon City')).toEqual({ street: 'EDSA', number: '2400' })
    expect(readBusinessLine('PH', '9 32nd St, BGC, Taguig')).toEqual({ street: '32nd Street', number: '9' })
    expect(readBusinessLine('PH', '28 32nd Street, Bonifacio Global City')).toEqual({ street: '32nd Street', number: '28' })
    expect(readBusinessLine('PH', '120 9th Ave, Grace Park, Caloocan')).toEqual({ street: '9th Avenue', number: '120' })
    expect(readBusinessLine('PH', 'Blk 5 Lot 12 Sampaguita St, BF Homes Subd')).toEqual({ street: 'Sampaguita Street', number: 'Blk 5 Lot 12' })
    expect(readBusinessLine('PH', 'Block 5, Lot 12 Sampaguita Street, Paranaque')).toEqual({ street: 'Sampaguita Street', number: 'Blk 5 Lot 12' })
    expect(readBusinessLine('PH', 'Lot 12 Blk 5 Sampaguita St')).toEqual({ street: 'Sampaguita Street', number: 'Blk 5 Lot 12' })
    expect(readBusinessLine('PH', 'B5 L12 Sampaguita St')).toEqual({ street: 'Sampaguita Street', number: 'Blk 5 Lot 12' })
    expect(readBusinessLine('PH', '123 Rizal Ave cor. Recto Ave')).toEqual({ street: 'Rizal Avenue', number: '123' })
    expect(readBusinessLine('PH', '402 Rizal Avenue Corner Carriedo Street')).toEqual({ street: 'Rizal Avenue', number: '402' })
    expect(readBusinessLine('PH', '406 Rizal Ave. corner Carriedo st., Sta. Cruz')).toEqual({ street: 'Rizal Avenue', number: '406' })
    expect(readBusinessLine('PH', '813 Rizal Ave Corner Recto Ave')).toEqual({ street: 'Rizal Avenue', number: '813' })
    expect(readBusinessLine('PH', '1101-1103 Rizal Avenue. Corner Fugoso St. Sta. Cruz')).toEqual({ street: 'Rizal Avenue', number: '1101' })
    expect(readBusinessLine('PH', '1065 Rizal Ave Corner, 335 Fugoso St')).toEqual({ street: 'Rizal Avenue', number: '1065' })
    expect(readBusinessLine('PH', '1366-1368 Corner Bambang Street & Rizal Avenue')).toBeNull()
    expect(readBusinessLine('PH', '123 Old Corner Lane')).toEqual({ street: 'Old Corner Lane', number: '123' })
    expect(readBusinessLine('PH', '450 Chino Roces Ave. Ext.')).toEqual({ street: 'Chino Roces Avenue Extension', number: '450' })
    expect(readBusinessLine('PH', '88 Kly. Mabini')).toEqual({ street: 'Kalye Mabini', number: '88' })
    expect(readBusinessLine('PH', '100 Osmeña Blvd.')).toEqual({ street: 'Osmeña Boulevard', number: '100' })
    expect(readBusinessLine('PH', 'Unit 5, 299 Katipunan Ave')).toEqual({ street: 'Katipunan Avenue', number: '299' })
    expect(readBusinessLine('PH', 'Bilibid Viejo St 1054')).toEqual({ street: 'Bilibid Viejo Street', number: '1054' })
    expect(readBusinessLine('PH', 'Bilibid Viejo St #1054')).toEqual({ street: 'Bilibid Viejo Street', number: '1054' })
    expect(readBusinessLine('PH', 'Road 5 3')).toEqual({ street: 'Road 5', number: '3' })
    expect(readBusinessLine('PH', 'Road 5 3, Project 6')).toEqual({ street: 'Road 5', number: '3' })
    expect(readBusinessLine('PH', 'Makati 1226')).toBeNull()

    // Single-letter street initials stay on the street instead of becoming a house-number letter suffix.
    expect(readBusinessLine('PH', '123 A Bonifacio Ave, Quezon City')).toEqual({ street: 'A Bonifacio Avenue', number: '123' })
    expect(readBusinessLine('PH', '45 P Burgos St, Makati')).toEqual({ street: 'P Burgos Street', number: '45' })
    expect(readBusinessLine('PH', '100 J P Rizal Ave, Makati')).toEqual({ street: 'J P Rizal Avenue', number: '100' })
    expect(readBusinessLine('PH', '200 M H del Pilar St, Manila')).toEqual({ street: 'M H del Pilar Street', number: '200' })
    expect(readBusinessLine('PH', '123A Ayala Ave')).toEqual({ street: 'Ayala Avenue', number: '123A' })
    expect(readBusinessLine('PH', '#45-A Maginhawa St, QC')).toEqual({ street: 'Maginhawa Street', number: '45A' })

    // Leading `#` / `No.` markers and leading floor/unit prefixes without a comma.
    expect(readBusinessLine('PH', '#123 Katipunan Ave, Quezon City')).toEqual({ street: 'Katipunan Avenue', number: '123' })
    expect(readBusinessLine('PH', '#9 32nd St, BGC')).toEqual({ street: '32nd Street', number: '9' })
    expect(readBusinessLine('PH', 'No. 88 Shaw Blvd, Mandaluyong')).toEqual({ street: 'Shaw Boulevard', number: '88' })
    expect(readBusinessLine('PH', 'Unit 5B, #123 Katipunan Ave')).toEqual({ street: 'Katipunan Avenue', number: '123' })
    expect(readBusinessLine('PH', 'G/F 6766 Ayala Ave, Makati')).toEqual({ street: 'Ayala Avenue', number: '6766' })
    expect(readBusinessLine('PH', '2/F 123 Katipunan Ave')).toEqual({ street: 'Katipunan Avenue', number: '123' })
    expect(readBusinessLine('PH', '5F 6766 Ayala Ave')).toEqual({ street: 'Ayala Avenue', number: '6766' })
    expect(readBusinessLine('PH', '2nd Flr 123 Katipunan Ave')).toEqual({ street: 'Katipunan Avenue', number: '123' })
    expect(readBusinessLine('PH', 'Unit 4B 6766 Ayala Ave')).toEqual({ street: 'Ayala Avenue', number: '6766' })
    expect(readBusinessLine('PH', 'Unit 2 Blk 5 Lot 12 Sampaguita St')).toEqual({ street: 'Sampaguita Street', number: 'Blk 5 Lot 12' })
    expect(readBusinessLine('PH', 'Door 3 88 Osmeña Blvd')).toEqual({ street: 'Osmeña Boulevard', number: '88' })
    expect(readBusinessLine('PH', '12F Ayala Ave')).toEqual({ street: 'Ayala Avenue', number: '12F' })

    // Numbered Philippine roads, circumferential highways, intersections with numbered cross-streets, and Blk/Lot with Phase.
    expect(readBusinessLine('PH', '123 C-5 Road, Taguig')).toEqual({ street: 'C-5 Road', number: '123' })
    expect(readBusinessLine('PH', '123 C-5 Ext., Taguig')).toEqual({ street: 'C-5 Extension', number: '123' })
    expect(readBusinessLine('PH', '45 Road 1, Project 6')).toEqual({ street: 'Road 1', number: '45' })
    expect(readBusinessLine('PH', '12 5th Ave cor. 28th St, BGC')).toEqual({ street: '5th Avenue', number: '12' })
    expect(readBusinessLine('PH', '500 EDSA cor. 15th Ave, Cubao')).toEqual({ street: 'EDSA', number: '500' })
    expect(readBusinessLine('PH', 'Blk 5 Lot 12 Phase 2 Sampaguita St, Parañaque')).toEqual({ street: 'Sampaguita Street', number: 'Blk 5 Lot 12' })
    expect(readBusinessLine('PH', 'Blk-5 Lot-12 Sampaguita St')).toEqual({ street: 'Sampaguita Street', number: 'Blk 5 Lot 12' })
    expect(readBusinessLine('PH', '123 Nat\'l Hwy, Calamba')).toEqual({ street: 'National Highway', number: '123' })
    expect(readBusinessLine('PH', '2400 NLEX, Valenzuela')).toEqual({ street: 'NLEX', number: '2400' })

    // Trailing uncomma'd barangays, units, floors, and postcodes are stripped without corrupting or dropping the street.
    expect(readBusinessLine('PH', '88 Kalye Mabini Brgy. Poblacion')).toEqual({ street: 'Kalye Mabini', number: '88' })
    expect(readBusinessLine('PH', '123 Katipunan Ave Brgy Loyola Heights')).toEqual({ street: 'Katipunan Avenue', number: '123' })
    expect(readBusinessLine('PH', '88 Kalye Mabini Barangay 176')).toEqual({ street: 'Kalye Mabini', number: '88' })
    expect(readBusinessLine('PH', '123 Shaw Blvd Unit 4B')).toEqual({ street: 'Shaw Boulevard', number: '123' })
    expect(readBusinessLine('PH', '456 Ortigas Ave Bldg A')).toEqual({ street: 'Ortigas Avenue', number: '456' })
    expect(readBusinessLine('PH', '6766 Ayala Ave 5/F')).toEqual({ street: 'Ayala Avenue', number: '6766' })
    expect(readBusinessLine('PH', '6766 Ayala Ave 1226')).toEqual({ street: 'Ayala Avenue', number: '6766' })

    // Non-street unit/floor/barangay lines stay rejected.
    expect(readBusinessLine('PH', 'Unit 4B')).toBeNull()
    expect(readBusinessLine('PH', '2F SM Megamall')).toBeNull()
    expect(readBusinessLine('PH', '123 Brgy. Poblacion')).toBeNull()
    expect(readBusinessLine('PH', '123 Makati 1226')).toBeNull()

    expect(readBusinessTown('PH', 'QC')).toBe('Quezon City')
    expect(readBusinessTown('PH', 'BGC')).toBe('Taguig')
    expect(readBusinessTown('PH', 'City of Makati')).toBe('Makati')
    expect(readBusinessTown('PH', 'Cebu')).toBe('Cebu City')
    expect(readBusinessTown('PH', 'Davao')).toBe('Davao City')
    expect(readBusinessTown('PH', 'Iloilo')).toBe('Iloilo City')
    expect(readBusinessTown('PH', 'Zamboanga')).toBe('Zamboanga City')
    expect(readBusinessTown('PH', 'Baguio City')).toBe('Baguio')
    expect(readBusinessTown('PH', 'Bacolod City')).toBe('Bacolod')
    expect(readBusinessTown('PH', 'Metro Manila')).toBeNull()

    expect(matchKey('PH', 'J.P. Laurel Avenue')).toBe(matchKey('PH', 'JP Laurel Ave'))
    expect(matchKey('PH', 'J.P. Rizal St.')).toBe(matchKey('PH', 'JP Rizal Street'))
    expect(matchKey('PH', 'T.M. Kalaw St')).toBe(matchKey('PH', 'TM Kalaw Street'))
    expect(matchKey('PH', 'Epifanio de los Santos Avenue')).toBe(matchKey('PH', 'EDSA'))
  })

  it('wires Geofabrik OSM PH isolated gap layer, OpenAddresses PH SQL, and DataSourceSeeder rows', () => {
    expect(OSM_GAP_SLUGS).toContain('osm-ph')
    expect(OSM_GAP_COUNTRIES.PH).toBe('osm-ph')
    expect(osmGapRulesForCountry('PH')).toEqual([{ pattern: 'osm-ph', slug: 'osm-ph' }])
    expect(GEOFABRIK_PH_PBF_URL).toContain('philippines-latest.osm.pbf')
    expect(ASIA_GAP_COUNTRIES.find(c => c.country === 'PH')).toBeDefined()

    const sql = phOpenAddressesSql('\'/tmp/ph.csv\'')
    expect(sql).toContain('lat BETWEEN 4.5 AND 21.2')
    expect(sql).toContain('lon BETWEEN 116.8 AND 126.7')
    expect(sql).toContain('blk|block')

    const matrix = loadCoverageMatrix()
    expect(missingAttribution(matrix.sources)).toEqual([])
    const phSources = matrix.sources.filter(s => s.country === 'PH')
    expect(phSources.map(s => s.slug).sort()).toEqual([
      'geonames-ph',
      'openaddresses-ph',
      'osm-ph',
      'overture-business-ph',
      'overture-places-ph',
      'philgis-ph',
      'psgc-ph',
    ])
    for (const source of phSources) {
      const row = dataSourceRow(source)
      expect(row.country).toBe('PH')
      expect(String(row.notes)).toContain(`Licence review ${source.licenceRow}.`)
    }
  })
})
