# OpenAddresses in Europe (#24)

OpenAddresses is a distributor ([data licences](../legal/data-licences.md), row S35): each file keeps its publisher's licence, and OpenAddresses' own licence note is not proof of it. Most of its European sources reach MapsHQ through Overture already, so only sources for places Overture lacks are worth staging. One qualifies today.

`app/Data/sources/openaddresses.ts` lists the sources a build stages. Each needs a licence row of its own read at the publisher, no share-alike (#33), one pinned file with its SHA-256, and a cleaning step written for that file. A build refuses other bytes, a missing column or a municipality it does not know.

## Greece: `gr/countrywide`

- **Publisher:** the Hellenic Cadastre, on [data.gov.gr](https://data.gov.gr/dataset/16068541-970c-4d1a-8047-b95fd4d261ba), CC BY 4.0 (row S49).
- **What it is:** the addresses property owners declared, in capitals without accents. No postcodes.
- **Pinned file:** the upload of 2026-09-29, 2,292,989 rows.

| Step | Rows |
|---|---|
| In the file | 2,292,989 |
| Staged | 1,343,442 |
| After conflation (duplicates within 75 m removed) | 1,236,678 |
| Streets after conflation | 105,213 |
| Municipalities with at least one address | 268 of 332 |

What is left out: rows with no house number or `0`, cadastral codes in the number column, land named by its plot or redistribution (`ΦΕΡΕΣ ΑΝΑΔΑΣΜΟΣ ΑΝΑ 1994`), and corners (`Α & Β` with fewer than three house numbers in the municipality; `ΚΑΡΑΟΛΗ & ΔΗΜΗΤΡΙΟΥ`, one street, stays).

The file names a municipality in the genitive (`ΔΗΜΟΣ ΚΟΜΟΤΗΝΗΣ`). `database/data/gr-municipalities.json` gives the name it goes by (`Κομοτηνή`) and, where its seat is another town, that town (`Πέλλα`, seat `Γιαννιτσά`), so either finds the street.

**Position.** Checked against known streets: Ermou and Panepistimiou in Athens, and Tsimiski and Ermou in Thessaloniki, lie where they should. Where one address was declared more than once the points are 35 m apart at the median, but 3% of all addresses have declarations more than 200 m apart; conflation keeps those apart and flags them ambiguous.

**Limits.** A street has the numbers its owners declared, not all of them. Places with few declarations have few addresses: Santorini has 2, Alonnisos 5, Milos 7. Names are shown without accents (`Ερμου`), as the source has them; search ignores accents.

## Looked at and not staged (2026-12-22)

| OpenAddresses source | Why not |
|---|---|
| `cy/countrywide` | CC BY 4.0 (data.gov.cy), but no house numbers and about 4% of the country |
| `pt/countrywide` | Same publisher as the blocked Overture source (S21). OpenAddresses says CC BY 4.0; the publisher's page does not state it |
| `pt` Cascais | CC BY at the publisher; one municipality of 308. Worth adding only if S21 stays blocked |
| `se` Gothenburg | CC0 on data.europa.eu, but the download host's certificate does not verify, so the file cannot be trusted |
| `se` Malmö | CC0 by OpenAddresses only; the publisher's page did not answer |
| `se` Stockholm, Nacka | No licence stated |
| `bg/countrywide` | No licence stated |
| `bg` Sofia | CC BY 4.0 by OpenAddresses only; the publisher's API gave no licence |
| `ro` Bucharest | No licence stated |
| Ireland, Hungary, Malta | No OpenAddresses source |

Liechtenstein (`li/countrywide`) comes through Overture: its licence was read on 2026-12-22 and row S25 is no longer blocked. All 12,966 addresses there have a number, a street and a postcode.

What remains without house numbers is in [European gap countries](./europe-gaps.md) (#27) and, for Bavaria, [Germany](./de-coverage.md) (#25).
