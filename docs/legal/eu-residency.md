# EU-Only Data Residency (`eu.api.mapshq.org`, `#200`)

Projects configured with `region: "eu"` are pinned to the MapsHQ EU cluster (`eu-central-1`, Frankfurt):

- Requests to global endpoints (`api.mapshq.org`) using an EU-pinned project key are rejected immediately with `403 region_mismatch`.
- Requests to `eu.api.mapshq.org` carry `X-MapsHQ-Region: eu` and are served and logged solely inside `eu-central-1`.
- Raw query text is never persisted or transmitted outside the EU; only aggregated billing meter totals are synced for invoicing.
- Backups for EU-pinned data reside exclusively in EU-region S3 buckets.
