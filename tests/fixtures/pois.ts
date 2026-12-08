import type { PoiRow } from '../../app/Data/Pois'
import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { toPoiDocument } from '../../app/Data/Pois'

/** Four Overture places as POI documents (#145): the Louvre, a metro station by it, and two cafés of one name in Paris and Lyon. */
export const place = (over: Partial<PoiRow>): PoiRow => ({
  id: 'gers-louvre',
  name: 'Musée du Louvre',
  alt_names: ['Louvre Museum'],
  brand: null,
  category: 'museum',
  path: ['arts_and_entertainment', 'museum'],
  confidence: 0.99,
  sources: 3,
  street_line: 'Rue de Rivoli',
  locality: 'Paris',
  postcode: '75001',
  region: 'Île-de-France',
  country: 'FR',
  lat: 48.8606,
  lng: 2.3376,
  ...over,
})

export const POIS: StreetImportDocument[] = [
  toPoiDocument(place({}), 'FR')!,
  toPoiDocument(place({ id: 'gers-flore', name: 'Café de Flore', alt_names: [], category: 'cafe', path: ['food_and_drink', 'casual_eatery', 'cafe'], confidence: 0.9, sources: 2, street_line: '172 Boulevard Saint-Germain', postcode: '75006', lat: 48.8541, lng: 2.3326 }), 'FR')!,
  toPoiDocument(place({ id: 'gers-tuileries', name: 'Louvre Rivoli', alt_names: [], category: 'metro_station', path: ['travel_and_transportation', 'ground_transport_facility_or_service', 'rail_facility_or_service', 'metro_station'], confidence: 0.8, sources: 1, street_line: null, lat: 48.8608, lng: 2.3409 }), 'FR')!,
  toPoiDocument(place({ id: 'gers-flore-lyon', name: 'Café de Flore', alt_names: [], category: 'cafe', path: ['food_and_drink', 'casual_eatery', 'cafe'], confidence: 0.7, sources: 1, street_line: '3 Place Bellecour', locality: 'Lyon', postcode: '69002', region: 'Auvergne-Rhône-Alpes', lat: 45.7578, lng: 4.832 }), 'FR')!,
]
