-- Streets of INEGI's business directory that no Mexican address names (#389) to the staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `findMexicanStreets` writes (app/Data/MexicanStreets.ts), {{country}} the ISO code.
-- The file covers Mexico only, so any other country stages nothing.
--
-- A row is one point of a street, not an address: no number, no unit. The houses are joined to the street later (app/Data/BusinessHouses.ts).
SELECT
  'inegi-mx-denue' AS source_key,
  record AS source_id,
  'MX' AS country,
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
WHERE {{country}} = 'MX'
