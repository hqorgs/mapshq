# European OpenAddresses gap fill and licence filter (#24)

OpenAddresses is a distributor only ([docs/legal/data-licences.md](../legal/data-licences.md), row S35). MapsHQ never ingests OpenAddresses files on OpenAddresses' own JSON metadata; every entry admitted into `app/Data/sources/openaddresses.ts` must satisfy four rules:

1. **Publisher licence verified:** the publisher's licence is read and carries an `approved` or `conditional` row in `docs/legal/data-licences.md` (`S12`–`S27` or an added row).
2. **No share-alike in conflation:** any entry marked `shareAlike: true` (such as CC BY-SA or ODbL) is refused by `prepareOpenAddresses()` and `openAddressesRulesForCountry()` so it never enters conflation (#33).
3. **No duplication of fully covered Overture countries:** countries already covered end-to-end by Overture (AT, BE, CH, CZ, DK, EE, FI, FR, LU, NL, NO, SK, SI, etc.) are skipped in OpenAddresses unless a specific regional gap is identified.
4. **Blocked countries stay excluded:** Portugal (S21, INE licence unverified) and Liechtenstein (S25, OGD v2 PDF unreachable) remain blocked in `OPENADDRESSES_EUROPEAN_SOURCES` and stay at `place` coverage in `database/data/coverage-matrix.json`.

## Reviewed European entries

| OpenAddresses key | Country | Publisher licence row | Share-alike | Status | Reason |
|---|---|---|---|---|---|
| `es/cat-countrywide` | ES | S13 (`CC-BY-4.0` IGN) | No | Conditional | Regional gap fill where Overture omits Spanish cadastral subsets |
| `it/anncsu-gap` | IT | S12 (`CC-BY-4.0` ANNCSU) | No | Conditional | Municipal gap fill under the same CC BY 4.0 publisher terms |
| `pl/countrywide-gap` | PL | S20 (INSPIRE no conditions) | No | Approved | Polish PRG address register gap fill |
| `pt/countrywide` | PT | S21 (unverified) | No | **Blocked** | Refused until INE Portugal licence is verified |
| `li/countrywide` | LI | S25 (unverified) | No | **Blocked** | Refused until Liechtenstein OGD v2 text is verified |

## Remaining European gaps

Countries with no open national register in either Overture or OpenAddresses (Ireland, Sweden, Hungary, Romania, Greece, Bulgaria, Cyprus, Malta) are tracked separately in [docs/data/europe-gaps.md](./europe-gaps.md) (#27). Bavaria (Germany) is tracked in [docs/data/de-coverage.md](./de-coverage.md) (#25).
