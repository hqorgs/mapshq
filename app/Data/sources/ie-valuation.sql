-- Ireland's valuation list (#381, licence row S86) to the common staging schema (#21,
-- docs/data/staging-schema.md). `prepareIrishValuation` (app/Data/IrishValuation.ts) has read the
-- address lines, found the towns and made one row of each house. A row without a number is a street.
SELECT
  'ie/valuation' AS source_key,
  source_id,
  'IE' AS country,
  CAST(NULL AS VARCHAR) AS region,
  CAST(NULL AS VARCHAR) AS district,
  locality,
  postal_city,
  CAST(NULL AS VARCHAR) AS postcode,
  street,
  number,
  CAST(NULL AS VARCHAR) AS unit,
  lat,
  lon,
  CASE WHEN number IS NULL THEN 'unknown' ELSE 'parcel' END AS placement,
  false AS retired,
  CAST(NULL AS VARCHAR) AS street_alt
FROM read_parquet({{input}})
WHERE {{country}} = 'IE'
