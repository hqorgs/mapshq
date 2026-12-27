/**
 * The platform as the homepage lists it: every family of `/v1` endpoints in
 * routes/v1.ts, each item with the request that serves it and the docs page
 * that documents it, linking to its feature page (resources/data/features.ts). Terrain, satellite imagery and traffic are left out
 * until their sources are decided (#166, #167, #179).
 *
 * The words are `home.products.*` in locales/*.yml, written out key by key so
 * the locale tests can find every one.
 */
import type { Translator } from '../../app/Support/i18n'

export interface ProductItem {
  name: string
  /** The request, as the API reference writes it. */
  request: string
  href: string
}

export interface ProductFamily {
  id: string
  icon: string
  title: string
  body: string
  items: ProductItem[]
}

export function productFamiliesFor(tr: Translator): ProductFamily[] {
  return [
    {
      id: 'maps',
      icon: 'i-hugeicons-maps',
      title: tr.t('home.products.maps_title'),
      body: tr.t('home.products.maps_body'),
      items: [
        { name: tr.t('home.products.maps_tiles'), request: 'GET /v1/tiles.json', href: '/features/vector-tiles' },
        { name: tr.t('home.products.maps_styles'), request: 'GET /v1/styles/{style}.json', href: '/features/map-styles' },
        { name: tr.t('home.products.maps_static'), request: 'GET /v1/static/{style}/{position}/{size}', href: '/features/static-maps' },
        { name: tr.t('home.products.maps_tilequery'), request: 'GET /v1/tilequery/{lng},{lat}', href: '/features/tilequery' },
        { name: tr.t('home.products.maps_extracts'), request: 'POST /v1/extracts', href: '/features/offline-extracts' },
      ],
    },
    {
      id: 'search',
      icon: 'i-hugeicons-search-01',
      title: tr.t('home.products.search_title'),
      body: tr.t('home.products.search_body'),
      items: [
        { name: tr.t('home.products.search_suggest'), request: 'GET /v1/suggest', href: '/features/autocomplete' },
        { name: tr.t('home.products.search_search'), request: 'GET /v1/search', href: '/features/geocoding' },
        { name: tr.t('home.products.search_reverse'), request: 'GET /v1/reverse', href: '/features/reverse-geocoding' },
        { name: tr.t('home.products.search_pois'), request: 'types=poi', href: '/features/places' },
        { name: tr.t('home.products.search_postcodes'), request: 'GET /v1/postcodes/{country}/{code}', href: '/features/postcodes' },
      ],
    },
    {
      id: 'addresses',
      icon: 'i-hugeicons-location-check-01',
      title: tr.t('home.products.addresses_title'),
      body: tr.t('home.products.addresses_body'),
      items: [
        { name: tr.t('home.products.addresses_verify'), request: 'POST /v1/verify', href: '/features/address-verification' },
        { name: tr.t('home.products.addresses_batch'), request: 'POST /v1/batch', href: '/features/batch-geocoding' },
        { name: tr.t('home.products.addresses_bulk'), request: 'POST /v1/geocode/bulk', href: '/features/batch-geocoding' },
        { name: tr.t('home.products.addresses_overlays'), request: 'POST /v1/overlays', href: '/features/private-overlays' },
      ],
    },
    {
      id: 'routing',
      icon: 'i-hugeicons-route-01',
      title: tr.t('home.products.routing_title'),
      body: tr.t('home.products.routing_body'),
      items: [
        { name: tr.t('home.products.routing_directions'), request: 'GET /v1/directions', href: '/features/directions' },
        { name: tr.t('home.products.routing_matrix'), request: 'POST /v1/matrix', href: '/features/matrix' },
        { name: tr.t('home.products.routing_isochrone'), request: 'GET /v1/isochrone', href: '/features/isochrones' },
        { name: tr.t('home.products.routing_match'), request: 'POST /v1/match', href: '/features/map-matching' },
        { name: tr.t('home.products.routing_optimize'), request: 'POST /v1/optimize', href: '/features/route-optimization' },
        { name: tr.t('home.products.routing_elevation'), request: 'GET /v1/elevation', href: '/features/elevation' },
      ],
    },
    {
      id: 'location',
      icon: 'i-hugeicons-gps-01',
      title: tr.t('home.products.location_title'),
      body: tr.t('home.products.location_body'),
      items: [
        { name: tr.t('home.products.location_boundaries'), request: 'GET /v1/boundaries', href: '/features/boundaries' },
        { name: tr.t('home.products.location_timezone'), request: 'GET /v1/timezone', href: '/features/timezones' },
        { name: tr.t('home.products.location_ip'), request: 'GET /v1/ip', href: '/features/ip-geolocation' },
        { name: tr.t('home.products.location_geofences'), request: 'POST /v1/geofences/evaluate', href: '/features/geofencing' },
      ],
    },
    {
      id: 'platform',
      icon: 'i-hugeicons-database-01',
      title: tr.t('home.products.platform_title'),
      body: tr.t('home.products.platform_body'),
      items: [
        { name: tr.t('home.products.platform_datasets'), request: 'POST /v1/datasets', href: '/features/datasets' },
        { name: tr.t('home.products.platform_tilesets'), request: 'POST /v1/tilesets', href: '/features/hosted-tilesets' },
        { name: tr.t('home.products.platform_mcp'), request: 'POST /v1/mcp', href: '/features/mcp-server' },
        { name: tr.t('home.products.platform_webhooks'), request: 'batch.completed, quota.exceeded, …', href: '/features/webhooks' },
      ],
    },
  ]
}

