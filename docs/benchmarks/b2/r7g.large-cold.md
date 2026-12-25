# Benchmark B2: typeahead latency

- Machine: r7g.large, 2 CPUs, 15 GiB of memory
- Index: 15,245,182 documents, a built release, in Typesense, through the search pipeline in process, without the HTTP server or the result cache
- Typing: 20,000 addresses sampled, 1,326 typed in the measured cells, every prefix from three characters, about 7% with one typo
- Each cell: 60 seconds. The budget is p50 under 20 ms and p95 under 60 ms.

| Instance | RPS | State | Proximity | Countries | Tier 2 | p50 (ms) | p95 (ms) | p99 (ms) | Errors | Peak CPU (%) | Peak engine RSS (MB) | Verdict |
|---|---:|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| r7g.large | 20 | cold | no | no | yes | 14.8 | 501.3 | 1175.7 | 5.17% | 100 | 2459 | FAIL |
| r7g.large | 20 | cold | yes | no | yes | 68.5 | 902.5 | 1429.1 | 18.83% | 100 | 2462 | FAIL |
| r7g.large | 20 | cold | no | yes | yes | 20.6 | 405.3 | 848.7 | 5.33% | 100 | 2465 | FAIL |
| r7g.large | 20 | cold | yes | yes | yes | 196.8 | 1029.9 | 1432.7 | 44.25% | 100 | 2578 | FAIL |
| r7g.large | 50 | cold | no | no | yes | 127.6 | 564.3 | 1071.8 | 17.57% | 100 | 2500 | FAIL |
| r7g.large | 50 | cold | yes | no | yes | 289.8 | 961.3 | 1425.9 | 58.67% | 100 | 2452 | FAIL |
| r7g.large | 50 | cold | no | yes | yes | 228.8 | 707.3 | 1236.8 | 30.90% | 100 | 2579 | FAIL |
| r7g.large | 50 | cold | yes | yes | yes | 304.9 | 1112.5 | 1415.5 | 73.93% | 100 | 2662 | FAIL |
| r7g.large | 100 | cold | no | no | yes | 294.8 | 697.2 | 1184.7 | 51.22% | 100 | 2487 | FAIL |
| r7g.large | 100 | cold | yes | no | yes | 315.8 | 967.7 | 1369.0 | 79.30% | 100 | 2427 | FAIL |
| r7g.large | 100 | cold | no | yes | yes | 301.0 | 735.8 | 1179.9 | 62.93% | 100 | 2450 | FAIL |
| r7g.large | 100 | cold | yes | yes | yes | 320.6 | 1080.0 | 1456.2 | 88.85% | 100 | 2612 | FAIL |

## r7g.large, 20 requests a second, cold, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 348 |
| 5 to 10 ms | 127 |
| 10 to 20 ms | 157 |
| 20 to 40 ms | 142 |
| 40 to 60 ms | 47 |
| 60 to 100 ms | 66 |
| 100 to 200 ms | 93 |
| 200 to 500 ms | 101 |
| over 500 ms | 57 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 121 | 4 | 71.7 | 655.6 | 20% | `322 A NORTH END OMAK LA`, 1510 ms |
| three words or more, ending in one letter | 112 | 5 | 14.8 | 944.1 | 19% | `201 St F`, 1506 ms |
| three words or more, ending in four letters or more | 343 | 25 | 9.6 | 303.3 | 18% | `3494 South Unit`, 1174 ms |
| three words or more, ending in a number | 164 | 12 | 16.8 | 321.3 | 10% | `51615 Coach Road, La Pine, OR 9`, 460 ms |
| three words or more, ending in 3 letters | 84 | 6 | 35.9 | 582.6 | 9% | `322 A NORTH END OMAK LAK`, 655 ms |
| two words, ending in one letter | 32 | 2 | 39.8 | 902.8 | 7% | `Calle l`, 1446 ms |
| two words, ending in four letters or more | 95 | 3 | 8.8 | 550.8 | 6% | `11 North`, 611 ms |
| two words, ending in 2 letters | 30 | 3 | 48.2 | 607.8 | 4% | `262 La`, 653 ms |
| one word, ending in four letters or more | 77 | 0 | 3.1 | 94.7 | 3% | `Call`, 1212 ms |
| one word, ending in 3 letters | 16 | 0 | 14.6 | 1178.4 | 3% | `Via`, 1178 ms |
| two words, ending in 3 letters | 27 | 2 | 20.6 | 186.0 | 1% | `100 Cou`, 369 ms |
| two words, ending in a number | 13 | 0 | 3.5 | 36.9 | 0% | `Uliac 3`, 37 ms |
| one word, ending in a number | 24 | 0 | 0.2 | 0.7 | 0% | `51615`, 1 ms |

