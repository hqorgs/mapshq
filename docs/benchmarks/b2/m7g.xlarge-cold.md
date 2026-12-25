# Benchmark B2: typeahead latency

- Machine: m7g.xlarge, 4 CPUs, 15 GiB of memory
- Index: 15,245,182 documents, a built release, in Typesense, through the search pipeline in process, without the HTTP server or the result cache
- Typing: 20,000 addresses sampled, 1,326 typed in the measured cells, every prefix from three characters, about 7% with one typo
- Each cell: 60 seconds. The budget is p50 under 20 ms and p95 under 60 ms.

| Instance | RPS | State | Proximity | Countries | Tier 2 | p50 (ms) | p95 (ms) | p99 (ms) | Errors | Peak CPU (%) | Peak engine RSS (MB) | Verdict |
|---|---:|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| m7g.xlarge | 20 | cold | no | no | yes | 13.7 | 302.6 | 810.2 | 0.58% | 97 | 2467 | FAIL |
| m7g.xlarge | 20 | cold | yes | no | yes | 25.4 | 623.9 | 989.2 | 4.08% | 98 | 2510 | FAIL |
| m7g.xlarge | 20 | cold | no | yes | yes | 13.1 | 282.4 | 654.8 | 1.33% | 94 | 2473 | FAIL |
| m7g.xlarge | 20 | cold | yes | yes | yes | 96.2 | 1026.5 | 1446.0 | 20.67% | 100 | 2628 | FAIL |
| m7g.xlarge | 50 | cold | no | no | yes | 25.8 | 364.7 | 716.4 | 3.27% | 100 | 2502 | FAIL |
| m7g.xlarge | 50 | cold | yes | no | yes | 236.5 | 748.6 | 1249.0 | 28.27% | 99 | 2519 | FAIL |
| m7g.xlarge | 50 | cold | no | yes | yes | 33.9 | 394.3 | 791.5 | 7.57% | 100 | 2625 | FAIL |
| m7g.xlarge | 50 | cold | yes | yes | yes | 275.6 | 916.5 | 1348.4 | 50.23% | 100 | 2677 | FAIL |
| m7g.xlarge | 100 | cold | no | no | yes | 165.8 | 477.2 | 778.8 | 15.33% | 99 | 2504 | FAIL |
| m7g.xlarge | 100 | cold | yes | no | yes | 305.2 | 836.1 | 1209.8 | 57.75% | 100 | 2488 | FAIL |
| m7g.xlarge | 100 | cold | no | yes | yes | 245.5 | 558.2 | 982.9 | 25.80% | 99 | 2565 | FAIL |
| m7g.xlarge | 100 | cold | yes | yes | yes | 309.7 | 1074.9 | 1443.3 | 73.53% | 100 | 2683 | FAIL |

## m7g.xlarge, 20 requests a second, cold, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 386 |
| 5 to 10 ms | 133 |
| 10 to 20 ms | 182 |
| 20 to 40 ms | 174 |
| 40 to 60 ms | 71 |
| 60 to 100 ms | 68 |
| 100 to 200 ms | 67 |
| 200 to 500 ms | 70 |
| over 500 ms | 42 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 125 | 0 | 59.5 | 532.0 | 20% | `322 A NORTH END OMAK LA`, 975 ms |
| three words or more, ending in one letter | 115 | 2 | 13.3 | 594.3 | 17% | `508 N D`, 1240 ms |
| three words or more, ending in four letters or more | 367 | 1 | 8.9 | 172.7 | 16% | `322 A NORTH END OMAK LAKE Road, Omak`, 1054 ms |
| three words or more, ending in a number | 176 | 0 | 13.2 | 150.8 | 11% | `322 A NORTH END OMAK LAKE Road, Omak, WA 9`, 798 ms |
| two words, ending in one letter | 33 | 1 | 39.3 | 953.1 | 9% | `3494 S`, 1214 ms |
| three words or more, ending in 3 letters | 89 | 1 | 30.0 | 269.7 | 8% | `322 A NRTH END OMAK LAKE Road, Oma`, 626 ms |
| two words, ending in 2 letters | 32 | 1 | 41.0 | 615.0 | 6% | `201 St`, 965 ms |
| two words, ending in four letters or more | 98 | 0 | 9.4 | 233.6 | 6% | `3494 South`, 326 ms |
| one word, ending in four letters or more | 77 | 0 | 2.9 | 40.0 | 2% | `Calle`, 638 ms |
| one word, ending in 3 letters | 16 | 0 | 9.9 | 710.9 | 2% | `Via`, 711 ms |
| two words, ending in 3 letters | 28 | 1 | 17.8 | 226.1 | 2% | `Via Ant`, 248 ms |
| two words, ending in a number | 13 | 0 | 3.0 | 36.9 | 0% | `Uliac 3`, 37 ms |
| one word, ending in a number | 24 | 0 | 0.1 | 0.6 | 0% | `51615`, 1 ms |

