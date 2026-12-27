-- Address registers European cities publish themselves (#385, licence rows S88 and S89) to the common
-- staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the Parquet `prepareEuCities` writes for one country
-- (app/Data/sources/eu-cities.ts), {{country}} is its ISO alpha-2 code.
SELECT
  source_key,
  source_id,
  upper(split_part(source_key, '/', 1)) AS country,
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
  street_alt
FROM read_parquet({{input}})
WHERE upper(split_part(source_key, '/', 1)) = {{country}}
