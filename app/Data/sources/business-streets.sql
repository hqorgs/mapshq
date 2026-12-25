-- Streets and houses from business addresses (#323, licence row S48) to the common staging schema
-- (#21, docs/data/staging-schema.md). `prepareBusinessStreets` has read, cleaned and merged them.
SELECT
  concat('places/', lower(country)) AS source_key,
  source_id,
  country,
  CAST(NULL AS VARCHAR) AS region,
  CAST(NULL AS VARCHAR) AS district,
  locality,
  postal_city,
  postcode,
  street,
  number,
  CAST(NULL AS VARCHAR) AS unit,
  lat,
  lon,
  'parcel' AS placement,
  false AS retired,
  street_alt
FROM read_parquet({{input}})
WHERE country = {{country}}