```text
CPU, 0 to 100%         ▄▂▄▅▃▂▂▁▁▄▁▇▄▄▇▂▁▃▂▃▃▂▁▅█▅▂▂▁▁▁▁▃▂▃▃▁▁▃▂▁▁▂▄▄▁▁▂▃▅▃▁▅▃▇▁▂▄▄▂
Engine memory, 0 to 2467 MB ████████████████████████████████████████████████████████████
```

Over budget: server p95 302.6 ms >= 60 ms

Over budget: error rate 0.58% > 0.10%

## m7g.xlarge, 20 requests a second, cold, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 288 |
| 5 to 10 ms | 134 |
| 10 to 20 ms | 120 |
| 20 to 40 ms | 103 |
| 40 to 60 ms | 78 |
| 60 to 100 ms | 98 |
| 100 to 200 ms | 120 |
| 200 to 500 ms | 128 |
| over 500 ms | 82 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 109 | 11 | 163.1 | 984.6 | 24% | `1651 Bluff Point Ct, Chula Vista, CA`, 1453 ms |
| three words or more, ending in four letters or more | 321 | 16 | 16.5 | 288.8 | 15% | `Calle Langosta la S-N, 38618 Granadilla de Abona`, 719 ms |
| three words or more, ending in one letter | 106 | 6 | 17.8 | 806.8 | 13% | `40 Rue d`, 1506 ms |
| two words, ending in one letter | 32 | 1 | 287.1 | 1322.9 | 11% | `1361 S`, 1426 ms |
| three words or more, ending in a number | 174 | 2 | 27.2 | 293.4 | 10% | `1 Rue Maréchal de Lattre de Tassigny, 7`, 674 ms |
| three words or more, ending in 3 letters | 88 | 6 | 64.4 | 372.5 | 7% | `Calle Langosta la S-N, 38618 Granadilla de Abo`, 573 ms |
| two words, ending in 2 letters | 35 | 2 | 144.0 | 812.8 | 6% | `Mayo St`, 970 ms |
| two words, ending in 3 letters | 29 | 2 | 71.7 | 661.6 | 4% | `9e Rue`, 940 ms |
| one word, ending in four letters or more | 103 | 0 | 4.7 | 306.5 | 4% | `Calle`, 717 ms |
| two words, ending in four letters or more | 93 | 2 | 11.4 | 277.1 | 4% | `1220 West`, 398 ms |
| one word, ending in 3 letters | 20 | 1 | 24.3 | 657.0 | 2% | `Cal`, 715 ms |
| two words, ending in a number | 24 | 0 | 2.5 | 64.3 | 0% | `23704 25`, 137 ms |
| one word, ending in a number | 17 | 0 | 0.2 | 5.2 | 0% | `23704`, 5 ms |

