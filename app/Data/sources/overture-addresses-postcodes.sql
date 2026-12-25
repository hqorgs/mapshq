-- Overture postcodes (#302) to the staged postcode columns (#30, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the release's address files, {{country}} the ISO code. Mexico only.
--
-- A Mexican postcode can be on nothing but addresses whose street has no name, which staging leaves
-- out. The postcodes step uses one of these rows only for a code that no staged address has.
-- The addresses are counted per code and place first: one step over all of them needs too much memory.
WITH places AS (
  SELECT
    coalesce(list_filter(sources, lambda s: s.property IS NULL OR s.property = '')[1].dataset, sources[1].dataset) AS source_key,
    trim(postcode) AS code,
    nullif(trim(address_levels[len(address_levels)].value), '') AS locality,
    nullif(trim(address_levels[1].value), '') AS region,
    count(*) AS n,
    sum(CAST(bbox.ymin AS DOUBLE)) AS lat,
    sum(CAST(bbox.xmin AS DOUBLE)) AS lon
  FROM read_parquet({{input}})
  WHERE country = {{country}} AND nullif(trim(postcode), '') IS NOT NULL
  GROUP BY ALL
)
SELECT
  list(source_key ORDER BY n DESC, source_key)[1] AS source_key,
  code,
  sum(lat) / sum(n) AS lat,
  sum(lon) / sum(n) AS lon,
  list(locality ORDER BY n DESC, locality)[1] AS locality,
  list(region ORDER BY n DESC, region)[1] AS region
FROM places
GROUP BY code
