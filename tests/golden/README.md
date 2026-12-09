# Golden queries

`<cc>.jsonl` holds clean rows for one country; `buddy maps:golden` expands them into prefix and
one-typo variants and checks recall against `config.mapshq.golden` and `baseline.json`.

`--sample <n>` takes rows from the active release (`app/Search/goldenSampler.ts`); `--mode` says
which: `address` (the default, one full address per street with house numbers), `street` (a street's
name and locality, only when no other street of the country shares both), `postcode` (unit postcodes
as written) or `street-and-postcode` (half each). A unit postcode has no prefix or typo variant: a cut
or edited code is another code.

- `sample.jsonl`: hand-written reference rows (the four ADR queries), run by the unit tests on the
  in-memory fixture.
- `fr.jsonl`: 200 addresses sampled with `buddy maps:golden --country FR --sample 200` from the Paris
  release `buddy maps:sample` builds. Data: Base Adresse Nationale (adresse.data.gouv.fr), Licence
  Ouverte 2.0, via Overture Maps.

Run against the sample release: `buddy maps:sample --load && buddy maps:golden --country FR`.
- `us.jsonl`: 144 addresses sampled with `buddy maps:golden --country US --sample 200` from a
  Boston (Back Bay and South End) release: `buddy maps:sample --country US
  --bbox=-71.090,42.340,-71.065,42.355 --release us-boston --load`. Data: Massachusetts statewide
  address points (MassGIS, public domain), via Overture Maps. The area has unit-level addresses
  (`2 Aguadilla Street # 3`), so it is also the development sample for units (#147).

- `gb.jsonl`: Great Britain at street level (#26): 360 streets and 20 unit postcodes, sampled with
  `--mode street` and `--mode postcode` from a Great Britain build (`buddy maps:build --countries GB`)
  of OS Open Names 2026-10. The streets are 180 in Wales and Scotland and 20 in each of England's nine
  regions. Each street row asks for `GB`, because an English street alone is read as the US. Measured
  locally in the in-memory engine, one region at a time (each region's streets and every postcode
  area in the index):

  | Part | Clean | Prefix | One typo |
  |---|---:|---:|---:|
  | Wales and Scotland | 98.6% | 95.1% | 91.8% |
  | England | 99.4% | 96.6% | 91.1% |

  Recall at 1. Data: OS Open Names (OGL v3), contains OS data © Crown copyright and database right
  2026, contains Royal Mail data © Royal Mail copyright and database right 2026.

- `poi.jsonl`: points of interest (#145), well-known places in every launch country (two or more
  each), asked for with `types=poi` and limited to their country. `expectText` is compared folded, so
  a Latin query finds a Cyrillic or Greek name. Not part of the address suite or the coverage pages'
  examples: run them with `buddy maps:golden --pois` against a release built with points of interest
  (`buddy maps:build --only pois`). `tests/golden/poi.test.ts` runs the rows whose places are in the
  committed real-data fixture (`tests/fixtures/poi-golden.jsonl`) on every CI run.