```text
CPU, 0 to 100%         ▄▅▂▆▄▄▇▃▆▆▂▁▁▁▃▇▁▁▅▆▄█▆███▃▃▆▇▅▆▃▇▆▂▂▆▇▂▃▃▁▁▂▅▃▆██▅▅▇▃▁▁▂▃▄▅
Engine memory, 0 to 2510 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 25.4 ms >= 20 ms

Over budget: server p95 623.9 ms >= 60 ms

Over budget: error rate 4.08% > 0.10%

## m7g.xlarge, 20 requests a second, cold, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 406 |
| 5 to 10 ms | 117 |
| 10 to 20 ms | 159 |
| 20 to 40 ms | 156 |
| 40 to 60 ms | 75 |
| 60 to 100 ms | 100 |
| 100 to 200 ms | 86 |
| 200 to 500 ms | 64 |
| over 500 ms | 21 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 115 | 2 | 101.7 | 505.2 | 28% | `82 RIVERSIDE Drive, Westfield, MA`, 824 ms |
| three words or more, ending in four letters or more | 369 | 7 | 8.1 | 111.1 | 15% | `Kaltenberg 8, 4076 St.Ma`, 611 ms |
| three words or more, ending in one letter | 107 | 2 | 8.8 | 309.9 | 10% | `38 Rue d`, 970 ms |
| three words or more, ending in a number | 176 | 1 | 10.4 | 150.8 | 9% | `Calle la Milpa 90`, 328 ms |
| three words or more, ending in 3 letters | 88 | 2 | 39.7 | 141.9 | 8% | `Kaltenberg 8, 4076 St.`, 398 ms |
| two words, ending in one letter | 31 | 1 | 79.1 | 831.5 | 8% | `Calle l`, 1113 ms |
| two words, ending in 2 letters | 31 | 1 | 61.1 | 581.7 | 7% | `38 Ru`, 971 ms |
| two words, ending in four letters or more | 86 | 0 | 17.6 | 168.6 | 5% | `70 Impasse`, 364 ms |
| one word, ending in four letters or more | 97 | 0 | 4.1 | 80.7 | 5% | `Calle`, 811 ms |
| two words, ending in 3 letters | 30 | 0 | 34.5 | 313.2 | 4% | `38 Rue`, 997 ms |
| one word, ending in 3 letters | 20 | 0 | 7.6 | 81.8 | 2% | `Cal`, 847 ms |
| two words, ending in a number | 20 | 0 | 2.6 | 31.4 | 0% | `Sosnowa 8`, 34 ms |
| one word, ending in a number | 14 | 0 | 0.2 | 0.5 | 0% | `376`, 1 ms |

```text
CPU, 0 to 100%         ▄▅▂▃▂█▅█▃▄▄▃▃▇▆▂▂▁▁▃▁▂▂▁▃▁▃▂▃▂▂▆▂▃▁▂▄▂▂▂▁▁▃▂▂▃▄▂▂▃▃▁▂▂▃▁▂▂▃▃
Engine memory, 0 to 2473 MB ████████████████████████████████████████████████████████████
```

Over budget: server p95 282.4 ms >= 60 ms

Over budget: error rate 1.33% > 0.10%

## m7g.xlarge, 20 requests a second, cold, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 95 |
| 5 to 10 ms | 74 |
| 10 to 20 ms | 54 |
| 20 to 40 ms | 122 |
| 40 to 60 ms | 43 |
| 60 to 100 ms | 93 |
| 100 to 200 ms | 126 |
| 200 to 500 ms | 198 |
| over 500 ms | 147 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 319 | 75 | 75.6 | 658.9 | 23% | `14250 Case Drive, Mission Cree`, 1395 ms |
| three words or more, ending in 2 letters | 89 | 31 | 382.2 | 1336.3 | 20% | `199 Red Maple La`, 1460 ms |
| three words or more, ending in one letter | 93 | 22 | 125.4 | 1278.5 | 13% | `14250 Case D`, 1505 ms |
| three words or more, ending in a number | 110 | 44 | 93.4 | 779.5 | 9% | `2103 QUEENS Court, Sartell, MN 56377`, 1374 ms |
| three words or more, ending in 3 letters | 75 | 25 | 149.0 | 855.0 | 9% | `14250 Case Drive, Mission Creek Tow`, 1497 ms |
| two words, ending in one letter | 24 | 8 | 525.1 | 1492.1 | 7% | `Via G`, 1501 ms |
| two words, ending in 2 letters | 25 | 7 | 385.0 | 1298.5 | 6% | `Queen's Ro`, 1398 ms |
| one word, ending in four letters or more | 92 | 6 | 24.4 | 836.7 | 4% | `Call`, 975 ms |
| two words, ending in 3 letters | 25 | 6 | 213.4 | 1295.7 | 4% | `41 Rue`, 1319 ms |
| two words, ending in four letters or more | 47 | 21 | 79.0 | 787.3 | 3% | `203 South`, 887 ms |
| one word, ending in 3 letters | 16 | 3 | 40.4 | 1342.0 | 3% | `Via`, 1342 ms |
| one word, ending in a number | 17 | 0 | 0.1 | 502.4 | 0% | `14250`, 502 ms |
| two words, ending in a number | 20 | 0 | 3.1 | 32.4 | 0% | `Brzegowa 1`, 36 ms |

