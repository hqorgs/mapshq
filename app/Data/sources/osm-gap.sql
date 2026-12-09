-- Isolated OpenStreetMap gap layer (#26, #27, licence row S31) to the common
-- staging schema (#21, docs/data/staging-schema.md).
--
-- Covers GB, IE, SE, HU, RO and GR (`osm-gb`, `osm-ie`, `osm-se`, `osm-hu`,
-- `osm-ro`, `osm-gr`). Every row stays behind the S31 counsel gate until
-- cleared; conflation (#33) never merges OSM rows with non-OSM sources.
SELECT
  lower(concat('osm-', upper(trim(country)))) AS source_key,
  CAST(osm_id AS VARCHAR) AS source_id,
  upper(trim(country)) AS country,
  nullif(trim(region), '') AS region,
  nullif(trim(district), '') AS district,
  nullif(trim(city), '') AS locality,
  CAST(NULL AS VARCHAR) AS postal_city,
  nullif(trim(postcode), '') AS postcode,
  nullif(trim(street), '') AS street,
  nullif(trim(housenumber), '') AS number,
  nullif(trim(unit), '') AS unit,
  CAST(lat AS DOUBLE) AS lat,
  CAST(lon AS DOUBLE) AS lon,
  'unknown' AS placement,
  false AS retired,
  nullif(trim(street_alt), '') AS street_alt
FROM read_parquet({{input}})
WHERE upper(trim(country)) = {{country}}
