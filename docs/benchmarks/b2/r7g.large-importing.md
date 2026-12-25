# Benchmark B2: typeahead latency

- Machine: r7g.large, 2 CPUs, 15 GiB of memory
- Index: 15,245,182 documents, a built release, in Typesense, through the search pipeline in process, without the HTTP server or the result cache
- Typing: 20,000 addresses sampled, 1,326 typed in the measured cells, every prefix from three characters, about 7% with one typo
- Each cell: 60 seconds. The budget is p50 under 20 ms and p95 under 60 ms.

| Instance | RPS | State | Proximity | Countries | Tier 2 | p50 (ms) | p95 (ms) | p99 (ms) | Errors | Peak CPU (%) | Peak engine RSS (MB) | Verdict |
|---|---:|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| r7g.large | 20 | importing | no | no | yes | 44.5 | 727.9 | 1279.1 | 12.17% | 100 | 2521 | FAIL |
| r7g.large | 20 | importing | yes | no | yes | 150.5 | 899.5 | 1385.7 | 37.92% | 100 | 2499 | FAIL |
| r7g.large | 20 | importing | no | yes | yes | 73.8 | 705.9 | 1271.7 | 14.17% | 100 | 2496 | FAIL |
| r7g.large | 20 | importing | yes | yes | yes | 282.7 | 915.3 | 1303.4 | 63.67% | 100 | 2645 | FAIL |
| r7g.large | 50 | importing | no | no | yes | 272.1 | 770.2 | 1404.5 | 40.77% | 100 | 2501 | FAIL |
| r7g.large | 50 | importing | yes | no | yes | 302.1 | 944.6 | 1354.3 | 72.27% | 100 | 2503 | FAIL |
| r7g.large | 50 | importing | no | yes | yes | 270.6 | 771.0 | 1340.3 | 50.63% | 100 | 2508 | FAIL |
| r7g.large | 50 | importing | yes | yes | yes | 299.5 | 882.7 | 1372.2 | 81.97% | 100 | 2658 | FAIL |
| r7g.large | 100 | importing | no | no | yes | 305.1 | 773.6 | 1262.5 | 63.35% | 100 | 2510 | FAIL |
| r7g.large | 100 | importing | yes | no | yes | 312.4 | 1038.4 | 1488.2 | 86.65% | 100 | 2488 | FAIL |
| r7g.large | 100 | importing | no | yes | yes | 304.5 | 796.6 | 1279.0 | 72.63% | 100 | 2500 | FAIL |
| r7g.large | 100 | importing | yes | yes | yes | 308.3 | 943.4 | 1339.5 | 92.97% | 100 | 2673 | FAIL |

## r7g.large, 20 requests a second, importing, text only

324,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 165 |
| 5 to 10 ms | 138 |
| 10 to 20 ms | 104 |
| 20 to 40 ms | 103 |
| 40 to 60 ms | 62 |
| 60 to 100 ms | 93 |
| 100 to 200 ms | 109 |
| 200 to 500 ms | 198 |
| over 500 ms | 82 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 321 | 47 | 29.1 | 402.0 | 22% | `262 La Gaillardiere, 41120 Candé-sur-Be`, 1241 ms |
| three words or more, ending in 2 letters | 111 | 14 | 178.1 | 1170.5 | 20% | `3494 South United States Hi`, 1469 ms |
| three words or more, ending in a number | 151 | 25 | 58.9 | 729.9 | 15% | `322 A NORTH END OMAK LAKE Road, Omak, WA 9884`, 1397 ms |
| three words or more, ending in one letter | 96 | 21 | 40.3 | 1493.0 | 14% | `51615 Coach Road, L`, 1509 ms |
| three words or more, ending in 3 letters | 76 | 14 | 82.5 | 621.0 | 8% | `2879 S 104th St, City of West All`, 1265 ms |
| two words, ending in four letters or more | 91 | 7 | 13.6 | 699.8 | 6% | `3494 South`, 1125 ms |
| two words, ending in one letter | 29 | 5 | 76.4 | 1397.3 | 4% | `Plaza R`, 1503 ms |
| two words, ending in 2 letters | 29 | 4 | 91.1 | 963.7 | 4% | `100 Co`, 1054 ms |
| one word, ending in four letters or more | 74 | 3 | 7.3 | 250.6 | 2% | `Bram`, 283 ms |
| two words, ending in 3 letters | 26 | 3 | 29.1 | 347.0 | 2% | `100 Cou`, 728 ms |
| one word, ending in 3 letters | 13 | 3 | 39.1 | 556.8 | 1% | `Par`, 557 ms |
| two words, ending in a number | 13 | 0 | 3.4 | 350.6 | 0% | `Ulica 37`, 351 ms |
| one word, ending in a number | 24 | 0 | 0.2 | 0.3 | 0% | `51615`, 2 ms |