```text
CPU, 0 to 100%         ▆▅▆█▇▆▆▆▆█▆████▆▂▅▃▅▆▄▂▇██▃▅▂▂▁▂▆▄▆▅▁▁▅▃▂▂▄█▇▂▁▄▄█▇▁▆▇█▅▃▇█▃
Engine memory, 0 to 2459 MB ████████████████████████████████████████████████████████████
```

Over budget: server p95 501.3 ms >= 60 ms

Over budget: error rate 5.17% > 0.10%

## r7g.large, 20 requests a second, cold, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 175 |
| 5 to 10 ms | 109 |
| 10 to 20 ms | 75 |
| 20 to 40 ms | 74 |
| 40 to 60 ms | 40 |
| 60 to 100 ms | 68 |
| 100 to 200 ms | 107 |
| 200 to 500 ms | 211 |
| over 500 ms | 115 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 92 | 28 | 345.2 | 1335.0 | 21% | `Calle Langosta la S-N, 38618 Granadilla de`, 1500 ms |
| three words or more, ending in four letters or more | 269 | 68 | 42.2 | 425.1 | 19% | `Call Langosta la S-N, 38618 Granadill`, 1082 ms |
| three words or more, ending in one letter | 92 | 20 | 94.6 | 1480.1 | 14% | `40 Rue des M`, 1508 ms |
| three words or more, ending in a number | 132 | 44 | 59.2 | 721.2 | 12% | `1651 Bluff Point Ct, Chula Vista, CA 91`, 1256 ms |
| three words or more, ending in 3 letters | 74 | 20 | 93.3 | 653.5 | 7% | `Calle Langosta la S-N, 38618 Gra`, 861 ms |
| two words, ending in 2 letters | 32 | 5 | 189.7 | 1335.5 | 6% | `40 Ru`, 1429 ms |
| two words, ending in one letter | 23 | 10 | 177.4 | 1166.1 | 5% | `Calle L`, 1504 ms |
| one word, ending in four letters or more | 100 | 3 | 7.7 | 287.7 | 5% | `Calle`, 1399 ms |
| two words, ending in four letters or more | 77 | 18 | 26.3 | 362.6 | 4% | `1220 West`, 1123 ms |
| two words, ending in 3 letters | 25 | 6 | 191.2 | 1176.9 | 4% | `4 Rue`, 1320 ms |
| one word, ending in 3 letters | 20 | 1 | 69.7 | 1373.2 | 3% | `Cal`, 1449 ms |
| two words, ending in a number | 22 | 2 | 3.2 | 34.1 | 0% | `Majaantie 7`, 84 ms |
| one word, ending in a number | 16 | 1 | 0.2 | 0.4 | 0% | `5804`, 0 ms |

