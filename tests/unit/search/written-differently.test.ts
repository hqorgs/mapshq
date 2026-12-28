import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { foldText } from '../../../app/Search/normalize'
import { profileFor } from '../../../app/Search/profiles'
import { suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { sampleDocuments } from '../../fixtures/sample'

/** Addresses written in another way than their register's, each with the right town (#363). */

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
let deps: SuggestDeps

/** Typed; and in the register: country, street, town, postcode, house numbers. */
const ROWS: Array<[typed: string, country: string, street: string, town: string, postcode: string, numbers: string[]]> = [
  // Directions and types.
  ['400 Champlain Street, Dieppe', 'CA', 'Champlain Rue', 'Dieppe', 'E1A 1P3', ['400']],
  ['1024 6th St W, Bradenton, FL 34205', 'US', 'West 6th Street', 'Bradenton', '34205', ['1024']],
  ['1502 Nash St N, Wilson, NC 27893', 'US', 'North Nash Street', 'Wilson', '27893', ['1502']],
  ['Ulica Stjepana Radića 6, 43541 Sirač', 'HR', 'Stjepana Radića', 'Sirač', '43541', ['6']],
  // A flat after the house number.
  ['Drobės g. 62-308, Kaunas', 'LT', 'Drobės g.', 'Kaunas', '45181', ['62']],
  ['Svajonės g. 40-205, Klaipėda', 'LT', 'Svajonės g.', 'Klaipėda', '94101', ['40']],
  ['Kopli tn 25-502, Tallinn', 'EE', 'Kopli tn', 'Tallinn', '10412', ['25']],
  ['Kivila tn 17-100, Tallinn', 'EE', 'Kivila tn', 'Tallinn', '13814', ['17']],
  ['Sõle tn 23-3. korrus, Tallinn', 'EE', 'Sõle tn', 'Tallinn', '10614', ['23']],
  ['Matīsa iela 25-1. stāvs, Rīga, LV-1001', 'LV', 'Matīsa iela', 'Rīga', 'LV-1001', ['25']],
  ['Valērijas Seiles iela 4-222.kab, Rīga', 'LV', 'Valērijas Seiles iela', 'Rīga', 'LV-1019', ['4']],
  ['Wagramer Straße 94 DZ Garage 3, 1220 Wien', 'AT', 'Wagramer Straße', 'Wien', '1220', ['94']],
  ['Bahnhofstrasse 18 (Haus A), 8001 Zürich', 'CH', 'Bahnhofstrasse', 'Zürich', '8001', ['18']],
  ['Námestie SNP 477/18 1, 96001 Zvolen', 'SK', 'Námestie SNP', 'Zvolen', '96001', ['477/18']],
  ['Staroměstské nám. 481 /22, 11000 Praha', 'CZ', 'Staroměstské náměstí', 'Praha', '11000', ['481/22']],
  ['Nowomiejska 15 /017, 00-272 Warszawa', 'PL', 'Nowomiejska', 'Warszawa', '00-272', ['15/17']],
  // Short forms.
  ['Chau. de Renaix 55, 7500 Tournai', 'BE', 'Chaussée de Renaix', 'Tournai', '7500', ['55']],
  ['Chau. d\'Ixelles 343, 1050 Ixelles', 'BE', 'Chaussée d\'Ixelles', 'Ixelles', '1050', ['343']],
  ['Sent. du Pied vert 10, 7390 Quaregnon', 'BE', 'Sentier du Pied Vert', 'Quaregnon', '7390', ['10']],
  ['Rue du Ctre 63, 5530 Yvoir', 'BE', 'Rue du Centre', 'Yvoir', '5530', ['63']],
  ['Just. Lipsiusstraat 14, 3000 Leuven', 'BE', 'Justus Lipsiusstraat', 'Leuven', '3000', ['14']],
  ['12 Rte d\'Arlon, 8008 Strassen', 'LU', 'Route d\'Arlon', 'Strassen', '8008', ['12']],
  ['3 Bd Jos Bech, 1212 Luxembourg', 'LU', 'Boulevard Joseph Bech', 'Luxembourg', '1212', ['3']],
  ['10 ZI Um Monkeler, 4149 Schifflange', 'LU', 'Zone Industrielle Um Monkeler', 'Schifflange', '4149', ['10']],
  ['VESTER BOUL 14, 8920 Randers', 'DK', 'Vester Boulevard', 'Randers', '8920', ['14']],
  ['R. Dilonga 12, 02601 Dolný Kubín', 'SK', 'R.Dilonga', 'Dolný Kubín', '02601', ['12']],
  ['M.R. Štefánika 9, 02601 Dolný Kubín', 'SK', 'M. R. Štefánika', 'Dolný Kubín', '02601', ['9']],
  ['4 rue J.M. Jacquard, 69003 Lyon', 'FR', 'Rue J. M. Jacquard', 'Lyon', '69003', ['4']],
  ['Narva t. 5, Tallinn', 'EE', 'Narva tn', 'Tallinn', '10117', ['5']],
  ['ul. Prym. Stefana Wyszyńskiego 7, 15-888 Białystok', 'PL', 'Prymasa Stefana Wyszyńskiego', 'Białystok', '15-888', ['7']],
  ['Rua Poe. Bocage 5, 1600-233 Lisboa', 'PT', 'Rua Poeta Bocage', 'Lisboa', '1600-233', ['5']],
  ['In d. Krummgewann 15, 55597 Wöllstein', 'DE', 'In der Krummgewann', 'Wöllstein', '55597', ['15']],
  ['An d. Springlake 22, 59590 Geseke', 'DE', 'An der Springlake', 'Geseke', '59590', ['22']],
  ['Rechts d. Langen Richtstatt 6, 18273 Güstrow', 'DE', 'Rechts der Langen Richtstatt', 'Güstrow', '18273', ['6']],
  ['u. Zulgstrasse 1, 3613 Heimberg', 'CH', 'Untere Zulgstrasse', 'Heimberg', '3613', ['1']],
  ['Wr. Str. 127, 2700 Wiener Neustadt', 'AT', 'Wiener Straße', 'Wiener Neustadt', '2700', ['127']],
  ['Hda. San Andrés 541, 67267 Juárez', 'MX', 'Hacienda San Andrés', 'Juárez', '67267', ['541']],
  ['División del Nte. 84-B, 59389 La Piedad', 'MX', 'División del Norte', 'La Piedad', '59389', ['84-B']],
  ['Diag. Oriente 12, 67267 Juárez', 'MX', 'Diagonal Oriente', 'Juárez', '67267', ['12']],
  ['Sta. Rosalía 1136, 45525 Tlaquepaque', 'MX', 'Calle Santa Rosalía', 'Tlaquepaque', '45525', ['1136']],
  ['Tr.ª de San Mateo 6, 28004 Madrid', 'ES', 'Travesía de San Mateo', 'Madrid', '28004', ['6']],
  ['124 bis Cr Berriat, 38000 Grenoble', 'FR', 'Cours Berriat', 'Grenoble', '38000', ['124 bis']],
  // An article on one side only.
  ['Cam. de Ronda, 118, 18003 Granada', 'ES', 'Camino Ronda', 'Granada', '18003', ['118']],
  ['Avenida da Hispanidade 91, 36203 Vigo', 'ES', 'Avenida Hispanidade', 'Vigo', '36203', ['91']],
  ['Avd. del Parc 23, 08940 Cornellà de Llobregat', 'ES', 'Avinguda Parc', 'Cornellà de Llobregat', '08940', ['23']],
  // Another type than the register's.
  ['Rúa Emilia Pardo Bazán 42, 15005 A Coruña', 'ES', 'Calle Emilia Pardo Bazán', 'A Coruña', '15005', ['42']],
  ['Rúa Juan Florez 28, A Coruña', 'ES', 'Calle Juan Florez', 'A Coruña', '15004', ['28']],
  ['Av. Isla de Corfú, 2, 03005 Alicante', 'ES', 'Calle Isla de Corfú', 'Alicante', '03005', ['2']],
  ['C. Sierra Tarahumara 129, 76806 San Juan del Río', 'MX', 'Avenida Sierra Tarahumara', 'San Juan del Río', '76806', ['129']],
  ['Località Fontanelle, 101, 84036 Sala Consilina', 'IT', 'Via Fontanelle', 'Sala Consilina', '84036', ['101']],
  ['Via Carlo Alberto 133, 92024 Canicattì', 'IT', 'Viale Carlo Alberto', 'Canicattì', '92024', ['133']],
  ['75 Rue du Mont Saint-Michel, 50220 Courtils', 'FR', 'Route du Mont Saint-Michel', 'Courtils', '50220', ['75']],
  // A first name or title on one side only.
  ['Avenida Alcalde Gómez Laguna 46, 50009 Zaragoza', 'ES', 'Avenida Gómez Laguna', 'Zaragoza', '50009', ['46']],
  ['Via Giuseppe Garibaldi 58, 94015 Piazza Armerina', 'IT', 'Via Garibaldi', 'Piazza Armerina', '94015', ['58']],
  // Numbers in words.
  ['5 Rue des Quatre Vents, 21000 Dijon', 'FR', 'Rue des 4 Vents', 'Dijon', '21000', ['5']],
  ['44 rue des Trois Moulins, 77000 Melun', 'FR', 'Rue des 3 Moulins', 'Melun', '77000', ['44']],
  ['Av. Primeiro de Maio 47, 2710-431 Sintra', 'PT', 'Avenida 1 de Maio', 'Sintra', '2710-431', ['47']],
  ['Piazza Papa Giovanni Paolo II 2, 20900 Monza', 'IT', 'Piazza Papa Giovanni Paolo Secondo', 'Monza', '20900', ['2']],
  ['Piazza Papa Giovanni Paolo Secondo 7, 24040 Boltiere', 'IT', 'Piazza Papa Giovanni Paolo II', 'Boltiere', '24040', ['7']],
]

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const base = sampleDocuments().find(d => d.kind === 'street')!
  await index.createRelease('written')
  const street = (id: string, country: string, shown: string, town: string, postcode: string, importance: number, lat: number) => {
    const { name, alt } = canonicalStreet(shown, profileFor(country)!)
    return { ...base, id, kind: 'street' as const, country, name, name_alt: alt, locality: [foldText(town)], region: [], postcodes: [foldText(postcode).replaceAll(' ', '')], importance, location: { lat, lng: 5 }, display: { street: shown, locality: town, postcode } }
  }
  await index.import('written', [
    ...ROWS.flatMap(([typed, country, shown, town, postcode], i) => {
      // The same name as typed in another town, which is more important.
      const name = typed.split(',')[0]!.replace(/^\d+( bis)? /, '').replace(/ \d.*$/, '')
      return [street(String(i + 1), country, shown, town, postcode, 300_000, 40 + i / 10), street(String(i + 1001), country, name, 'Elsewhere', '99999', 600_000, 50 + i / 10)]
    }),
    // A longer street in Canicattì that matches every typed word of `Via Carlo Alberto 133 Canicattì`, without house 133 (#363).
    street('2001', 'IT', 'Via Generale Carlo Alberto Dalla Chiesa', 'Canicattì', '92024', 500_000, 40.5),
  ])
  await index.activate('written')
  const blobs = new Map([
    ...ROWS.flatMap(([, , , , , numbers], i) => [String(i + 1), String(i + 1001)].map(id => [id, encodeStreet(numbers.map((houseNumber, n) => ({ houseNumber, unit: null, postcode: null, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(40) + n * 100, lngE6: fromDegrees(5) })))] as const)),
    ['2001', encodeStreet([{ houseNumber: '5', unit: null, postcode: null, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(40.5), lngE6: fromDegrees(5) }])],
  ])
  deps = {
    index,
    store: {
      async lookupStreets(refs) {
        return {
          status: 'ok',
          release: 'written',
          streets: refs.map((r) => {
            const found = blobs.get(String(r.id))
            if (!found) return { id: String(r.id), found: false }
            const decoded = decodeStreet(found, ['register'])
            return { id: String(r.id), found: true, addresses: 1, ...(r.houseNumber ? { match: findHouseNumber(decoded, r.houseNumber) } : { entries: decoded.entries }) }
          }),
        }
      },
    },
    attribution: sources => sources.join('; '),
  } as SuggestDeps
})

