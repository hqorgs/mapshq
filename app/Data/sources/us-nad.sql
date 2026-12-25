-- USDOT National Address Database (NAD) direct ingest (#23, S33) to the
-- common staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareUsNad` writes
-- (app/Data/sources/us-nad.ts), {{country}} is the ISO alpha-2 code.
--
-- Columns as USDOT's text file names them (release 24: UUID, St_Name,
-- Zip_Code, Post_City, Lifecycle, Expire); prepareUsNad checks the header.
--
-- Placement: NAD's values name where the point sits ('Structure - Rooftop',
-- 'Structure - Entrance', 'Site', 'Property Access', 'Parcel - ...', 'Linear
-- Geocode', 'Other'). A point on the site or parcel rather than the structure
-- is 'parcel' and never promoted to 'rooftop'.
--
-- Lifecycle: an address whose Lifecycle is 'Retired', or whose Expire date had
-- passed by the compile (`Expired`, computed by prepareUsNad), sets `retired = true`, so staging drops the row and records it under
-- the `retired` drop reason rather than serving demolished or reassigned addresses.
--
-- Many counties fill Expire with one date on every address: an empty date read as
-- 1899-12-30 or 1900-01-01 (all 408,414 rows of Hennepin County, Minneapolis), or a
-- day such as 2001-01-01. Such a date says nothing about an address, so an Expire
-- before 2000, or one that more than half of a county's rows share, is no expiry.
--
-- Post_City is 'Not stated' where the publisher gave none: no value. Inc_Muni and
-- Uninc_Comm also say 'Unincorporated' for an address in no municipality, and
-- some states (all of New York City among them) write that on every row: neither
-- is a city, so the locality is the first of the three that names one (#236).
WITH filler AS (
  SELECT State AS filler_state, County AS filler_county, any_value(Expire) AS filler_expire
  FROM (
    SELECT State, County, Expire, count(*) AS same_day, sum(count(*)) OVER (PARTITION BY State, County) AS county_rows
    FROM read_parquet({{input}})
    GROUP BY State, County, Expire
  )
  WHERE same_day >= 100 AND same_day * 2 > county_rows AND nullif(trim(Expire), '') IS NOT NULL
  GROUP BY State, County
)
SELECT
  'nad-us' AS source_key,
  coalesce(
    nullif(trim(UUID), ''),
    nullif(trim(OID_), ''),
    concat_ws(':', nullif(trim(State), ''), nullif(trim(County), ''), nullif(trim(Add_Number), ''), nullif(trim(St_Name), ''), nullif(trim(Zip_Code), ''))
  ) AS source_id,
  'US' AS country,
  nullif(upper(trim(State)), '') AS region,
  nullif(trim(County), '') AS district,
  list_filter([trim(Inc_Muni), trim(Uninc_Comm), trim(Post_City)], lambda c: lower(c) NOT IN ('', 'not stated', 'unincorporated'))[1] AS locality,
  list_filter([trim(Post_City)], lambda c: lower(c) NOT IN ('', 'not stated', 'unincorporated'))[1] AS postal_city,
  nullif(trim(Zip_Code), '') AS postcode,
  nullif(trim(concat_ws(
    ' ',
    nullif(trim(St_PreMod), ''),
    nullif(trim(St_PreDir), ''),
    nullif(trim(St_PreTyp), ''),
    nullif(trim(St_PreSep), ''),
    nullif(trim(St_Name), ''),
    nullif(trim(St_PosTyp), ''),
    nullif(trim(St_PosDir), ''),
    nullif(trim(St_PosMod), '')
  )), '') AS street,
  nullif(trim(concat_ws(
    '',
    nullif(trim(AddNum_Pre), ''),
    nullif(trim(Add_Number), ''),
    -- A half stands apart: `101` and `1/2` are 101 1/2, not 1011/2.
    CASE WHEN regexp_matches(trim(AddNum_Suf), '^\d') THEN ' ' || trim(AddNum_Suf) ELSE nullif(trim(AddNum_Suf), '') END
  )), '') AS number,
  nullif(trim(concat_ws(
    ' ',
    nullif(trim(Building), ''),
    nullif(trim(Floor), ''),
    nullif(trim(Unit), ''),
    nullif(trim(Room), ''),
    nullif(trim(Seat), '')
  )), '') AS unit,
  CAST(Latitude AS DOUBLE) AS lat,
  CAST(Longitude AS DOUBLE) AS lon,
  CASE
    WHEN lower(coalesce(Placement, '')) LIKE '%entrance%' THEN 'entrance'
    WHEN lower(coalesce(Placement, '')) LIKE 'structure%' THEN 'rooftop'
    WHEN lower(coalesce(Placement, '')) LIKE '%parcel%' OR lower(trim(coalesce(Placement, ''))) IN ('site', 'property access') THEN 'parcel'
    WHEN lower(coalesce(Placement, '')) LIKE '%linear%' OR lower(coalesce(Placement, '')) LIKE '%geocod%' OR lower(coalesce(Placement, '')) LIKE '%interpolat%' THEN 'range'
    ELSE 'unknown'
  END AS placement,
  (lower(trim(coalesce(Lifecycle, ''))) = 'retired' OR (
    coalesce(Expired, false)
    AND TRY_CAST(left(trim(Expire), 10) AS DATE) >= DATE '2000-01-01'
    AND filler_expire IS NULL
  )) AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
LEFT JOIN filler ON State IS NOT DISTINCT FROM filler_state AND County IS NOT DISTINCT FROM filler_county AND Expire = filler_expire
WHERE {{country}} = 'US'