```text
CPU, 0 to 100%         ▆██████████▆▆▅▆█▃▂▇████████▇████▅██▇▄███▇▆▂▂▄█▇▇██████▂▂▃▅▆█
Engine memory, 0 to 2463 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 68.5 ms >= 20 ms

Over budget: server p95 902.5 ms >= 60 ms

Over budget: error rate 18.83% > 0.10%

## r7g.large, 20 requests a second, cold, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 352 |
| 5 to 10 ms | 101 |
| 10 to 20 ms | 110 |
| 20 to 40 ms | 135 |
| 40 to 60 ms | 66 |
| 60 to 100 ms | 83 |
| 100 to 200 ms | 124 |
| 200 to 500 ms | 127 |
| over 500 ms | 38 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 107 | 10 | 143.2 | 848.7 | 25% | `205 Bonita La`, 1325 ms |
| three words or more, ending in four letters or more | 363 | 13 | 14.3 | 286.5 | 23% | `Kaltenberg 8, 4076 St.Ma`, 855 ms |
| three words or more, ending in 3 letters | 86 | 4 | 69.4 | 431.2 | 11% | `89 Rue des`, 783 ms |
| three words or more, ending in one letter | 101 | 8 | 12.0 | 576.8 | 10% | `82 RIVERSIDE Drive, W`, 879 ms |
| three words or more, ending in a number | 166 | 11 | 10.7 | 223.3 | 7% | `95 GRAY Street, Ky, 40`, 509 ms |
| two words, ending in 2 letters | 29 | 3 | 77.6 | 1237.4 | 6% | `Barras St`, 1359 ms |
| two words, ending in one letter | 30 | 2 | 105.8 | 835.9 | 6% | `376 C`, 919 ms |
| two words, ending in four letters or more | 79 | 7 | 16.1 | 398.4 | 5% | `70 Impasse`, 779 ms |
| one word, ending in four letters or more | 95 | 2 | 4.4 | 250.3 | 4% | `Diseminado`, 300 ms |
| two words, ending in 3 letters | 28 | 2 | 38.9 | 562.9 | 3% | `70 Imp`, 644 ms |
| one word, ending in 3 letters | 18 | 2 | 10.7 | 174.1 | 1% | `Dis`, 174 ms |
| two words, ending in a number | 20 | 0 | 2.5 | 22.4 | 0% | `Hauptstraße 5`, 31 ms |
| one word, ending in a number | 14 | 0 | 0.2 | 0.5 | 0% | `376`, 1 ms |

```text
CPU, 0 to 100%         ▆█▆▆▅████████████▅▂▅▂▄▄▁▅▂▇▃▅▃▄█▆▆▂▃▇▃▃▄▂▃▄▄▄▅▇▄▃▅▅▁▄▃▅▂▃▃▅▆
Engine memory, 0 to 2465 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 20.6 ms >= 20 ms

Over budget: server p95 405.3 ms >= 60 ms

Over budget: error rate 5.33% > 0.10%

## r7g.large, 20 requests a second, cold, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 56 |
| 5 to 10 ms | 33 |
| 10 to 20 ms | 29 |
| 20 to 40 ms | 73 |
| 40 to 60 ms | 28 |
| 60 to 100 ms | 33 |
| 100 to 200 ms | 85 |
| 200 to 500 ms | 216 |
| over 500 ms | 116 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 214 | 180 | 176.0 | 606.1 | 25% | `2 Rue des Rosiers, 80150 Neuilly-le-`, 1406 ms |
| three words or more, ending in 2 letters | 53 | 67 | 536.2 | 1315.6 | 17% | `Via Armando Diaz 22, Cappella Maggiore, Ve`, 1432 ms |
| three words or more, ending in a number | 75 | 79 | 207.3 | 728.8 | 10% | `Priada Allende, 6`, 1086 ms |
| three words or more, ending in one letter | 59 | 56 | 221.7 | 1305.8 | 10% | `1 Lieu Dit la R`, 1508 ms |
| three words or more, ending in 3 letters | 51 | 49 | 301.6 | 811.9 | 10% | `3996 HIDDEN VAL`, 1184 ms |
| two words, ending in four letters or more | 38 | 30 | 252.8 | 1316.4 | 7% | `85 Chemin`, 1319 ms |
| one word, ending in four letters or more | 87 | 11 | 81.1 | 298.9 | 6% | `Privada`, 667 ms |
| two words, ending in 2 letters | 14 | 18 | 588.4 | 1435.0 | 6% | `Black Lo`, 1435 ms |
| two words, ending in 3 letters | 18 | 13 | 361.3 | 1337.4 | 4% | `725 OSB`, 1337 ms |
| two words, ending in one letter | 12 | 20 | 304.8 | 1501.9 | 4% | `Privada A`, 1502 ms |
| one word, ending in 3 letters | 11 | 8 | 280.7 | 409.5 | 1% | `Pri`, 410 ms |
| one word, ending in a number | 17 | 0 | 0.2 | 1029.0 | 1% | `14250`, 1029 ms |
| two words, ending in a number | 20 | 0 | 9.3 | 93.8 | 0% | `Jaśminowa 5`, 130 ms |