```text
CPU, 0 to 100%         ▄▄▆▃▄█████▇██▇█▅▂▃█▇▇█▇█▅▇▇█████▇██▆▄█▂▂███▃▅▄▂████▇██▇▆▆▃▁▇
Engine memory, 0 to 2628 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 96.2 ms >= 20 ms

Over budget: server p95 1026.5 ms >= 60 ms

Over budget: error rate 20.67% > 0.10%

## m7g.xlarge, 50 requests a second, cold, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 715 |
| 5 to 10 ms | 296 |
| 10 to 20 ms | 324 |
| 20 to 40 ms | 306 |
| 40 to 60 ms | 180 |
| 60 to 100 ms | 221 |
| 100 to 200 ms | 339 |
| 200 to 500 ms | 449 |
| over 500 ms | 72 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 894 | 40 | 16.6 | 314.6 | 23% | `11460 Northwest Thompson Street, Lincoln Count`, 493 ms |
| three words or more, ending in 2 letters | 306 | 12 | 98.4 | 495.6 | 18% | `Via Santo La Rocca 40, Pa`, 1251 ms |
| three words or more, ending in one letter | 294 | 6 | 39.7 | 697.9 | 17% | `3 Rue d`, 1509 ms |
| three words or more, ending in a number | 381 | 16 | 27.0 | 343.5 | 12% | `250 South 2`, 916 ms |
| three words or more, ending in 3 letters | 225 | 12 | 44.1 | 338.8 | 8% | `Via Santo La Rtcca 40, Par`, 924 ms |
| two words, ending in one letter | 81 | 4 | 90.9 | 734.8 | 6% | `1227 S`, 1304 ms |
| two words, ending in four letters or more | 263 | 1 | 11.4 | 298.4 | 6% | `250 South`, 456 ms |
| two words, ending in 2 letters | 83 | 1 | 57.8 | 508.7 | 4% | `1 La`, 762 ms |
| one word, ending in four letters or more | 159 | 0 | 6.9 | 285.6 | 4% | `Calle`, 693 ms |
| two words, ending in 3 letters | 80 | 4 | 20.5 | 253.2 | 2% | `3 Rue`, 577 ms |
| one word, ending in 3 letters | 37 | 2 | 17.4 | 427.5 | 1% | `Cal`, 628 ms |
| two words, ending in a number | 29 | 0 | 16.8 | 213.2 | 1% | `29004 12`, 217 ms |
| one word, ending in a number | 70 | 0 | 0.1 | 3.6 | 0% | `11111`, 194 ms |

```text
CPU, 0 to 100%         ▄▇███▅▆▂▅▅█▆▆▆▄▆▆█▅▄▅▅█▄▃▃▅▃▄▄▅█▇▄█▃▄▄▆▇▃▃█▄▇▄▂▇▇██▅█▅▃▂▄▄▃
Engine memory, 0 to 2502 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 25.8 ms >= 20 ms

Over budget: server p95 364.7 ms >= 60 ms

Over budget: error rate 3.27% > 0.10%

