-- Census TIGER/Line street edges no address point names (#270) to the staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `findStreetGaps` writes (app/Data/StreetGaps.ts), {{country}} the ISO code.
-- The file covers the United States only, so any other country stages nothing.
--
-- A row is one edge of a street, not an address: no number, no unit. The edge's Census id is the
-- record id, which is how its address ranges find the street again (app/Data/TigerRanges.ts). Rows with the
-- id `type-…` stand at a register's houses and tell the type of their street (#480).
SELECT
  'tiger-us' AS source_key,
  tlid AS source_id,
  'US' AS country,
  state AS region,
  CAST(NULL AS VARCHAR) AS district,
  place AS locality,
  postal_city,
  zip AS postcode,
  street,
  CAST(NULL AS VARCHAR) AS number,
  CAST(NULL AS VARCHAR) AS unit,
  lat,
  lon,
  'unknown' AS placement,
  false AS retired,
  street_alt
FROM read_parquet({{input}})
WHERE {{country}} = 'US'