```text
CPU, 0 to 100%         ▆███▇██████████▇▃▄████████████████████▆▃██████▄███████████▄█
Engine memory, 0 to 2578 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 196.8 ms >= 20 ms

Over budget: server p95 1029.9 ms >= 60 ms

Over budget: error rate 44.25% > 0.10%

## r7g.large, 50 requests a second, cold, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 351 |
| 5 to 10 ms | 109 |
| 10 to 20 ms | 160 |
| 20 to 40 ms | 147 |
| 40 to 60 ms | 126 |
| 60 to 100 ms | 211 |
| 100 to 200 ms | 451 |
| 200 to 500 ms | 754 |
| over 500 ms | 164 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 724 | 210 | 91.3 | 404.6 | 23% | `6777 East ORCHARD Road, Gree`, 727 ms |
| three words or more, ending in 2 letters | 253 | 65 | 213.7 | 903.3 | 16% | `Via Prim Av`, 1444 ms |
| three words or more, ending in a number | 340 | 57 | 168.3 | 466.3 | 14% | `250 South 2`, 1507 ms |
| three words or more, ending in one letter | 234 | 66 | 143.5 | 1026.2 | 13% | `6777 East O`, 1512 ms |
| two words, ending in four letters or more | 247 | 17 | 111.5 | 393.3 | 8% | `250 South`, 803 ms |
| three words or more, ending in 3 letters | 183 | 54 | 120.1 | 437.4 | 7% | `11460 Northwest Thompson Str`, 787 ms |
| two words, ending in one letter | 71 | 14 | 246.4 | 908.9 | 5% | `Calle P`, 1270 ms |
| one word, ending in four letters or more | 139 | 20 | 128.6 | 384.9 | 5% | `Rudolf-D`, 1441 ms |
| two words, ending in 2 letters | 74 | 10 | 169.7 | 671.0 | 4% | `7090 Dr`, 1494 ms |
| two words, ending in 3 letters | 76 | 8 | 112.6 | 342.6 | 2% | `19 Rue`, 713 ms |
| one word, ending in 3 letters | 34 | 5 | 170.7 | 904.6 | 2% | `Cal`, 1111 ms |
| two words, ending in a number | 28 | 1 | 182.1 | 671.5 | 1% | `29004 12`, 701 ms |
| one word, ending in a number | 70 | 0 | 0.1 | 109.1 | 0% | `29004`, 288 ms |

```text
CPU, 0 to 100%         ▆███████████████████▇██████▇███████▆▅███▆▅████▄██████▇█▃▇▇▆
Engine memory, 0 to 2500 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 127.6 ms >= 20 ms

Over budget: server p95 564.3 ms >= 60 ms

Over budget: error rate 17.57% > 0.10%

