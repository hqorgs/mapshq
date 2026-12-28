import type { ResultCandidate } from '../../../app/Search/format'
import type { StreetDocument } from '../../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { formatResults, toGeocodingResult } from '../../../app/Search/format'
import { foldText } from '../../../app/Search/normalize'
import { PROFILE_COUNTRIES, profileFor } from '../../../app/Search/profiles'

/** Per country: street, house number, postcode as stored, city, state, and the conventional line. */
const TEMPLATES: Record<string, [string, string, string, string, string | null, string]> = {
  US: ['Pennsylvania Avenue NW', '1600', '20500', 'Washington', 'DC', '1600 Pennsylvania Avenue NW, Washington, DC 20500'],
  CA: ['Sussex Drive', '24', 'K1M1M4', 'Ottawa', 'ON', '24 Sussex Drive, Ottawa, ON K1M 1M4'],
  MX: ['Avenida Paseo de la Reforma', '222', '06600', 'Ciudad de México', 'CDMX', 'Avenida Paseo de la Reforma 222, 06600 Ciudad de México, CDMX'],
  GL: ['Aqqusinersuaq', '4', '3900', 'Nuuk', null, 'Aqqusinersuaq 4, 3900 Nuuk'],
  AT: ['Mariahilfer Straße', '1', '1060', 'Wien', null, 'Mariahilfer Straße 1, 1060 Wien'],
  BE: ['Rue de la Loi', '16', '1000', 'Bruxelles', null, 'Rue de la Loi 16, 1000 Bruxelles'],
  CH: ['Bahnhofstrasse', '1', '8001', 'Zürich', null, 'Bahnhofstrasse 1, 8001 Zürich'],
  CZ: ['Václavské náměstí', '1', '11000', 'Praha', null, 'Václavské náměstí 1, 110 00 Praha'],
  DE: ['Hauptstraße', '12a', '10115', 'Berlin', null, 'Hauptstraße 12a, 10115 Berlin'],
  DK: ['Vesterbrogade', '1', '1620', 'København V', null, 'Vesterbrogade 1, 1620 København V'],
  EE: ['Pärnu mnt', '10', '10148', 'Tallinn', null, 'Pärnu mnt 10, 10148 Tallinn'],
  ES: ['Calle de Alcalá', '1', '28013', 'Madrid', null, 'Calle de Alcalá 1, 28013 Madrid'],
  FI: ['Mannerheimintie', '1', '00100', 'Helsinki', null, 'Mannerheimintie 1, 00100 Helsinki'],
  FO: ['Niels Finsens gøta', '1', '100', 'Tórshavn', null, 'Niels Finsens gøta 1, FO-100 Tórshavn'],
  FR: ['Rue de Rivoli', '1', '75001', 'Paris', null, '1 Rue de Rivoli, 75001 Paris'],
  HR: ['Ilica', '1', '10000', 'Zagreb', null, 'Ilica 1, 10000 Zagreb'],
  IS: ['Laugavegur', '1', '101', 'Reykjavík', null, 'Laugavegur 1, 101 Reykjavík'],
  IT: ['Via Roma', '1', '00184', 'Roma', 'Lazio', 'Via Roma 1, 00184 Roma, Lazio'],
  LI: ['Städtle', '1', '9490', 'Vaduz', null, 'Städtle 1, 9490 Vaduz'],
  LT: ['Gedimino pr.', '1', '01103', 'Vilnius', null, 'Gedimino pr. 1, LT-01103 Vilnius'],
  LU: ['Rue de la Gare', '1', '1009', 'Luxembourg', null, '1 Rue de la Gare, L-1009 Luxembourg'],
  LV: ['Brīvības iela', '1', '1050', 'Rīga', null, 'Brīvības iela 1, Rīga, LV-1050'],
  NL: ['Kalverstraat', '1', '1012NX', 'Amsterdam', null, 'Kalverstraat 1, 1012 NX Amsterdam'],
  NO: ['Karl Johans gate', '1', '0154', 'Oslo', null, 'Karl Johans gate 1, 0154 Oslo'],
  PL: ['ul. Marszałkowska', '1', '00624', 'Warszawa', null, 'ul. Marszałkowska 1, 00-624 Warszawa'],
  PT: ['Rua Augusta', '1', '1100048', 'Lisboa', null, 'Rua Augusta 1, 1100-048 Lisboa'],
  RS: ['Knez Mihailova', '1', '11000', 'Beograd', null, 'Knez Mihailova 1, 11000 Beograd'],
  SI: ['Čopova ulica', '1', '1000', 'Ljubljana', null, 'Čopova ulica 1, 1000 Ljubljana'],
  SK: ['Michalská', '1', '81101', 'Bratislava', null, 'Michalská 1, 811 01 Bratislava'],
  GB: ['Downing Street', '10', 'SW1A2AA', 'London', null, '10 Downing Street, London SW1A 2AA'],
  IE: ['O\'Connell Street', '1', 'D01F5P2', 'Dublin', null, '1 O\'Connell Street, Dublin, D01 F5P2'],
  SE: ['Drottninggatan', '1', '11151', 'Stockholm', null, 'Drottninggatan 1, 111 51 Stockholm'],
  HU: ['Andrássy út', '60', '1062', 'Budapest', null, 'Budapest, Andrássy út 60, 1062'],
  RO: ['Strada Lipscani', '5', '030031', 'București', null, 'Strada Lipscani 5, București 030031'],
  GR: ['Λεωφόρος Βασιλίσσης Σοφίας', '1', '10671', 'Αθήνα', null, 'Λεωφόρος Βασιλίσσης Σοφίας 1, 106 71 Αθήνα'],
  BG: ['ул. Граф Игнатиев', '2', '1000', 'София', null, 'ул. Граф Игнатиев 2, 1000 София'],
  CY: ['Λήδρας', '10', '1010', 'Λευκωσία', null, 'Λήδρας 10, 1010 Λευκωσία'],
  MT: ['Triq ir-Repubblika', '12', 'VLT1117', 'Valletta', null, '12 Triq ir-Repubblika, Valletta VLT 1117'],
  PH: ['Ayala Avenue', '6766', '1226', 'Makati', 'Metro Manila', '6766 Ayala Avenue, Makati, Metro Manila 1226'],
}

