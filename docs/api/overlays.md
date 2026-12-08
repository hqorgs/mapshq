# Private address overlays

Private overlays let an account upload its own addresses and places (warehouses, new developments,
internal sites) that appear in `GET /v1/suggest` and `GET /v1/search` exclusively for that project's
API keys (#153).

## Endpoints (secret key required)

- `GET /v1/overlays` — list the project's overlays (`q`, `limit`, `offset`).
- `POST /v1/overlays` — create one overlay (`label`, `lat`, `lng`, optional `country`, `street`,
  `house_number`, `unit`, `city`, `region`, `postcode`, `aliases`, `place_type`).
- `PATCH /v1/overlays/{id}` — update an overlay by id.
- `DELETE /v1/overlays/{id}` — delete an overlay immediately.
- `POST /v1/overlays/import` — bulk import from `text/csv` or JSON `{ "places": [...] }`.

## Search behaviour and isolation

- Overlay hits merge ahead of shared-index results with `properties.source: "overlay"` and
  `id: "mhq:overlay:ovl_..."`.
- Overlays are strictly isolated per project and never appear for another project's keys.
- Projects with no overlays pay zero lookup overhead due to an in-process per-project presence cache.
- Exceeding the plan's `overlayPlaces` limit (`config/saas.ts`) returns `429` `quota_exceeded` with
  `upgrade_url`.