describe('an address written in another way than the register (#363)', () => {
  ROWS.forEach(([typed, country], i) => {
    it(`finds ${typed}`, async () => {
      const { results } = (await suggest({ q: typed, params: { countries: [country], limit: 5 } as never }, deps, CONFIG)).body
      expect(results[0]?.id).toStartWith(`mhq:address:${i + 1}:`)
      // The house itself, not a point estimated from others.
      expect(results[0]!.properties.accuracy).toBe('rooftop')
    })
  })

  it('finds Viale Carlo Alberto 133 in Canicattì even without a postcode when Via Generale Carlo Alberto Dalla Chiesa exists there (#363)', async () => {
    const canicattiId = ROWS.findIndex(([typed]) => typed.includes('Via Carlo Alberto')) + 1
    for (const q of ['Via Carlo Alberto 133 Canicattì', 'Via Carlo Alberto 133, Canicattì', 'Via Carlo Alberto 133, 92024 Canicattì']) {
      const { results } = (await suggest({ q, params: { countries: ['IT'], limit: 5 } as never }, deps, CONFIG)).body
      expect(results[0]?.id).toBe(`mhq:address:${canicattiId}:133`)
      expect(results[0]!.properties.accuracy).toBe('rooftop')
    }
    // A house that actually lives on Via Generale Carlo Alberto Dalla Chiesa still answers it.
    const onLonger = (await suggest({ q: 'Via Carlo Alberto 5 Canicattì', params: { countries: ['IT'], limit: 5 } as never }, deps, CONFIG)).body.results
    expect(onLonger[0]?.id).toBe('mhq:address:2001:5')
    // A missing house on both streets does not fabricate an address.
    const missing = (await suggest({ q: 'Via Carlo Alberto 999 Canicattì', params: { countries: ['IT'], limit: 5 } as never }, deps, CONFIG)).body.results
    expect(missing[0]?.id).toBe('mhq:street:2001')
  })
})