## r7g.large, 50 requests a second, cold, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 59 |
| 5 to 10 ms | 20 |
| 10 to 20 ms | 19 |
| 20 to 40 ms | 15 |
| 40 to 60 ms | 13 |
| 60 to 100 ms | 39 |
| 100 to 200 ms | 128 |
| 200 to 500 ms | 763 |
| over 500 ms | 184 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 327 | 625 | 290.1 | 527.7 | 22% | `9g Rue Ludv`, 1512 ms |
| three words or more, ending in 2 letters | 127 | 171 | 546.1 | 1282.2 | 19% | `Talbot Lane, North West Leicestershire LE`, 1466 ms |
| three words or more, ending in a number | 166 | 227 | 285.7 | 673.6 | 12% | `34531 Carnation Ct, Yucaipa, CA 923`, 1121 ms |
| three words or more, ending in one letter | 124 | 165 | 282.7 | 1071.5 | 11% | `9g Rue L`, 1510 ms |
| one word, ending in four letters or more | 174 | 75 | 254.9 | 443.5 | 10% | `Call`, 1447 ms |
| three words or more, ending in 3 letters | 82 | 140 | 324.5 | 854.4 | 7% | `8 Barton Street, West Har`, 1427 ms |
| two words, ending in four letters or more | 66 | 158 | 299.4 | 552.8 | 5% | `401 EAST`, 1051 ms |
| two words, ending in 2 letters | 25 | 56 | 561.9 | 1420.9 | 4% | `10bis Ru`, 1438 ms |
| two words, ending in one letter | 25 | 54 | 497.1 | 1193.7 | 4% | `Calle T`, 1500 ms |
| two words, ending in 3 letters | 19 | 57 | 332.0 | 1441.6 | 2% | `10bis Rue`, 1442 ms |
| one word, ending in 3 letters | 27 | 21 | 288.7 | 437.7 | 2% | `Via`, 1243 ms |
| two words, ending in a number | 38 | 8 | 209.1 | 293.7 | 2% | `Krátká, 7`, 446 ms |
| one word, ending in a number | 40 | 3 | 0.1 | 0.4 | 0% | `22333`, 276 ms |

```text
CPU, 0 to 100%         ▆███████████████▇███████████████████████████████████████████
Engine memory, 0 to 2453 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 289.8 ms >= 20 ms

Over budget: server p95 961.3 ms >= 60 ms

Over budget: error rate 58.67% > 0.10%

## r7g.large, 50 requests a second, cold, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 177 |
| 5 to 10 ms | 49 |
| 10 to 20 ms | 50 |
| 20 to 40 ms | 67 |
| 40 to 60 ms | 71 |
| 60 to 100 ms | 115 |
| 100 to 200 ms | 376 |
| 200 to 500 ms | 956 |
| over 500 ms | 212 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 634 | 312 | 214.2 | 419.1 | 25% | `1S 770 KENILWO`, 1501 ms |
| three words or more, ending in 2 letters | 219 | 81 | 373.3 | 1199.9 | 20% | `1S 770 KE`, 1501 ms |
| three words or more, ending in a number | 290 | 124 | 234.0 | 633.4 | 14% | `1809 Nuorth 4`, 1512 ms |
| three words or more, ending in one letter | 202 | 85 | 241.8 | 933.0 | 11% | `54 Wells Avenue, D`, 1504 ms |
| two words, ending in four letters or more | 176 | 74 | 203.9 | 382.2 | 7% | `604 West`, 1179 ms |
| three words or more, ending in 3 letters | 144 | 88 | 237.4 | 498.9 | 6% | `Hohlweg 9, Sel`, 1055 ms |
| two words, ending in 2 letters | 59 | 24 | 308.9 | 1236.8 | 4% | `1bis Ch`, 1353 ms |
| one word, ending in four letters or more | 123 | 51 | 175.9 | 309.8 | 4% | `Call`, 1485 ms |
| two words, ending in one letter | 53 | 30 | 271.9 | 1143.3 | 4% | `Calle L`, 1500 ms |
| two words, ending in 3 letters | 63 | 29 | 234.1 | 463.6 | 3% | `21 Tow`, 1024 ms |
| two words, ending in a number | 31 | 6 | 143.9 | 387.1 | 1% | `6888 1`, 415 ms |
| one word, ending in 3 letters | 26 | 22 | 186.3 | 298.3 | 1% | `Zas`, 322 ms |
| one word, ending in a number | 53 | 1 | 0.1 | 180.7 | 0% | `12550`, 303 ms |

```text
CPU, 0 to 100%         ▆█████████████████████▆▆████████████▇██████████▅▆███████████
Engine memory, 0 to 2579 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 228.8 ms >= 20 ms

Over budget: server p95 707.3 ms >= 60 ms

Over budget: error rate 30.90% > 0.10%

