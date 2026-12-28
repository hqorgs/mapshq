# Developing MapsHQ locally

From a fresh clone to a working `GET /v1/suggest`, with real data. Network is needed only for the
install and the one-time sample download; after that, `./buddy dev` and `./buddy test` run offline.

## Setup

```bash
bun install
./buddy migrate
./buddy seed --only-seeders DataSourceSeeder --skip-models
./buddy maps:sample --load
./buddy maps:dev-account
./buddy dev
```

`maps:dev-account` prints two keys. Put the secret one in your shell, then:

```bash
export MAPSHQ_SECRET_KEY=mapshq_sk_...
curl -i -H "X-MapsHQ-Key: $MAPSHQ_SECRET_KEY" 'http://localhost:3008/v1/suggest?q=8%20rue%20de%20miromesnil'
curl -H "X-MapsHQ-Key: $MAPSHQ_SECRET_KEY" 'http://localhost:3008/v1/attribution?format=text'
```

The first answer is `8 Rue de Miromesnil, 75008 Paris 8e Arrondissement` at rooftop confidence, with
a `Server-Timing` header for each pipeline stage.

## What each step does

| Step | What it does |
|---|---|
| `./buddy seed --only-seeders DataSourceSeeder --skip-models` | Loads the source registry (`database/data/coverage-matrix.json`): licences, credit lines, which sources may be ingested |
| `./buddy maps:sample --load` | Cuts Paris 8e out of the pinned Overture release (about 8,000 addresses, a few MB), runs the same stage, conflate, localities and cluster steps as `maps:build`, writes both tiers to `storage/maps/releases/sample/`, and makes it the active release |
| `./buddy maps:load --release <id>` | Checks a release in `storage/maps/releases/<id>/` and points the API at it |
| `./buddy maps:dev-account` | Signs up `dev@mapshq.test` the way the form does (personal team, default project, terms accepted, address marked verified) and prints its password once, plus a secret key and a publishable key limited to the local origins. Rerunning keeps the account and replaces both keys. Refused unless `APP_ENV` is `local`, `development` or `dev` |
| `./buddy dev` | Starts the servers; the API is on port 3008 |

Rebuilding an area as a new release writes id redirects against the active one (or `--previous <id>`),
so ids from the old release still retrieve; `./buddy maps:ids --from <old> --to <new>` measures how many
ids survive, following those redirects, and records it on the new release's `IndexBuild` when there is
one (#58).

To watch scraping detection act, send harvest-shaped traffic with a throwaway key:
`./buddy maps:simulate-scraper --key <key> --kind sweep` (or `walk`, `proximity`); see
[abuse-detection.md](./api/abuse-detection.md) (#67).

Another area: `./buddy maps:sample --bbox west,south,east,north --release my-area --load`. Every
launch country with Overture addresses works: `OVERTURE_DATASETS` in `app/Data/sources/overture.ts`
maps each Overture dataset to its coverage-matrix row, rows whose licence is blocked are dropped, and
a dataset no rule names stops staging until it has been reviewed.

## How the API finds its data

- `storage/maps/current.json`, the release pointer, names the active release directory.
- That directory holds `streets-<shard>.jsonl.zst` (Tier 1), `addr-<country>.sqlite` with its
  manifest (Tier 2) and `release.json` (sources and their dates, for credit lines).
- With `MAPS_ENGINE=memory`, the default, the API imports the Tier 1 documents into memory on the
  first request; restart `./buddy dev` after `maps:load` to serve a different release.
- With `MAPS_ENGINE=sqlite`, `maps:load` writes the Tier 1 documents into one SQLite file per
  release in `MAPS_SQLITE_DIR` (`storage/maps/tier1`) and searches it from the API process, through
  the operating system's page cache: no server to run, and the same answers as Typesense. A release
  built with `MAPS_SQLITE_ARTIFACT=true` carries that file (`tier1-<release>.sqlite`), and `maps:load`
  takes it as it is instead of importing.
- To run on Typesense as production does, start the server pantry installs from `config/deps.ts`
  (`pantry/.bin/typesense-server`) with a key of your choosing, set `MAPS_ENGINE=typesense` and
  `TYPESENSE_API_KEY` to that key in `.env`, and load the release again. `maps:load` imports it into
  a collection of its own and makes it the active one:

  ```bash
  mkdir -p storage/maps/typesense
  ./pantry/.bin/typesense-server --data-dir storage/maps/typesense --api-key <local key> --listen-address 127.0.0.1 --api-port 8108
  ./buddy maps:load --release sample
  ```

  `tests/search/typesense-street-index.test.ts` runs the street index contract against it when it
  answers, and skips when it does not.
- With no release loaded, `/v1/suggest` answers 503.

Everything under `storage/maps/` is git-ignored.

## Tests

`./buddy test` needs no network and no release: the search tests use an in-memory sample
(`tests/fixtures/sample.ts`). See `docs/testing.md`.

## A sample with units

The Paris data has no units. For unit-level addresses (`2 Aguadilla Street # 3`), build the Boston
sample, where Massachusetts' statewide register gives most addresses one:

```bash
./buddy maps:sample --country US --bbox=-71.090,42.340,-71.065,42.355 --release us-boston --load
```

It takes a few minutes: besides the addresses it downloads the TIGER/Line places of the states the
area touches, for localities. `tests/golden/us.jsonl` was sampled from it.

## Philippines sample

To load a compact local Philippines sample (Metro Manila, Cebu City, Davao City, Blk/Lot
subdivision addresses, and PSGC barangays) with no network download or DuckDB build:

```bash
./buddy maps:sample --preset ph --release ph-sample --load
```

Full-country Philippines downloads, DuckDB staging, and index builds (`PH` via Overture business
streets and GeoNames places/postcodes/barangays) run on the AWS builder (`docs/runbooks/builder.md`)
rather than a local laptop.