```text
CPU, 0 to 100%         ▇███████████████████████████████████████████████████████████
Engine memory, 0 to 2522 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 44.5 ms >= 20 ms

Over budget: server p95 727.9 ms >= 60 ms

Over budget: error rate 12.17% > 0.10%

## r7g.large, 20 requests a second, importing, proximity

256,965 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 67 |
| 5 to 10 ms | 57 |
| 10 to 20 ms | 64 |
| 20 to 40 ms | 61 |
| 40 to 60 ms | 32 |
| 60 to 100 ms | 43 |
| 100 to 200 ms | 99 |
| 200 to 500 ms | 220 |
| over 500 ms | 102 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 203 | 134 | 154.6 | 474.4 | 21% | `1 Sentier du Faîte des Abbayes, 93380 Saint-De`, 1099 ms |
| three words or more, ending in 2 letters | 60 | 60 | 432.2 | 1226.8 | 17% | `1361 Selvas Pl`, 1416 ms |
| three words or more, ending in a number | 103 | 73 | 183.0 | 880.2 | 15% | `23704 25TH Avenue, Ia, 52`, 1289 ms |
| three words or more, ending in one letter | 70 | 42 | 131.9 | 1330.6 | 11% | `3512 Lockwood D`, 1501 ms |
| three words or more, ending in 3 letters | 57 | 37 | 205.3 | 1213.0 | 10% | `Calle Langosta la S-N, 38618 Granadilla de Abo`, 1471 ms |
| two words, ending in four letters or more | 60 | 35 | 63.2 | 590.7 | 6% | `50 Count`, 1045 ms |
| two words, ending in one letter | 17 | 16 | 344.6 | 1502.3 | 6% | `Mayo S`, 1502 ms |
| two words, ending in 2 letters | 23 | 14 | 277.4 | 1049.0 | 5% | `Calle La`, 1158 ms |
| one word, ending in four letters or more | 83 | 20 | 29.4 | 272.4 | 4% | `Pirn`, 319 ms |
| two words, ending in 3 letters | 18 | 13 | 228.4 | 860.6 | 3% | `8 Imp`, 861 ms |
| two words, ending in a number | 23 | 1 | 7.3 | 284.8 | 1% | `23704 2`, 696 ms |
| one word, ending in 3 letters | 11 | 10 | 65.0 | 460.0 | 1% | `Bar`, 460 ms |
| one word, ending in a number | 17 | 0 | 0.2 | 275.6 | 0% | `23704`, 276 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2499 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 150.5 ms >= 20 ms

Over budget: server p95 899.5 ms >= 60 ms

Over budget: error rate 37.92% > 0.10%

## r7g.large, 20 requests a second, importing, countries

300,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 155 |
| 5 to 10 ms | 117 |
| 10 to 20 ms | 76 |
| 20 to 40 ms | 76 |
| 40 to 60 ms | 51 |
| 60 to 100 ms | 94 |
| 100 to 200 ms | 143 |
| 200 to 500 ms | 232 |
| over 500 ms | 86 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 99 | 18 | 327.3 | 1265.0 | 25% | `Piazza Lino Ferriani 5, Roma, La`, 1473 ms |
| three words or more, ending in four letters or more | 306 | 70 | 55.9 | 366.7 | 20% | `Heldinplein 15, 2220 Heist-op-den-Be`, 931 ms |
| three words or more, ending in a number | 156 | 21 | 47.5 | 501.5 | 11% | `89 Rue des Semailles, 34`, 1450 ms |
| three words or more, ending in one letter | 93 | 16 | 52.4 | 1015.6 | 11% | `6 Rue Colbert d`, 1328 ms |
| three words or more, ending in 3 letters | 74 | 16 | 127.7 | 715.2 | 9% | `Hauptstraße 56, Ens`, 1306 ms |
| two words, ending in four letters or more | 77 | 9 | 100.8 | 434.5 | 7% | `3030 Fair`, 911 ms |
| one word, ending in four letters or more | 95 | 2 | 16.5 | 360.0 | 5% | `Diseminad`, 527 ms |
| two words, ending in 2 letters | 26 | 6 | 199.4 | 1221.9 | 4% | `Welles St`, 1395 ms |
| two words, ending in one letter | 25 | 7 | 235.4 | 1080.6 | 4% | `Piaza L`, 1502 ms |
| two words, ending in 3 letters | 27 | 3 | 156.1 | 747.7 | 4% | `70 Imp`, 1243 ms |
| one word, ending in 3 letters | 18 | 2 | 54.0 | 331.0 | 1% | `Bar`, 331 ms |
| two words, ending in a number | 20 | 0 | 5.6 | 84.2 | 0% | `Sosnowa 8`, 134 ms |
| one word, ending in a number | 14 | 0 | 0.2 | 0.3 | 0% | `257`, 0 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2496 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 73.8 ms >= 20 ms

Over budget: server p95 705.9 ms >= 60 ms

Over budget: error rate 14.17% > 0.10%

## r7g.large, 20 requests a second, importing, proximity and countries

215,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 21 |
| 5 to 10 ms | 5 |
| 10 to 20 ms | 6 |
| 20 to 40 ms | 17 |
| 40 to 60 ms | 23 |
| 60 to 100 ms | 30 |
| 100 to 200 ms | 54 |
| 200 to 500 ms | 192 |
| over 500 ms | 88 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 133 | 261 | 288.1 | 749.6 | 30% | `Calle Olivo 144, 26790 Sabinas, Coahuila de Zarago`, 977 ms |
| three words or more, ending in 2 letters | 31 | 89 | 529.6 | 1295.7 | 13% | `85 Chemin des gu`, 1418 ms |
| three words or more, ending in a number | 51 | 103 | 295.2 | 1080.6 | 12% | `203 South VICTORIA Court, Tullahoma, TN 37`, 1391 ms |
| three words or more, ending in one letter | 45 | 70 | 291.3 | 765.6 | 11% | `199 Red M`, 1507 ms |
| three words or more, ending in 3 letters | 33 | 67 | 405.8 | 1230.8 | 11% | `4 La Petite Grange, 35130 Dro`, 1306 ms |
| one word, ending in four letters or more | 61 | 37 | 132.8 | 299.4 | 7% | `Brzegow`, 347 ms |
| two words, ending in four letters or more | 21 | 47 | 299.1 | 542.2 | 5% | `Privada Allend`, 571 ms |
| two words, ending in 2 letters | 7 | 25 | 882.8 | 1160.4 | 4% | `3996 HI`, 1160 ms |
| two words, ending in 3 letters | 6 | 25 | 426.2 | 986.7 | 2% | `408 Wes`, 987 ms |
| one word, ending in 3 letters | 8 | 11 | 299.6 | 778.6 | 2% | `Pri`, 779 ms |
| two words, ending in one letter | 4 | 28 | 465.2 | 964.0 | 2% | `Queen's R`, 964 ms |
| two words, ending in a number | 20 | 0 | 53.0 | 271.5 | 2% | `Brzegowa 1`, 275 ms |
| one word, ending in a number | 16 | 1 | 0.2 | 0.6 | 0% | `1425`, 1 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2646 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 282.7 ms >= 20 ms

