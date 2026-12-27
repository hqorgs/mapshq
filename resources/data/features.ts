/**
 * The feature pages (/features and /features/{slug}) and the header's
 * Features menu: one entry per thing MapsHQ does, grouped by the platform's
 * families (resources/data/products.ts), each with the request that runs it
 * and the docs that document it.
 *
 * The words are `feature_pages.*` in locales/*.yml, written out key by key so
 * the locale tests can find every one. The requests are code, the same in
 * every language.
 */
import type { Translator } from '../../app/Support/i18n'

export type FeatureFamilyId = 'maps' | 'search' | 'addresses' | 'routing' | 'location' | 'platform'

export interface Feature {
  slug: string
  family: FeatureFamilyId
  /** A Hugeicons class. */
  icon: string
  /** The page that documents it. */
  docs: string
  /** The request that runs it, as the docs write it. */
  request: string
  name: string
  tagline: string
  body: string
  points: string[]
}

export interface FeatureFamily {
  id: FeatureFamilyId
  icon: string
  title: string
  body: string
  features: Feature[]
}

/** Every feature's path, for the sitemap and the social cards. */
export const FEATURE_SLUGS: readonly string[] = [
  'vector-tiles',
  'map-styles',
  'static-maps',
  'tilequery',
  'offline-extracts',
  'autocomplete',
  'geocoding',
  'reverse-geocoding',
  'places',
  'postcodes',
  'address-verification',
  'batch-geocoding',
  'private-overlays',
  'directions',
  'matrix',
  'isochrones',
  'map-matching',
  'route-optimization',
  'elevation',
  'boundaries',
  'timezones',
  'ip-geolocation',
  'geofencing',
  'datasets',
  'hosted-tilesets',
  'mcp-server',
  'webhooks',
]

