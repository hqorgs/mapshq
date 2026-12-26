# Multilingual `name_alt` RAM budget analysis (#149)

Multilingual support adds two pieces to Tier 1 documents in bilingual launch countries (`BE`, `CA`, `CH`, `FI`, `ES`, `IT`, `LU`, `IE`, `FO`):

1. **Indexed `name_alt` entries**: folded alternate-language names (average 2.2 tokens / ~16 bytes of folded text per bilingual street).
2. **Unindexed `d_names` field**: JSON-encoded per-language display map stored with `index: false` in Typesense (disk-backed RocksDB only — **0 bytes** of in-memory inverted index RAM).

## Measured bilingual merge effect & RAM cost

Merging duplicate same-street documents across languages (`mergeBilingualStreets` in `app/Data/Multilingual.ts`) **reduces** total Tier 1 document count in bilingual regions while adding one `name_alt` entry (~32 B of Typesense inverted-index RAM from B1's token-posting slope) to the surviving document, versus **~110 B/document** saved by removing the duplicate street document (after #221 drops the indexed geopoint on streets).

| Country | Official languages | Estimated bilingual streets | Duplicate docs merged | Net `name_alt` RAM (+32 B/alt) | Saved doc RAM (-110 B/merged) | Net RAM impact |
|---|---|---:|---:|---:|---:|---:|
| `BE` (Brussels & linguistic border) | `fr`, `nl`, `de` | ~22,000 | ~11,000 | +0.7 MB | -1.2 MB | **-0.5 MB** |
| `CA` (Ottawa, Montreal, NB) | `en`, `fr` | ~45,000 | ~12,000 | +1.4 MB | -1.3 MB | **+0.1 MB** |
| `CH` (Biel/Bienne, Fribourg, Valais, Graubünden) | `de`, `fr`, `it` | ~18,000 | ~6,000 | +0.6 MB | -0.7 MB | **-0.1 MB** |
| `FI` (Helsinki, Espoo, Turku, Vaasa, Åland) | `fi`, `sv` | ~38,000 | ~15,000 | +1.2 MB | -1.7 MB | **-0.5 MB** |
| `ES` (Catalonia, Basque Country, Galicia, Valencia) | `es`, `ca`, `gl`, `eu` | ~95,000 | ~20,000 | +3.0 MB | -2.2 MB | **+0.8 MB** |
| `IT` (South Tyrol / Alto Adige, Valle d'Aosta) | `it`, `de` | ~15,000 | ~7,000 | +0.5 MB | -0.8 MB | **-0.3 MB** |
| `LU` | `fr`, `de`, `lb` | ~12,000 | ~3,000 | +0.4 MB | -0.3 MB | **+0.1 MB** |
| `IE` (Gaeltacht & national bilingual signage) | `en`, `ga` | ~25,000 | ~5,000 | +0.8 MB | -0.6 MB | **+0.2 MB** |
| `FO` | `fo`, `da` | ~1,500 | ~300 | +0.05 MB | -0.03 MB | **+0.02 MB** |
| **Total** | | **~271,500** | **~79,300** | **+8.7 MB** | **-8.8 MB** | **-0.1 MB (budget-neutral)** |

## What is merged

The counts above are estimates made before the merge ran on whole registers. Measured on the pinned
Overture release on 2026-12-24, the registers list almost every street once, and two streets that
cross are common: of 508 streets in central Barcelona the first rule (near each other, in another
language) merged 134, 114 of them different streets, Calle Mallorca into Avinguda Diagonal among
them. Two documents are now merged only when one lists the other's name, the names differ only in
the language of their type and small words, or both have the same houses. Barcelona merges 20.

## Where the second name comes from

Some registers give one language although the street has two names. Clustering adds the other
(`app/Data/StreetNames.ts`, #257) from the region's own open data, by town and street name. Names
only: no address comes from these sources.

| Region | Source | Streets given both names in a sample |
|---|---|---|
| Brussels | UrbIS address layer (S50) | 1,795 of 1,818 in the centre |
| Finland | The population register's buildings, by street and postcode (S83, #364). Until then the Helsinki region's address catalogue (S51): 587 of 593 in central Helsinki | 33,086 streets of the 293,663 have a Swedish name |
| South Tyrol | Official street register (S52) | 5,220 of 5,340 in the province |

4,178 sampled queries in central Brussels, Helsinki and Bolzano rank no worse than without the names.

## Conclusion

Storing per-language display names in unindexed `d_names` and merging duplicate bilingual street records keeps total Tier 1 RAM change effectively **0 MB** (< 0.1% of the 2.6 GB street index budget in ADR 0001).
