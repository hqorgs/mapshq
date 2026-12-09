import { config } from '@stacksjs/config'
import { route } from '@stacksjs/router'

/**
 * The public API, v1 (ADR 0004). Every route here is mounted under `/v1`
 * by the `v1` entry in `app/Routes.ts`, and needs an API key with the
 * route's scope and is limited per key (#74); preflight requests pass.
 * `meter:` names what a successful request counts against (#75) and admits
 * it against the team's monthly allowance before the action runs (#80); a
 * suggest or retrieve (`,suggest`, `,retrieve`) with a `session_token` counts
 * as its session instead, and one inside a session costs nothing.
 * `enumeration:` feeds scraping detection (#67) once a request is answered.
 * `pois` refuses points of interest (`types=poi`, a `categories=` filter, or
 * retrieving one) from plans without them (#145, #151).
 * `planFeature:` opens a route only to plans with that config/saas.ts
 * feature, refusing others with 403 `plan_not_entitled` before metering.
 * Attribution is free. Unkeyed monitor probes see 401, so the routes that
 * can be asked without parameters tell StatusHQ to expect exactly that (#106).
 */

// Public typeahead & retrieve: work with an API key like every `/v1` route, or
// keyless for a shared hourly allowance per IP (`config.mapshq.suggest.public.perHour`)
// that prompts sign-up on 429.
route.group({ middleware: ['cors', 'mapsKey:geocode,optional', 'region', 'throttle:v1'] }, () => {
  route.get('/suggest', 'Actions/Geocode/SuggestAction').middleware(['pois', 'meter:geocode_requests,suggest', 'enumeration:suggest']).monitor({ expect: [200] })
  route.get('/retrieve/{id}', 'Actions/Geocode/RetrieveAction').middleware(['permanent', 'pois', 'meter:geocode_requests,retrieve', 'enumeration:retrieve'])
})

route.group({ middleware: ['cors', 'mapsKey:geocode', 'region', 'throttle:v1'] }, () => {
  route.get('/search', 'Actions/Geocode/SearchAction').middleware(['permanent', 'pois', 'meter:geocode_requests', 'enumeration:search']).monitor({ expect: [401] })
  route.get('/reverse', 'Actions/Geocode/ReverseAction').middleware(['pois', 'meter:reverse_requests', 'enumeration:reverse']).monitor({ expect: [401] })
  route.get('/attribution', 'Actions/Geocode/AttributionAction').monitor({ expect: [401] })
  route.get('/categories', 'Actions/Geocode/CategoriesAction').monitor({ expect: [401] })
  route.get('/postcodes/{country}/{code}', 'Actions/Lookup/PostcodeAction').middleware(['meter:postcode_requests', 'enumeration:postcode'])
  route.get('/timezone', 'Actions/Lookup/TimezoneAction').middleware(['meter:timezone_requests']).monitor({ expect: [401] })
  route.get('/boundaries', 'Actions/Lookup/BoundariesAction').middleware(['meter:boundary_requests']).monitor({ expect: [401] })
  route.get('/boundaries/{id}', 'Actions/Boundaries/ShowBoundaryAction').middleware(['meter:boundary_requests'])
  route.get('/boundaries/{id}/geojson', 'Actions/Boundaries/ShowBoundaryAction').middleware(['meter:boundary_requests'])
  // IP geolocation (#157): plans with the `ipGeolocation` feature; refused before metering otherwise.
  route.get('/ip', 'Actions/Lookup/IpAction').middleware(['planFeature:ipGeolocation', 'meter:ip_requests']).monitor({ expect: [401] })
  route.get('/ip/{address}', 'Actions/Lookup/IpAction').middleware(['planFeature:ipGeolocation', 'meter:ip_requests'])
  route.post('/geocode/bulk', 'Actions/Geocode/BulkGeocodeAction').middleware(['idempotent', 'permanent', 'meter:geocode_requests']).maxBodySize(config.mapshq.bulk.maxBodyBytes).skipCsrf()
  route.post('/mcp', 'Actions/Mcp/McpAction').middleware(['meter:geocode_requests']).skipCsrf()
})

// Address verification (ADR 0004): secret keys with `verify` scope; metered per request.
// Bodies are capped per route (#66): larger ones are refused with 413 before the action runs.
route.group({ middleware: ['cors', 'mapsKey:verify', 'region', 'throttle:v1'] }, () => {
  route.post('/verify', 'Actions/Geocode/VerifyAction').middleware(['permanent', 'meter:verify_requests']).maxBodySize(config.mapshq.verify.maxBodyBytes).skipCsrf()
  route.post('/verify/bulk', 'Actions/Geocode/BulkVerifyAction').middleware(['idempotent', 'permanent', 'meter:verify_requests']).maxBodySize(config.mapshq.bulk.maxBodyBytes).skipCsrf()
})