Over budget: server p95 915.3 ms >= 60 ms

Over budget: error rate 63.67% > 0.10%

## r7g.large, 50 requests a second, importing, text only

213,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 117 |
| 5 to 10 ms | 31 |
| 10 to 20 ms | 27 |
| 20 to 40 ms | 43 |
| 40 to 60 ms | 38 |
| 60 to 100 ms | 65 |
| 100 to 200 ms | 247 |
| 200 to 500 ms | 1007 |
| over 500 ms | 202 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 514 | 420 | 255.4 | 461.6 | 24% | `180 Voie Communale Ferme du Château, 60640 Frétoy-le-Châ`, 1349 ms |
| three words or more, ending in 2 letters | 189 | 129 | 402.9 | 1146.8 | 18% | `1193 Elderberry Cir, Folsom, CA`, 1473 ms |
| three words or more, ending in a number | 224 | 173 | 271.0 | 607.8 | 12% | `Plaza Iglesia de la 4, 1`, 902 ms |
| three words or more, ending in one letter | 170 | 130 | 265.1 | 1503.3 | 12% | `30 North C`, 1508 ms |
| two words, ending in four letters or more | 169 | 95 | 269.1 | 593.2 | 9% | `226 WEST`, 1491 ms |
| three words or more, ending in 3 letters | 123 | 114 | 283.2 | 586.7 | 7% | `140.0 A Dragfnfly WAY`, 1113 ms |
| two words, ending in one letter | 53 | 32 | 422.0 | 1499.7 | 5% | `Calle L`, 1500 ms |
| one word, ending in four letters or more | 108 | 51 | 248.3 | 354.7 | 5% | `Rudolf-Diesel-St`, 1457 ms |
| two words, ending in 2 letters | 56 | 28 | 353.3 | 879.7 | 4% | `1 Ch`, 1075 ms |
| two words, ending in 3 letters | 54 | 30 | 269.7 | 559.2 | 3% | `116 Imp`, 725 ms |
| one word, ending in 3 letters | 25 | 14 | 281.5 | 495.9 | 1% | `Str`, 752 ms |
| two words, ending in a number | 22 | 7 | 201.3 | 364.7 | 1% | `29004 1`, 732 ms |
| one word, ending in a number | 70 | 0 | 0.1 | 242.2 | 0% | `11111`, 294 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2501 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 272.1 ms >= 20 ms

