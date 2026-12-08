import { route } from '@stacksjs/router'

/**
 * Compatibility endpoints mounted under `/compat` (#190 Mapbox Search Box, #191 Google Places).
 * Each route authenticates via `compatKey:geocode`, enforces per-key rate limits,
 * and meters identically to native `/v1` routes (including single-session billing).
 */

route.group({ middleware: ['cors', 'compatKey:geocode', 'throttle:v1'] }, () => {
  // Mapbox Search Box API v1 (#190)
  route.get('/mapbox/search/searchbox/v1/suggest', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['meter:geocode_requests,suggest'])
  route.get('/mapbox/search/searchbox/v1/retrieve/{id}', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['meter:geocode_requests,retrieve'])
  route.get('/mapbox/search/searchbox/v1/forward', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['meter:geocode_requests'])
  route.get('/mapbox/search/searchbox/v1/reverse', 'Actions/Compat/Mapbox/MapboxCompatAction').middleware(['meter:reverse_requests'])

  // Google Places Autocomplete & Place Details (#191)
  route.get('/google/maps/api/place/autocomplete/json', 'Actions/Compat/Google/GoogleCompatAction').middleware(['meter:geocode_requests,suggest'])
  route.get('/google/maps/api/place/details/json', 'Actions/Compat/Google/GoogleCompatAction').middleware(['meter:geocode_requests,retrieve'])
})