function street(country: string, overrides: Partial<StreetDocument> = {}): StreetDocument {
  const [name, , postcode, city, state] = TEMPLATES[country]!
  return {
    id: '1234567890123456789',
    kind: 'street',
    name: foldText(name),
    locality: [foldText(city)],
    country,
    location: { lat: 10, lng: 20 },
    importance: 1,
    display: { street: name, locality: city, postcode, ...(state ? { region: state } : {}) },
    ...overrides,
  }
}

function candidate(country: string, overrides: Partial<ResultCandidate> = {}): ResultCandidate {
  return {
    document: street(country),
    houseNumber: TEMPLATES[country]![1],
    source: `overture-${country.toLowerCase()}`,
    relevance: 0.9,
    ...overrides,
  }
}

describe('per-country templates', () => {
  it('has a template test for every launch country', () => {
    expect(Object.keys(TEMPLATES).sort()).toEqual([...PROFILE_COUNTRIES].sort())
  })

  for (const country of PROFILE_COUNTRIES) {
    it(`${country}: ${TEMPLATES[country]![5]}`, () => {
      const result = toGeocodingResult(candidate(country), profileFor(country)!)!
      expect(result.text).toBe(TEMPLATES[country]![5])
    })
  }
})

describe('result shape', () => {
  const us = profileFor('US')!

  it('emits the ts-maps keys and the MapsHQ additions', () => {
    const result = toGeocodingResult(candidate('US', {
      id: 'mhq:street:1234567890123456789:1600',
      location: { lat: 38.8977, lng: -77.0365 },
      bbox: [-77.0368, 38.8975, -77.0362, 38.8979],
      confidence: 'rooftop',
      accuracy: 'entrance',
      source: 'us-nad',
      relevance: 0.97,
    }), us)
    expect(result).toEqual({
      id: 'mhq:street:1234567890123456789:1600',
      text: '1600 Pennsylvania Avenue NW, Washington, DC 20500',
      center: { lat: 38.8977, lng: -77.0365 },
      bbox: [-77.0368, 38.8975, -77.0362, 38.8979],
      placeType: 'address',
      relevance: 0.97,
      properties: {
        id: 'mhq:street:1234567890123456789:1600',
        name: null,
        type: 'house',
        house_number: '1600',
        housenumber: '1600',
        street: 'Pennsylvania Avenue NW',
        road: 'Pennsylvania Avenue NW',
        unit: null,
        postcode: '20500',
        city: 'Washington',
        state: 'DC',
        country_code: 'us',
        confidence: 'rooftop',
        accuracy: 'entrance',
        source: 'us-nad',
      },
    })
  })

  it('formats a street without a number as an address with street confidence', () => {
    const result = toGeocodingResult(candidate('US', { houseNumber: null }), us)!
    expect(result.placeType).toBe('address')
    expect(result.text).toBe('Pennsylvania Avenue NW, Washington, DC 20500')
    expect(result.properties).toMatchObject({ type: 'street', house_number: null, housenumber: null, confidence: 'street', accuracy: 'centroid' })
  })

  it('places the unit where the country writes it', () => {
    expect(toGeocodingResult(candidate('US', { houseNumber: '350', unit: 'Suite 3300' }), us)!.text).toBe('350 Pennsylvania Avenue NW Suite 3300, Washington, DC 20500')
    expect(toGeocodingResult(candidate('GB', { houseNumber: '221B', unit: 'Flat 3' }), profileFor('GB')!)!.text).toBe('Flat 3, 221B Downing Street, London SW1A 2AA')
  })

  it('marks a US unit with no designator of its own with #, as USPS Publication 28 does', () => {
    const line = (unit: string) => toGeocodingResult(candidate('US', { houseNumber: '350', unit }), us)!
    expect(line('3').text).toBe('350 Pennsylvania Avenue NW # 3, Washington, DC 20500')
    expect(line('4B').text).toBe('350 Pennsylvania Avenue NW # 4B, Washington, DC 20500')
    expect(line('B').text).toBe('350 Pennsylvania Avenue NW # B, Washington, DC 20500')
    // The stored unit is passed on as it is; only the line gains the mark.
    expect(line('3').properties.unit).toBe('3')
    // A unit that says what it is keeps its own wording.
    for (const unit of ['Apt 3', 'STE 200', '#12', 'PH', 'Rear', '3 1/2'])
      expect(line(unit).text).toBe(`350 Pennsylvania Avenue NW ${unit}, Washington, DC 20500`)
    // Countries whose style has no such mark are unchanged.
    expect(toGeocodingResult(candidate('GB', { houseNumber: '221B', unit: '3' }), profileFor('GB')!)!.text).toBe('3, 221B Downing Street, London SW1A 2AA')
  })

  it('omits bbox for suggest', () => {
    const result = toGeocodingResult(candidate('US', { bbox: [0, 0, 1, 1] }), us, { bbox: false })!
    expect(result.bbox).toBeUndefined()
  })

  it('never emits a result without text or center', () => {
    expect(toGeocodingResult(candidate('US', { document: street('US', { location: { lat: Number.NaN, lng: 0 } }) }), us)).toBeNull()
    expect(toGeocodingResult(candidate('US', { document: street('US', { location: { lat: 91, lng: 0 } }) }), us)).toBeNull()
    expect(toGeocodingResult(candidate('US', { houseNumber: null, document: street('US', { name: '', locality: [], display: {} }) }), us)).toBeNull()
  })

  it('clamps relevance to 0..1', () => {
    expect(toGeocodingResult(candidate('US', { relevance: 1.4 }), us)!.relevance).toBe(1)
    expect(toGeocodingResult(candidate('US', { relevance: -1 }), us)!.relevance).toBe(0)
  })
})

