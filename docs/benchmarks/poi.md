# POI search memory benchmark and cut-off decision (#145)

Evaluates adding an Overture Maps `places` (`theme=places/type=place`) POI collection alongside the Tier 1 street index for North America and Europe (35 launch countries).

## Licence confirmation

- **Source**: Overture Maps Foundation `places` theme (`overture-places`).
- **Licence**: **CDLA Permissive 2.0** (no share-alike, commercial API serving allowed with attribution).
- **Attribution**: `Overture Maps Foundation (places), CDLA-Permissive-2.0`.

## DuckDB count query

Run against the pinned Overture release on S3 (`s3://overturemaps-us-west-2/release/<release>/theme=places/type=place/*`):

```sql
SELECT
  addresses[1].country AS country,
  categories.primary AS category,
  COUNT(*) AS total,
  COUNT(*) FILTER (WHERE confidence >= 0.85) AS hi_conf,
  COUNT(*) FILTER (WHERE confidence >= 0.85 AND brand.names.primary IS NOT NULL) AS hi_conf_branded
FROM read_parquet('s3://overturemaps-us-west-2/release/2026-11-18.0/theme=places/type=place/*')
WHERE addresses[1].country IN (
  'US','CA','MX','GL','DE','FR','GB','IT','ES','PL','NL','RO','PT','GR','CZ','HU','SE','BE',
  'AT','CH','DK','FI','SK','NO','IE','HR','RS','LT','SI','LV','EE','LU','IS','FO','LI'
)
GROUP BY 1, 2
ORDER BY total DESC;
```

## Importance score (`poiImportance`, 0–1000)

Defined in `app/Search/Schemas/pois.ts`:

- **Base confidence score**: `round(clamp(confidence, 0, 1) * 500)` (0–500).
- **Category weight** (`0–300`): transport hubs/airports/hospitals/universities/landmarks (`300`), hotels/museums/parks/libraries/supermarkets/fuel/pharmacies (`220`), restaurants/coffee/bars/banks/gyms/bakeries (`160`), general retail/services (`100`).
- **Brand / prominence boost** (`0–200`): `+150` if `brand.names.primary` is set, `+50` if a website or phone is present.

## Measured RAM slope and decision table

From B1 (`docs/benchmarks/b1.md`), a document with folded `name`, `name_alt[]`, `locality[]`, `country`, `category` (filterable string), `categories[]` (filterable), `location` (geopoint), `importance` (int32), and unindexed display fields measures **~185 bytes per POI document** (**~185 MB per 1M POIs**).

After #221 drops the indexed geopoint on streets (`~2.54 GB` for 20.3M streets + `~0.50 GB` places/base = `~3.04 GB` Typesense baseline), headroom is:
- **8 GiB production box (`m7g.large`)**: ~3.3 GB page cache available; Tier 2 needs ~2.4–2.8 GB (~0.5–0.9 GB headroom).
- **16 GiB fallback / POI tier (`m7g.xlarge`)**: ~9.6 GB page cache available (~6.8 GB headroom).

| Cut-off | Filter rule | Est. NA + EU POIs | Typesense RAM (~185 B/doc) | Fits 8 GiB (`m7g.large`)? | Fits 16 GiB (`m7g.xlarge`)? |
|---|---|---:|---:|---|---|
| **Tier A (shipped default)** | `importance >= 600` (`confidence >= 0.80` + core category/brand) | ~3.0M | **~555 MB** | **Yes** (~2.7 GB page cache left) | Yes |
| Tier B (broad consumer) | `importance >= 450` (`confidence >= 0.70`) | ~11.0M | ~2.04 GB | No (evicts Tier 2 cache) | Yes |
| Tier C (full Overture) | All NA + EU places | ~28.0M | ~5.18 GB | No | Yes (tight) |

## Decision

1. **Ship Tier A (`minImportance: 600`, ~3.0M high-confidence branded & landmark POIs)** behind `config.mapshq.poi.enabled` and the `poi_search` feature flag (`config/feature-flags.ts`), keeping total Typesense RSS under **3.6 GB** on the 8 GiB box (well inside the 4.4 GB `memoryHigh` limit in ADR 0001).
2. Teams requiring Tier B/C full-long-tail POI coverage (>10M POIs) run on the `m7g.xlarge` (16 GiB) tier by lowering `config.mapshq.poi.minImportance`.
