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
-- Post_City is 'Not stated' where the publisher gave none: no value. Inc_Muni and
-- Uninc_Comm also say 'Unincorporated' for an address in no municipality, and
-- some states (all of New York City among them) write that on every row: neither
-- is a city, so the locality is the first of the three that names one (#236).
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
    nullif(trim(AddNum_Suf), '')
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
  (lower(trim(coalesce(Lifecycle, ''))) = 'retired' OR coalesce(Expired, false)) AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE {{country}} = 'US'