## m7g.xlarge, 50 requests a second, cold, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 220 |
| 5 to 10 ms | 84 |
| 10 to 20 ms | 62 |
| 20 to 40 ms | 79 |
| 40 to 60 ms | 82 |
| 60 to 100 ms | 122 |
| 100 to 200 ms | 297 |
| 200 to 500 ms | 962 |
| over 500 ms | 244 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 649 | 303 | 227.0 | 440.8 | 24% | `9 ch. du Ruisseau, Saint-Co`, 1063 ms |
| three words or more, ending in 2 letters | 204 | 94 | 393.4 | 1249.0 | 17% | `Mettli 130, 4464 Ma`, 1478 ms |
| three words or more, ending in a number | 276 | 117 | 258.7 | 549.5 | 12% | `34531 Carnation Ct, Yucaipa, CA 923`, 753 ms |
| three words or more, ending in one letter | 199 | 90 | 223.1 | 1020.9 | 10% | `10bis Rue d`, 1508 ms |
| one word, ending in four letters or more | 236 | 13 | 135.3 | 665.0 | 7% | `Call`, 1020 ms |
| two words, ending in four letters or more | 159 | 65 | 275.4 | 483.9 | 7% | `127 East`, 670 ms |
| two words, ending in one letter | 59 | 20 | 405.0 | 1501.3 | 6% | `59610 R`, 1506 ms |
| three words or more, ending in 3 letters | 138 | 84 | 189.5 | 589.2 | 6% | `St Stephen's Road, Cas`, 809 ms |
| two words, ending in 2 letters | 57 | 24 | 344.2 | 926.0 | 4% | `695 De`, 1398 ms |
| two words, ending in 3 letters | 49 | 27 | 263.8 | 869.0 | 3% | `16 Ave`, 1119 ms |
| one word, ending in 3 letters | 39 | 9 | 178.3 | 852.0 | 2% | `Cal`, 961 ms |
| two words, ending in a number | 45 | 1 | 109.3 | 266.3 | 1% | `Calle 2`, 707 ms |
| one word, ending in a number | 42 | 1 | 0.1 | 114.9 | 0% | `59610`, 253 ms |

```text
CPU, 0 to 100%         ▄████▆▇█▇██████▇▄█████████▇▆██████████▇█████▇▅██▆█████▅▆█▇██
Engine memory, 0 to 2520 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 236.5 ms >= 20 ms

Over budget: server p95 748.6 ms >= 60 ms

Over budget: error rate 28.27% > 0.10%

## m7g.xlarge, 50 requests a second, cold, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 722 |
| 5 to 10 ms | 215 |
| 10 to 20 ms | 248 |
| 20 to 40 ms | 264 |
| 40 to 60 ms | 190 |
| 60 to 100 ms | 231 |
| 100 to 200 ms | 393 |
| 200 to 500 ms | 412 |
| over 500 ms | 98 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 890 | 56 | 20.7 | 289.5 | 24% | `429 Route de Matb`, 1407 ms |
| three words or more, ending in 2 letters | 278 | 22 | 136.9 | 622.7 | 20% | `12550 Cambridg La`, 1396 ms |
| three words or more, ending in one letter | 261 | 26 | 28.6 | 489.5 | 11% | `16 Rue P`, 1158 ms |
| three words or more, ending in a number | 359 | 55 | 26.1 | 283.8 | 10% | `1320 Queens Highway, Front Royal Town, VA 2`, 706 ms |
| three words or more, ending in 3 letters | 212 | 20 | 57.6 | 340.8 | 8% | `83 Chemin du Ruisseau de Cay`, 1004 ms |
| two words, ending in one letter | 74 | 9 | 105.0 | 937.4 | 6% | `Via I`, 1234 ms |
| two words, ending in four letters or more | 232 | 18 | 13.3 | 326.6 | 5% | `8024 West`, 613 ms |
| one word, ending in four letters or more | 170 | 4 | 18.7 | 251.0 | 5% | `Calle`, 890 ms |
| two words, ending in 2 letters | 78 | 5 | 106.3 | 736.1 | 5% | `3 Ru`, 975 ms |
| two words, ending in 3 letters | 87 | 5 | 40.5 | 470.7 | 4% | `35712 ST.`, 1494 ms |
| one word, ending in 3 letters | 45 | 3 | 39.3 | 940.0 | 3% | `Via`, 985 ms |
| two words, ending in a number | 35 | 2 | 13.0 | 138.0 | 1% | `Calle 8`, 740 ms |
| one word, ending in a number | 52 | 2 | 0.1 | 0.8 | 0% | `10120`, 76 ms |

```text
CPU, 0 to 100%         ▄█▄▆██▆▇▄▅▄█▇▅█▄▅███▅▄▂▄▆▅▄▅█▆█▆█▄▇▅▆▅▇▇▄▆▅█▇▄▄▂▃▆█▇▃▇▆▇██▇▅
Engine memory, 0 to 2625 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 33.9 ms >= 20 ms

