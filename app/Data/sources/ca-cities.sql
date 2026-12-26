-- Address files Canadian municipalities publish themselves (#331) to the common staging
-- schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareCaCities` writes
-- (app/Data/sources/ca-cities.ts), {{country}} is the ISO alpha-2 code.
--
-- Each city's own columns are read there, one statement per city; the rows
-- arrive cleaned, so this file only names the columns.
SELECT
  source_key,
  source_id,
  'CA' AS country,
  region,
  district,
  locality,
  postal_city,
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
WHERE {{country}} = 'CA'
