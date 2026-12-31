-- Hamlets and farms without a named street (#486) to the staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `findHamlets` writes (app/Data/Hamlets.ts), {{country}} the ISO code.
-- Each country has its own file, of that country only.
--
-- A row is a hamlet, not an address: no number, no unit. Its houses are numbered under its name, so it is a street here.
SELECT
  'geonames' AS source_key,
  record AS source_id,
  {{country}} AS country,
  region,
  street AS district,
  locality,
  CAST(NULL AS VARCHAR) AS postal_city,
  CAST(NULL AS VARCHAR) AS postcode,
  street,
  CAST(NULL AS VARCHAR) AS number,
  CAST(NULL AS VARCHAR) AS unit,
  lat,
  lon,
  'unknown' AS placement,
  false AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
