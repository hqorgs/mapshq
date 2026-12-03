import { route } from '@stacksjs/router'

/**
 * The public API, v1 (ADR 0004). Every route here is mounted under `/v1`
 * by the `v1` entry in `app/Routes.ts`.
 */

route.get('/suggest', 'Actions/Geocode/SuggestAction')
route.get('/attribution', 'Actions/Geocode/AttributionAction')
route.get('/reverse', 'Actions/Geocode/ReverseAction')
route.get('/search', 'Actions/Geocode/SearchAction')
