import { route } from '@stacksjs/router'

/**
 * Compatibility endpoints mounted under `/compat` (#190 Mapbox, #191 Google).
 * Each route authenticates via `compatKey:<scope>`, enforces regional residency,
 * spend caps, POI entitlements, scraping detection, per-key rate limits, and
 * meters identically to native `/v1` routes (including single-session billing).
 */

route.group({ middleware: ['cors', 'compatKey:geocode', 'region', 'throttle:v1'] }, () => {
  // Mapbox Search Box API v1 (#190)
  route.get('/mapbox/search/searchbox/v1/suggest', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['pois', 'meter:geocode_requests,suggest', 'enumeration:suggest'])
  route.get('/mapbox/search/searchbox/v1/retrieve/{id}', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['pois', 'meter:geocode_requests,retrieve', 'enumeration:retrieve'])
  route.get('/mapbox/search/searchbox/v1/forward', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['pois', 'meter:geocode_requests', 'enumeration:search'])
  route.get('/mapbox/search/searchbox/v1/reverse', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['pois', 'meter:reverse_requests', 'enumeration:reverse'])

  // Google Places Autocomplete, Place Details & Geocoding (#191)
  route.get('/google/maps/api/place/autocomplete/json', 'Actions/Compat/Google/GoogleCompatAction').middleware(['pois', 'meter:geocode_requests,suggest', 'enumeration:suggest'])
  route.get('/google/maps/api/place/details/json', 'Actions/Compat/Google/GoogleCompatAction').middleware(['pois', 'meter:geocode_requests,retrieve', 'enumeration:retrieve'])
  route.get('/google/maps/api/geocode/json', 'Actions/Compat/Google/GoogleCompatAction').middleware(['pois', 'meter:geocode_requests', 'enumeration:search'])
})

// Mapbox Directions API v5 compatibility (requires `routing` scope).
route.group({ middleware: ['cors', 'compatKey:routing', 'region', 'throttle:v1'] }, () => {
  route.get('/mapbox/directions/v5/mapbox/{profile}/{coordinates}', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['meter:directions'])
})