## r7g.large, 50 requests a second, cold, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 64 |
| 5 to 10 ms | 2 |
| 10 to 20 ms | 6 |
| 20 to 40 ms | 4 |
| 40 to 60 ms | 6 |
| 60 to 100 ms | 10 |
| 100 to 200 ms | 40 |
| 200 to 500 ms | 521 |
| over 500 ms | 129 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 227 | 675 | 296.0 | 642.6 | 26% | `709 BEN LOMO`, 1406 ms |
| three words or more, ending in a number | 115 | 307 | 310.4 | 827.8 | 15% | `986 Avebury Court, Town of Rome, WI 54`, 1458 ms |
| three words or more, ending in 2 letters | 58 | 250 | 586.3 | 1415.4 | 15% | `652 Us Hwy Bsn 340, Luray To`, 1438 ms |
| three words or more, ending in one letter | 70 | 228 | 295.4 | 875.9 | 8% | `130 West Matilda S`, 1476 ms |
| one word, ending in four letters or more | 77 | 136 | 305.1 | 473.5 | 7% | `Ludwig-J`, 827 ms |
| three words or more, ending in 3 letters | 44 | 181 | 396.1 | 791.7 | 7% | `24 Simard Lane, Eagle Lak`, 1415 ms |
| two words, ending in four letters or more | 48 | 189 | 300.2 | 531.3 | 5% | `Avenida Avenid`, 629 ms |
| two words, ending in 2 letters | 14 | 69 | 710.1 | 1403.4 | 4% | `1 Le`, 1403 ms |
| two words, ending in one letter | 16 | 66 | 568.1 | 1471.2 | 4% | `203 F`, 1471 ms |
| two words, ending in a number | 25 | 20 | 279.9 | 1178.9 | 3% | `1146 1`, 1402 ms |
| two words, ending in 3 letters | 17 | 68 | 386.4 | 1341.8 | 3% | `12 Imp`, 1342 ms |
| one word, ending in 3 letters | 14 | 28 | 336.9 | 717.4 | 2% | `Vic`, 717 ms |
| one word, ending in a number | 57 | 1 | 0.2 | 1.3 | 0% | `12230`, 280 ms |

```text
CPU, 0 to 100%         ▆███████████████████████████████████████████████████████████
Engine memory, 0 to 2662 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 304.9 ms >= 20 ms

Over budget: server p95 1112.5 ms >= 60 ms

Over budget: error rate 73.93% > 0.10%

## r7g.large, 100 requests a second, cold, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 140 |
| 5 to 10 ms | 15 |
| 10 to 20 ms | 12 |
| 20 to 40 ms | 21 |
| 40 to 60 ms | 18 |
| 60 to 100 ms | 46 |
| 100 to 200 ms | 206 |
| 200 to 500 ms | 2117 |
| over 500 ms | 352 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 806 | 1167 | 294.0 | 501.5 | 25% | `1 Route du Bois, 36270 Éguzon-Ch`, 983 ms |
| three words or more, ending in 2 letters | 295 | 309 | 393.5 | 923.9 | 15% | `217 Rue de`, 1477 ms |
| three words or more, ending in a number | 395 | 384 | 291.4 | 651.6 | 13% | `501 South ARLINGTON HEIGHTS Road, Buffalo Grove, IL 600`, 895 ms |
| three words or more, ending in one letter | 282 | 292 | 294.5 | 1125.5 | 12% | `217 Rue d`, 1510 ms |
| two words, ending in four letters or more | 250 | 224 | 289.1 | 364.4 | 8% | `8564 EAST`, 1151 ms |
| three words or more, ending in 3 letters | 211 | 267 | 317.2 | 633.1 | 8% | `218 2nd Avenue Southwest, Hen`, 1505 ms |
| one word, ending in four letters or more | 230 | 127 | 278.1 | 315.5 | 6% | `Heinrich-Hertz-St`, 924 ms |
| two words, ending in one letter | 91 | 70 | 306.6 | 1352.1 | 5% | `Rue d`, 1500 ms |
| two words, ending in 2 letters | 82 | 83 | 336.2 | 732.9 | 3% | `217 Ru`, 1321 ms |
| two words, ending in 3 letters | 82 | 87 | 291.3 | 392.6 | 2% | `218 2nd`, 649 ms |
| one word, ending in 3 letters | 45 | 46 | 296.3 | 424.5 | 2% | `Via`, 1423 ms |
| two words, ending in a number | 56 | 16 | 253.9 | 339.4 | 1% | `24539 4`, 650 ms |
| one word, ending in a number | 102 | 1 | 0.1 | 253.8 | 0% | `14220`, 302 ms |

```text
CPU, 0 to 100%         ▆███████████████████████████████████████████████████████████
Engine memory, 0 to 2488 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 294.8 ms >= 20 ms