Over budget: server p95 394.3 ms >= 60 ms

Over budget: error rate 7.57% > 0.10%

## m7g.xlarge, 50 requests a second, cold, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 100 |
| 5 to 10 ms | 24 |
| 10 to 20 ms | 18 |
| 20 to 40 ms | 34 |
| 40 to 60 ms | 34 |
| 60 to 100 ms | 67 |
| 100 to 200 ms | 212 |
| 200 to 500 ms | 753 |
| over 500 ms | 251 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 450 | 452 | 260.4 | 628.0 | 24% | `12 Impasse du Vercors, 38400 Saint-Martin-d'Hè`, 1264 ms |
| three words or more, ending in 2 letters | 143 | 165 | 521.3 | 1345.7 | 18% | `40 Rue Jles Ca`, 1508 ms |
| three words or more, ending in a number | 186 | 236 | 231.1 | 645.1 | 10% | `709 BEN LOMOND Street, Mo, 634`, 844 ms |
| three words or more, ending in one letter | 129 | 169 | 281.7 | 751.3 | 8% | `184 100 P`, 1104 ms |
| one word, ending in four letters or more | 142 | 71 | 226.2 | 1016.7 | 8% | `Ludwig-Jahn-St`, 1311 ms |
| two words, ending in four letters or more | 105 | 132 | 280.5 | 795.0 | 7% | `22600 Shen`, 1460 ms |
| three words or more, ending in 3 letters | 91 | 134 | 306.1 | 666.3 | 6% | `436 Rouce de Retournac, 43800 Cha`, 1198 ms |
| two words, ending in 2 letters | 46 | 37 | 547.8 | 1160.0 | 6% | `Hope St`, 1464 ms |
| two words, ending in one letter | 44 | 38 | 478.2 | 1348.4 | 6% | `Via B`, 1500 ms |
| two words, ending in 3 letters | 40 | 45 | 339.0 | 1057.6 | 4% | `14 Rue`, 1470 ms |
| one word, ending in 3 letters | 26 | 16 | 250.4 | 1131.9 | 2% | `Via`, 1333 ms |
| two words, ending in a number | 34 | 11 | 177.6 | 633.7 | 2% | `184 100`, 843 ms |
| one word, ending in a number | 57 | 1 | 0.1 | 0.4 | 0% | `22600`, 820 ms |

```text
CPU, 0 to 100%         ▄███████▆▇██████████████████████████████████████████▇███████
Engine memory, 0 to 2677 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 275.6 ms >= 20 ms

Over budget: server p95 916.5 ms >= 60 ms

Over budget: error rate 50.23% > 0.10%

## m7g.xlarge, 100 requests a second, cold, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 639 |
| 5 to 10 ms | 195 |
| 10 to 20 ms | 219 |
| 20 to 40 ms | 266 |
| 40 to 60 ms | 232 |
| 60 to 100 ms | 387 |
| 100 to 200 ms | 966 |
| 200 to 500 ms | 1944 |
| over 500 ms | 232 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 1585 | 388 | 158.9 | 328.0 | 27% | `24539 431ST Avenue, Arlinog`, 935 ms |
| three words or more, ending in 2 letters | 526 | 78 | 234.3 | 616.6 | 15% | `405 South 4Th St`, 1138 ms |
| three words or more, ending in one letter | 488 | 86 | 201.8 | 775.7 | 13% | `801 North S`, 1508 ms |
| three words or more, ending in a number | 662 | 117 | 183.2 | 497.0 | 13% | `405 South 4`, 1132 ms |
| three words or more, ending in 3 letters | 394 | 84 | 162.8 | 435.6 | 8% | `100 Dill Road, Ste`, 1197 ms |
| two words, ending in four letters or more | 420 | 54 | 132.9 | 324.0 | 7% | `209 West`, 698 ms |
| one word, ending in four letters or more | 331 | 26 | 109.0 | 299.0 | 5% | `Calle`, 826 ms |
| two words, ending in one letter | 137 | 24 | 204.8 | 889.6 | 4% | `12415 S`, 1501 ms |
| two words, ending in 2 letters | 140 | 25 | 177.4 | 416.0 | 3% | `8415 ST`, 1160 ms |
| two words, ending in 3 letters | 143 | 26 | 134.0 | 326.4 | 2% | `11 Rue`, 756 ms |
| one word, ending in 3 letters | 80 | 11 | 105.2 | 337.8 | 1% | `Cal`, 753 ms |
| two words, ending in a number | 71 | 1 | 97.1 | 288.7 | 1% | `Moravska 56`, 351 ms |
| one word, ending in a number | 103 | 0 | 0.1 | 70.8 | 0% | `21249`, 275 ms |

```text
CPU, 0 to 100%         ▄████████████████▆██▆██▄▇▅████▇▄▆▇█▅▅██▇▆▇▇████▆▆█████████▆▇
Engine memory, 0 to 2505 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 165.8 ms >= 20 ms