// Asynchronous batch geocoding (ADR 0004): secret keys with `batch` scope; submit metered per row.
route.group({ middleware: ['cors', 'mapsKey:batch', 'region', 'throttle:v1'] }, () => {
  route.post('/batch', 'Actions/Geocode/BatchCreateAction').middleware(['idempotent', 'permanent', 'meter:batch_rows']).maxBodySize(config.mapshq.batch.maxBodyBytes).skipCsrf()
  route.get('/batch/{id}', 'Actions/Geocode/BatchStatusAction')
  route.get('/batch/{id}/results', 'Actions/Geocode/BatchResultsAction')
  route.delete('/batch/{id}', 'Actions/Geocode/BatchCancelAction').skipCsrf()
})

// TileJSON descriptor (ADR 0004): keys with `tiles` scope; points to tiles.mapshq.org.
// Tilequery (#168): features at a point from the same tiles, metered per request.
route.group({ middleware: ['cors', 'mapsKey:tiles', 'region', 'throttle:v1'] }, () => {
  route.get('/tiles.json', 'Actions/Geocode/TilesJsonAction').monitor({ expect: [401] })
  route.get('/terrain.json', 'Actions/Tiles/TerrainJsonAction').monitor({ expect: [401] })
  route.get('/tilequery/{coordinates}', 'Actions/Tiles/TilequeryAction').middleware(['meter:tilequery_requests'])
  route.get('/styles', 'Actions/Styles/ListStylesAction').monitor({ expect: [401] })
  route.get('/styles/{spec}', 'Actions/Styles/ShowStyleAction')
  route.get('/styles/{owner}/{spec}', 'Actions/Styles/ShowCustomStyleAction')
  route.get('/static/{style}/{position}/{size}', 'Actions/Static/RenderStaticMapAction').middleware(['meter:tilequery_requests'])
  route.post('/extracts', 'Actions/Extract/CreateExtractAction').middleware(['idempotent']).skipCsrf()
  route.get('/extracts/{id}', 'Actions/Extract/ShowExtractAction')
})

// Static map assets (#163 glyphs, #164 sprites), hosted drop-in script (#131), API discovery/OpenAPI, signed extracts (#171), and signed exports (#185).
route.group({ middleware: ['cors'] }, () => {
  route.get('/', 'Actions/Meta/ApiDiscoveryAction').monitor({ expect: [200] })
  route.get('/openapi.json', 'Actions/Meta/OpenApiSpecAction').monitor({ expect: [200] })
  route.get('/fonts/{fontstack}/{range}', 'Actions/Tiles/ServeGlyphsAction')
  route.get('/sprites/{version}/{file}', 'Actions/Tiles/ServeSpritesAction')
  route.get('/autocomplete.js', 'Actions/Tiles/ServeAutocompleteScriptAction')
  route.get('/autocomplete/{version}', 'Actions/Tiles/ServeAutocompleteScriptAction')
  route.get('/extracts/{id}/download', 'Actions/Extract/DownloadExtractAction')
  route.get('/exports/{id}/download', 'Actions/Exports/DownloadExportAction')
})

// Short-lived client token minting: secret keys only; returns a signed `mapshq_tok_...` token.
route.group({ middleware: ['cors', 'mapsKey', 'region', 'throttle:v1'] }, () => {
  route.post('/tokens', 'Actions/Auth/CreateClientTokenAction').skipCsrf()
})

// Usage (#83) and Data Exports (#185): secret keys with `usage:read`.
route.group({ middleware: ['cors', 'mapsKey:usage:read', 'region', 'throttle:v1'] }, () => {
  route.get('/usage', 'Actions/Usage/UsageAction').monitor({ expect: [401] })
  route.post('/exports', 'Actions/Exports/ExportsAction').middleware(['idempotent']).skipCsrf()
  route.get('/exports/{id}', 'Actions/Exports/ExportsAction')
})

// Private per-project address overlays (#153): secret keys only; never metered.
route.group({ prefix: '/overlays', middleware: ['cors', 'mapsKey:geocode', 'region', 'throttle:v1'] }, () => {
  route.get('/', 'Actions/Overlay/ListOverlaysAction')
  route.post('/', 'Actions/Overlay/CreateOverlayAction').middleware(['idempotent']).skipCsrf()
  route.post('/import', 'Actions/Overlay/ImportOverlaysAction').middleware(['idempotent']).skipCsrf()
  route.patch('/{id}', 'Actions/Overlay/UpdateOverlayAction').skipCsrf()
  route.delete('/{id}', 'Actions/Overlay/DeleteOverlayAction').skipCsrf()
})

// Address corrections feedback (#152): tight per-key cap enforced in SubmitCorrectionAction; never metered.
route.group({ middleware: ['cors', 'mapsKey:geocode', 'region', 'throttle:v1'] }, () => {
  route.post('/feedback', 'Actions/Feedback/SubmitCorrectionAction').skipCsrf()
})