Over budget: server p95 697.2 ms >= 60 ms

Over budget: error rate 51.22% > 0.10%

## r7g.large, 100 requests a second, cold, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 108 |
| 5 to 10 ms | 1 |
| 10 to 20 ms | 0 |
| 20 to 40 ms | 0 |
| 40 to 60 ms | 0 |
| 60 to 100 ms | 3 |
| 100 to 200 ms | 11 |
| 200 to 500 ms | 887 |
| over 500 ms | 232 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 338 | 1559 | 310.0 | 603.8 | 25% | `15 Rue George Sand, 54410 Laneuveville-de`, 1391 ms |
| three words or more, ending in 2 letters | 119 | 509 | 554.7 | 1415.9 | 17% | `19952 Via De`, 1500 ms |
| three words or more, ending in a number | 179 | 613 | 325.3 | 686.3 | 14% | `536 HARPETH PARK Drive, Nashville, TN 37`, 870 ms |
| three words or more, ending in one letter | 128 | 470 | 307.9 | 884.5 | 11% | `301 North ROSE Street, S`, 1250 ms |
| three words or more, ending in 3 letters | 66 | 412 | 429.5 | 1012.3 | 7% | `Calle Hermanos Flores Magón 107, 71222 Santa Mar`, 1383 ms |
| two words, ending in one letter | 38 | 127 | 730.6 | 1378.6 | 6% | `15700 N`, 1510 ms |
| one word, ending in four letters or more | 93 | 268 | 297.2 | 402.2 | 6% | `South`, 1068 ms |
| two words, ending in four letters or more | 65 | 416 | 319.0 | 482.0 | 5% | `91 North`, 1109 ms |
| two words, ending in 2 letters | 21 | 143 | 539.0 | 1208.7 | 3% | `Warrilowheath Ro`, 1378 ms |
| two words, ending in 3 letters | 29 | 133 | 395.9 | 764.4 | 3% | `87 rue`, 1368 ms |
| two words, ending in a number | 34 | 41 | 289.8 | 507.6 | 2% | `49100 23`, 965 ms |
| one word, ending in 3 letters | 17 | 62 | 359.1 | 1185.6 | 1% | `Str`, 1186 ms |
| one word, ending in a number | 115 | 5 | 0.1 | 258.8 | 0% | `11514`, 308 ms |

