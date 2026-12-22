-- OpenAddresses staging mapping (#24, #27) to the common staging schema
-- (docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareOpenAddresses` writes
-- (app/Data/sources/openaddresses.ts), {{country}} is the ISO alpha-2 code.
-- Each source is cleaned there, by its own step.
SELECT
  source_key,
  source_id,
  country,
  CAST(NULL AS VARCHAR) AS region,
  CAST(NULL AS VARCHAR) AS district,
  locality,
  postal_city,
  CAST(NULL AS VARCHAR) AS postcode,
  street,
  number,
  CAST(NULL AS VARCHAR) AS unit,
  lat,
  lon,
  'unknown' AS placement,
  false AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE country = {{country}}
