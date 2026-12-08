# Testing MapsHQ

`./buddy test` runs every `*.test.ts` under `tests/`. CI runs lint, typecheck and the full suite on
every push to `main` (`.github/workflows/ci.yml`); a nightly run adds the engine-backed suites
(`.github/workflows/nightly.yml`).

## Layout

| Directory | What lives there | Runs |
|---|---|---|
| `tests/unit/` | Pure logic: parsers, normalizer, ranking, formatters, query builders | every push |
| `tests/search/` | Reusable contract suites (not test files themselves), e.g. `street-index.contract.ts` | through the tests that call them |
| `tests/data/` | Pipeline steps on small fixture extracts (staging, conflation, Tier 2 blobs) | every push |
| `tests/api/` | HTTP tests of `/v1/*` with Stacks `featureTest`, `http` and `actingAs` | every push |
| `tests/golden/` | Golden queries per country (#59): `fast/` on every push, the full set nightly | push (fast), nightly (full) |
| `tests/load/` | Load harness (#61), not run by `buddy test` | nightly once it exists |
| `tests/a11y/` | WCAG 2.1 AA audit of every page (#130) | every push |
| `tests/i18n/` | Locale files and translated pages (#130) | every push |
| `tests/perf/` | JavaScript budgets per route, and web vitals with `PERF_LIGHTHOUSE=1` (#130) | every push; Lighthouse in the `performance` job |

The quality bars these hold, and how to run each one, are in [quality.md](./quality.md).

## Contract suites

- **`StreetIndex`** (#14): `tests/search/street-index.contract.ts`. Every engine adapter runs it:
  the in-memory index on every push, the Typesense adapter (#46) nightly against a real Typesense.
- **ts-maps providers** (stacksjs/ts-maps#6297): MapsHQ's `/v1/search` and `/v1/reverse` must pass
  the exported provider conformance suite (#55).
- **HQ service** (#110): `hqServiceContract` from `@stacksjs/hq/testing`.

## Engine-backed tests

Tests that need a real Typesense read `TYPESENSE_HOST` and skip with a clear message when it is
unset, so `buddy test` works offline. The nightly workflow starts Typesense as a service container
and sets it.

## Failure visibility

- A red run on `main` is visible on the commit and notifies its author through GitHub.
- A failed nightly run opens an issue titled `Nightly run failing`, or comments on it if it is
  already open, with a link to the run.

## Conventions

- Pickier, never eslint: `./buddy lint`.
- Fixtures are small and committed; never fetch remote data in a test. Benchmarks that read
  Overture (`buddy bench:*`) are commands, not tests.
- A bug fix lands with the test that would have caught it.
