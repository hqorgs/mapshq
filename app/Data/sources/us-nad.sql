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
--
-- Some counties fill two fields with one thing (#307). `parts` keeps it once:
--   * The type is also in the name: `Grand Ave` and `Avenue`, `Chloe Road` and `Road`.
--   * The direction before the name is also in it: `West` and `W Main`. Only when shortened, as
--     `South` and `South Shore` can be two things, and not before a lone letter or type (`E St`).
--   * The direction before the name is also behind the type: most of Nebraska outside Omaha and
--     Lincoln has `North` High Street `North` (131,447 addresses). No street has one direction twice.
--   * The type before the name is also in it: `Highway` and `HIGHWAY 946` (Kentucky, Missouri, #353).
--   * An empty value reads `<Null>` (74,963 house numbers of release 24, `29860 <Null>`).
-- A second number in AddNum_Suf is the flat (`1033` and `101`), and 0 there is none.
--
-- Five fields name a flat: Building, Floor, Unit, Room, Seat. New York fills two of them with one thing
-- (`Apartment 1` and `Apartment 1`, a million rows), and Wichita, St. Louis and Annapolis write a floor `0` on
-- houses (734,239 rows with nothing but zeros). `inside` has each once, and nothing that names no flat (#448):
--   * A floor's number alone is how high the house is: `1` on 554,452 houses of Scottsdale, Olympia, Medford. In
--     Texas it is the flat (`101` to `114`), and one county of Wisconsin has some other number there.
--   * Beside a flat the floor is left out: `1` and `APT A`. It tells 3,435 flats of 846,481 apart, a third of them
--     in Texas, where it has three digits.
--   * A building with the house's own number, a flat with it, and a word by itself: `Residence`, `Vacant Parcel`.
--   * Rooms named after a campground or a bar, and seats, which are businesses in Pennsylvania.
WITH filler AS (
  SELECT State AS filler_state, County AS filler_county, any_value(Expire) AS filler_expire
  FROM (
    SELECT State, County, Expire, count(*) AS same_day, sum(count(*)) OVER (PARTITION BY State, County) AS county_rows
    FROM read_parquet({{input}})
    GROUP BY State, County, Expire
  )
  WHERE same_day >= 100 AND same_day * 2 > county_rows AND nullif(trim(Expire), '') IS NOT NULL
  GROUP BY State, County
), cleaned AS (
  SELECT *,
    nullif(trim(regexp_replace(St_PreDir, '<null>', '', 'gi')), '') AS pre_dir,
    nullif(trim(regexp_replace(regexp_replace(St_Name, '<null>', ' ', 'gi'), '\s+', ' ', 'g')), '') AS full_name,
    nullif(trim(regexp_replace(St_PosTyp, '<null>', '', 'gi')), '') AS post_type,
    nullif(trim(regexp_replace(St_PosDir, '<null>', '', 'gi')), '') AS post_dir,
    nullif(regexp_replace(trim(regexp_replace(AddNum_Suf, '<null>', '', 'gi')), '^0+$', ''), '') AS suffix,
    list_transform([Building, Floor, Unit, Room, Seat], lambda c: nullif(regexp_replace(trim(regexp_replace(c, '<null>|\|', '', 'gi')),
      '^(0[0.]*|n/?a|nn|none|null|[-.#]+|vacant.*|\d+ units?)$', '', 'i'), '')) AS field
  FROM read_parquet({{input}})
), typed AS (
  SELECT *, CASE
    WHEN full_name LIKE '% %' AND (lower(split_part(full_name, ' ', -1)) = lower(post_type)
      OR list_contains(['ave avenue', 'av avenue', 'st street', 'rd road', 'dr drive', 'ln lane', 'ct court', 'cir circle', 'pl place', 'blvd boulevard', 'trl trail', 'ter terrace', 'hwy highway', 'pkwy parkway', 'lp loop', 'aly alley'], lower(split_part(full_name, ' ', -1) || ' ' || post_type)))
    THEN regexp_replace(full_name, ' \S+$', '') ELSE full_name END AS once_typed
  FROM cleaned
), inhabited AS (
  SELECT *, list_filter([
    CASE WHEN lower(regexp_replace(field[1], '^(building|bldg)\.? *', '', 'i')) = lower(trim(Add_Number)) THEN NULL ELSE field[1] END,
    CASE WHEN coalesce(field[3], field[4]) IS NOT NULL AND NOT regexp_matches(field[2], '\d{3}') THEN NULL
      WHEN regexp_matches(field[2], '^[\d.]+ story$', 'i') OR upper(trim(State)) = 'WI' AND regexp_matches(field[2], '^\d+$')
        OR upper(trim(State)) <> 'TX' AND regexp_matches(field[2], '^-?\d{1,2}(\.\d)?$') THEN NULL ELSE field[2] END,
    CASE WHEN field[3] = trim(Add_Number) THEN NULL ELSE field[3] END,
    CASE WHEN ends_with(lower(field[3]), ' ' || lower(field[4])) OR (field[4] LIKE '% %' AND NOT regexp_matches(field[4], '\d|^(room|rm|ofc|office|suite|ste|unit|apt) ', 'i')) THEN NULL ELSE field[4] END,
    CASE WHEN regexp_matches(field[5], '^[a-z]{1,6}\.? ?#?\d{1,5}[a-z]?$', 'i') THEN field[5] END
  ], lambda c: c IS NOT NULL) AS filled
  FROM typed
), parts AS (
  SELECT *,
    CASE WHEN lower(pre_dir) = CASE lower(split_part(once_typed, ' ', 1))
        WHEN 'n' THEN 'north' WHEN 's' THEN 'south' WHEN 'e' THEN 'east' WHEN 'w' THEN 'west'
        WHEN 'ne' THEN 'northeast' WHEN 'nw' THEN 'northwest' WHEN 'se' THEN 'southeast' WHEN 'sw' THEN 'southwest' END
      AND NOT list_contains(['avenue', 'ave', 'av', 'street', 'st', 'road', 'rd', 'drive', 'dr', 'lane', 'ln', 'court', 'ct', 'circle', 'cir', 'place', 'pl', 'boulevard', 'blvd', 'trail', 'trl', 'terrace', 'ter', 'highway', 'hwy', 'parkway', 'pkwy', 'loop', 'way'], lower(split_part(once_typed, ' ', 2)))
      AND length(split_part(once_typed, ' ', 2)) > 1
    THEN regexp_replace(once_typed, '^\S+ ', '') ELSE once_typed END AS name,
    CASE WHEN lower(post_dir) = lower(pre_dir) OR (post_type IS NULL AND once_typed LIKE '% %' AND lower(post_dir) = lower(split_part(once_typed, ' ', -1)))
    THEN NULL ELSE post_dir END AS once_post_dir,
    -- `Floor 2 Apartment 2` and `Apartment 2`: the longer one says both.
    list_filter(filled, lambda c, i: list_position(list_transform(filled, lambda d: lower(d)), lower(c)) = i
      AND NOT (c LIKE '% %' AND len(list_filter(filled, lambda d: ends_with(lower(d), ' ' || lower(c)) OR starts_with(lower(d), lower(c) || ' '))) > 0)) AS inside
  FROM inhabited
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
  -- New Jersey writes the county before the municipality: `Ocean, Point Pleasant Beach Borough` (#314).
  list_filter([if(starts_with(lower(trim(Inc_Muni)), lower(regexp_replace(trim(County), ' County$', '', 'i')) || ', '),
      trim(substr(trim(Inc_Muni), instr(trim(Inc_Muni), ',') + 1)), trim(Inc_Muni)), trim(Uninc_Comm), trim(Post_City)],
    lambda c: lower(c) NOT IN ('', 'not stated', 'unincorporated'))[1] AS locality,
  list_filter([trim(Post_City)], lambda c: lower(c) NOT IN ('', 'not stated', 'unincorporated'))[1] AS postal_city,
  -- Some write `7510432`, `-7` or `TEXAS` (#407).
  nullif(regexp_replace(regexp_extract(trim(Zip_Code), '^\d{5}(-\d{4}$)?'), '^0+$', ''), '') AS postcode,
  nullif(trim(concat_ws(
    ' ',
    nullif(trim(regexp_replace(St_PreMod, '<null>', '', 'gi')), ''),
    pre_dir,
    nullif(trim(regexp_replace(St_PreTyp, '<null>', '', 'gi')), ''),
    nullif(trim(regexp_replace(St_PreSep, '<null>', '', 'gi')), ''),
    CASE WHEN name LIKE '% %' AND lower(split_part(name, ' ', 1)) = lower(trim(St_PreTyp)) THEN regexp_replace(name, '^\S+ ', '') ELSE name END,
    post_type,
    once_post_dir,
    nullif(trim(regexp_replace(St_PosMod, '<null>', '', 'gi')), '')
  )), '') AS street,
  -- `0054` is 54, and 0 is no number.
  nullif(regexp_replace(trim(concat_ws(
    '',
    nullif(trim(regexp_replace(AddNum_Pre, '<null>', '', 'gi')), ''),
    nullif(trim(regexp_replace(Add_Number, '<null>', '', 'gi')), ''),
    -- A half stands apart: `101` and `1/2` are 101 1/2, not 1011/2.
    CASE WHEN regexp_matches(suffix, '^\d+$') THEN NULL WHEN regexp_matches(suffix, '^\d') THEN ' ' || suffix ELSE suffix END
  )), '^0+([1-9]|$)', '\1'), '') AS number,
  coalesce(nullif(regexp_replace(array_to_string(inside, ' '),
    '^(residence|residential( duplex)?|building|bldg|apt|apartment|unit|cond|condo|cnd|cn|condo or unit|dupl|duplex|(main )?house|home|single( family)?|lot|parcel|land|spc|space)$', '', 'i'), ''), nullif(regexp_extract(suffix, '^\d+$'), '')) AS unit,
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
FROM parts
LEFT JOIN filler ON State IS NOT DISTINCT FROM filler_state AND County IS NOT DISTINCT FROM filler_county AND Expire = filler_expire
WHERE {{country}} = 'US'
