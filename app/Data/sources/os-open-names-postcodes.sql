-- OS Open Names unit postcodes (#26) to the staged postcode columns (#30, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the postcodes Parquet `prepareOsOpenNames` writes beside the named roads
-- (app/Data/sources/os-open-names.ts), {{country}} the ISO code. Great Britain only.
--
-- NAME1 is the code as written (`SW1A 2AA`). The locality is the populated place, falling back to the
-- district or borough and then the county or unitary authority, as for the named roads, so a unit
-- postcode and the streets around it name the same place.
SELECT
  'os-open-names' AS source_key,
  nullif(trim(name1), '') AS code,
  lat,
  lon,
  coalesce(nullif(trim(populated_place), ''), nullif(trim(district_borough), ''), nullif(trim(county_unitary), '')) AS locality,
  nullif(trim(region), '') AS region
FROM read_parquet({{input}})
WHERE {{country}} = 'GB'
