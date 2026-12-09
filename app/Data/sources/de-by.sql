-- Bavaria (DE-BY) isolated OSM address gap layer (#25, licence row S31).
--
-- Placeholders: {{input}} is the prepared Bavarian OSM Parquet file,
-- {{country}} is the ISO alpha-2 code.
--
-- Licence gate: `osm-de-by` carries status `counsel` until counsel clears S31.
-- While blocked, `stageCountry` drops every row automatically. Once approved,
-- conflation (#33) keeps OSM rows isolated from the 15 Overture German Länder
-- (never merged or deduplicated against non-OSM sources).
SELECT
  'osm-de-by' AS source_key,
  CAST(osm_id AS VARCHAR) AS source_id,
  'DE' AS country,
  'Bayern' AS region,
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
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE {{country}} = 'DE'