Over budget: server p95 770.2 ms >= 60 ms

Over budget: error rate 40.77% > 0.10%

## r7g.large, 50 requests a second, importing, proximity

209,714 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 42 |
| 5 to 10 ms | 2 |
| 10 to 20 ms | 6 |
| 20 to 40 ms | 4 |
| 40 to 60 ms | 4 |
| 60 to 100 ms | 12 |
| 100 to 200 ms | 63 |
| 200 to 500 ms | 539 |
| over 500 ms | 160 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 194 | 758 | 294.0 | 644.5 | 20% | `10bis Rue des Nobles, 32380 Saint-Cla`, 1153 ms |
| three words or more, ending in 2 letters | 77 | 221 | 596.0 | 1238.1 | 16% | `Stanisława A. Poniatowskiego 18, 11-400 Kę`, 1367 ms |
| three words or more, ending in a number | 125 | 268 | 307.3 | 827.5 | 15% | `2 Place de l'Eglise, 3`, 1505 ms |
| three words or more, ending in one letter | 90 | 199 | 293.1 | 1136.3 | 12% | `4 Chemin M`, 1512 ms |
| one word, ending in four letters or more | 106 | 143 | 286.1 | 428.0 | 9% | `Josef-Thoman-Str`, 656 ms |
| three words or more, ending in 3 letters | 58 | 164 | 407.1 | 896.6 | 9% | `59610 River Canyon Road, Uni`, 1344 ms |
| two words, ending in four letters or more | 52 | 172 | 300.8 | 814.4 | 5% | `3 Chemi`, 1081 ms |
| two words, ending in one letter | 20 | 59 | 604.4 | 1500.1 | 4% | `22335 C`, 1500 ms |
| two words, ending in 3 letters | 16 | 60 | 387.2 | 1398.8 | 2% | `2884A Cou`, 1399 ms |
| two words, ending in a number | 26 | 20 | 266.9 | 325.4 | 2% | `Krátká, 7`, 481 ms |
| two words, ending in 2 letters | 12 | 69 | 621.8 | 1031.6 | 2% | `Zum al`, 1032 ms |
| one word, ending in 3 letters | 15 | 33 | 325.6 | 538.0 | 1% | `Sta`, 538 ms |
| one word, ending in a number | 41 | 2 | 0.1 | 221.7 | 0% | `22333`, 289 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2504 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 302.1 ms >= 20 ms

