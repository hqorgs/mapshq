/**
 * JSON schemas of the `/v1` result body, for the OpenAPI document (#65).
 *
 * They describe `ResultEnvelope` and `MapsHqResult` (app/Search/types.ts) as
 * app/Search/format.ts builds them. `properties` stays open: ADR 0004 lets
 * new keys appear within `/v1`, and `include=timezone,boundaries` adds its
 * own. tests/unit/search/result-schema.test.ts checks formatted results
 * against these, so a key added to the formatter without a line here fails.
 */

const nullableString = (description: string) => ({ type: ['string', 'null'], description })

export const RESULT_PROPERTIES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  description: 'Address parts under the keys ts-maps reads, plus MapsHQ\'s id, confidence, accuracy and source. New keys may be added within /v1.',
  additionalProperties: true,
  properties: {
    id: { type: 'string', description: 'The stable id, for `GET /v1/retrieve/{id}` (#58).' },
    name: nullableString('The place, postcode or point of interest the result names; `null` for an address or street, whose parts are in `street` and `house_number`.'),
    type: { type: 'string', description: '`house`, `street`, `city`, `postcode`, `region`, `district` or `country`; for a point of interest, its category (or `poi`); `category` for a category suggestion; the input kind for a typed coordinate or plus code.' },
    house_number: nullableString('The house number with any suffix.'),
    housenumber: nullableString('Same as `house_number`, under the Photon key.'),
    street: nullableString('The street name.'),
    road: nullableString('Same as `street`, under the Nominatim key.'),
    unit: nullableString('The unit, flat or suite, where the data has one.'),
    postcode: nullableString('The postcode in its national format.'),
    city: nullableString('The locality.'),
    district: { type: 'string', description: 'The district, county or municipality of a town or village whose name and state another place shares, so that the two can be told apart. Absent everywhere else.' },
    state: nullableString('The region, state or province.'),
    country_code: { type: ['string', 'null'], description: 'ISO 3166-1 alpha-2, lower case; `null` for a typed coordinate outside every country.', pattern: '^[a-z]{2}$' },
    confidence: { type: 'string', enum: ['rooftop', 'interpolated', 'street'], description: 'How precisely an address or street was resolved. Absent for places.' },
    accuracy: { type: 'string', description: 'The finer location quality: `rooftop`, `entrance`, `parcel`, `range`, `interpolated`, `nearest` (the street, at its known house nearest to the number typed) or `centroid`. New values may be added within /v1.' },
    source: { type: 'string', description: 'The data source\'s slug; `GET /v1/attribution` lists them with their licences.' },
    category: { type: 'string', description: 'A point of interest\'s primary category.' },
    categories: { type: 'array', items: { type: 'string' }, description: 'All of a point of interest\'s categories.' },
    suggestion_kind: { type: 'string', description: '`category` when the suggestion is a category to search (`GET /v1/categories`), not a place.' },
    input_kind: { type: 'string', description: 'For a typed coordinate or plus code: which one was recognised (#150).' },
    plus_code: nullableString('The Open Location Code of a typed coordinate or plus code (#150).'),
    near: { type: 'string', description: 'For a typed coordinate or plus code: the place it is named after.' },
    near_meters: { type: 'integer', description: 'How far `near` is from the point, in metres.' },
    permanent: { type: 'boolean', description: '`true` on results a permanent-storage key may keep (#144).' },
    timezone: nullableString('The IANA time zone, with `include=timezone`.'),
    boundaries: { type: ['array', 'null'], items: { type: 'object' }, description: 'The administrative areas containing the point, country first, with `include=boundaries`; `null` where the release has no boundary index.' },
  },
}

export const RESULT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  description: 'A ts-maps `GeocodingResult` with the stable id alongside.',
  required: ['text', 'center'],
  properties: {
    id: { type: 'string', description: 'The stable id (#58); the same as `properties.id`.' },
    text: { type: 'string', description: 'The display string, formatted for the result\'s country.' },
    center: {
      type: 'object',
      required: ['lat', 'lng'],
      properties: { lat: { type: 'number', minimum: -90, maximum: 90 }, lng: { type: 'number', minimum: -180, maximum: 180 } },
    },
    bbox: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '`[west, south, east, north]` for results with an extent.' },
    placeType: { type: 'string', enum: ['address', 'place', 'postcode', 'region', 'district', 'country', 'poi'] },
    relevance: { type: 'number', minimum: 0, maximum: 1 },
    properties: RESULT_PROPERTIES_SCHEMA,
  },
}

export const RESULT_ENVELOPE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['results', 'attribution'],
  properties: {
    results: { type: 'array', items: RESULT_SCHEMA, description: 'In rank order.' },
    attribution: { type: 'string', description: 'Credit lines for the data behind the results (#44). Show it wherever the results are shown.' },
    storage: { type: 'string', enum: ['temporary', 'permanent'], description: 'Whether the results may be stored indefinitely (#144).' },
    debug: { type: 'object', description: 'The ranking breakdown, with `debug=1` on a key that may see it.' },
  },
}
