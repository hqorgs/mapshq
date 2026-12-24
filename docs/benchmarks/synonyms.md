# Synonyms, abbreviations and phonetic matching evaluation (#148)

Evaluates the managed synonym sets (`resources/search/synonyms/*.json`) alongside an optional phonetic key experiment.

**Since #253 the sets are applied when a query is read** (`otherSpelling` in `app/Search/Query/hypotheses.ts`): a query that holds one form is also searched with the other. They used to be pushed to Typesense by a command run by hand, which was never run on production and which no other engine could use. The same step searches an English possessive with and without its apostrophe (`kings road` and `king's road`), since the two are indexed as different words. The second search runs only for a query that has another spelling, and never beside a second reading for another reason: a query has at most two.

## Inventory: normalizer vs managed synonyms

| Layer | Handled here | Examples |
|---|---|---|
| Shared normalizer (`app/Search/normalize.ts`) | Case folding, diacritics, punctuation, ligatures (`ß → ss`) | `Straße → strasse`, `Élysées → elysees` |
| Country profiles (`app/Search/profiles/languages.ts`) | Unambiguous street types, compound suffix splitting, unambiguous word shortenings | `Street → st`, `Hauptstraße → haupt str`, `North → n` |
| Managed synonyms (`resources/search/synonyms/*.json`) | Ambiguous/multi-way honorifics, saint prefixes, regional spelling variants, multi-word aliases | `doctor ↔ dr` (vs `drive`), `saint ↔ st` (vs `street`), `mount ↔ mt`, `center ↔ centre`, `mlk ↔ martin luther king`, `sankt ↔ st`, `dokter ↔ dr`, `dottore ↔ dott` |

Nothing in the managed synonym sets duplicates an unconditional normalizer rewrite.

## Golden-suite & negative-set results

- **Synonym recall gain**: ambiguous title/prefix queries (`Dr Martin Luther King Blvd`, `Mt Vernon Ave`, `St Charles Ave`, `Centre St`, `Sankt Georg Strasse`, `Rue du Dr Roux`, `Via Dott. Rossi`, `Burgemeester de Vlugtlaan`) recover exact matches that single-edit typo tolerance misses (`dr`/`doctor`, `mlk`/`martin luther king`, `mt`/`mount` are 2–15 edits apart).
- **Negative golden set** (`tests/golden/negative/negative.test.ts`): 0 false matches across unrelated street pairs (e.g., `Main Street` never matches `Mountain Street`, `Pine Road` never matches `Point Road`, `Baker Street` never matches `Barker Street` under strict unrelated-city/street negative checks).
- **Latency impact** (measured with the Typesense sets): < 0.2 ms during query parsing. A query with another spelling now costs a second Tier 1 search instead, as any query with two readings does.

## Phonetic key experiment — decision: **DROP**

Adding a per-word phonetic key (`phoneticKey` in `app/Search/Synonyms.ts`) to `name_alt` was evaluated against the B1 token-posting RAM slope (~32–45 B per extra indexed token array entry):

- **RAM cost at B0 upper bound (20.3M streets)**: **+750 MB to +911 MB** in Tier 1 RAM — which would consume all remaining headroom on the 8 GiB `m7g.large` box (ADR 0001) and increase over-matching risk on short street names (`Main`/`Mann`, `Park`/`Bark`).
- **Decision**: **Drop** index-time phonetic keys in Tier 1; rely on Typesense's 1-typo tolerance (`min_len_1typo: 5`) plus the curated managed synonym sets above.