export function featuresFor(tr: Translator): Feature[] {
  return [
    {
      slug: 'vector-tiles',
      family: 'maps',
      icon: 'i-hugeicons-layers-01',
      docs: '/docs/api/tiles',
      request: 'GET https://api.mapshq.org/v1/tiles.json?key=mapshq_pk_…',
      name: tr.t('feature_pages.items.vector_tiles.name'),
      tagline: tr.t('feature_pages.items.vector_tiles.tagline'),
      body: tr.t('feature_pages.items.vector_tiles.body'),
      points: [tr.t('feature_pages.items.vector_tiles.point_1'), tr.t('feature_pages.items.vector_tiles.point_2'), tr.t('feature_pages.items.vector_tiles.point_3')],
    },
    {
      slug: 'map-styles',
      family: 'maps',
      icon: 'i-hugeicons-paint-board',
      docs: '/themes',
      request: 'GET https://api.mapshq.org/v1/styles/dark.json?language=de&key=mapshq_pk_…',
      name: tr.t('feature_pages.items.map_styles.name'),
      tagline: tr.t('feature_pages.items.map_styles.tagline'),
      body: tr.t('feature_pages.items.map_styles.body'),
      points: [tr.t('feature_pages.items.map_styles.point_1'), tr.t('feature_pages.items.map_styles.point_2'), tr.t('feature_pages.items.map_styles.point_3')],
    },
    {
      slug: 'static-maps',
      family: 'maps',
      icon: 'i-hugeicons-image-01',
      docs: '/docs/api/static',
      request: 'GET https://api.mapshq.org/v1/static/light/2.35,48.86,12/600x400@2x.png?key=mapshq_pk_…',
      name: tr.t('feature_pages.items.static_maps.name'),
      tagline: tr.t('feature_pages.items.static_maps.tagline'),
      body: tr.t('feature_pages.items.static_maps.body'),
      points: [tr.t('feature_pages.items.static_maps.point_1'), tr.t('feature_pages.items.static_maps.point_2'), tr.t('feature_pages.items.static_maps.point_3')],
    },
    {
      slug: 'tilequery',
      family: 'maps',
      icon: 'i-hugeicons-cursor-pointer-01',
      docs: '/docs/api/tilequery',
      request: 'GET https://api.mapshq.org/v1/tilequery/-122.2585,37.8025?radius=50',
      name: tr.t('feature_pages.items.tilequery.name'),
      tagline: tr.t('feature_pages.items.tilequery.tagline'),
      body: tr.t('feature_pages.items.tilequery.body'),
      points: [tr.t('feature_pages.items.tilequery.point_1'), tr.t('feature_pages.items.tilequery.point_2'), tr.t('feature_pages.items.tilequery.point_3')],
    },
    {
      slug: 'offline-extracts',
      family: 'maps',
      icon: 'i-hugeicons-download-04',
      docs: '/docs/tiles/extracts',
      request: 'POST https://api.mapshq.org/v1/extracts\n{ "region": "LU", "minzoom": 0, "maxzoom": 12 }',
      name: tr.t('feature_pages.items.offline_extracts.name'),
      tagline: tr.t('feature_pages.items.offline_extracts.tagline'),
      body: tr.t('feature_pages.items.offline_extracts.body'),
      points: [tr.t('feature_pages.items.offline_extracts.point_1'), tr.t('feature_pages.items.offline_extracts.point_2'), tr.t('feature_pages.items.offline_extracts.point_3')],
    },
    {
      slug: 'autocomplete',
      family: 'search',
      icon: 'i-hugeicons-text-indent',
      docs: '/docs/api/suggest',
      request: 'GET https://api.mapshq.org/v1/suggest?q=10%20downing&session_token=…',
      name: tr.t('feature_pages.items.autocomplete.name'),
      tagline: tr.t('feature_pages.items.autocomplete.tagline'),
      body: tr.t('feature_pages.items.autocomplete.body'),
      points: [tr.t('feature_pages.items.autocomplete.point_1'), tr.t('feature_pages.items.autocomplete.point_2'), tr.t('feature_pages.items.autocomplete.point_3')],
    },
    {
      slug: 'geocoding',
      family: 'search',
      icon: 'i-hugeicons-search-01',
      docs: '/docs/api/search',
      request: 'GET https://api.mapshq.org/v1/search?q=Friedrichstra%C3%9Fe%2012%2C%20Berlin',
      name: tr.t('feature_pages.items.geocoding.name'),
      tagline: tr.t('feature_pages.items.geocoding.tagline'),
      body: tr.t('feature_pages.items.geocoding.body'),
      points: [tr.t('feature_pages.items.geocoding.point_1'), tr.t('feature_pages.items.geocoding.point_2'), tr.t('feature_pages.items.geocoding.point_3')],
    },
    {
      slug: 'reverse-geocoding',
      family: 'search',
      icon: 'i-hugeicons-location-01',
      docs: '/docs/api/reverse',
      request: 'GET https://api.mapshq.org/v1/reverse?lat=48.8584&lng=2.2945',
      name: tr.t('feature_pages.items.reverse_geocoding.name'),
      tagline: tr.t('feature_pages.items.reverse_geocoding.tagline'),
      body: tr.t('feature_pages.items.reverse_geocoding.body'),
      points: [tr.t('feature_pages.items.reverse_geocoding.point_1'), tr.t('feature_pages.items.reverse_geocoding.point_2'), tr.t('feature_pages.items.reverse_geocoding.point_3')],
    },
    {
      slug: 'places',
      family: 'search',
      icon: 'i-hugeicons-store-01',
      docs: '/docs/api/pois',
      request: 'GET https://api.mapshq.org/v1/suggest?q=louvre&types=poi',
      name: tr.t('feature_pages.items.places.name'),
      tagline: tr.t('feature_pages.items.places.tagline'),
      body: tr.t('feature_pages.items.places.body'),
      points: [tr.t('feature_pages.items.places.point_1'), tr.t('feature_pages.items.places.point_2'), tr.t('feature_pages.items.places.point_3')],
    },
    {
      slug: 'postcodes',
      family: 'search',
      icon: 'i-hugeicons-mail-01',
      docs: '/docs/api/postcodes',
      request: 'GET https://api.mapshq.org/v1/postcodes/gb/SW1A2AA',
      name: tr.t('feature_pages.items.postcodes.name'),
      tagline: tr.t('feature_pages.items.postcodes.tagline'),
      body: tr.t('feature_pages.items.postcodes.body'),
      points: [tr.t('feature_pages.items.postcodes.point_1'), tr.t('feature_pages.items.postcodes.point_2'), tr.t('feature_pages.items.postcodes.point_3')],
    },
    {
      slug: 'address-verification',
      family: 'addresses',
      icon: 'i-hugeicons-location-check-01',
      docs: '/docs/api/verify',
      request: 'POST https://api.mapshq.org/v1/verify\n{ "line": "Friedrichstr. 12", "city": "Berlin", "postalCode": "10117", "country": "DE" }',
      name: tr.t('feature_pages.items.address_verification.name'),
      tagline: tr.t('feature_pages.items.address_verification.tagline'),
      body: tr.t('feature_pages.items.address_verification.body'),
      points: [tr.t('feature_pages.items.address_verification.point_1'), tr.t('feature_pages.items.address_verification.point_2'), tr.t('feature_pages.items.address_verification.point_3')],
    },
    {
      slug: 'batch-geocoding',
      family: 'addresses',
      icon: 'i-hugeicons-file-import',
      docs: '/docs/api/batch',
      request: 'POST https://api.mapshq.org/v1/batch\n{ "rows": ["10 Downing St, London", "1 Rue de Rivoli, Paris"] }',
      name: tr.t('feature_pages.items.batch_geocoding.name'),
      tagline: tr.t('feature_pages.items.batch_geocoding.tagline'),
      body: tr.t('feature_pages.items.batch_geocoding.body'),
      points: [tr.t('feature_pages.items.batch_geocoding.point_1'), tr.t('feature_pages.items.batch_geocoding.point_2'), tr.t('feature_pages.items.batch_geocoding.point_3')],
    },
    {
      slug: 'private-overlays',
      family: 'addresses',
      icon: 'i-hugeicons-user-add-01',
      docs: '/docs/api/overlays',
      request: 'POST https://api.mapshq.org/v1/overlays\n{ "label": "North warehouse", "lat": 52.52, "lng": 13.40 }',
      name: tr.t('feature_pages.items.private_overlays.name'),
      tagline: tr.t('feature_pages.items.private_overlays.tagline'),
      body: tr.t('feature_pages.items.private_overlays.body'),
      points: [tr.t('feature_pages.items.private_overlays.point_1'), tr.t('feature_pages.items.private_overlays.point_2'), tr.t('feature_pages.items.private_overlays.point_3')],
    },
    {
      slug: 'directions',
      family: 'routing',
      icon: 'i-hugeicons-route-01',
      docs: '/docs/api/routing',
      request: 'GET https://api.mapshq.org/v1/directions?origin=52.52,13.38&destination=52.50,13.45&profile=driving',
      name: tr.t('feature_pages.items.directions.name'),
      tagline: tr.t('feature_pages.items.directions.tagline'),
      body: tr.t('feature_pages.items.directions.body'),
      points: [tr.t('feature_pages.items.directions.point_1'), tr.t('feature_pages.items.directions.point_2'), tr.t('feature_pages.items.directions.point_3')],
    },
    {
      slug: 'matrix',
      family: 'routing',
      icon: 'i-hugeicons-grid',
      docs: '/docs/api/routing',
      request: 'POST https://api.mapshq.org/v1/matrix\n{ "origins": [[13.38, 52.52]], "destinations": [[13.45, 52.50], [13.30, 52.48]] }',
      name: tr.t('feature_pages.items.matrix.name'),
      tagline: tr.t('feature_pages.items.matrix.tagline'),
      body: tr.t('feature_pages.items.matrix.body'),
      points: [tr.t('feature_pages.items.matrix.point_1'), tr.t('feature_pages.items.matrix.point_2'), tr.t('feature_pages.items.matrix.point_3')],
    },
    {
      slug: 'isochrones',
      family: 'routing',
      icon: 'i-hugeicons-target-02',
      docs: '/docs/api/routing',
      request: 'GET https://api.mapshq.org/v1/isochrone?center=52.52,13.40&profile=driving&contours=10,20,30',
      name: tr.t('feature_pages.items.isochrones.name'),
      tagline: tr.t('feature_pages.items.isochrones.tagline'),
      body: tr.t('feature_pages.items.isochrones.body'),
      points: [tr.t('feature_pages.items.isochrones.point_1'), tr.t('feature_pages.items.isochrones.point_2'), tr.t('feature_pages.items.isochrones.point_3')],
    },
    {
      slug: 'map-matching',
      family: 'routing',
      icon: 'i-hugeicons-gps-02',
      docs: '/docs/api/routing',
      request: 'POST https://api.mapshq.org/v1/match\n{ "coordinates": [[13.381, 52.521], [13.385, 52.519], [13.390, 52.518]] }',
      name: tr.t('feature_pages.items.map_matching.name'),
      tagline: tr.t('feature_pages.items.map_matching.tagline'),
      body: tr.t('feature_pages.items.map_matching.body'),
      points: [tr.t('feature_pages.items.map_matching.point_1'), tr.t('feature_pages.items.map_matching.point_2'), tr.t('feature_pages.items.map_matching.point_3')],
    },
    {
      slug: 'route-optimization',
      family: 'routing',
      icon: 'i-hugeicons-sort-by-down-01',
      docs: '/docs/api/routing',
      request: 'POST https://api.mapshq.org/v1/optimize\n{ "stops": [[13.38, 52.52], [13.45, 52.50], [13.30, 52.48], [13.41, 52.55]] }',
      name: tr.t('feature_pages.items.route_optimization.name'),
      tagline: tr.t('feature_pages.items.route_optimization.tagline'),
      body: tr.t('feature_pages.items.route_optimization.body'),
      points: [tr.t('feature_pages.items.route_optimization.point_1'), tr.t('feature_pages.items.route_optimization.point_2'), tr.t('feature_pages.items.route_optimization.point_3')],
    },
    {
      slug: 'elevation',
      family: 'routing',
      icon: 'i-hugeicons-mountain',
      docs: '/docs/api/routing',
      request: 'POST https://api.mapshq.org/v1/elevation\n{ "points": [[11.39, 47.26], [11.42, 47.21]] }',
      name: tr.t('feature_pages.items.elevation.name'),
      tagline: tr.t('feature_pages.items.elevation.tagline'),
      body: tr.t('feature_pages.items.elevation.body'),
      points: [tr.t('feature_pages.items.elevation.point_1'), tr.t('feature_pages.items.elevation.point_2'), tr.t('feature_pages.items.elevation.point_3')],
    },
    {
      slug: 'boundaries',
      family: 'location',
      icon: 'i-hugeicons-border-full',
      docs: '/docs/api/boundaries',
      request: 'GET https://api.mapshq.org/v1/boundaries?lat=48.8606&lng=2.3376',
      name: tr.t('feature_pages.items.boundaries.name'),
      tagline: tr.t('feature_pages.items.boundaries.tagline'),
      body: tr.t('feature_pages.items.boundaries.body'),
      points: [tr.t('feature_pages.items.boundaries.point_1'), tr.t('feature_pages.items.boundaries.point_2'), tr.t('feature_pages.items.boundaries.point_3')],
    },
    {
      slug: 'timezones',
      family: 'location',
      icon: 'i-hugeicons-time-zone',
      docs: '/docs/api/timezone',
      request: 'GET https://api.mapshq.org/v1/timezone?lat=40.71&lng=-74.00',
      name: tr.t('feature_pages.items.timezones.name'),
      tagline: tr.t('feature_pages.items.timezones.tagline'),
      body: tr.t('feature_pages.items.timezones.body'),
      points: [tr.t('feature_pages.items.timezones.point_1'), tr.t('feature_pages.items.timezones.point_2'), tr.t('feature_pages.items.timezones.point_3')],
    },
    {
      slug: 'ip-geolocation',
      family: 'location',
      icon: 'i-hugeicons-internet',
      docs: '/docs/api/ip',
      request: 'GET https://api.mapshq.org/v1/ip/8.8.8.8',
      name: tr.t('feature_pages.items.ip_geolocation.name'),
      tagline: tr.t('feature_pages.items.ip_geolocation.tagline'),
      body: tr.t('feature_pages.items.ip_geolocation.body'),
      points: [tr.t('feature_pages.items.ip_geolocation.point_1'), tr.t('feature_pages.items.ip_geolocation.point_2'), tr.t('feature_pages.items.ip_geolocation.point_3')],
    },
    {
      slug: 'geofencing',
      family: 'location',
      icon: 'i-hugeicons-fence',
      docs: '/docs/api/data-platform',
      request: 'POST https://api.mapshq.org/v1/geofences/evaluate\n{ "subject": "van-12", "lat": 52.52, "lng": 13.40 }',
      name: tr.t('feature_pages.items.geofencing.name'),
      tagline: tr.t('feature_pages.items.geofencing.tagline'),
      body: tr.t('feature_pages.items.geofencing.body'),
      points: [tr.t('feature_pages.items.geofencing.point_1'), tr.t('feature_pages.items.geofencing.point_2'), tr.t('feature_pages.items.geofencing.point_3')],
    },
    {
      slug: 'datasets',
      family: 'platform',
      icon: 'i-hugeicons-database-01',
      docs: '/docs/api/data-platform',
      request: 'POST https://api.mapshq.org/v1/datasets/ds_…/import\n{ "type": "FeatureCollection", "features": [ … ] }',
      name: tr.t('feature_pages.items.datasets.name'),
      tagline: tr.t('feature_pages.items.datasets.tagline'),
      body: tr.t('feature_pages.items.datasets.body'),
      points: [tr.t('feature_pages.items.datasets.point_1'), tr.t('feature_pages.items.datasets.point_2'), tr.t('feature_pages.items.datasets.point_3')],
    },
    {
      slug: 'hosted-tilesets',
      family: 'platform',
      icon: 'i-hugeicons-layers-02',
      docs: '/docs/api/data-platform',
      request: 'POST https://api.mapshq.org/v1/tilesets\n{ "dataset_id": "ds_…", "name": "stores", "minzoom": 4, "maxzoom": 14 }',
      name: tr.t('feature_pages.items.hosted_tilesets.name'),
      tagline: tr.t('feature_pages.items.hosted_tilesets.tagline'),
      body: tr.t('feature_pages.items.hosted_tilesets.body'),
      points: [tr.t('feature_pages.items.hosted_tilesets.point_1'), tr.t('feature_pages.items.hosted_tilesets.point_2'), tr.t('feature_pages.items.hosted_tilesets.point_3')],
    },
    {
      slug: 'mcp-server',
      family: 'platform',
      icon: 'i-hugeicons-ai-brain-01',
      docs: '/docs/guides/mcp',
      request: '{\n  "mcpServers": {\n    "mapshq": { "url": "https://api.mapshq.org/v1/mcp", "headers": { "X-MapsHQ-Key": "mapshq_sk_…" } }\n  }\n}',
      name: tr.t('feature_pages.items.mcp_server.name'),
      tagline: tr.t('feature_pages.items.mcp_server.tagline'),
      body: tr.t('feature_pages.items.mcp_server.body'),
      points: [tr.t('feature_pages.items.mcp_server.point_1'), tr.t('feature_pages.items.mcp_server.point_2'), tr.t('feature_pages.items.mcp_server.point_3')],
    },
    {
      slug: 'webhooks',
      family: 'platform',
      icon: 'i-hugeicons-webhook',
      docs: '/docs/api/webhooks',
      request: 'POST https://your-app.example/hooks/mapshq\n{ "type": "batch.completed", "data": { … } }',
      name: tr.t('feature_pages.items.webhooks.name'),
      tagline: tr.t('feature_pages.items.webhooks.tagline'),
      body: tr.t('feature_pages.items.webhooks.body'),
      points: [tr.t('feature_pages.items.webhooks.point_1'), tr.t('feature_pages.items.webhooks.point_2'), tr.t('feature_pages.items.webhooks.point_3')],
    },
  ]
}

