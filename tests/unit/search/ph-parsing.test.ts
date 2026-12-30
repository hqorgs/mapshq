import { describe, expect, it } from 'bun:test'
import { formatPostcode, isPartialPostcode, isPostcode } from '../../../app/Data/PostcodePatterns'
import { canonicalStreet, canonicalText, formatAddress } from '../../../app/Search/CountryProfile'
import { toGeocodingResult } from '../../../app/Search/format'
import ph from '../../../app/Search/profiles/ph'
import pt from '../../../app/Search/profiles/pt'
import { floorAsWritten, splitFloor } from '../../../app/Search/Query/floors'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'
import { joinNumberParts, lotForm, numberPartsIn } from '../../../app/Search/Query/numberParts'
import { tokenize } from '../../../app/Search/Query/tokenize'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'

describe('Philippines (PH) address parsing, normalization, and formatting (#406)', () => {
  it('validates 4-digit PH postal codes (1000-9811) and optional PH prefix', () => {
    for (const code of ['1000', '1100', '1200', '1226', '1600', '1634', '1720', '6000', '8000', '9800', '9811', 'PH-1200', 'PH 1634']) {
      expect(isPostcode('PH', code)).toBe(true)
    }
    expect(formatPostcode('PH', 'PH-1226')).toBe('1226')
    for (const bad of ['0999', '0100', '9812', '9999', '123', '12345', 'ABCD']) {
      expect(isPostcode('PH', bad)).toBe(false)
    }
    for (const partial of ['1', '12', '122', '1226', '9', '98', '981', '9811']) {
      expect(isPartialPostcode('PH', partial)).toBe(true)
    }
    expect(isPartialPostcode('PH', '0')).toBe(false)
    expect(isPartialPostcode('PH', '982')).toBe(false)
    expect(isPartialPostcode('PH', '99')).toBe(false)
  })

  it('canonicalizes Filipino, English, and Spanish street and address abbreviations idempotently', () => {
    const cases: Array<[string, string]> = [
      ['Ayala Avenue', 'ayala ave'],
      ['Rizal Ave. Ext.', 'rizal ave ext'],
      ['Rizal Avenue Extension', 'rizal ave ext'],
      ['Rizal Ave cor. Recto Ave', 'rizal ave cor recto ave'],
      ['Rizal Avenue Corner Recto Avenue', 'rizal ave cor recto ave'],
      ['Barangay Poblacion', 'brgy poblacion'],
      ['Brgy. Pob.', 'brgy poblacion'],
      ['Bgy. Poblacion', 'brgy poblacion'],
      ['BF Homes Subdivision', 'bf homes subd'],
      ['BF Homes Subd.', 'bf homes subd'],
      ['Forbes Park Village', 'forbes park vil'],
      ['Forbes Park Vill.', 'forbes park vil'],
      ['Sta. Cruz', 'santa cruz'],
      ['Sto. Niño', 'santo nino'],
      ['Kalye Mabini', 'kalye mabini'],
      ['Kly. Mabini', 'kalye mabini'],
      ['Paseo de Roxas', 'po de roxas'],
      ['Sen. Gil Puyat Ave.', 'senator gil puyat ave'],
      ['Senator Gil Puyat Avenue', 'senator gil puyat ave'],
      ['Pres. Quirino Ave.', 'president quirino ave'],
      ['Gen. Luna St.', 'general luna st'],
    ]
    for (const [raw, canonical] of cases) {
      expect(canonicalText(raw, ph)).toBe(canonical)
      expect(canonicalText(canonical, ph)).toBe(canonical)
      expect(canonicalStreet(raw, ph).name).toBe(canonical)
    }
    expect(ph.townName('City of Makati')).toBe('Makati')
    expect(ph.townName('Municipality of Pateros')).toBe('Pateros')
    expect(ph.townName('Quezon City')).toBe('Quezon City')
    expect(ph.townName('Cebu City')).toBe('Cebu City')
    expect(ph.townName('Davao City')).toBe('Davao City')
  })

  it('parses Philippine Blk/Lot house numbers in all common orders and resolves them in Tier 2', () => {
    expect(lotForm('blk 5 lot 12')).toBe('blk 5 lot 12')
    expect(lotForm('block 5 lot 12')).toBe('blk 5 lot 12')
    expect(lotForm('blk 5 lt 12')).toBe('blk 5 lot 12')
    expect(lotForm('b5 l12')).toBe('blk 5 lot 12')
    expect(lotForm('lot 12 blk 5')).toBe('blk 5 lot 12')
    expect(lotForm('lot 12 block 5')).toBe('blk 5 lot 12')
    expect(lotForm('l12 b5')).toBe('blk 5 lot 12')
    expect(lotForm('lot 12')).toBe('lot 12')

    expect(numberPartsIn('Blk 5 Lot 12 Sampaguita St, BF Homes, Parañaque', ph)).toBe('blk 5 lot 12')
    expect(numberPartsIn('Block 5, Lot 12, Sampaguita St, Parañaque 1720', ph)).toBe('blk 5 lot 12')
    expect(numberPartsIn('B5 L12 Sampaguita St, Parañaque', ph)).toBe('blk 5 lot 12')
    expect(numberPartsIn('Lot 12 Blk 5 Sampaguita St, Parañaque', ph)).toBe('blk 5 lot 12')
    expect(numberPartsIn('Blk-105 Lot-120 Sampaguita St, Parañaque', ph)).toBe('blk 105 lot 120')
    expect(numberPartsIn('Lot-120 Sampaguita St, Parañaque', ph)).toBe('lot 120')
    expect(numberPartsIn('Phase 2 Lot 12 Sampaguita St, Parañaque', ph)).toBe('lot 12')
    // Bare `Lot <N>` inside POI/street phrases is not hijacked as a house number.
    expect(numberPartsIn('Parking Lot 2, Ayala Ave, Makati', ph)).toBeUndefined()
    expect(numberPartsIn('Ayala Open Lot 3, Makati', ph)).toBeUndefined()
    // Single-token verbatim plot numbers (Portugal `B9`) are also returned by `numberPartsIn`.
    expect(numberPartsIn('Rua Nova B9', pt)).toBe('b9')

    const joined = joinNumberParts(tokenize('Blk 5 Lot 12 Sampaguita St, Parañaque'), ph)
    expect(joined.tokens[0]!.text).toBe('blk 5 lot 12')
    expect(joined.tokens[0]!.shape).toBe('compound')

    // Tier 2 round-trip: stored as "Blk 5 Lot 12", found via "Lot 12 Block 5" and "B5 L12".
    const blob = encodeStreet([
      {
        houseNumber: 'Blk 5 Lot 12',
        placement: 'rooftop',
        sourceId: 0,
        latE6: fromDegrees(14.455),
        lngE6: fromDegrees(121.025),
        postcode: '1720',
      },
    ])
    const decoded = decodeStreet(blob, ['ph-sample'])
    expect(findHouseNumber(decoded, 'blk 5 lot 12').exact).toHaveLength(1)
    expect(findHouseNumber(decoded, 'Lot 12 Block 5').exact).toHaveLength(1)
    expect(findHouseNumber(decoded, 'B5 L12').exact).toHaveLength(1)
  })

  it('extracts Filipino slash and compact floor notations (5/F, G/F, 2F) without consuming house numbers', () => {
    const slash = splitFloor(tokenize('Unit 12A 5/F Enterprise Center, 6766 Ayala Ave, Makati'), ph)
    expect(slash.unit).toMatchObject({ value: '5', typed: '5/F', floor: true })
    expect(slash.query.tokens.map(t => t.text)).toEqual(['unit', '12a', 'enterprise', 'center', '6766', 'ayala', 'ave', 'makati'])

    const leading = splitFloor(tokenize('5/F Enterprise Center, 6766 Ayala Ave, Makati'), ph)
    expect(leading.unit).toMatchObject({ value: '5', typed: '5/F', floor: true })
    expect(leading.query.tokens.map(t => t.text)).toEqual(['enterprise', 'center', '6766', 'ayala', 'ave', 'makati'])

    const ground = splitFloor(tokenize('G/F Glorietta 4, Ayala Center, Makati 1224'), ph)
    expect(ground.unit).toMatchObject({ value: 'g', typed: 'G/F', floor: true })

    const compact = splitFloor(tokenize('2F 6766 Ayala Ave, Makati'), ph)
    expect(compact.unit).toMatchObject({ value: '2', typed: '2F', floor: true })
    expect(compact.query.tokens.map(t => t.text)).toEqual(['6766', 'ayala', 'ave', 'makati'])

    // Slash floor labels stay uppercase when formatted.
    for (const [raw, expected] of [['5/f', '5/F'], ['g/f', 'G/F'], ['ug/f', 'UG/F'], ['lg/f', 'LG/F'], ['m/f', 'M/F'], ['2f', '2F']] as const)
      expect(floorAsWritten(raw)).toBe(expected)

    // Street initials (M. F., G. F.), Unit 5F, and house numbers ending in F (12F Ayala Ave) are not hijacked as floors.
    expect(splitFloor(tokenize('123 M. F. Jhocson St, Manila'), ph).unit).toBeUndefined()
    expect(splitFloor(tokenize('45 G. F. Santos St, Manila'), ph).unit).toBeUndefined()
    expect(splitFloor(tokenize('Unit 5F, 6766 Ayala Ave, Makati'), ph).unit).toBeUndefined()
    expect(splitFloor(tokenize('12F Ayala Ave, Makati 1226'), ph).unit).toBeUndefined()
  })

  it('formats Philippine addresses with optional unit, barangay district, city, province/NCR, and 4-digit postcode', () => {
    expect(formatAddress({
      unit: 'Unit 12A',
      number: '6766',
      street: 'Ayala Avenue',
      district: 'Brgy. San Lorenzo',
      city: 'Makati',
      state: 'Metro Manila',
      postcode: '1226',
    }, ph)).toBe('Unit 12A, 6766 Ayala Avenue, Brgy. San Lorenzo, Makati, Metro Manila 1226')

    expect(formatAddress({
      number: 'Blk 5 Lot 12',
      street: 'Sampaguita Street',
      district: 'Brgy. BF Homes',
      city: 'Parañaque',
      state: 'Metro Manila',
      postcode: '1720',
    }, ph)).toBe('Blk 5 Lot 12 Sampaguita Street, Brgy. BF Homes, Parañaque, Metro Manila 1720')

    // Without district or unit, commas collapse cleanly.
    expect(formatAddress({
      number: '6766',
      street: 'Ayala Avenue',
      city: 'Makati',
      state: 'Metro Manila',
      postcode: '1226',
    }, ph)).toBe('6766 Ayala Avenue, Makati, Metro Manila 1226')

    // toGeocodingResult includes district on PH street results.
    const result = toGeocodingResult({
      document: {
        id: '9001',
        kind: 'street',
        name: 'ayala ave',
        locality: ['makati', 'brgy san lorenzo'],
        region: ['metro manila'],
        postcodes: ['1226'],
        country: 'PH',
        location: { lat: 14.5547, lng: 121.0244 },
        importance: 5000,
        display: { street: 'Ayala Avenue', district: 'Brgy. San Lorenzo', locality: 'Makati', region: 'Metro Manila', postcode: '1226' },
      },
      houseNumber: '6766',
      unit: 'Unit 12A',
      source: 'ph-sample',
      relevance: 0.95,
    }, ph)!
    expect(result.text).toBe('Unit 12A, 6766 Ayala Avenue, Brgy. San Lorenzo, Makati, Metro Manila 1226')
    expect(result.properties.district).toBe('Brgy. San Lorenzo')
    expect(result.properties.country_code).toBe('ph')
  })

  it('parses numbered barangays, leading # house numbers, and unnumbered mall/tower floors (#406)', () => {
    // Numbered barangays (Manila, Caloocan, Pasay): number stays part of the barangay name.
    const brgy176 = buildHypotheses('Brgy. 176, Bagong Silang, Caloocan', { countries: ['PH'] })[0]!
    expect(brgy176.houseNumber).toBeUndefined()
    expect(brgy176.search.text).toBe('brgy 176 bagong silang caloocan')

    const taft = buildHypotheses('123 Taft Ave, Brgy. 659, Manila', { countries: ['PH'] })[0]!
    expect(taft.houseNumber?.number).toBe('123')
    expect(taft.search.text).toBe('taft ave brgy 659 manila')
    expect(taft.withoutNeighbourhood?.map(w => w.text)).toContain('taft ave manila')

    // Leading `#` house number before a street (`#123 Katipunan Ave`, `#123 32nd St`).
    const katipunan = buildHypotheses('#123 Katipunan Ave, Loyola Heights, Quezon City, 1108', { countries: ['PH'] })[0]!
    expect(katipunan.houseNumber?.number).toBe('123')
    expect(katipunan.unit).toBeUndefined()
    expect(katipunan.postcode).toBe('1108')
    expect(katipunan.search.text).toBe('katipunan ave loyola heights quezon city 1108')
    expect(katipunan.withoutNeighbourhood?.map(w => w.text)).toContain('katipunan ave quezon city 1108')

    // Unlabelled subdivision, village, or district segments between street and city populate withoutNeighbourhood.
    const salcedo = buildHypotheses('6766 Ayala Ave, Salcedo Village, Makati', { countries: ['PH'] })[0]!
    expect(salcedo.withoutNeighbourhood?.map(w => w.text)).toEqual(['ayala ave makati'])
    const staCruz = buildHypotheses('123 Rizal Ave, Sta. Cruz, Manila 1003', { countries: ['PH'] })[0]!
    expect(staCruz.withoutNeighbourhood?.map(w => w.text)).toEqual(['rizal ave manila 1003', 'rizal ave manila'])
    const bfHomes = buildHypotheses('Blk 5 Lot 12 Sampaguita St, BF Homes Subd, Parañaque 1720', { countries: ['PH'] })[0]!
    expect(bfHomes.withoutNeighbourhood?.map(w => w.text)).toEqual(['sampaguita st paranaque 1720', 'sampaguita st paranaque'])
    // Leading barangay place queries and plain 2-segment street+city queries stay untouched.
    expect(brgy176.withoutNeighbourhood).toBeUndefined()
    expect(buildHypotheses('6766 Ayala Ave, Makati', { countries: ['PH'] })[0]!.withoutNeighbourhood).toBeUndefined()

    const bgcHash = buildHypotheses('#9 32nd St, BGC, Taguig', { countries: ['PH'] })[0]!
    expect(bgcHash.houseNumber?.number).toBe('9')
    expect(bgcHash.unit).toBeUndefined()

    // Compact floor on an unnumbered mall (`2F SM Megamall, EDSA cor Julia Vargas Ave, Mandaluyong`)
    // strips `2F` as floor unit and emits `without-name` starting at the street.
    const megamall = buildHypotheses('2F SM Megamall, EDSA cor Julia Vargas Ave, Ortigas Center, Mandaluyong', { countries: ['PH'] })
    expect(megamall[0]!.houseNumber).toBeUndefined()
    expect(megamall[0]!.unit?.value).toBe('2')
    const megamallStreet = megamall.find(h => h.reason === 'without-name' && h.search.text === 'edsa cor julia vargas ave ortigas center mandaluyong')
    expect(megamallStreet).toBeDefined()
    expect(megamallStreet?.withoutNeighbourhood?.map(w => w.text)).toEqual(
      expect.arrayContaining(['edsa cor julia vargas ave mandaluyong', 'edsa mandaluyong']),
    )

    // Leading unit + floor + building before an unnumbered street emits `without-name` for the street.
    const ayalaTower = buildHypotheses('Unit 14B, 14/F Ayala Tower One, Ayala Ave, Makati', { countries: ['PH'] })
    expect(ayalaTower.some(h => h.reason === 'without-name' && h.search.text === 'ayala ave makati')).toBe(true)
  })
})