describe('an estimated house whose postcode is not known (#251)', () => {
  it('shows no postcode instead of the street\'s', () => {
    const result = toGeocodingResult(candidate('NL', { postcode: null }), profileFor('NL')!)!
    expect(result.text).not.toMatch(/\d{4} ?[A-Z]{2}/)
    expect(result.properties.postcode).toBeNull()
    expect(toGeocodingResult(candidate('NL'), profileFor('NL')!)!.properties.postcode).not.toBeNull()
  })
})

describe('places and postcodes', () => {
  it('formats a city as a place', () => {
    const doc: StreetDocument = { id: '1', kind: 'place', name: 'berlin', locality: ['berlin'], country: 'DE', location: { lat: 52.52, lng: 13.4 }, importance: 9, display: { locality: 'Berlin', region: 'Berlin' }, bbox: [13.08, 52.33, 13.76, 52.68] }
    const result = toGeocodingResult({ document: doc, source: 'geonames', relevance: 0.8 }, profileFor('DE')!)!
    expect(result).toMatchObject({ text: 'Berlin, Berlin', placeType: 'place', bbox: [13.08, 52.33, 13.76, 52.68] })
    expect(result.properties).toMatchObject({ name: 'Berlin', type: 'city', street: null, house_number: null, country_code: 'de' })
  })

  it('names the district of a place that shares its name and state with another (#377)', () => {
    const doc: StreetDocument = { id: '1', kind: 'place', name: 'hart', locality: ['hart'], country: 'AT', location: { lat: 47.2, lng: 15.6 }, importance: 8, display: { street: 'Hart', locality: 'Hart', district: 'Weiz', region: 'Styria' } }
    const result = toGeocodingResult({ document: doc, source: 'geonames', relevance: 0.8 }, profileFor('AT')!)!
    expect(result.text).toBe('Hart, Weiz, Styria')
    expect(result.properties).toMatchObject({ name: 'Hart', city: 'Hart', district: 'Weiz', state: 'Styria' })
    const plain = toGeocodingResult({ document: { ...doc, display: { ...doc.display, district: undefined } }, source: 'geonames', relevance: 0.8 }, profileFor('AT')!)!
    expect(plain.text).toBe('Hart, Styria')
    expect(plain.properties).not.toHaveProperty('district')
  })

  it('formats regions and countries without a parent', () => {
    const doc: StreetDocument = { id: '2', kind: 'place', name: 'bayern', locality: [], country: 'DE', location: { lat: 48.9, lng: 11.4 }, importance: 8, display: { locality: 'Bayern', region: 'Bayern' } }
    const result = toGeocodingResult({ document: doc, source: 'geonames', relevance: 0.7, placeType: 'region' }, profileFor('DE')!)!
    expect(result).toMatchObject({ text: 'Bayern', placeType: 'region' })
    expect(result.properties!.type).toBe('region')
  })

  it('formats a postcode area in the country order', () => {
    const doc: StreetDocument = { id: '3', kind: 'postcode', name: 'sw1a', locality: ['london'], country: 'GB', location: { lat: 51.5, lng: -0.14 }, importance: 3, display: { postcode: 'SW1A', locality: 'London' } }
    const result = toGeocodingResult({ document: doc, source: 'os-codepoint', relevance: 0.6 }, profileFor('GB')!)!
    expect(result).toMatchObject({ text: 'London SW1A', placeType: 'postcode' })
    const de: StreetDocument = { id: '4', kind: 'postcode', name: '10115', locality: ['berlin'], country: 'DE', location: { lat: 52.53, lng: 13.38 }, importance: 3, display: { postcode: '10115', locality: 'Berlin' } }
    expect(toGeocodingResult({ document: de, source: 'overture-de', relevance: 0.6 }, profileFor('DE')!)!.text).toBe('10115 Berlin')
  })

  it('includes barangay district when formatting a Philippine POI address (#406)', () => {
    const doc: StreetDocument = {
      id: '900',
      kind: 'poi',
      name: 'greenbelt 5',
      locality: ['makati'],
      region: ['metro manila'],
      postcodes: ['1226'],
      country: 'PH',
      location: { lat: 14.5529, lng: 121.0209 },
      importance: 50,
      category: 'shopping_mall',
      display: {
        name: 'Greenbelt 5',
        number: '6766',
        street: 'Ayala Avenue',
        district: 'Brgy. San Lorenzo',
        locality: 'Makati',
        region: 'Metro Manila',
        postcode: '1226',
      },
    }
    const result = toGeocodingResult({ document: doc, source: 'overture-places-ph', relevance: 0.9 }, profileFor('PH')!)!
    expect(result.text).toBe('Greenbelt 5, 6766 Ayala Avenue, Brgy. San Lorenzo, Makati, Metro Manila 1226')
    expect(result.properties!.district).toBe('Brgy. San Lorenzo')
  })
})

