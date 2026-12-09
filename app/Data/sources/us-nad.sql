-- USDOT National Address Database (NAD) direct ingest (#23, S33) to the
-- common staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareUsNad` writes
-- (app/Data/sources/us-nad.ts), {{country}} is the ISO alpha-2 code.
--
-- Placement: NAD publishes a Placement field distinguishing rooftop/structure,
-- entrance/access, parcel centroids and interpolated points. Parcel centroids
-- are mapped strictly to 'parcel' and never promoted to 'rooftop'.
--
-- Lifecycle: NAD publishes a Retired date column. Any non-empty Retired value
-- sets `retired = true`, so staging drops the row and records it under the
-- `retired` drop reason rather than serving demolished or reassigned addresses.
SELECT
  'nad-us' AS source_key,
  coalesce(
    nullif(trim(NAD_UUID), ''),
    nullif(trim(OID_), ''),
    concat_ws(':', nullif(trim(State), ''), nullif(trim(County), ''), nullif(trim(Add_Number), ''), nullif(trim(StreetName), ''), nullif(trim(Post_Code), ''))
  ) AS source_id,
  'US' AS country,
  nullif(upper(trim(State)), '') AS region,
  nullif(trim(County), '') AS district,
  coalesce(nullif(trim(Inc_Muni), ''), nullif(trim(Uninc_Comm), ''), nullif(trim(Post_Comm), '')) AS locality,
  nullif(trim(Post_Comm), '') AS postal_city,
  nullif(trim(Post_Code), '') AS postcode,
  nullif(trim(concat_ws(
    ' ',
    nullif(trim(StN_PreMod), ''),
    nullif(trim(StN_PreDir), ''),
    nullif(trim(StN_PreTyp), ''),
    nullif(trim(StN_PreSep), ''),
    nullif(trim(StreetName), ''),
    nullif(trim(StN_PosTyp), ''),
    nullif(trim(StN_PosDir), ''),
    nullif(trim(StN_PosMod), '')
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
    WHEN lower(trim(coalesce(Placement, ''))) IN ('rooftop', 'structure', 'building') THEN 'rooftop'
    WHEN lower(trim(coalesce(Placement, ''))) IN ('entrance', 'access', 'driveway', 'door') THEN 'entrance'
    WHEN lower(trim(coalesce(Placement, ''))) IN ('parcel', 'parcel centroid', 'property', 'property access') THEN 'parcel'
    WHEN lower(trim(coalesce(Placement, ''))) IN ('range', 'interpolated', 'street', 'geocoding') THEN 'range'
    ELSE 'unknown'
  END AS placement,
  (Retired IS NOT NULL AND trim(Retired) != '') AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE {{country}} = 'US'
