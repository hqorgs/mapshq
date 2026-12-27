-- Streets that only businesses name (#389, #390) to the staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `findUnlistedStreets` writes (app/Data/UnlistedStreets.ts), {{country}} the ISO code.
-- Each country has its own file, of that country only.
--
-- A row is one point of a street, not an address: no number, no unit. The houses are joined to the street later (app/Data/BusinessHouses.ts).
SELECT
  'businesses' AS source_key,
  record AS source_id,
  {{country}} AS country,
  region,
  district,
  locality,
  postal_city,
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
