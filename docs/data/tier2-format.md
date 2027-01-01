# Tier 2 address store, format version 1

The Tier 2 store holds every house number of a shard (one country, or part of one) in a read-only
SQLite file, `addr-<shard>.sqlite`, with one row per street. House numbers never enter RAM-resident
search structures: a lookup is one primary-key read, a decode and a binary search (ADR 0001, #35).

- Encoder, decoder and search: `app/Search/tier2/codec.ts`
- Builder: `app/Search/tier2/build.ts`, run by `app/Jobs/BuildAddressStoreJob.ts`
- Street id: `app/Data/StreetKey.ts`
- Tests: `tests/data/tier2-codec.test.ts`

Measured on all of France (Overture `2026-11-18.0`): 26,051,677 addresses on 2,189,190 streets in
224.8 MB, **8.63 bytes per address** including SQLite overhead; every address decoded identically
after encoding. Benchmark B5 (#8) has the full measurement.

## File

```sql
CREATE TABLE street (id INTEGER PRIMARY KEY, hn BLOB NOT NULL);
CREATE TABLE source (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
```

- `street.id` is the street id: XXH64 (seed 0) of the canonical key
  `COUNTRY|region|locality|street` (each part folded by `foldText`, #31) with the top bit cleared.
  It is the Tier 1 document id as a decimal string. 63 bits keep it a positive SQLite integer.
- `street.hn` is the house-number blob below.
- `source` is the store's global source table: blobs refer to sources by `source.id`, and the
  resolved address reports `source.slug`.
- `meta` holds `format` (`mapshq-tier2`), `format_version`, `normalization_version`, `shard`,
  `release`, `streets`, `addresses`, `postcodes`, `postcode_streets`, `street_keys`, `cells`,
  `street_cells` and `geometries`.

Every shard also carries the reverse-geocoding spatial cell table (#140):

```sql
CREATE TABLE cell (quadkey INTEGER PRIMARY KEY, entries BLOB NOT NULL);
```

- `cell.quadkey` is the zoom-16 Web Mercator tile encoded as an unsigned 32-bit Morton integer
  (bit-interleaved `y` and `x`, identical to the 16-digit base-4 quadkey string).
- `cell.entries` packs every non-range address point whose coordinate falls in that tile, sorted by
  `(street_id, hn_index)`. `GET /v1/reverse` reads the containing cell and overlapping neighbours
  through the Tier 2 worker pool, picks the nearest points within the search radius, and resolves
  their `street.hn` rows in the same worker turn.
- The table is read only when it exists: a file built before it answers `supported: false`, and
  reverse geocoding falls back to street centroids and places.

A shard also carries the same table for the streets no address names (#275): all of Great Britain's,
and the US streets that come from Census edges.

```sql
CREATE TABLE street_cell (quadkey INTEGER PRIMARY KEY, entries BLOB NOT NULL);
```

- `street_cell.entries` packs those streets' own points, from `addresses/country=CC.streets.parquet`,
  in the blob format of `cell`. `hnIndex` is always 0 and means nothing: the street has no `street` row.
- `GET /v1/reverse` reads both tables for the street next to a coordinate. Typesense is not asked,
  because it keeps no location for streets. A file built before this table answers from `cell` alone.

A shard may also carry simplified street centrelines for curved-street interpolation (#146):

```sql
CREATE TABLE geometry (street_id INTEGER PRIMARY KEY, line BLOB NOT NULL);
```

- `geometry.street_id` matches `street.id`.
- `geometry.line` is the version 1 polyline blob below. It is populated by
  `app/Jobs/BuildStreetGeometryJob.ts` (`populateStreetGeometry` in `app/Search/tier2/build.ts`)
  from sources permitted under the licence review (for example US Census TIGER centrelines).
- The table is optional: a shard built without it interpolates linearly between endpoints.

Every shard also has address verification's key index (#141):

```sql
CREATE TABLE street_key (postcode TEXT NOT NULL, name TEXT NOT NULL, street_id INTEGER NOT NULL,
  PRIMARY KEY (postcode, name, street_id)) WITHOUT ROWID;
```

- One row for each full postcode and street spelling written on the street's addresses, keyed by
  `verifyKeyOf` (`app/Search/tier2/verifyKey.ts`): the postcode compact and lower case, any country
  prefix dropped (`sw1a2aa`, `00024`), and the street's canonical name, the Tier 1 `name` form
  (`friedrich str`). `POST /v1/verify` keys the address it is asked about with the same function,
  so a lookup is one primary-key range read. An address without a full postcode or a street name
  has no row.
- The table is read only when it exists: a file built before it answers that the shard has no
  key index, and verification falls back to search. The staging input carries the street as
  written in a `street` column for it.

A shard of a country with unit postcodes (GB, CA, NL, IE, PT; #30) has two more tables:

```sql
CREATE TABLE postcode (code TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL,
  addresses INTEGER NOT NULL, min_lon REAL NOT NULL, min_lat REAL NOT NULL, max_lon REAL NOT NULL,
  max_lat REAL NOT NULL, locality TEXT, region TEXT, source TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE postcode_street (code TEXT NOT NULL, street_id INTEGER NOT NULL,
  PRIMARY KEY (code, street_id)) WITHOUT ROWID;
```

- `postcode.code` is the full unit postcode, compact and upper case (`SW1A2AA`), with its centroid,
  extent, address count, and the locality, region and source with most of its addresses
  (`GET /v1/postcodes`, #156).
- `postcode_street` names the streets with at least one address on each of those codes. A
  postcode's address list (`include=addresses`) decodes those streets and keeps the entries whose
  postcode reads as the same code. Both tables are optional: a reader without them answers that the
  shard has no unit postcodes.
- `PRAGMA user_version` is the format version and `PRAGMA application_id` is `0x4D485132` ("MHQ2").
- Page size 4096. Rows are inserted in ascending id order into an empty table, so leaf pages are
  full without a VACUUM. The file is left in rollback-journal mode so a read-only open needs no
  `-wal` or `-shm` file.

Next to the file, `addr-<shard>.manifest.json` records the format and normalization versions,
shard, release, byte size, SHA-256, page size, street and address counts, the source table, and the
`PRAGMA quick_check` result and duration measured at build time. The reader (#49) refuses a file
whose manifest does not match it and does not repeat the check on every start.

## Blob

All integers are unsigned LEB128 varints unless noted; "zigzag" is a varint of
`n >= 0 ? 2n : -2n - 1`. Coordinates are integers in millionths of a degree (1e-6), which is the
precision the store guarantees to round-trip.

```text
blob     := version:u8 entryCount:varint strings sources entry*
strings  := count:varint (byteLength:varint utf8:bytes)*
sources  := count:varint globalSourceId:varint*
```

`version` is 1. A decoder refuses any other value. The string table holds every suffix, postcode
and unit used by the blob, each once, in first-use order. The source table maps the blob's local
source indexes to `source.id`.

```text
entry    := flags:u8 numberDelta:varint
            [suffix:varint]                       if flags.hasSuffix
            dLat:zigzag dLng:zigzag
            [sourceIndex:varint]                  if flags.source = 7
            [postcode:varint]                     if flags.postcodeChanges
            [rangeSpan:varint rangeDLat:zigzag rangeDLng:zigzag]   if placement = range
            [unitHeader:varint unit*]             if flags.hasUnits
unit     := string:varint dLat:zigzag dLng:zigzag
```

| Flag bits | Meaning |
|---|---|
| 0-1 | placement: 0 rooftop, 1 entrance, 2 parcel, 3 range |
| 2 | has units |
| 3 | has suffix |
| 4 | postcode changes |
| 5-7 | local source index 0 to 6; 7 means the index follows as a varint |

- **Order.** Entries are sorted by (number, suffix), suffix in code-unit order.
  `numberDelta` is the difference from the previous entry's number (the first is from 0).
- **House number.** The numeric part is the leading digits (no leading zero, at most nine digits)
  and the suffix is everything after it, verbatim: `12bis` is 12 and `bis`, `12 1/2` is 12 and
  ` 1/2`, `45/56` is 45 and `/56`. A value that does not fit that shape (`S/N`, `A12`, `012`) is
  stored with number 0 and a suffix of U+0000 followed by the whole value, so every house number
  round-trips exactly.
- **Two numbers.** A Czech or Slovak house in a town has a registry number and a street number,
  `677/10` (#241). It is stored under the street number, so entries follow the street: number 10,
  and a suffix of the street number's own suffix, U+0002 and the registry number. Only countries
  whose profile sets `registryNumbers` are stored this way; elsewhere `12/3` is a flat or a
  fraction.
- **Point.** The delta is from a prediction: the point of the last entry whose number has the same
  parity (the same side of the street in most countries), or the previous entry's point when no
  entry of that parity came before; the first entry is relative to (0, 0).
- **Postcode.** Each entry has the postcode of the previous entry unless the flag is set; then the
  varint is 0 for none or a string-table index plus 1.
- **Range.** A TIGER address range (#28) for numbers a street has no points for: `rangeSpan` is
  `(end - number) * 4 + parity` with parity 0 all, 1 odd, 2 even; the range runs from the entry's
  point to the end point, given as a delta from the entry's point. A span is at most 10,000.
  Where the entry's number is in two parts (`94-432`, as in Hawaii and Queens), the span counts
  from the second part: `94-432` with a span of 66 runs to `94-498` (#493).
- **Units.** Secondary addresses at one number hang off a base entry. `unitHeader` is
  `count * 2 + isAddress`: `isAddress` is 0 when the base number has no unit-less address and the
  entry only carries its units. Each unit's point is a delta from the base entry's point. Units
  inherit the base entry's postcode, source and placement; addresses that differ in any of those are
  separate entries at the same number.

The decoder checks every count against the bytes left and every index against its table, so a
corrupt blob fails with `Tier2FormatError` instead of allocating or reading out of bounds.

## Cell blob

Each row of `cell` holds a packed version 1 blob (`app/Search/tier2/CellReader.ts`):

```text
cell_blob := version:u8 entryCount:varint cell_entry*
cell_entry := streetIdDelta:varint hnIndex:varint dLat:zigzag dLng:zigzag
```

- `version` is 1. A decoder refuses any other value.
- Entries are sorted by `(streetId, hnIndex)`, where `streetId` is the 63-bit `street.id` and
  `hnIndex` is the 0-based index into `decodeStreet(street.hn).entries`.
- `streetIdDelta` is an unsigned LEB128 64-bit delta from the previous entry's `streetId` (the
  first is from 0), so addresses on the same street in one cell encode `streetIdDelta` in one byte.
- `dLat` and `dLng` are zigzag-encoded deltas in millionths of a degree (`1e-6`) from the tile's
  deterministic south-west corner (`tileOriginE6`).
- Every count and coordinate is bounds-checked, failing with `Tier2FormatError` on corruption.

## Geometry blob

Each row of `geometry` holds a packed version 1 street centreline polyline (`app/Search/tier2/Interpolate.ts`):

```text
geometry_blob := version:u8 vertexCount:varint (dLat:zigzag dLng:zigzag)*
```

- `version` is 1. A decoder refuses any other value.
- `vertexCount` must be at least 2.
- Each vertex is stored as zigzag-encoded deltas in millionths of a degree (`1e-6`) from the
  previous vertex (the first is from `(0, 0)`).
- Every decoded vertex is bounds-checked (`[-90, 90]`, `[-180, 180]`) and trailing bytes are
  rejected with `Tier2FormatError`.

## Lookup

`findHouseNumber(decodeStreet(blob), "12bis")` binary-searches the decoded entries and returns the
exact entries (suffix compared without case or surrounding spaces), the nearest same-parity entries
below and above, and a covering range. `scanHouseNumber(blob, ...)` returns the same without
decoding past the target. Placement is kept explicit so confidence (#50) can map it without a
rebuild: an exact rooftop or entrance point is `rooftop`; a parcel centroid, a covering range or a
same-parity bracket is `interpolated`; otherwise the result falls back to the street. A range in two
parts covers only numbers that begin as it does, and comes before the houses on either side of it.

On a street with two-part numbers, `10` finds the street number, `677/10` must agree on both, and
`677` finds the registry number when no house has it as its street number. When the two typed
numbers disagree, the house at the street number stands in as `interpolated`.

## Changing the format

Any change to the byte layout bumps `TIER2_FORMAT_VERSION` in `codec.ts`, this document's title,
and the manifest. Releases built with another version are rebuilt, never read.
