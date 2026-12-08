# Permanent geocoding

`permanent=true` on `GET /v1/search`, `GET /v1/retrieve/{id}`, `POST /v1/verify` and `POST /v1/batch`
returns results you are licensed to store indefinitely in your own database (#144).

## Entitlement and metering

- Available on plans that include the `permanentGeocoding` feature in `config/saas.ts` (Pro and
  Business). Requests with `permanent=true` on a plan without the entitlement return `403`
  `plan_not_entitled` with `upgrade_url`.
- Billed exclusively against the `geocode_permanent` meter, reported separately in `GET /v1/usage`
  and invoiced on its own Stripe overage line (`mapshq_geocode_permanent`). Standard `requests` and
  `sessions` meters are not incremented by permanent calls.

## Response markers

- Response header: `X-MapsHQ-Storage: permanent` (default requests carry `X-MapsHQ-Storage: temporary`).
- Response body: `"storage": "permanent"` (or `"temporary"`).
- Each returned `GeocodingResult` carries `"permanent": true` inside `properties` (and on the
  `result` object for `/v1/verify`).

## Per-source licence filtering

Every data source in `data_sources` defaults to `allows_permanent_storage = false` until cleared by
the licence review. Permanent responses exclude any result from a source not marked storable, and
`attribution` lists only the credits of the retained storable sources that must be stored alongside
the results.
