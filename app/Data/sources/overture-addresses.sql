-- Overture addresses theme (#22) to the staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the release's address files, {{country}} the ISO code.
-- Supported Overture schema: 2.x (checked by app/Data/sources/index.ts before this runs).
--
-- Address levels: Overture lists them from the largest unit down, and how many there are depends
-- on the country (France has one, the commune). The last level is the locality; with two or more,
-- the first is the region; with three or more, the second is the district.
--
-- In the United States, Canada and Germany the first level is always the state, province or Land, and
-- a record can stop there: 24.0M of the 126.2M US rows of 2026-11-18.0 name only the state (#22). Such
-- a level is the region, never the city; the city is the postal city, which most of those rows carry.
--
-- Per-record source: schema 2.0 made `sources` a list of per-property entries carrying the
-- provider, dataset and licence. The entry for the whole feature (empty or NULL `property`) names
-- the dataset; staging maps it to a DataSource slug (app/Data/sources/overture.ts).
--
-- Czech records keep the registry number in `number` and the number along the street in `unit`; the
-- address is both, `677/10` (#241). Slovak records already come that way.
--
-- Greenland's records list the town first and the municipality after it (`Nuuk`, `Kommuneqarfik
-- Sermersooq`), and their `unit` is the building number painted on every house there (`B-2991`), which
-- names the building and is no flat. In a settlement the house number already is that number.
--
-- Overture carries no point placement and no lifecycle, so every row is `unknown` and not retired.
SELECT
  coalesce(
    list_filter(sources, lambda s: s.property IS NULL OR s.property = '')[1].dataset,
    sources[1].dataset
  ) AS source_key,
  id AS source_id,
  country,
  CASE WHEN country = 'GL' THEN nullif(trim(address_levels[2].value), '')
    WHEN len(address_levels) >= 2 OR country IN ('US', 'CA', 'DE') THEN nullif(trim(address_levels[1].value), '') END AS region,
  CASE WHEN len(address_levels) >= 3 THEN nullif(trim(address_levels[2].value), '') END AS district,
  CASE WHEN country = 'GL' THEN nullif(trim(address_levels[1].value), '')
    WHEN len(address_levels) >= 2 OR country NOT IN ('US', 'CA', 'DE') THEN nullif(trim(address_levels[len(address_levels)].value), '') END AS locality,
  nullif(trim(postal_city), '') AS postal_city,
  nullif(trim(postcode), '') AS postcode,
  nullif(trim(street), '') AS street,
  CASE WHEN country = 'CZ' AND nullif(trim(unit), '') IS NOT NULL AND nullif(trim(number), '') IS NOT NULL
    THEN trim(number) || '/' || trim(unit) ELSE nullif(trim(number), '') END AS number,
  CASE WHEN country = 'GL' OR (country = 'CZ' AND nullif(trim(number), '') IS NOT NULL) THEN NULL ELSE nullif(trim(unit), '') END AS unit,
  CAST(bbox.ymin AS DOUBLE) AS lat,
  CAST(bbox.xmin AS DOUBLE) AS lon,
  'unknown' AS placement,
  false AS retired,
  -- Overture writes a bilingual street as one name (`Rue Neuve - Nieuwstraat`), split at clustering.
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE country = {{country}}
