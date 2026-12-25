# Benchmark B2: typeahead latency

- Machine: m7g.xlarge, 4 CPUs, 15 GiB of memory
- Index: 15,245,182 documents, a built release, in Typesense, through the search pipeline in process, without the HTTP server or the result cache
- Typing: 20,000 addresses sampled, 1,326 typed in the measured cells, every prefix from three characters, about 7% with one typo
- Each cell: 60 seconds. The budget is p50 under 20 ms and p95 under 60 ms.

| Instance | RPS | State | Proximity | Countries | Tier 2 | p50 (ms) | p95 (ms) | p99 (ms) | Errors | Peak CPU (%) | Peak engine RSS (MB) | Verdict |
|---|---:|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| m7g.xlarge | 20 | importing | no | no | yes | 14.9 | 425.1 | 980.7 | 2.17% | 100 | 2541 | FAIL |
| m7g.xlarge | 20 | importing | yes | no | yes | 38.1 | 722.7 | 1209.9 | 7.42% | 100 | 2523 | FAIL |
| m7g.xlarge | 20 | importing | no | yes | yes | 14.4 | 309.2 | 742.8 | 1.25% | 99 | 2526 | FAIL |
| m7g.xlarge | 20 | importing | yes | yes | yes | 137.9 | 955.3 | 1387.9 | 29.42% | 100 | 2683 | FAIL |
| m7g.xlarge | 50 | importing | no | no | yes | 28.1 | 400.3 | 776.4 | 5.43% | 99 | 2526 | FAIL |
| m7g.xlarge | 50 | importing | yes | no | yes | 265.7 | 795.6 | 1325.9 | 37.70% | 100 | 2523 | FAIL |
| m7g.xlarge | 50 | importing | no | yes | yes | 78.5 | 533.8 | 1113.2 | 12.27% | 100 | 2557 | FAIL |
| m7g.xlarge | 50 | importing | yes | yes | yes | 290.0 | 1004.8 | 1358.2 | 58.20% | 100 | 2729 | FAIL |
| m7g.xlarge | 100 | importing | no | no | yes | 245.5 | 574.4 | 896.1 | 24.63% | 100 | 2528 | FAIL |
| m7g.xlarge | 100 | importing | yes | no | yes | 306.1 | 879.6 | 1344.2 | 65.18% | 100 | 2521 | FAIL |
| m7g.xlarge | 100 | importing | no | yes | yes | 287.4 | 631.8 | 1110.9 | 42.08% | 100 | 2530 | FAIL |
| m7g.xlarge | 100 | importing | yes | yes | yes | 315.1 | 1003.2 | 1421.2 | 81.63% | 100 | 2710 | FAIL |

## m7g.xlarge, 20 requests a second, importing, text only

539,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 327 |
| 5 to 10 ms | 172 |
| 10 to 20 ms | 148 |
| 20 to 40 ms | 152 |
| 40 to 60 ms | 76 |
| 60 to 100 ms | 61 |
| 100 to 200 ms | 88 |
| 200 to 500 ms | 104 |
| over 500 ms | 46 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 360 | 8 | 10.6 | 271.6 | 20% | `3494 South Unit`, 952 ms |
| three words or more, ending in 2 letters | 123 | 2 | 72.0 | 623.5 | 19% | `322 A NORTH END OMAK LA`, 1253 ms |
| three words or more, ending in one letter | 114 | 3 | 17.2 | 899.1 | 19% | `11 North P`, 1501 ms |
| three words or more, ending in a number | 171 | 5 | 16.5 | 290.9 | 10% | `322 A NORTH END OMAK LAKE Road, Omak, WA 98`, 808 ms |
| three words or more, ending in 3 letters | 87 | 3 | 37.4 | 412.6 | 10% | `322 A NORTH END OMAK LAKE Roa`, 1357 ms |
| two words, ending in one letter | 33 | 1 | 39.2 | 1466.5 | 7% | `3494 S`, 1477 ms |
| two words, ending in four letters or more | 98 | 0 | 6.3 | 371.3 | 5% | `11 North`, 499 ms |
| two words, ending in 2 letters | 31 | 2 | 45.0 | 717.9 | 5% | `201 St`, 1285 ms |
| one word, ending in four letters or more | 77 | 0 | 3.4 | 48.2 | 3% | `Calle`, 980 ms |
| one word, ending in 3 letters | 15 | 1 | 23.3 | 1155.3 | 2% | `Cal`, 1155 ms |
| two words, ending in 3 letters | 28 | 1 | 14.7 | 296.3 | 1% | `Via Ant`, 338 ms |
| two words, ending in a number | 13 | 0 | 2.8 | 54.1 | 0% | `Uliac 3`, 54 ms |
| one word, ending in a number | 24 | 0 | 0.2 | 0.4 | 0% | `51615`, 2 ms |

