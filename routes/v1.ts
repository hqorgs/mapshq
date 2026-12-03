import { route } from '@stacksjs/router'

/**
 * The public API, v1 (ADR 0004). Every route here is mounted under `/v1`
 * by the `v1` entry in `app/Routes.ts`, and needs an API key with the
 * route's scope and is limited per key (#74); preflight requests pass.
 */

route.group({ middleware: ['mapsKey:geocode', 'throttle:v1'] }, () => {
  route.get('/suggest', 'Actions/Geocode/SuggestAction')
  route.get('/search', 'Actions/Geocode/SearchAction')
  route.get('/reverse', 'Actions/Geocode/ReverseAction')
  route.get('/attribution', 'Actions/Geocode/AttributionAction')
  route.get('/retrieve/{id}', 'Actions/Geocode/RetrieveAction')
})
