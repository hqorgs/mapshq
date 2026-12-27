-- Northern Ireland's streets (#379, licence row S84) to the common staging schema (#21,
-- docs/data/staging-schema.md). `prepareNiStreets` (app/Data/sources/ni-streets.ts) has found each
-- one's town. A row is a street, not an address: no number, and no postcode (S39 is blocked).
SELECT
  source_key,
  source_id,
  'GB' AS country,
  region,
  district,
  locality,
  postal_city,
  postcode,
  street,
  number,
  unit,
  lat,
  lon,
  placement,
  false AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE {{country}} = 'GB'