```text
CPU, 0 to 100%         ▆███████████████████████████████████████████████████████████
Engine memory, 0 to 2427 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 315.8 ms >= 20 ms

Over budget: server p95 967.7 ms >= 60 ms

Over budget: error rate 79.30% > 0.10%

## r7g.large, 100 requests a second, cold, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 90 |
| 5 to 10 ms | 0 |
| 10 to 20 ms | 1 |
| 20 to 40 ms | 1 |
| 40 to 60 ms | 4 |
| 60 to 100 ms | 6 |
| 100 to 200 ms | 103 |
| 200 to 500 ms | 1735 |
| over 500 ms | 284 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 632 | 1310 | 296.4 | 440.9 | 25% | `210 Impasse Pilon, 97260 Le Morne-Ro`, 994 ms |
| three words or more, ending in 2 letters | 229 | 358 | 471.7 | 1167.4 | 17% | `2767 State Hwy 76, Ch`, 1503 ms |
| three words or more, ending in a number | 339 | 527 | 307.2 | 606.4 | 15% | `Calle Constitución 28, 605`, 839 ms |
| three words or more, ending in one letter | 213 | 353 | 296.9 | 658.0 | 10% | `8817 HORIZON R`, 1403 ms |
| one word, ending in four letters or more | 193 | 165 | 279.7 | 341.8 | 7% | `Privada`, 771 ms |
| two words, ending in four letters or more | 142 | 337 | 302.0 | 596.3 | 6% | `892 County`, 1401 ms |
| three words or more, ending in 3 letters | 130 | 331 | 327.6 | 559.9 | 6% | `5 Rue des`, 1047 ms |
| two words, ending in 2 letters | 66 | 100 | 426.1 | 1163.9 | 5% | `10 Ch`, 1344 ms |
| two words, ending in one letter | 64 | 101 | 327.5 | 1074.7 | 4% | `N E`, 1500 ms |
| two words, ending in 3 letters | 50 | 110 | 321.5 | 741.3 | 3% | `364 Cou`, 1459 ms |
| two words, ending in a number | 39 | 30 | 255.1 | 396.7 | 1% | `33018 4`, 764 ms |
| one word, ending in 3 letters | 35 | 52 | 294.4 | 399.6 | 1% | `Pri`, 719 ms |
| one word, ending in a number | 92 | 2 | 0.1 | 7.1 | 0% | `22712`, 292 ms |

```text
CPU, 0 to 100%         ▆███████████████████████████████████████████████████████████
Engine memory, 0 to 2450 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 301.0 ms >= 20 ms

Over budget: server p95 735.8 ms >= 60 ms

Over budget: error rate 62.93% > 0.10%

## r7g.large, 100 requests a second, cold, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 107 |
| 5 to 10 ms | 0 |
| 10 to 20 ms | 0 |
| 20 to 40 ms | 0 |
| 40 to 60 ms | 0 |
| 60 to 100 ms | 0 |
| 100 to 200 ms | 3 |
| 200 to 500 ms | 407 |
| over 500 ms | 152 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 145 | 1697 | 332.3 | 1080.0 | 25% | `22 Rue Perrin, 89630 Chastellux-su`, 1497 ms |
| three words or more, ending in a number | 110 | 743 | 327.5 | 841.2 | 18% | `4361 TEETER TOTTER Circle, Colorado Springs, CO 80`, 1482 ms |
| three words or more, ending in 2 letters | 41 | 577 | 690.1 | 1350.1 | 11% | `207 SKIPPING STONE Loop, Lynden, WA`, 1472 ms |
| three words or more, ending in one letter | 62 | 527 | 315.9 | 806.4 | 10% | `1 Rue des Q`, 1504 ms |
| three words or more, ending in 3 letters | 40 | 441 | 492.7 | 906.6 | 9% | `748C Timberview Run`, 1452 ms |
| two words, ending in four letters or more | 48 | 437 | 320.0 | 876.2 | 7% | `1883 Chedwot`, 1412 ms |
| one word, ending in four letters or more | 58 | 304 | 306.7 | 597.7 | 7% | `Diseminad`, 703 ms |
| two words, ending in one letter | 13 | 148 | 743.3 | 1456.1 | 4% | `9690 P`, 1456 ms |
| two words, ending in 2 letters | 11 | 148 | 826.3 | 1493.9 | 4% | `3238 To`, 1494 ms |
| two words, ending in a number | 22 | 64 | 304.8 | 366.9 | 3% | `41211 28128`, 426 ms |
| one word, ending in 3 letters | 7 | 89 | 433.1 | 1407.9 | 2% | `N14`, 1408 ms |
| two words, ending in 3 letters | 5 | 147 | 487.0 | 1290.4 | 1% | `556 Agn`, 1290 ms |
| one word, ending in a number | 107 | 9 | 0.1 | 0.4 | 1% | `93663`, 1377 ms |

```text
CPU, 0 to 100%         ▆███████████████████████████████████████████████████████████
Engine memory, 0 to 2613 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 320.6 ms >= 20 ms

Over budget: server p95 1080.0 ms >= 60 ms

Over budget: error rate 88.85% > 0.10%