Over budget: server p95 477.2 ms >= 60 ms

Over budget: error rate 15.33% > 0.10%

## m7g.xlarge, 100 requests a second, cold, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 126 |
| 5 to 10 ms | 5 |
| 10 to 20 ms | 2 |
| 20 to 40 ms | 8 |
| 40 to 60 ms | 8 |
| 60 to 100 ms | 14 |
| 100 to 200 ms | 71 |
| 200 to 500 ms | 1888 |
| over 500 ms | 413 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 664 | 1233 | 299.1 | 457.2 | 22% | `Lugar Terba S-N, 15325 As Pontes de García Rodríguez`, 1437 ms |
| three words or more, ending in 2 letters | 285 | 343 | 502.6 | 1159.9 | 18% | `15 PEASE Street, Wilbraham, MA`, 1415 ms |
| three words or more, ending in a number | 321 | 471 | 312.5 | 609.8 | 12% | `19952 Via De Las Montanas, Yxorba Linda, CA 92`, 1246 ms |
| three words or more, ending in one letter | 247 | 351 | 300.6 | 862.5 | 11% | `301 North R`, 1507 ms |
| two words, ending in four letters or more | 218 | 263 | 303.4 | 487.5 | 7% | `7521 East`, 722 ms |
| one word, ending in four letters or more | 210 | 151 | 287.4 | 359.1 | 7% | `Calle`, 1097 ms |
| three words or more, ending in 3 letters | 157 | 321 | 349.0 | 601.7 | 6% | `19952 Via De Las Mon`, 1214 ms |
| two words, ending in one letter | 81 | 84 | 584.9 | 1283.2 | 6% | `South C`, 1501 ms |
| two words, ending in 2 letters | 71 | 93 | 520.5 | 957.0 | 4% | `3401 Ca`, 1235 ms |
| two words, ending in 3 letters | 63 | 99 | 322.0 | 870.3 | 2% | `23 Rue`, 982 ms |
| one word, ending in 3 letters | 42 | 37 | 343.5 | 1018.9 | 2% | `Ave`, 1210 ms |
| two words, ending in a number | 62 | 13 | 250.4 | 318.9 | 2% | `49100 23`, 707 ms |
| one word, ending in a number | 114 | 6 | 0.1 | 101.5 | 0% | `15700`, 304 ms |