describe('bilingual regions', () => {
  const be = profileFor('BE')!
  const names = { nl: { street: 'Wetstraat', locality: 'Brussel' } }

  it('chooses the display name by request language when the profile has alternates', () => {
    expect(toGeocodingResult(candidate('BE', { names }), be, { language: 'nl-BE' })!.text).toBe('Wetstraat 16, 1000 Brussel')
    expect(toGeocodingResult(candidate('BE', { names }), be, { language: 'nl' })!.properties!.street).toBe('Wetstraat')
  })

  it('keeps the canonical display name for other languages', () => {
    expect(toGeocodingResult(candidate('BE', { names }), be, { language: 'fr-BE' })!.text).toBe('Rue de la Loi 16, 1000 Bruxelles')
    expect(toGeocodingResult(candidate('BE', { names }), be, { language: 'en' })!.text).toBe('Rue de la Loi 16, 1000 Bruxelles')
    expect(toGeocodingResult(candidate('BE', { names }), be)!.text).toBe('Rue de la Loi 16, 1000 Bruxelles')
  })
})

describe('response envelope', () => {
  it('wraps results in rank order with the attribution and drops unusable ones', () => {
    const envelope = formatResults([
      candidate('DE'),
      candidate('US', { document: street('US', { location: { lat: Number.NaN, lng: 0 } }) }),
      candidate('US', { document: street('US', { country: 'BR' }) }),
      candidate('FR'),
    ], 'Contains data from Overture Maps Foundation')
    expect(envelope.attribution).toBe('Contains data from Overture Maps Foundation')
    expect(envelope.results.map(r => r.text)).toEqual(['Hauptstraße 12a, 10115 Berlin', '1 Rue de Rivoli, 75001 Paris'])
  })
})

describe('ts-maps address verifier keys', () => {
  it('carries every property the generic verifier reads, with the types it expects', () => {
    // GeocoderAddressVerifier reads house_number or housenumber, postcode, city, road or street,
    // country_code and state as strings.
    for (const country of PROFILE_COUNTRIES) {
      const props = toGeocodingResult(candidate(country), profileFor(country)!)!.properties as Record<string, unknown>
      for (const key of ['house_number', 'housenumber', 'postcode', 'city', 'road', 'street', 'country_code'])
        expect({ country, key, type: typeof props[key] }).toEqual({ country, key, type: 'string' })
      expect(props.country_code).toBe(country.toLowerCase())
    }
    expect(typeof toGeocodingResult(candidate('US'), profileFor('US')!)!.properties!.state).toBe('string')
  })
})
