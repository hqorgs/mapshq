-- OS Open Names named roads (#26) to the staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareOsOpenNames` writes (app/Data/sources/os-open-names.ts),
-- {{country}} the ISO code. The file covers Great Britain only, so any other country stages nothing.
--
-- A row is a street, not an address: no number, no unit. Clustering gives a street with nothing else
-- `n_addr: 0`, and Tier 2 holds no row for it.
--
-- Places: OS names the populated place a road is in (a town, village or suburb; in London often the
-- borough's own name, `City of Westminster`), the district or borough, the county or unitary
-- authority and the region (`London`, `South East`, `Wales`, `Scotland`). The populated place is the
-- locality, falling back to the district and then the county where OS gives none; the region is the
-- region, so `Upper Harley Street, London` finds the street.
--
-- Post town: London is the one of the postcode areas E, EC, N, NW, SE, SW, W and WC, and what people
-- write for them, whatever the borough or suburb. OS gives no other.
--
-- Names: NAME1 is the name as signed; NAME2, where present, is the same road in the other language
-- of Wales or Scotland (`Stryd Kingshead` for `Kingshead Street`), kept as `street_alt` for search.
--
-- The postcode is the road's postcode district (`NW1`), the finest OS Open Names gives.
SELECT
  'os-open-names' AS source_key,
  id AS source_id,
  'GB' AS country,
  nullif(trim(region), '') AS region,
  coalesce(nullif(trim(district_borough), ''), nullif(trim(county_unitary), '')) AS district,
  coalesce(nullif(trim(populated_place), ''), nullif(trim(district_borough), ''), nullif(trim(county_unitary), '')) AS locality,
  CASE WHEN regexp_matches(trim(postcode_district), '^(E|EC|N|NW|SE|SW|W|WC)[0-9]') THEN 'London' END AS postal_city,
  nullif(trim(postcode_district), '') AS postcode,
  nullif(trim(name1), '') AS street,
  CAST(NULL AS VARCHAR) AS number,
  CAST(NULL AS VARCHAR) AS unit,
  lat,
  lon,
  'unknown' AS placement,
  false AS retired,
  nullif(trim(name2), '') AS street_alt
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
