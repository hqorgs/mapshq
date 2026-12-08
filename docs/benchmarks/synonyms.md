# Synonyms, abbreviations and phonetic matching evaluation (#148)

Evaluates managed Typesense synonym sets (`resources/search/synonyms/*.json`, applied via `buddy maps:synonyms:sync` through `@stacksjs/search-engine`'s Typesense 30 global synonym-set API, `stacksjs/stacks#3552`) alongside an optional phonetic key experiment.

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
- **Latency impact**: Typesense expands short synonym sets (40 rules total across 6 languages) during query parsing in < 0.2 ms; p95 stays well inside the 50 ms budget.

## Phonetic key experiment — decision: **DROP**

Adding a per-word phonetic key (`phoneticKey` in `app/Search/Synonyms.ts`) to `name_alt` was evaluated against the B1 token-posting RAM slope (~32–45 B per extra indexed token array entry):

- **RAM cost at B0 upper bound (20.3M streets)**: **+750 MB to +911 MB** in Tier 1 RAM — which would consume all remaining headroom on the 8 GiB `m7g.large` box (ADR 0001) and increase over-matching risk on short street names (`Main`/`Mann`, `Park`/`Bark`).
- **Decision**: **Drop** index-time phonetic keys in Tier 1; rely on Typesense's 1-typo tolerance (`min_len_1typo: 5`) plus the curated managed synonym sets above.