Over budget: server p95 944.6 ms >= 60 ms

Over budget: error rate 72.27% > 0.10%

## r7g.large, 50 requests a second, importing, countries

212,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 81 |
| 5 to 10 ms | 22 |
| 10 to 20 ms | 23 |
| 20 to 40 ms | 28 |
| 40 to 60 ms | 23 |
| 60 to 100 ms | 50 |
| 100 to 200 ms | 222 |
| 200 to 500 ms | 857 |
| over 500 ms | 175 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 438 | 508 | 266.3 | 508.5 | 26% | `429 Route de Matb`, 1504 ms |
| three words or more, ending in 2 letters | 139 | 161 | 379.3 | 1322.5 | 16% | `179 2nd ST`, 1496 ms |
| three words or more, ending in a number | 211 | 203 | 277.4 | 630.7 | 14% | `37886 W Los Cocos, Rancho Mirage, CA 92`, 1475 ms |
| three words or more, ending in one letter | 145 | 142 | 257.0 | 901.7 | 11% | `219 Routa de P`, 1541 ms |
| three words or more, ending in 3 letters | 100 | 132 | 281.4 | 625.6 | 7% | `1 Ferme de Rib`, 1264 ms |
| two words, ending in four letters or more | 117 | 133 | 265.4 | 382.7 | 7% | `429 Route`, 909 ms |
| two words, ending in 2 letters | 47 | 36 | 344.2 | 1316.2 | 5% | `847 SA`, 1377 ms |
| one word, ending in four letters or more | 103 | 71 | 247.6 | 320.9 | 5% | `Mierzwice-Ko`, 467 ms |
| two words, ending in one letter | 37 | 46 | 416.0 | 1447.8 | 4% | `Calle S`, 1500 ms |
| two words, ending in 3 letters | 44 | 48 | 252.2 | 612.9 | 3% | `Masis Riv`, 1245 ms |
| two words, ending in a number | 25 | 12 | 270.2 | 402.5 | 1% | `6888 18`, 459 ms |
| one word, ending in 3 letters | 23 | 25 | 245.3 | 359.6 | 1% | `Str`, 520 ms |
| one word, ending in a number | 52 | 2 | 0.1 | 0.2 | 0% | `10120`, 240 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2508 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 270.6 ms >= 20 ms

Over budget: server p95 771.0 ms >= 60 ms

Over budget: error rate 50.63% > 0.10%

## r7g.large, 50 requests a second, importing, proximity and countries

