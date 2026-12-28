-- OS Open Names unit postcodes (#26) to the staged postcode columns (#30, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the postcodes Parquet `prepareOsOpenNames` writes beside the named roads
-- (app/Data/sources/os-open-names.ts), {{country}} the ISO code. Great Britain only.
--
-- NAME1 is the code as written (`SW1A 2AA`). The locality is the populated place, falling back to the
-- district or borough and then the county or unitary authority, as for the named roads, so a unit
-- postcode and the streets around it name the same place. In London's postcode areas that is London.
SELECT
  'os-open-names' AS source_key,
  nullif(trim(name1), '') AS code,
  lat,
  lon,
  CASE WHEN regexp_matches(trim(name1), '^(E|EC|N|NW|SE|SW|W|WC)[0-9]') THEN 'London' ELSE coalesce(nullif(trim(populated_place), ''), nullif(trim(district_borough), ''), nullif(trim(county_unitary), '')) END AS locality,
  nullif(trim(region), '') AS region
FROM (
  -- Six Welsh districts carry the same name in both languages (`Powys - Powys`): one name.
  SELECT * REPLACE (
    CASE WHEN split_part(populated_place, ' - ', 1) = split_part(populated_place, ' - ', 2) THEN split_part(populated_place, ' - ', 1) ELSE populated_place END AS populated_place,
    CASE WHEN split_part(district_borough, ' - ', 1) = split_part(district_borough, ' - ', 2) THEN split_part(district_borough, ' - ', 1) ELSE district_borough END AS district_borough,
    CASE WHEN split_part(county_unitary, ' - ', 1) = split_part(county_unitary, ' - ', 2) THEN split_part(county_unitary, ' - ', 1) ELSE county_unitary END AS county_unitary
  )
  FROM read_parquet({{input}})
)
WHERE {{country}} = 'GB'