/** The features grouped by family, in the platform's order, with each family's title and summary. */
export function featureFamiliesFor(tr: Translator): FeatureFamily[] {
  const features = featuresFor(tr)
  const families: Array<Omit<FeatureFamily, 'features'>> = [
    { id: 'maps', icon: 'i-hugeicons-maps', title: tr.t('home.products.maps_title'), body: tr.t('home.products.maps_body') },
    { id: 'search', icon: 'i-hugeicons-search-01', title: tr.t('home.products.search_title'), body: tr.t('home.products.search_body') },
    { id: 'addresses', icon: 'i-hugeicons-location-check-01', title: tr.t('home.products.addresses_title'), body: tr.t('home.products.addresses_body') },
    { id: 'routing', icon: 'i-hugeicons-route-01', title: tr.t('home.products.routing_title'), body: tr.t('home.products.routing_body') },
    { id: 'location', icon: 'i-hugeicons-gps-01', title: tr.t('home.products.location_title'), body: tr.t('home.products.location_body') },
    { id: 'platform', icon: 'i-hugeicons-database-01', title: tr.t('home.products.platform_title'), body: tr.t('home.products.platform_body') },
  ]
  return families.map(family => ({ ...family, features: features.filter(feature => feature.family === family.id) }))
}

/** One feature by its slug, or null. */
export function featureFor(tr: Translator, slug: string): Feature | null {
  return featuresFor(tr).find(feature => feature.slug === slug) ?? null
}
