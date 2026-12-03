# Coverage roadmap beyond North America and Europe

- Issue: #158. Depends on B1 (#5) and B5 (#8) for the memory slopes.
- Measured: 2026-12-01 against Overture release `2026-11-18.0` (the release pinned in ADR 0003).
  Source names and licences read from the Overture attribution page on 2026-12-01.
- Machine-readable copy for the coverage page (#128): `database/data/coverage-roadmap.json`.

## Summary

- Overture's addresses theme has **12 countries and territories outside the launch set**: Brazil,
  Japan, Australia, Taiwan, Colombia, Chile, New Zealand, Uruguay, Hong Kong, Singapore, New
  Caledonia and French Polynesia. Together: **151,248,002 addresses** and **4,183,294 street keys**.
- All of them together add **0.76 to 0.87 GB** of Tier 1 (Typesense) RAM and **1.31 GB** of Tier 2
  (SQLite) disk. With the launch set (3.71 GB Tier 1, 2.83 GB Tier 2, ADR 0001) that is 4.58 GB
  Tier 1 and 4.14 GB Tier 2: **everything Overture has fits the recommended 16 GiB box** and stays
  under ADR 0001's 7.5 GB Tier 1 gate, with about 2.9 GB of Tier 1 headroom left.
- What limits expansion is **licences and language work**, not memory. Only New Caledonia and
  French Polynesia are covered by an existing licence row (S16, Etalab 2.0). Every other source
  needs a row in `docs/legal/data-licences.md` before ingest.
- Outside Overture (India, China, most of Africa, the Middle East, South and South-East Asia, the
  rest of Latin America) there is no open address source in the pinned release. Those countries
  stay at place level (GeoNames, S30) unless a national source or the OSM layer (subject to
  counsel, S31) is approved for them.

## Method

- **Counts.** The B0 street-count query (`docs/benchmarks/b0.md`) run over every country *not* in
  the launch list, aggregated remotely from the public Parquet files (no local copy), with the
  same fold for region, locality and street. To fit the disk and memory limits on the
  measurement machine, distinct street keys were counted as distinct 64-bit hashes of the folded
  key instead of the strings themselves. With about 4.2 M keys the chance of any hash collision
  is about 5 x 10^-7, so the counts are exact for practical purposes. Query in
  [Query](#query).
- **Tier 1 documents.** Street keys x the B0 split factor, 1.056 (6 km cells) to 1.216 (1.5 km
  cells), measured on France. Using France's factor elsewhere is an **assumption**; settlement
  patterns differ.
- **Tier 1 RAM.** Documents x **171 bytes** (B1's worst measured marginal cost, France). Places,
  postcodes and the per-collection base overhead are not included; B1 measured about 235 MB of
  first-import overhead, already paid by the launch index.
- **Tier 2 disk.** Addresses x **8.63 bytes** (B5, France, lossless round trip). Tier 2 lives in
  the page cache, so on the box it competes with Tier 1 for RAM; ADR 0001 wants at least 75% of
  it cached.

## Per country

| Country | Source (Overture) | Licence (as Overture names it) | Licence row | Addresses | Street keys | Addr / key | No street | No number | Tier 1 docs | Tier 1 RAM | Tier 2 disk |
|---|---|---|---|---:|---:|---:|---:|---:|---|---|---:|
| BR Brazil | IBGE, 27 state files, via AddressForAll | CC0 | to add | 89,887,635 | 2,778,633 | 32.3 | 0 | 15,943,461 | 2.93 M to 3.38 M | 502 to 578 MB | 776 MB |
| JP Japan | Japanese Ministry of Land, Infrastructure and Transport (Overture's credit), 47 prefecture files, via OpenAddresses | CC BY 4.0 | to add | 19,587,926 | 157,293 | 124.5 | 9 | 1 | 166 K to 191 K | 28 to 33 MB | 169 MB |
| AU Australia | G-NAF (© Geoscape Australia, licensed by the Commonwealth of Australia), via OpenAddresses | Open G-NAF End User Licence Agreement | to add (not CC; read the EULA in full first) | 15,739,608 | 532,106 | 29.6 | 0 | 1,197 | 562 K to 647 K | 96 to 111 MB | 136 MB |
| TW Taiwan | 18 county and city civil affairs offices, via OpenAddresses | CC BY 4.0 | to add | 10,188,991 | 224,518 | 45.4 | 17 | 20,169 | 237 K to 273 K | 41 to 47 MB | 88 MB |
| CO Colombia | DANE, via OpenAddresses | CC BY 4.0 | to add | 7,786,046 | 235,633 | 33.0 | 0 | 0 | 249 K to 287 K | 43 to 49 MB | 67 MB |
| CL Chile | Instituto Nacional de Estadísticas, via AddressForAll | CC BY 4.0 | to add | 4,199,023 | 133,308 | 31.5 | 66,949 | 143,952 | 141 K to 162 K | 24 to 28 MB | 36 MB |
| NZ New Zealand | LINZ, via OpenAddresses | CC BY 4.0 | to add | 2,433,794 | 81,138 | 30.0 | 0 | 0 | 86 K to 99 K | 15 to 17 MB | 21 MB |
| UY Uruguay | IDE (Presidencia), 19 department files, via OpenAddresses | Licencia de Datos Abiertos – Uruguay | to add | 1,052,295 | 29,172 | 36.1 | 0 | 2,144 | 31 K to 35 K | 5 to 6 MB | 9 MB |
| HK Hong Kong | Digital Policy Office (English file only), via OpenAddresses | "Terms and Conditions of Use" | to add (not an open licence by name; read first) | 176,772 | 4,907 | 36.0 | 1,303 | 1,893 | 5.2 K to 6.0 K | 1 MB | 2 MB |
| SG Singapore | Singapore Land Authority, via OpenAddresses | Singapore Open Data Licence | to add | 142,210 | 3,981 | 35.7 | 0 | 17 | 4.2 K to 4.8 K | 1 MB | 1 MB |
| NC New Caledonia | Government of New Caledonia, via OpenAddresses | Licence Ouverte / Etalab 2.0 | **S16** | 51,702 | 2,412 | 21.4 | 0 | 0 | 2.5 K to 2.9 K | under 1 MB | under 1 MB |
| PF French Polynesia | Government of French Polynesia, via OpenAddresses | Licence Ouverte / Etalab 2.0 | **S16** | 2,000 | 193 | 10.4 | 478 | 0 | about 200 | under 1 MB | under 1 MB |
| **Total** | | | | **151,248,002** | **4,183,294** | 36.2 | | | **4.42 M to 5.09 M** | **0.76 to 0.87 GB** | **1.31 GB** |

Readings that need care:

- **Japan's street keys are not streets.** Japanese addresses are block-based (district, chōme,
  block, building) and most streets are unnamed. 124.5 addresses per key against about 30
  elsewhere says the `street` field holds a district or block name. Tier 1 for Japan needs its own
  key design (district + chōme as the "street" document, block and building as the Tier 2
  number), and its count must be re-measured with that key. The figures above are a lower bound.
- **Brazil:** 17.7% of addresses have no house number (often "s/n", sem número). They are still
  streets for Tier 1, but Tier 2 needs a placement rule for unnumbered points.
- **Chile:** 1.6% of rows have no street and 3.4% no number.
- **Hong Kong:** only the English file is in Overture; Chinese names would come from the same
  publisher's Chinese file, not yet in the release.
- **Australia's G-NAF EULA** is a bespoke licence. Its terms (including any restrictions on use for
  mail) must be read and recorded as a licence row before it is ingested, as was done for the US
  NAD.

## Language and script work per region

Effort is an **estimate** in engineer-weeks for one engineer, covering a country profile
(#32, #47), normalizer rules (#31), parser tests and a golden-query set; it excludes ingest
plumbing, which the source-agnostic staging (#21) already provides.

| Region | Script and format work | Effort (estimate) |
|---|---|---|
| Australia, New Zealand, Singapore | English; unit/level prefixes ("Unit 3/12 Smith St"), Singapore six-digit postcodes that identify a building | 1 to 2 weeks for all three |
| New Caledonia, French Polynesia | French; reuse the France profile; Polynesian place names with diacritics and glottal stop ('okina) | under 1 week |
| Brazil, Uruguay, Chile | Portuguese and Spanish street types (Rua, Avenida, Travessa, Calle, Pasaje), "s/n" numbers, Brazil's CEP postcodes (8 digits) | 2 to 3 weeks |
| Colombia | Grid addressing ("Calle 26 # 13-19", "Carrera 7 # 72-41"): a cross-street plus distance, needs its own parser and a Tier 2 encoding for "13-19" | 2 weeks on top of the Spanish profile |
| Hong Kong | Bilingual English and Traditional Chinese; English file first, Chinese file later with CJK tokenization | 1 week English; Chinese shares Taiwan's work |
| Taiwan | Traditional Chinese with no word spaces: n-gram or dictionary tokenization in Typesense; road, section (段), lane (巷) and alley (弄) components; several romanizations (Hanyu Pinyin, Tongyong, Wade-Giles) in signage and user input | 4 to 6 weeks |
| Japan | Kanji, kana and romaji input; no word spaces; block-based addresses with no street names; prefecture → municipality → district → chōme → block → building order (reversed in romaji); full-width digits; new Tier 1 key design (above) | 6 to 10 weeks |

## Serving tiers

Prices are AWS EC2 on-demand, Linux, us-east-1, from the AWS price list published
2026-12-01T19:55:09Z (feed behind https://aws.amazon.com/ec2/pricing/on-demand/), times 730
hours a month. Storage, snapshots and transfer are extra.

| Tier | Instance | RAM | Price | Monthly | Holds |
|---|---|---|---:|---:|---|
| S (candidate, B2 pending) | `m7g.large` | 8 GiB | $0.0816/h | $59.57 | Launch set only, if B2 passes (ADR 0001) |
| **M (recommended)** | `m7g.xlarge` | 16 GiB | $0.1632/h | **$119.14** | Launch set **plus every Overture country above** (Tier 1 4.58 GB, Tier 2 4.14 GB, about 4.8 GB of page cache still free after Tier 2 is fully cached) |
| L | `r7g.xlarge` | 32 GiB | $0.2142/h | $156.37 | Triggered when Tier 1 passes 7.5 GB (ADR 0001 gate) or Tier 2 no longer stays 75% cached: roughly 14 M more street keys, about 320 M more addresses at 23 per key (**estimate**), or POIs (#145) at scale |
| XL | `r7g.2xlarge` | 64 GiB | $0.4284/h | $312.73 | A world-scale index from national sources plus an OSM layer (**estimate**: no measurement exists) |

`r7g.xlarge` gives 32 GiB for less than `m7g.2xlarge` (32 GiB, $0.3264/h, $238.27), so memory-heavy
tiers use the `r7g` family.

For any future source: Tier 1 RAM ≈ addresses / (addresses per key) x 1.216 x 171 B, and Tier 2 ≈
addresses x 8.63 B. At the launch average of 23 addresses per key, 100 M addresses add about
0.90 GB of Tier 1 and 0.86 GB of Tier 2.

## Recommended order

Ordered by expected demand against effort. Each step starts only when its trigger fires; none is
scheduled.

| Step | Countries | Why this order | Trigger |
|---|---|---|---|
| 1 | NC, PF | Licence row already exists (S16); French profile reused; near-zero RAM | Any request, or bundle with the next French release |
| 2 | AU, NZ | English, low effort, the regions customers name first (issue text) | G-NAF EULA and LINZ rows approved, plus three sales requests or one paid customer asking |
| 3 | SG, HK (English) | Small, English | Licence rows approved (HK terms are bespoke) and a customer request |
| 4 | BR, CL, UY | Large market (Brazil is 90 M addresses), Latin script, CC0 for Brazil | Licence rows approved and Latin American signups or a paid customer |
| 5 | CO | Grid parser is its own work | After step 4's Spanish profile, on demand |
| 6 | TW, then HK Chinese | CJK tokenization is the main cost; Taiwan has named roads, so it is the easier CJK case | A paid customer or a partner in the region |
| 7 | JP | Highest effort: no street names, new Tier 1 key, CJK | A paid customer; re-measure with the Japanese key first |

Memory never gates these steps on the 16 GiB box. The box size changes only when POIs or a
non-Overture world source push Tier 1 past the 7.5 GB gate.

## Customer summary (for the coverage page, #128)

> **Coming next, on demand.** MapsHQ launches with North America and Europe. Overture's open
> address data also covers Australia, New Zealand, Brazil, Chile, Colombia, Uruguay, Japan, Taiwan,
> Hong Kong, Singapore, New Caledonia and French Polynesia, and our index has room for all of them
> on the current infrastructure. Each one is added once its data licence is reviewed and its
> address format is supported, in roughly that order, sooner when customers ask. Other countries
> are covered at city and town level today. Tell us which country you need.

## Follow-ups (not built here)

- Licence rows for each "to add" source in `docs/legal/data-licences.md` before any ingest.
- #128 renders the planned list from `database/data/coverage-roadmap.json`. `CountryCoverage`
  stores per-build counts for built countries, so a `planned` state belongs in the roadmap data,
  not in that model.

## Query

Run with the DuckDB binary in `pantry/`, `memory_limit='4GB'`, `max_temp_directory_size='1GB'`,
`threads=4`, against `s3://overturemaps-us-west-2/release/2026-11-18.0/`. Took 14 minutes 47
seconds.

```sql
WITH a AS (
  SELECT
    country, street, number, sources[1].dataset AS dataset,
    hash(country || '|' ||
    regexp_replace(lower(strip_accents(trim(coalesce(address_levels[1].value, '')))), '\s+', ' ', 'g') || '|' ||
    regexp_replace(lower(strip_accents(trim(coalesce(postal_city, address_levels[len(address_levels)].value, '')))), '\s+', ' ', 'g') || '|' ||
    regexp_replace(lower(strip_accents(trim(street))), '\s+', ' ', 'g')) AS k
  FROM read_parquet('s3://overturemaps-us-west-2/release/2026-11-18.0/theme=addresses/type=address/*')
  WHERE country NOT IN ('US', 'CA', 'MX', 'GL', 'AT', 'BE', 'CH', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FO', 'FR', 'HR', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'NL', 'NO', 'PL', 'PT', 'RS', 'SI', 'SK')
)
SELECT
  country,
  count(*) AS addresses,
  count(DISTINCT k) FILTER (WHERE street IS NOT NULL AND street <> '') AS street_keys,
  count(*) FILTER (WHERE street IS NULL OR street = '') AS no_street,
  count(*) FILTER (WHERE number IS NULL OR number = '') AS no_number,
  string_agg(DISTINCT dataset, '; ') AS datasets
FROM a
GROUP BY country
ORDER BY addresses DESC
```

## Sources

- Overture licensing and attribution (read 2026-12-01): https://docs.overturemaps.org/attribution/
- Overture addresses theme, release `2026-11-18.0`:
  `s3://overturemaps-us-west-2/release/2026-11-18.0/theme=addresses/type=address/`
- Memory slopes: `docs/benchmarks/b0.md` (split factor), `docs/benchmarks/b1.md` (171 B per
  document), `docs/benchmarks/b5.md` (8.63 B per address), ADR 0001
- AWS EC2 on-demand prices (read 2026-12-01):
  https://b0.p.awsstatic.com/pricing/2.0/meteredUnitMaps/ec2/USD/current/ec2-ondemand-without-sec-sel/US%20East%20(N.%20Virginia)/Linux/index.json