/** The showcase map's scenes: where the camera goes and what each one says. */
export interface ShowcaseScene {
  id: string
  label: string
  title: string
  body: string
  /** One request or line of code that does what the scene shows. */
  code: string
  center: [number, number]
  zoom: number
  pitch: number
  bearing: number
  spin?: boolean
}

export function showcaseScenesFor(tr: Translator): ShowcaseScene[] {
  return [
    {
      id: 'globe',
      label: tr.t('home.showcase.globe_label'),
      title: tr.t('home.showcase.globe_title'),
      body: tr.t('home.showcase.globe_body'),
      code: `new Map('map', { projection: 'globe', style: styles.mapshq({ key }) })`,
      center: [44, -42],
      zoom: 2.3,
      pitch: 0,
      bearing: 0,
      spin: true,
    },
    {
      id: 'city',
      label: tr.t('home.showcase.city_label'),
      title: tr.t('home.showcase.city_title'),
      body: tr.t('home.showcase.city_body'),
      code: `map.flyTo([40.754, -73.983], 15.9, { pitch: 58, bearing: -32 })`,
      center: [40.7536, -73.9832],
      zoom: 15.9,
      pitch: 58,
      bearing: -32,
    },
    {
      id: 'streets',
      label: tr.t('home.showcase.streets_label'),
      title: tr.t('home.showcase.streets_title'),
      body: tr.t('home.showcase.streets_body'),
      code: 'GET /v1/tilequery/-0.1246,51.5007?radius=50',
      center: [51.5007, -0.1246],
      zoom: 16,
      pitch: 48,
      bearing: 20,
    },
    {
      id: 'styles',
      label: tr.t('home.showcase.styles_label'),
      title: tr.t('home.showcase.styles_title'),
      body: tr.t('home.showcase.styles_body'),
      code: `styles.mapshq({ key, theme: 'dark' })`,
      center: [48.8560, 2.3430],
      zoom: 15.4,
      pitch: 56,
      bearing: 24,
    },
    {
      id: 'static',
      label: tr.t('home.showcase.static_label'),
      title: tr.t('home.showcase.static_title'),
      body: tr.t('home.showcase.static_body'),
      code: 'GET /v1/static/light/-79.3832,43.6532,14/600x400@2x.png',
      center: [43.6450, -79.3800],
      zoom: 14.8,
      pitch: 48,
      bearing: -18,
    },
  ]
}