```text
CPU, 0 to 100%         ▄▅▆▇▆▆▆▆▅▇▆██▇█▇▆▇▆▇▇▆▅██▇▆▇▆▅▅▅▇▆█▇▅▅▆▅▅▅▆█▇▆▅▅▇█▇▅▇▇█▇▆██▆
Engine memory, 0 to 2541 MB ████████████████████████████████████████████████████████████
```

Over budget: server p95 425.1 ms >= 60 ms

Over budget: error rate 2.17% > 0.10%

## m7g.xlarge, 20 requests a second, importing, proximity

470,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 221 |
| 5 to 10 ms | 146 |
| 10 to 20 ms | 104 |
| 20 to 40 ms | 92 |
| 40 to 60 ms | 61 |
| 60 to 100 ms | 89 |
| 100 to 200 ms | 136 |
| 200 to 500 ms | 176 |
| over 500 ms | 86 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 103 | 17 | 188.9 | 1049.0 | 21% | `Calle Langosta la S-N, 38618 Granadilla de`, 1500 ms |
| three words or more, ending in four letters or more | 309 | 28 | 22.6 | 314.8 | 16% | `Call Langosta la S-N, 38618 Granadill`, 816 ms |
| three words or more, ending in one letter | 103 | 9 | 37.2 | 1169.9 | 14% | `9e Rue d`, 1506 ms |
| three words or more, ending in a number | 170 | 6 | 56.4 | 412.1 | 13% | `50 County Road 1`, 892 ms |
| two words, ending in one letter | 30 | 3 | 295.8 | 1401.6 | 9% | `1 S`, 1432 ms |
| three words or more, ending in 3 letters | 83 | 11 | 68.6 | 449.3 | 7% | `Calle Langosta la S-N, 38618 Granadilla de Abo`, 892 ms |
| two words, ending in 2 letters | 35 | 2 | 143.2 | 998.2 | 6% | `9e Ru`, 1325 ms |
| two words, ending in four letters or more | 89 | 6 | 14.3 | 313.5 | 4% | `1220 West`, 427 ms |
| one word, ending in four letters or more | 101 | 2 | 5.2 | 292.6 | 4% | `Calle`, 914 ms |
| two words, ending in 3 letters | 27 | 4 | 87.6 | 856.0 | 4% | `40 Rue`, 961 ms |
| one word, ending in 3 letters | 20 | 1 | 34.3 | 764.2 | 2% | `Cal`, 885 ms |
| two words, ending in a number | 24 | 0 | 3.2 | 116.7 | 0% | `23704 25`, 146 ms |
| one word, ending in a number | 17 | 0 | 0.2 | 9.1 | 0% | `23704`, 9 ms |

