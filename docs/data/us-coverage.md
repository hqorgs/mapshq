# United States address coverage and gap fill (#23)

This document records how MapsHQ ingests United States addresses across Overture, direct USDOT National Address Database (NAD) releases, and Census TIGER/Line ranges, and how per-state coverage gaps are measured.

## Approved and blocked US sources

Every US source is governed by [docs/legal/data-licences.md](../legal/data-licences.md):

| Licence row | Source | Slug(s) | Status | Notes |
|---|---|---|---|---|
| S01 | Overture US NAD snapshot | `overture-us-nad` | Approved with conditions | Courtesy credit + USDOT disclaimer; mailing-list prohibition in terms |
| S02 | Overture US public-domain / CC0 / PDDL county & city registers (MA, LA County, SF, etc.) | `overture-us-public-domain` | Approved | Includes unit-level addresses (e.g. Massachusetts statewide register) |
| S03 | Overture US CC BY 4.0 county & city registers | `overture-us-cc-by` | Approved with conditions | Per-county credit + CC BY 4.0 link |
| S04 | Overture US CA & FL public-record counties | `overture-us-ca-fl-public-record` | Approved with conditions | Counsel question 6 |
| S05 | Overture US Minnesota (MnGeo) | `overture-us-mn` | Approved with conditions | Carry MnGeo disclaimer |
| S06 | Michigan county licence agreements (Allegan, Kent, Muskegon) | `overture-us-mi-counties` | **Blocked** | Revocable / modification reserved; dropped at staging |
| S07 | US local sources with unread terms (CO, OR, Oakland MI, MS, NYC, Carson City NV) | `overture-us-unread-local` | **Blocked** | Dropped at staging until terms are read and approved |
| S33 | USDOT National Address Database direct download | `nad-us` | Approved with conditions | Staged by `app/Data/sources/us-nad.sql` with `placement` and `retired` lifecycle columns |
| S34 | US Census TIGER/Line ADDRFEAT ranges | `tiger-us` | Approved with conditions | Staged by `buddy maps:tiger` (#28) for interpolated fallback only |
| S35 | OpenAddresses US distributor | per-publisher row required | Approved with conditions | Never ingested under a blanket slug; each state/county needs its own licence row |

## Direct USDOT NAD staging (`us-nad.sql`)

Overture includes a snapshot of the NAD, but strips point-placement precision and lifecycle (`Retired`) metadata and can lag fresh USDOT releases. The direct `us-nad` mapping (`app/Data/sources/us-nad.sql` + `app/Data/sources/us-nad.ts`) preserves both.

USDOT publishes the NAD as one data.transportation.gov dataset (`fc2s-wawr`, "National Address Database (NAD) Text File") whose single file, an 8.5 GB ZIP64 archive compressed with Deflate64, each quarterly compile replaces. A release is named by its compile date, pinned in `MAPS_US_NAD_VERSION` (`config.mapshq.build.usNadVersion`, `2026-09-30`); a build checks the dataset's description first and fails, naming the newer compile, once USDOT has replaced it. The archive is streamed to disk and inflated by 7-Zip (p7zip, declared in `config/deps.ts`).

The mapping keeps:

- **Placement precision:**
  - `Structure - Entrance` → `entrance`
  - `Structure - Rooftop` and other `Structure` values → `rooftop`
  - `Parcel - …`, `Site`, `Property Access` → `parcel` (never promoted to `rooftop`)
  - `Linear Geocode` and interpolated values → `range`
  - Anything else → `unknown`
- **Lifecycle filtering:** a row whose `Lifecycle` is `Retired`, or whose `Expire` date had passed at the compile, sets `retired = true` and is dropped at staging under the `retired` drop reason.
- **Conflation:** Overture's `overture-us-nad` rows are an earlier copy of the same file without its placement or lifecycle, so where `nad-us` is staged conflation leaves the copy out (`COPY_OF` in `app/Data/SourcePriority.ts`) and reports how many rows that was. Overture's county and city registers still take part, and rank above the direct NAD where both state the same placement.

## Measuring per-state shortfalls

`analyzeUsStateCoverage()` and `rankUsStateShortfalls()` (`app/Data/sources/us-nad.ts`) compare staged US address counts per state (`region`) against US Census ACS housing-unit baselines (`US_STATE_HOUSING_UNITS`, 50 states + DC + PR):

- **`covered`**: staged ratio `>= 0.85` of housing units
- **`partial`**: staged ratio `0.50` to `< 0.85`
- **`gap`**: staged ratio `< 0.50`

States are ranked by absolute address shortfall first, then ratio, so gap-fill work targets the largest real-world shortfalls (historically non-participating NAD states such as CA/IL/FL/MI/NY/PA counties where county-level open registers or refreshed NAD releases have the biggest impact).

Any additional state or county source added beyond `nad-us` must:

1. Have its publisher licence read and recorded as a new row in `docs/legal/data-licences.md`.
2. Receive its own `DataSource` slug in `database/data/coverage-matrix.json`.
3. Add a dedicated SQL mapping in `app/Data/sources/us-<state>.sql` (or use the licence-filtered OpenAddresses mapping in #24).

## Interpolated fallback

Where neither Overture nor direct NAD carries a house point, `buddy maps:tiger` (#28) joins TIGER/Line `ADDRFEAT` address ranges onto conflated US streets so `/v1/suggest` and `/v1/search` return interpolated coordinates marked with `confidence: 'interpolated'`.