// Routing & navigation APIs (#173–#180, ADR 0006): driving/walking/cycling directions,
// matrix, isochrone, map matching, route optimization, and elevation.
route.group({ middleware: ['cors', 'mapsKey:routing', 'region', 'throttle:v1'] }, () => {
  route.get('/directions', 'Actions/Routing/DirectionsAction').middleware(['meter:directions']).monitor({ expect: [401] })
  route.post('/directions', 'Actions/Routing/DirectionsAction').middleware(['meter:directions']).skipCsrf()
  route.post('/matrix', 'Actions/Routing/MatrixAction').middleware(['meter:matrix_elements']).skipCsrf()
  route.get('/isochrone', 'Actions/Routing/IsochroneAction').middleware(['meter:isochrone_contours']).monitor({ expect: [401] })
  route.post('/match', 'Actions/Routing/MatchAction').middleware(['meter:match']).skipCsrf()
  route.post('/optimize', 'Actions/Routing/OptimizeAction').middleware(['meter:optimize_stops']).skipCsrf()
  route.get('/elevation', 'Actions/Routing/ElevationAction').middleware(['meter:elevation']).monitor({ expect: [401] })
  route.post('/elevation', 'Actions/Routing/ElevationAction').middleware(['meter:elevation']).skipCsrf()
})

// Data platform (#181 Datasets, #182 Tilesets, #183 Geofences).
route.group({ middleware: ['cors', 'mapsKey:datasets', 'region', 'throttle:v1'] }, () => {
  route.get('/datasets', 'Actions/Datasets/DatasetsAction')
  route.post('/datasets', 'Actions/Datasets/DatasetsAction').middleware(['idempotent']).skipCsrf()
  route.get('/datasets/{id}', 'Actions/Datasets/DatasetsAction')
  route.patch('/datasets/{id}', 'Actions/Datasets/DatasetsAction').skipCsrf()
  route.delete('/datasets/{id}', 'Actions/Datasets/DatasetsAction').skipCsrf()
  route.get('/datasets/{id}/export', 'Actions/Datasets/DatasetsAction')
  route.get('/datasets/{id}/features', 'Actions/Datasets/DatasetFeaturesAction')
  route.post('/datasets/{id}/features', 'Actions/Datasets/DatasetFeaturesAction').skipCsrf()
  route.get('/datasets/{id}/features/{featureId}', 'Actions/Datasets/DatasetFeaturesAction')
  route.put('/datasets/{id}/features/{featureId}', 'Actions/Datasets/DatasetFeaturesAction').skipCsrf()
  route.delete('/datasets/{id}/features/{featureId}', 'Actions/Datasets/DatasetFeaturesAction').skipCsrf()
  route.post('/datasets/{id}/import', 'Actions/Datasets/ImportDatasetAction').skipCsrf()

  route.get('/geofences', 'Actions/Geofences/GeofencesAction')
  route.post('/geofences', 'Actions/Geofences/GeofencesAction').middleware(['idempotent']).skipCsrf()
  route.get('/geofences/{id}', 'Actions/Geofences/GeofencesAction')
  route.get('/geofences/{id}/states', 'Actions/Geofences/GeofencesAction')
  route.patch('/geofences/{id}', 'Actions/Geofences/GeofencesAction').skipCsrf()
  route.delete('/geofences/{id}', 'Actions/Geofences/GeofencesAction').skipCsrf()
  route.post('/geofences/evaluate', 'Actions/Geofences/EvaluateAction').middleware(['meter:geofence_evaluations']).skipCsrf()
})

route.group({ middleware: ['cors', 'mapsKey:tiles', 'region', 'throttle:v1'] }, () => {
  route.post('/tilesets', 'Actions/Tilesets/TilesetsAction').middleware(['idempotent']).skipCsrf()
  route.get('/tilesets/{id}', 'Actions/Tilesets/TilesetsAction')
  route.delete('/tilesets/{id}', 'Actions/Tilesets/TilesetsAction').skipCsrf()
  route.get('/tilesets/{id}/tiles.json', 'Actions/Tilesets/TilesetTileJsonAction')
  route.get('/tilesets/{id}/v{version}/{z}/{x}/{y}', 'Actions/Tilesets/TilesetTileJsonAction')
})

// Reseller & platform sub-account management (#203): secret keys with `accounts:manage`.
route.group({ middleware: ['cors', 'mapsKey:accounts:manage', 'region', 'throttle:v1'] }, () => {
  route.get('/accounts', 'Actions/Accounts/SubAccountsAction')
  route.post('/accounts', 'Actions/Accounts/SubAccountsAction').skipCsrf()
  route.get('/accounts/usage', 'Actions/Accounts/SubAccountsAction')
  route.patch('/accounts/{id}', 'Actions/Accounts/SubAccountsAction').skipCsrf()
  route.get('/accounts/{id}/keys', 'Actions/Accounts/SubAccountsAction')
  route.post('/accounts/{id}/keys', 'Actions/Accounts/SubAccountsAction').skipCsrf()
  route.delete('/accounts/{id}/keys/{keyId}', 'Actions/Accounts/SubAccountsAction').skipCsrf()
  route.post('/accounts/{id}/suspend', 'Actions/Accounts/SubAccountsAction').skipCsrf()
  route.post('/accounts/{id}/unsuspend', 'Actions/Accounts/SubAccountsAction').skipCsrf()
  route.delete('/accounts/{id}', 'Actions/Accounts/SubAccountsAction').skipCsrf()
})