210,304 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 60 |
| 5 to 10 ms | 1 |
| 10 to 20 ms | 1 |
| 20 to 40 ms | 3 |
| 40 to 60 ms | 3 |
| 60 to 100 ms | 5 |
| 100 to 200 ms | 15 |
| 200 to 500 ms | 354 |
| over 500 ms | 99 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 144 | 758 | 299.5 | 612.4 | 26% | `Vicoletto Pietra del Pesce 1, Salerno, Camp`, 1371 ms |
| three words or more, ending in a number | 73 | 349 | 303.2 | 555.3 | 13% | `7624 Guadalcanal Drive, Fairfax County, VA 22`, 800 ms |
| three words or more, ending in 2 letters | 34 | 274 | 543.0 | 1389.6 | 12% | `Calle Gardenias 107, 43763 Santiago Tulantepec de`, 1446 ms |
| one word, ending in four letters or more | 57 | 156 | 305.7 | 698.8 | 10% | `Ludwig-Jahn-Str`, 1121 ms |
| three words or more, ending in 3 letters | 28 | 197 | 517.0 | 936.7 | 8% | `19215 SARAH ANN Court, Hum`, 1204 ms |
| three words or more, ending in one letter | 39 | 259 | 286.1 | 923.5 | 7% | `Rožių g. 3, L`, 1373 ms |
| two words, ending in four letters or more | 42 | 195 | 283.0 | 553.0 | 6% | `19215 SARA`, 1022 ms |
| two words, ending in one letter | 12 | 70 | 411.4 | 1333.4 | 4% | `Am J`, 1333 ms |
| two words, ending in a number | 23 | 22 | 280.6 | 388.9 | 4% | `Talbach 97899`, 1141 ms |
| two words, ending in 2 letters | 8 | 75 | 781.0 | 1385.4 | 3% | `Oberes Na`, 1385 ms |
| two words, ending in 3 letters | 12 | 73 | 352.3 | 938.6 | 3% | `2255 Nor`, 939 ms |
| one word, ending in 3 letters | 13 | 29 | 360.8 | 882.6 | 3% | `Vic`, 883 ms |
| one word, ending in a number | 56 | 2 | 0.1 | 0.2 | 0% | `19215`, 173 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2658 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 299.5 ms >= 20 ms

Over budget: server p95 882.7 ms >= 60 ms

Over budget: error rate 81.97% > 0.10%

## r7g.large, 100 requests a second, importing, text only

203,340 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 115 |
| 5 to 10 ms | 10 |
| 10 to 20 ms | 9 |
| 20 to 40 ms | 7 |
| 40 to 60 ms | 3 |
| 60 to 100 ms | 14 |
| 100 to 200 ms | 54 |
| 200 to 500 ms | 1657 |
| over 500 ms | 330 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 632 | 1341 | 303.3 | 604.8 | 27% | `1 Route du Bois, 36270 Éguzon-Cha`, 1274 ms |
| three words or more, ending in 2 letters | 241 | 363 | 450.9 | 1159.3 | 17% | `190 Maple Street South, Pl`, 1460 ms |
| three words or more, ending in a number | 294 | 485 | 308.0 | 690.2 | 13% | `2 Rue du 1`, 1157 ms |
| three words or more, ending in one letter | 206 | 368 | 297.8 | 1182.4 | 11% | `17 rue A`, 1534 ms |
| three words or more, ending in 3 letters | 143 | 335 | 373.2 | 862.5 | 8% | `Via Sobborgo 10, Poggio San Marcello, Mar`, 1078 ms |
| two words, ending in four letters or more | 152 | 322 | 304.5 | 577.8 | 7% | `61 North`, 1427 ms |
| one word, ending in four letters or more | 165 | 192 | 291.2 | 324.9 | 6% | `Town`, 897 ms |
| two words, ending in one letter | 63 | 98 | 300.7 | 1119.9 | 4% | `Rue d`, 1500 ms |
| two words, ending in 2 letters | 68 | 97 | 352.8 | 680.3 | 3% | `484 Ch`, 1063 ms |
| two words, ending in 3 letters | 61 | 108 | 309.7 | 520.7 | 2% | `Via del`, 712 ms |
| two words, ending in a number | 49 | 23 | 270.5 | 317.2 | 2% | `24539 4`, 710 ms |
| one word, ending in 3 letters | 26 | 65 | 298.0 | 551.8 | 1% | `Tow`, 844 ms |
| one word, ending in a number | 99 | 4 | 0.1 | 0.2 | 0% | `21249`, 296 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2510 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 305.1 ms >= 20 ms

