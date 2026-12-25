-- Address files US cities publish themselves (#305) to the common staging
-- schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareUsCities` writes
-- (app/Data/sources/us-cities.ts), {{country}} is the ISO alpha-2 code.
--
-- Each city's own columns are read there, one statement per city; the rows
-- arrive cleaned, so this file only names the columns.
SELECT
  source_key,
  source_id,
  'US' AS country,
  region,
  district,
  locality,
  locality AS postal_city,
  postcode,
  street,
  number,
  unit,
  lat,
  lon,
  placement,
  false AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE {{country}} = 'US'