```text
CPU, 0 to 100%         ▄███████████████████████████████████████████▇███████████████
Engine memory, 0 to 2489 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 305.2 ms >= 20 ms

Over budget: server p95 836.1 ms >= 60 ms

Over budget: error rate 57.75% > 0.10%

## m7g.xlarge, 100 requests a second, cold, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 322 |
| 5 to 10 ms | 58 |
| 10 to 20 ms | 100 |
| 20 to 40 ms | 135 |
| 40 to 60 ms | 99 |
| 60 to 100 ms | 207 |
| 100 to 200 ms | 774 |
| 200 to 500 ms | 2482 |
| over 500 ms | 275 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 1364 | 578 | 235.6 | 344.6 | 27% | `927 ODEL SPRIN`, 1496 ms |
| three words or more, ending in 2 letters | 449 | 138 | 317.8 | 749.8 | 14% | `Piazza Amedeo Nazzari 4, Cagliari, Sa`, 1063 ms |
| three words or more, ending in a number | 637 | 229 | 245.8 | 396.4 | 13% | `1299 East 3`, 1168 ms |
| three words or more, ending in one letter | 430 | 136 | 268.7 | 814.0 | 12% | `713 Circle D`, 1505 ms |
| two words, ending in four letters or more | 369 | 110 | 237.6 | 356.7 | 7% | `Calle Calle`, 810 ms |
| three words or more, ending in 3 letters | 308 | 153 | 251.0 | 405.9 | 7% | `Roman Way, Elv`, 1287 ms |
| one word, ending in four letters or more | 315 | 43 | 188.3 | 303.3 | 5% | `Calle`, 1030 ms |
| two words, ending in one letter | 116 | 49 | 281.6 | 1386.1 | 4% | `N E`, 1500 ms |
| two words, ending in 2 letters | 122 | 44 | 290.8 | 665.5 | 4% | `7 Ru`, 1264 ms |
| two words, ending in 3 letters | 112 | 48 | 239.1 | 456.8 | 3% | `7 Rue`, 1338 ms |
| one word, ending in 3 letters | 70 | 17 | 213.5 | 1034.5 | 2% | `Via`, 1464 ms |
| two words, ending in a number | 67 | 2 | 187.0 | 306.2 | 1% | `33018 4`, 679 ms |
| one word, ending in a number | 93 | 1 | 0.1 | 224.2 | 0% | `22712`, 280 ms |

```text
CPU, 0 to 100%         ▄███████████▇███████████▆██▇██▇▆▇▇████▇▆▅███████████████████
Engine memory, 0 to 2566 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 245.5 ms >= 20 ms

Over budget: server p95 558.2 ms >= 60 ms

Over budget: error rate 25.80% > 0.10%

## m7g.xlarge, 100 requests a second, cold, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 106 |
| 5 to 10 ms | 1 |
| 10 to 20 ms | 0 |
| 20 to 40 ms | 0 |
| 40 to 60 ms | 0 |
| 60 to 100 ms | 9 |
| 100 to 200 ms | 60 |
| 200 to 500 ms | 1139 |
| over 500 ms | 273 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 420 | 1422 | 306.1 | 617.9 | 24% | `7309 LEACROFT Court, Charzlott`, 1501 ms |
| three words or more, ending in 2 letters | 153 | 465 | 465.5 | 1314.6 | 14% | `Piazza Fontana 4, Moggio, Lo`, 1464 ms |
| three words or more, ending in a number | 240 | 613 | 304.9 | 633.1 | 13% | `18897 35th Avenue North, Unincorporated, MN 5`, 1503 ms |
| three words or more, ending in one letter | 151 | 438 | 302.2 | 1125.8 | 10% | `10021 DILLON Road, I`, 1505 ms |
| one word, ending in four letters or more | 133 | 229 | 296.4 | 1134.2 | 8% | `Call`, 1396 ms |
| three words or more, ending in 3 letters | 117 | 364 | 350.8 | 816.1 | 8% | `23165 North HAM`, 1483 ms |
| two words, ending in four letters or more | 96 | 389 | 308.5 | 899.9 | 6% | `121 North`, 1406 ms |
| two words, ending in one letter | 36 | 125 | 722.4 | 1500.5 | 5% | `Calle R`, 1501 ms |
| two words, ending in 2 letters | 29 | 130 | 508.8 | 1445.6 | 3% | `30946 Sa`, 1494 ms |
| one word, ending in 3 letters | 26 | 70 | 533.6 | 1390.9 | 3% | `Via`, 1393 ms |
| two words, ending in a number | 53 | 33 | 294.0 | 819.9 | 3% | `18897 35`, 1370 ms |
| two words, ending in 3 letters | 25 | 127 | 399.8 | 1234.5 | 2% | `22 Rue`, 1475 ms |
| one word, ending in a number | 109 | 7 | 0.1 | 0.9 | 0% | `93663`, 807 ms |

```text
CPU, 0 to 100%         ▄███████████████████████████████████████████████████████████
Engine memory, 0 to 2683 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 309.7 ms >= 20 ms

Over budget: server p95 1074.9 ms >= 60 ms

Over budget: error rate 73.53% > 0.10%