```text
CPU, 0 to 100%         ▆▆▄▇▅▅▇▆▇█▅▄▄▄▅█▄▅▇█▇█████████▇▇▆██▆▅██▆▆▆▄▄▆▇▇▇███▇█▆▄▄▅▆▇█
Engine memory, 0 to 2524 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 38.1 ms >= 20 ms

Over budget: server p95 722.7 ms >= 60 ms

Over budget: error rate 7.42% > 0.10%

## m7g.xlarge, 20 requests a second, importing, countries

492,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 369 |
| 5 to 10 ms | 147 |
| 10 to 20 ms | 150 |
| 20 to 40 ms | 142 |
| 40 to 60 ms | 70 |
| 60 to 100 ms | 113 |
| 100 to 200 ms | 98 |
| 200 to 500 ms | 73 |
| over 500 ms | 23 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 115 | 2 | 110.4 | 518.8 | 27% | `82 RIVERSIDE Drive, Westfield, MA`, 923 ms |
| three words or more, ending in four letters or more | 369 | 7 | 10.0 | 133.0 | 16% | `Kaltenberg 8, 4076 St.Ma`, 730 ms |
| three words or more, ending in one letter | 107 | 2 | 10.9 | 325.6 | 11% | `38 Rue d`, 1110 ms |
| three words or more, ending in a number | 177 | 0 | 15.3 | 159.6 | 9% | `Caflle la Milpa 9`, 289 ms |
| three words or more, ending in 3 letters | 88 | 2 | 47.7 | 314.9 | 9% | `Kaltenberg 8, 4076 St.`, 481 ms |
| two words, ending in 2 letters | 31 | 1 | 63.7 | 601.8 | 7% | `38 Ru`, 1231 ms |
| two words, ending in one letter | 31 | 1 | 32.1 | 827.3 | 7% | `Calle l`, 1072 ms |
| two words, ending in four letters or more | 86 | 0 | 11.0 | 201.2 | 5% | `70 Impasse`, 384 ms |
| one word, ending in four letters or more | 97 | 0 | 4.6 | 84.8 | 4% | `Calle`, 883 ms |
| two words, ending in 3 letters | 30 | 0 | 29.0 | 341.8 | 4% | `38 Rue`, 1227 ms |
| one word, ending in 3 letters | 20 | 0 | 9.1 | 89.1 | 1% | `Cal`, 743 ms |
| two words, ending in a number | 20 | 0 | 2.0 | 51.4 | 0% | `Ringstraße 4`, 66 ms |
| one word, ending in a number | 14 | 0 | 0.2 | 0.3 | 0% | `257`, 0 ms |

```text
CPU, 0 to 100%         ▃▆▄▄▄█▆█▅▆▆▆▆██▆▅▄▅▆▅▅▅▄▆▅▆▅▆▅▅▇▆▆▅▅▇▅▅▆▄▅▆▅▄▆▇▅▅▆▆▄▆▅▆▅▅▅▆▆
Engine memory, 0 to 2527 MB ████████████████████████████████████████████████████████████
```

Over budget: server p95 309.2 ms >= 60 ms

Over budget: error rate 1.25% > 0.10%

## m7g.xlarge, 20 requests a second, importing, proximity and countries

430,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 79 |
| 5 to 10 ms | 46 |
| 10 to 20 ms | 41 |
| 20 to 40 ms | 102 |
| 40 to 60 ms | 42 |
| 60 to 100 ms | 64 |
| 100 to 200 ms | 114 |
| 200 to 500 ms | 253 |
| over 500 ms | 106 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 282 | 112 | 129.5 | 555.1 | 26% | `14250 Case Drive,`, 1428 ms |
| three words or more, ending in 2 letters | 76 | 44 | 439.5 | 1181.6 | 18% | `8824 Mcconnell Road, Delhi, CA`, 1425 ms |
| three words or more, ending in a number | 100 | 54 | 161.8 | 473.3 | 10% | `725 OSBORNE Road, Nc, 28`, 1031 ms |
| three words or more, ending in one letter | 77 | 38 | 131.2 | 1304.5 | 10% | `41 Rue du L`, 1507 ms |
| three words or more, ending in 3 letters | 66 | 34 | 198.4 | 836.6 | 9% | `Gutenbergstraße 17, Halle (Sa`, 1173 ms |
| two words, ending in one letter | 20 | 12 | 577.0 | 1396.8 | 6% | `Via A`, 1500 ms |
| one word, ending in four letters or more | 92 | 6 | 27.4 | 865.7 | 6% | `Call`, 1253 ms |
| two words, ending in 2 letters | 21 | 11 | 386.9 | 1109.8 | 5% | `4 Ru`, 1475 ms |
| two words, ending in four letters or more | 41 | 27 | 132.9 | 830.8 | 4% | `14 West`, 1247 ms |
| two words, ending in 3 letters | 19 | 12 | 244.5 | 845.1 | 3% | `904 Nor`, 845 ms |
| one word, ending in 3 letters | 16 | 3 | 145.2 | 1196.8 | 3% | `Cal`, 1197 ms |
| one word, ending in a number | 17 | 0 | 0.2 | 782.6 | 0% | `14250`, 783 ms |
| two words, ending in a number | 20 | 0 | 2.4 | 31.1 | 0% | `Gutenbersstraße 1`, 38 ms |

```text
CPU, 0 to 100%         ▆▇▇▅▅███████████▅▆██████▆███████████▇█▆▅███▇█▇▆██████████▇▄█
Engine memory, 0 to 2684 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 137.9 ms >= 20 ms

Over budget: server p95 955.3 ms >= 60 ms

Over budget: error rate 29.42% > 0.10%

## m7g.xlarge, 50 requests a second, importing, text only

463,633 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 646 |
| 5 to 10 ms | 302 |
| 10 to 20 ms | 314 |
| 20 to 40 ms | 301 |
| 40 to 60 ms | 156 |
| 60 to 100 ms | 225 |
| 100 to 200 ms | 351 |
| 200 to 500 ms | 453 |
| over 500 ms | 89 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 855 | 79 | 19.5 | 324.9 | 22% | `Via Santo La Rocca 40, Partanna`, 1016 ms |
| three words or more, ending in 2 letters | 301 | 17 | 107.7 | 552.2 | 18% | `505 North 3RD St`, 996 ms |
| three words or more, ending in one letter | 282 | 18 | 36.8 | 701.3 | 16% | `106 West C`, 1502 ms |
| three words or more, ending in a number | 376 | 21 | 37.5 | 384.1 | 14% | `250 South 2`, 1116 ms |
| three words or more, ending in 3 letters | 226 | 11 | 46.9 | 410.5 | 8% | `Via Santo La Rocca 40, Partanna, Sic`, 1053 ms |
| two words, ending in one letter | 83 | 2 | 92.9 | 605.6 | 5% | `90 S`, 1301 ms |
| two words, ending in four letters or more | 261 | 3 | 10.7 | 286.1 | 5% | `250 South`, 578 ms |
| two words, ending in 2 letters | 84 | 0 | 61.6 | 564.1 | 4% | `1 La`, 1069 ms |
| one word, ending in four letters or more | 152 | 7 | 8.6 | 296.7 | 3% | `Rudolf-D`, 646 ms |
| two words, ending in 3 letters | 84 | 0 | 22.9 | 297.2 | 2% | `3 Rue`, 820 ms |
| two words, ending in a number | 29 | 0 | 14.0 | 350.3 | 1% | `29004 1`, 375 ms |
| one word, ending in 3 letters | 34 | 5 | 17.0 | 310.9 | 1% | `Str`, 391 ms |
| one word, ending in a number | 70 | 0 | 0.1 | 3.6 | 0% | `11111`, 244 ms |

```text
CPU, 0 to 100%         ▇▆▆▇▆▆▇▅▇▆████▆█▇█▇▇▇▇██▆▆▇▆▇▇▇██▇█▆▆▇██▅▆█▇█▇▅██████▅▆▅▆▇▆
Engine memory, 0 to 2527 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 28.1 ms >= 20 ms

Over budget: server p95 400.3 ms >= 60 ms

Over budget: error rate 5.43% > 0.10%

## m7g.xlarge, 50 requests a second, importing, proximity

396,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 120 |
| 5 to 10 ms | 67 |
| 10 to 20 ms | 36 |
| 20 to 40 ms | 49 |
| 40 to 60 ms | 49 |
| 60 to 100 ms | 85 |
| 100 to 200 ms | 241 |
| 200 to 500 ms | 970 |
| over 500 ms | 252 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 566 | 386 | 257.2 | 483.0 | 25% | `Lichtenbruch 4, Horn-Ba`, 1325 ms |
| three words or more, ending in 2 letters | 170 | 128 | 422.0 | 1115.2 | 15% | `Diseminados Casa del Olmo S-N, 30410 Caravaca de la`, 1500 ms |
| three words or more, ending in a number | 234 | 159 | 285.9 | 634.5 | 12% | `34531 Carnation Ct, Yucaipa, CA 92`, 1086 ms |
| three words or more, ending in one letter | 178 | 111 | 258.6 | 953.1 | 10% | `10bis Rue d`, 1504 ms |
| one word, ending in four letters or more | 218 | 31 | 189.0 | 795.6 | 8% | `Calle`, 1156 ms |
| three words or more, ending in 3 letters | 127 | 95 | 275.4 | 508.2 | 6% | `401 EAST GRIFFIN CREEK Road Northeast, Car`, 917 ms |
| two words, ending in one letter | 47 | 32 | 544.3 | 1500.3 | 6% | `Calle I`, 1505 ms |
| two words, ending in four letters or more | 117 | 107 | 272.8 | 560.4 | 5% | `22333 South`, 773 ms |
| two words, ending in 2 letters | 52 | 29 | 403.4 | 1083.3 | 5% | `Talbot La`, 1366 ms |
| two words, ending in 3 letters | 39 | 37 | 337.4 | 953.8 | 3% | `50 Ave`, 1132 ms |
| one word, ending in 3 letters | 40 | 8 | 228.6 | 1072.6 | 3% | `Cal`, 1308 ms |
| two words, ending in a number | 40 | 6 | 151.3 | 291.3 | 1% | `Calle 26`, 1043 ms |
| one word, ending in a number | 41 | 2 | 0.1 | 68.7 | 0% | `10901`, 272 ms |

```text
CPU, 0 to 100%         ▇███████████████▇██████████▇████████████████████████████████
Engine memory, 0 to 2523 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 265.7 ms >= 20 ms

Over budget: server p95 795.6 ms >= 60 ms

Over budget: error rate 37.70% > 0.10%

## m7g.xlarge, 50 requests a second, importing, countries

448,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 504 |
| 5 to 10 ms | 189 |
| 10 to 20 ms | 185 |
| 20 to 40 ms | 206 |
| 40 to 60 ms | 135 |
| 60 to 100 ms | 198 |
| 100 to 200 ms | 422 |
| 200 to 500 ms | 644 |
| over 500 ms | 149 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 840 | 106 | 59.2 | 317.0 | 24% | `Calleja, Callejon Zorrilla 4, 30202 Carta`, 1310 ms |
| three words or more, ending in 2 letters | 262 | 38 | 216.4 | 655.6 | 17% | `1320 Queens Highway, Front Ro`, 1210 ms |
| three words or more, ending in a number | 355 | 59 | 84.8 | 430.5 | 13% | `Calle San Roque 25, 31`, 837 ms |
| three words or more, ending in one letter | 249 | 38 | 93.8 | 678.2 | 11% | `37886 W L`, 1501 ms |
| three words or more, ending in 3 letters | 196 | 36 | 86.1 | 425.8 | 7% | `83 Chemin du Ruisseau de Cay`, 1373 ms |
| two words, ending in one letter | 71 | 12 | 176.4 | 1494.7 | 7% | `Calle R`, 1500 ms |
| two words, ending in four letters or more | 219 | 31 | 30.4 | 332.4 | 6% | `1bis Chemein`, 842 ms |
| one word, ending in four letters or more | 159 | 15 | 24.5 | 307.3 | 5% | `Calle`, 1247 ms |
| two words, ending in 2 letters | 70 | 13 | 144.2 | 670.3 | 4% | `3 Ru`, 1131 ms |
| two words, ending in 3 letters | 79 | 13 | 88.5 | 563.2 | 3% | `3 Rue`, 1329 ms |
| one word, ending in 3 letters | 42 | 6 | 76.2 | 1126.8 | 3% | `Via`, 1298 ms |
| two words, ending in a number | 37 | 0 | 51.0 | 354.4 | 1% | `Calle 8`, 723 ms |
| one word, ending in a number | 53 | 1 | 0.1 | 118.4 | 0% | `37886`, 251 ms |

```text
CPU, 0 to 100%         ▆█▅▇██▆█▆▇▆███▆▆▆████▇▅▆█▇▇▇████████▇███▇████▇▇▅▆███████████
Engine memory, 0 to 2557 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 78.5 ms >= 20 ms

Over budget: server p95 533.8 ms >= 60 ms

Over budget: error rate 12.27% > 0.10%

## m7g.xlarge, 50 requests a second, importing, proximity and countries

378,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 82 |
| 5 to 10 ms | 20 |
| 10 to 20 ms | 13 |
| 20 to 40 ms | 14 |
| 40 to 60 ms | 21 |
| 60 to 100 ms | 36 |
| 100 to 200 ms | 160 |
| 200 to 500 ms | 680 |
| over 500 ms | 228 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 360 | 542 | 281.0 | 696.9 | 24% | `Talbach 97899691, Münstertal/Sc`, 1271 ms |
| three words or more, ending in 2 letters | 108 | 200 | 581.3 | 1322.1 | 15% | `8 Maria Court, Oyster Ba`, 1499 ms |
| three words or more, ending in a number | 193 | 229 | 263.1 | 708.8 | 14% | `50 County Road 6`, 1358 ms |
| one word, ending in four letters or more | 115 | 98 | 284.6 | 1209.3 | 8% | `August-Roßwag-St`, 1437 ms |
| three words or more, ending in one letter | 109 | 189 | 291.6 | 827.8 | 8% | `Avenida Avenida d`, 1500 ms |
| three words or more, ending in 3 letters | 87 | 138 | 378.5 | 746.4 | 8% | `436 Rouce de Retournac, 43800 Cha`, 1503 ms |
| two words, ending in four letters or more | 79 | 158 | 289.9 | 803.0 | 6% | `24 Simar`, 1063 ms |
| two words, ending in 2 letters | 32 | 51 | 667.9 | 1370.3 | 5% | `40 Ru`, 1494 ms |
| two words, ending in one letter | 34 | 48 | 570.0 | 1312.4 | 5% | `Via d`, 1427 ms |
| one word, ending in 3 letters | 23 | 19 | 327.9 | 1279.2 | 2% | `Cal`, 1364 ms |
| two words, ending in 3 letters | 24 | 61 | 400.5 | 967.4 | 2% | `709 BEN`, 1091 ms |
| two words, ending in a number | 33 | 12 | 213.5 | 1186.8 | 2% | `478 3`, 1334 ms |
| one word, ending in a number | 57 | 1 | 0.1 | 0.2 | 0% | `22600`, 853 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2729 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 290.0 ms >= 20 ms

Over budget: server p95 1004.8 ms >= 60 ms

Over budget: error rate 58.20% > 0.10%

## m7g.xlarge, 100 requests a second, importing, text only

406,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 254 |
| 5 to 10 ms | 80 |
| 10 to 20 ms | 73 |
| 20 to 40 ms | 113 |
| 40 to 60 ms | 125 |
| 60 to 100 ms | 256 |
| 100 to 200 ms | 845 |
| 200 to 500 ms | 2455 |
| over 500 ms | 321 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 1377 | 596 | 247.7 | 368.3 | 28% | `4780 Route de Cahors, 46360 Sabadel-La`, 1235 ms |
| three words or more, ending in 2 letters | 464 | 140 | 310.7 | 697.2 | 14% | `715 West Day Av, Bakersfield, CA`, 1250 ms |
| three words or more, ending in one letter | 435 | 139 | 269.3 | 935.9 | 13% | `57 North D`, 1509 ms |
| three words or more, ending in a number | 585 | 194 | 237.9 | 558.1 | 13% | `955 West 8`, 1376 ms |
| three words or more, ending in 3 letters | 355 | 123 | 267.3 | 479.6 | 8% | `1515 BREEZEWOOD Court, Bri`, 1021 ms |
| two words, ending in four letters or more | 377 | 97 | 221.0 | 336.3 | 7% | `955 West`, 822 ms |
| one word, ending in four letters or more | 309 | 48 | 234.1 | 306.8 | 6% | `Calle`, 1001 ms |
| two words, ending in one letter | 127 | 34 | 275.0 | 858.3 | 4% | `Via S`, 1500 ms |
| two words, ending in 2 letters | 122 | 43 | 258.6 | 561.5 | 3% | `8415 ST`, 1477 ms |
| two words, ending in 3 letters | 128 | 41 | 207.7 | 354.8 | 2% | `218 2nd`, 601 ms |
| one word, ending in 3 letters | 71 | 20 | 234.0 | 356.8 | 1% | `Via`, 887 ms |
| two words, ending in a number | 69 | 3 | 207.4 | 309.7 | 1% | `24539 4`, 574 ms |
| one word, ending in a number | 103 | 0 | 0.1 | 195.2 | 0% | `14220`, 280 ms |

```text
CPU, 0 to 100%         ███████████████████████████████▇████████████████████████████
Engine memory, 0 to 2528 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 245.5 ms >= 20 ms

Over budget: server p95 574.4 ms >= 60 ms

Over budget: error rate 24.63% > 0.10%

## m7g.xlarge, 100 requests a second, importing, proximity

379,439 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 133 |
| 5 to 10 ms | 4 |
| 10 to 20 ms | 5 |
| 20 to 40 ms | 9 |
| 40 to 60 ms | 6 |
| 60 to 100 ms | 8 |
| 100 to 200 ms | 69 |
| 200 to 500 ms | 1528 |
| over 500 ms | 327 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 536 | 1361 | 302.8 | 469.4 | 22% | `Vicolo dei Prati 16, Bobbio, Emilia-Ro`, 1338 ms |
| three words or more, ending in 2 letters | 230 | 398 | 554.2 | 1329.5 | 19% | `22 Light Street, Plymouth Township, PA`, 1489 ms |
| three words or more, ending in a number | 263 | 529 | 311.7 | 591.5 | 12% | `19952 Via De Las Montanas, Yorba Linda, CA 928`, 1224 ms |
| three words or more, ending in one letter | 216 | 382 | 301.0 | 934.1 | 11% | `28 South Wedy Drive, T`, 1456 ms |
| one word, ending in four letters or more | 211 | 150 | 293.5 | 379.4 | 8% | `Calle`, 1295 ms |
| three words or more, ending in 3 letters | 146 | 332 | 368.6 | 689.3 | 8% | `Calle Hermanos Flores Magón 107, 71222 Santa Mar`, 1038 ms |
| two words, ending in four letters or more | 137 | 344 | 303.5 | 525.3 | 5% | `301 North`, 741 ms |
| two words, ending in one letter | 56 | 109 | 590.0 | 1467.2 | 5% | `Strad F`, 1501 ms |
| two words, ending in 2 letters | 52 | 112 | 547.4 | 1150.9 | 4% | `3401 Ca`, 1353 ms |
| two words, ending in a number | 63 | 12 | 271.2 | 319.7 | 2% | `2901 1`, 396 ms |
| two words, ending in 3 letters | 44 | 118 | 334.1 | 593.5 | 2% | `18 Ave`, 1410 ms |
| one word, ending in 3 letters | 23 | 56 | 334.3 | 1284.7 | 2% | `Ave`, 1300 ms |
| one word, ending in a number | 112 | 8 | 0.1 | 0.2 | 0% | `29420`, 304 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████▇███████████████
Engine memory, 0 to 2521 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 306.1 ms >= 20 ms

Over budget: server p95 879.6 ms >= 60 ms

Over budget: error rate 65.18% > 0.10%

## m7g.xlarge, 100 requests a second, importing, countries

332,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 163 |
| 5 to 10 ms | 19 |
| 10 to 20 ms | 28 |
| 20 to 40 ms | 44 |
| 40 to 60 ms | 26 |
| 60 to 100 ms | 79 |
| 100 to 200 ms | 415 |
| 200 to 500 ms | 2406 |
| over 500 ms | 295 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 1014 | 928 | 279.4 | 381.8 | 26% | `Calle Vita Estela, 83343 Hermos`, 1501 ms |
| three words or more, ending in 2 letters | 348 | 239 | 365.1 | 941.3 | 15% | `92 Masterson Road, Whately, MA`, 1333 ms |
| three words or more, ending in a number | 528 | 338 | 287.8 | 577.9 | 15% | `1835 NE 2`, 918 ms |
| three words or more, ending in one letter | 322 | 244 | 292.3 | 799.4 | 11% | `709 rue d`, 1502 ms |
| two words, ending in four letters or more | 273 | 206 | 278.2 | 368.6 | 7% | `Calle Calle`, 1397 ms |
| three words or more, ending in 3 letters | 233 | 228 | 309.8 | 464.7 | 7% | `6131 Horizon Ln, Jur`, 822 ms |
| one word, ending in four letters or more | 253 | 105 | 244.3 | 317.7 | 6% | `Carlle`, 1392 ms |
| two words, ending in 2 letters | 108 | 58 | 341.5 | 879.5 | 4% | `892 Co`, 1382 ms |
| two words, ending in one letter | 103 | 62 | 298.8 | 1207.2 | 4% | `Calle H`, 1502 ms |
| two words, ending in 3 letters | 91 | 69 | 293.3 | 543.1 | 3% | `1 Rue`, 1350 ms |
| one word, ending in 3 letters | 53 | 34 | 274.3 | 571.0 | 1% | `Cal`, 1282 ms |
| two words, ending in a number | 59 | 10 | 240.7 | 319.7 | 1% | `1968 3`, 421 ms |
| one word, ending in a number | 90 | 4 | 0.1 | 0.2 | 0% | `13770`, 278 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2530 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 287.4 ms >= 20 ms

Over budget: server p95 631.8 ms >= 60 ms

Over budget: error rate 42.08% > 0.10%

## m7g.xlarge, 100 requests a second, importing, proximity and countries

369,300 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 104 |
| 5 to 10 ms | 3 |
| 10 to 20 ms | 0 |
| 20 to 40 ms | 0 |
| 40 to 60 ms | 0 |
| 60 to 100 ms | 0 |
| 100 to 200 ms | 7 |
| 200 to 500 ms | 774 |
| over 500 ms | 214 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 274 | 1568 | 315.6 | 752.3 | 24% | `170 Chemin du Presbytère, 27270 La Chapelle-Ga`, 1457 ms |
| three words or more, ending in 2 letters | 106 | 512 | 553.0 | 1246.7 | 15% | `311 Dowe Street, Village of Cambridge, WI`, 1402 ms |
| three words or more, ending in a number | 148 | 705 | 325.2 | 708.2 | 13% | `130 County Road 1`, 1504 ms |
| three words or more, ending in one letter | 104 | 485 | 304.5 | 649.7 | 9% | `Calle de l`, 1503 ms |
| one word, ending in four letters or more | 102 | 260 | 299.5 | 1295.9 | 9% | `Call`, 1502 ms |
| three words or more, ending in 3 letters | 78 | 403 | 380.6 | 1195.8 | 9% | `W7218 CHERRY Str`, 1500 ms |
| two words, ending in four letters or more | 63 | 422 | 312.5 | 1033.7 | 6% | `18897 35th`, 1476 ms |
| two words, ending in one letter | 26 | 135 | 834.0 | 1457.1 | 5% | `Calle G`, 1501 ms |
| one word, ending in 3 letters | 18 | 78 | 376.3 | 1420.0 | 3% | `Cal`, 1420 ms |
| two words, ending in 3 letters | 20 | 132 | 433.6 | 914.2 | 2% | `4361 TEE`, 1013 ms |
| two words, ending in a number | 34 | 52 | 286.5 | 342.3 | 2% | `Hummelholm, 25`, 348 ms |
| two words, ending in 2 letters | 16 | 143 | 438.8 | 1211.2 | 2% | `7357 SA`, 1211 ms |
| one word, ending in a number | 113 | 3 | 0.1 | 273.0 | 1% | `93663`, 1011 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2710 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 315.1 ms >= 20 ms

Over budget: server p95 1003.2 ms >= 60 ms

Over budget: error rate 81.63% > 0.10%
