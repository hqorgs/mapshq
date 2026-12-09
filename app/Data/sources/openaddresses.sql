-- OpenAddresses licence-filtered staging mapping (#24, S35) to the common
-- staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareOpenAddresses` writes
-- (app/Data/sources/openaddresses.ts), {{country}} is the ISO alpha-2 code.
--
-- OpenAddresses is a distributor only (licence row S35): every row must carry
-- an explicit per-publisher `source_key` whose publisher licence was reviewed
-- in docs/legal/data-licences.md. Any share-alike source is rejected before
-- staging so it never enters conflation (#33).
SELECT
  source_key,
  coalesce(nullif(trim(ID), ''), nullif(trim(HASH), ''), concat_ws(':', source_key, nullif(trim(POSTCODE), ''), nullif(trim(STREET), ''), nullif(trim(NUMBER), ''))) AS source_id,
  upper(trim(country)) AS country,
  nullif(trim(REGION), '') AS region,
  nullif(trim(DISTRICT), '') AS district,
  nullif(trim(CITY), '') AS locality,
  CAST(NULL AS VARCHAR) AS postal_city,
  nullif(trim(POSTCODE), '') AS postcode,
  nullif(trim(STREET), '') AS street,
  nullif(trim(NUMBER), '') AS number,
  nullif(trim(UNIT), '') AS unit,
  CAST(LAT AS DOUBLE) AS lat,
  CAST(LON AS DOUBLE) AS lon,
  'unknown' AS placement,
  false AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE upper(trim(country)) = {{country}}
