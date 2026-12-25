-- Bavaria's streets (#25) to the staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareBavariaStreets` writes (app/Data/sources/de-by-streets.ts),
-- {{country}} the ISO code. The file covers Bavaria only, so any other country stages nothing.
--
-- A row is a stretch of a street, not an address: no number, no unit. Clustering joins a street's
-- stretches and gives it `n_addr: 0`, and Tier 2 holds no row for it.
--
-- The region is the Land's code, as Overture gives it for the other fifteen. The district is the
-- village or town part where it is not the municipality itself. The survey names no postcode.
SELECT
  'basis-dlm-de-by' AS source_key,
  id AS source_id,
  'DE' AS country,
  'BY' AS region,
  settlement AS district,
  municipality AS locality,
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
WHERE {{country}} = 'DE'
