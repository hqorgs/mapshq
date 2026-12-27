import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { describe, expect, it } from 'bun:test'
import { placeDocuments } from '../../app/Data/Places'
import { districtName, districtShown } from '../../app/Data/SameNames'
import { streetDocumentProblems, toSearchDocument } from '../../app/Data/StreetDocument'

const place = (id: number, name: string, population = 0, over: Partial<GeoNamesPlace> = {}): GeoNamesPlace =>
  ({ id, name, ascii: name, alternates: [], lat: 47 + id / 100, lng: 15, feature: 'PPL', country: 'AT', admin1: '06', population, timezone: 'Europe/Vienna', ...over })

describe('places of one name (#377)', () => {
  it('writes a district the way people do', () => {
    const names: Array<[string, string | undefined]> = [
      ['Politischer Bezirk Weiz', 'Weiz'], ['Bezirk Uster', 'Uster'], ['Goms District', 'Goms'], ['Okres Trenčín', 'Trenčín'], ['Provincia di Viterbo', 'Viterbo'], ['Provincia de Santa Cruz de Tenerife', 'Santa Cruz de Tenerife'],
      ['Província de Tarragona', 'Tarragona'], ['Province of Asturias', 'Asturias'], ['Provincia da Coruña', 'A Coruña'], ['Town of Makarska', 'Makarska'], ['District of Columbia', 'District of Columbia'], ['Province du Luxembourg', 'Luxembourg'], ['Comuna Zerind', 'Zerind'], ['Oraş Zlatna', 'Zlatna'], ['Gemeente Zutphen', 'Zutphen'], ['Vejle Kommune', 'Vejle'],
      // The kind stays where the name needs it.
      ['Vindelns Kommun', 'Vindelns kommun'], ['Powiat limanowski', 'powiat limanowski'], ['Csornai Járás', 'Csornai járás'], ['Annas pagasts', 'Annas pagasts'], ['Delaware County', 'Delaware County'], ['Landkreis Rosenheim', 'Landkreis Rosenheim'], ['Val-de-Marne', 'Val-de-Marne'],
      // A number tells nobody anything, and neither does another alphabet.
      ['Division No. 11', undefined], ['Antelope Park No. 322', undefined], ['Обштина Земен', undefined],
    ]
    expect(names.map(([name]) => [name, districtShown(name)])).toEqual(names)
    expect(districtName('North Banat', { display: { sr: 'Севернобанатски округ' }, names: [] }, 'sr')).toBe('North Banat')
    expect(districtName('Appenzell Inner Rhodes', { display: { de: 'Appenzell Innerrhoden' }, names: [] }, 'de')).toBe('Appenzell Innerrhoden')
  })

  it('shows the district of all but the best known, and finds each by it', () => {
    const places = [place(1, 'Hart', 5_000), place(2, 'Hart'), place(3, 'Hart'), place(4, 'Weiz', 9_000), place(5, 'Weiz'), place(6, 'Hart', 0, { admin1: '07' }), place(7, 'Gleisdorf')]
    const district: Record<number, string> = { 1: 'Graz-Umgebung', 2: 'Weiz', 3: 'Liezen', 4: 'Weiz', 5: 'Weiz', 6: 'Schwaz', 7: 'Weiz' }
    const { documents, toldApart } = placeDocuments(places, new Map([['AT.06', 'Styria'], ['AT.07', 'Tyrol']]), ['AT'], () => 'geonames-at', undefined, undefined, p => district[p.id])
    const line = (id: number): Array<string | undefined> => {
      const doc = documents.find(d => d.location[0] === 47 + id / 100)!
      expect(streetDocumentProblems(doc)).toEqual([])
      const { display, region } = toSearchDocument(doc)
      return [display!.locality, display!.district, display!.region, ...region!]
    }
    expect(line(1)).toEqual(['Hart', undefined, 'Styria', 'styria', 'graz umgebung'])
    expect(line(2)).toEqual(['Hart', 'Weiz', 'Styria', 'styria', 'weiz'])
    expect(line(3)).toEqual(['Hart', 'Liezen', 'Styria', 'styria', 'liezen'])
    // The seat of its district says nothing by it; the only Hart of Tyrol and a name of its own stay plain.
    expect(line(5)).toEqual(['Weiz', undefined, 'Styria', 'styria'])
    expect(line(6)).toEqual(['Hart', undefined, 'Tyrol', 'tyrol'])
    expect(line(7)).toEqual(['Gleisdorf', undefined, 'Styria', 'styria'])
    expect(toldApart).toBe(2)
  })
})