Over budget: server p95 773.6 ms >= 60 ms

Over budget: error rate 63.35% > 0.10%

## r7g.large, 100 requests a second, importing, proximity

206,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 105 |
| 5 to 10 ms | 3 |
| 10 to 20 ms | 1 |
| 20 to 40 ms | 0 |
| 40 to 60 ms | 2 |
| 60 to 100 ms | 2 |
| 100 to 200 ms | 17 |
| 200 to 500 ms | 511 |
| over 500 ms | 160 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 201 | 1696 | 313.2 | 800.3 | 25% | `Calle Sierra Mare Oriental, 66367 Santa Catar`, 1523 ms |
| three words or more, ending in a number | 107 | 685 | 329.1 | 801.7 | 14% | `22 Light Street, Plymouth Township, PA 19`, 1259 ms |
| three words or more, ending in one letter | 79 | 519 | 316.3 | 1500.4 | 13% | `5122 Caballeros, S`, 1506 ms |
| three words or more, ending in 3 letters | 49 | 429 | 527.3 | 1324.8 | 10% | `10078 County Roa`, 1391 ms |
| three words or more, ending in 2 letters | 46 | 582 | 559.1 | 1282.8 | 10% | `Contrada Temsino 32, Ri`, 1488 ms |
| two words, ending in four letters or more | 54 | 427 | 303.2 | 993.9 | 6% | `1 Chem`, 1074 ms |
| one word, ending in four letters or more | 66 | 295 | 300.4 | 340.6 | 6% | `Warr`, 439 ms |
| two words, ending in one letter | 21 | 144 | 788.0 | 1501.7 | 6% | `3022 C`, 1505 ms |
| two words, ending in 2 letters | 18 | 146 | 611.6 | 1294.8 | 4% | `Stokes Cl`, 1295 ms |
| two words, ending in a number | 30 | 45 | 287.2 | 363.8 | 3% | `Kreidehälden 67397`, 526 ms |
| two words, ending in 3 letters | 11 | 151 | 420.4 | 602.9 | 1% | `Nouvelle Rou`, 603 ms |
| one word, ending in 3 letters | 9 | 70 | 387.6 | 797.6 | 1% | `Sch`, 798 ms |
| one word, ending in a number | 110 | 10 | 0.1 | 0.2 | 0% | `29420`, 304 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2489 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 312.4 ms >= 20 ms

Over budget: server p95 1038.4 ms >= 60 ms

Over budget: error rate 86.65% > 0.10%

## r7g.large, 100 requests a second, importing, countries

203,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 89 |
| 5 to 10 ms | 2 |
| 10 to 20 ms | 1 |
| 20 to 40 ms | 1 |
| 40 to 60 ms | 1 |
| 60 to 100 ms | 0 |
| 100 to 200 ms | 2 |
| 200 to 500 ms | 1331 |
| over 500 ms | 215 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 430 | 1512 | 303.0 | 529.2 | 24% | `37 Rue des Mouettes, 34750 Villeneuve-lè`, 1260 ms |
| three words or more, ending in a number | 261 | 605 | 304.5 | 597.8 | 15% | `1835 NE 2`, 1416 ms |
| three words or more, ending in 2 letters | 153 | 434 | 425.6 | 1156.1 | 15% | `210 Johnny Road, Nottoway Co`, 1441 ms |
| three words or more, ending in one letter | 144 | 422 | 298.6 | 864.1 | 9% | `1 Impasse Fontaine S`, 1507 ms |
| one word, ending in four letters or more | 154 | 204 | 292.2 | 382.3 | 8% | `Privada`, 830 ms |
| three words or more, ending in 3 letters | 92 | 369 | 348.0 | 642.8 | 6% | `5 Rue des`, 1300 ms |
| two words, ending in four letters or more | 106 | 373 | 302.0 | 696.1 | 6% | `10 Green`, 992 ms |
| two words, ending in 2 letters | 51 | 115 | 476.6 | 1382.9 | 5% | `92 Ma`, 1459 ms |
| two words, ending in one letter | 51 | 114 | 302.8 | 1205.5 | 4% | `Calle L`, 1335 ms |
| two words, ending in 3 letters | 36 | 124 | 341.4 | 1088.0 | 3% | `115 Hil`, 1097 ms |
| two words, ending in a number | 49 | 20 | 274.7 | 340.4 | 2% | `33018 4`, 993 ms |
| one word, ending in 3 letters | 27 | 60 | 305.2 | 440.0 | 1% | `Pia`, 449 ms |
| one word, ending in a number | 88 | 6 | 0.1 | 0.1 | 0% | `6131`, 0 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2501 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 304.5 ms >= 20 ms

Over budget: server p95 796.6 ms >= 60 ms

Over budget: error rate 72.63% > 0.10%

## r7g.large, 100 requests a second, importing, proximity and countries

207,000 documents were imported beside the searches.

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 107 |
| 5 to 10 ms | 0 |
| 10 to 20 ms | 0 |
| 20 to 40 ms | 0 |
| 40 to 60 ms | 0 |
| 60 to 100 ms | 0 |
| 100 to 200 ms | 0 |
| 200 to 500 ms | 236 |
| over 500 ms | 79 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 94 | 1748 | 333.7 | 695.1 | 26% | `Św. Jana Pawła II 31B, 56-21`, 1351 ms |
| three words or more, ending in a number | 46 | 807 | 341.1 | 852.6 | 14% | `3 Chemin des Granites, 97`, 1162 ms |
| three words or more, ending in 2 letters | 24 | 594 | 605.8 | 1467.0 | 13% | `Bajevica 169, Ba`, 1481 ms |
| three words or more, ending in one letter | 39 | 550 | 308.3 | 710.9 | 11% | `6300 Hunting Harbor Rd, Prospect, K`, 1009 ms |
| two words, ending in four letters or more | 33 | 452 | 305.3 | 1013.4 | 10% | `9690 PARK`, 1334 ms |
| one word, ending in four letters or more | 36 | 326 | 308.1 | 760.6 | 9% | `Horst-Embacher-Al`, 1019 ms |
| three words or more, ending in 3 letters | 19 | 462 | 516.8 | 1215.6 | 9% | `Prolongación Cuauhtémoc 10, 93140 Coyutla, Veracruz de Ignacio de la Lla`, 1216 ms |
| two words, ending in a number | 11 | 75 | 328.8 | 511.4 | 3% | `41211 2`, 511 ms |
| one word, ending in 3 letters | 7 | 89 | 395.1 | 690.1 | 2% | `New`, 690 ms |
| two words, ending in 3 letters | 3 | 149 | 371.8 | 1344.2 | 1% | `9690 PAR`, 1344 ms |
| two words, ending in 2 letters | 2 | 157 | 840.2 | 848.1 | 1% | `Diseminados Di`, 848 ms |
| two words, ending in one letter | 2 | 159 | 524.5 | 839.9 | 1% | `10 M`, 840 ms |
| one word, ending in a number | 106 | 10 | 0.1 | 0.1 | 0% | `30946`, 284 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2674 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 308.3 ms >= 20 ms

Over budget: server p95 943.4 ms >= 60 ms

Over budget: error rate 92.97% > 0.10%
