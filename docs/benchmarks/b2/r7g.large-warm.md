# Benchmark B2: typeahead latency

- Machine: r7g.large, 2 CPUs, 15 GiB of memory
- Index: 15,245,182 documents, a built release, in Typesense, through the search pipeline in process, without the HTTP server or the result cache
- Typing: 20,000 addresses sampled, 1,354 typed in the measured cells, every prefix from three characters, about 7% with one typo
- Each cell: 60 seconds. The budget is p50 under 20 ms and p95 under 60 ms.

| Instance | RPS | State | Proximity | Countries | Tier 2 | p50 (ms) | p95 (ms) | p99 (ms) | Errors | Peak CPU (%) | Peak engine RSS (MB) | Verdict |
|---|---:|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| r7g.large | 5 | warm | no | no | yes | 6.6 | 186.1 | 909.1 | 0.00% | 100 | 2378 | FAIL |
| r7g.large | 5 | warm | yes | no | yes | 47.6 | 657.4 | 1501.4 | 0.33% | 100 | 2390 | FAIL |
| r7g.large | 5 | warm | no | yes | yes | 5.3 | 311.9 | 961.1 | 0.67% | 98 | 2411 | FAIL |
| r7g.large | 5 | warm | yes | yes | yes | 86.4 | 1389.0 | 1498.4 | 24.33% | 100 | 2572 | FAIL |
| r7g.large | 20 | warm | no | no | yes | 10.7 | 335.9 | 810.5 | 1.50% | 100 | 2419 | FAIL |
| r7g.large | 20 | warm | yes | no | yes | 130.2 | 914.9 | 1411.5 | 25.75% | 100 | 2419 | FAIL |
| r7g.large | 20 | warm | no | yes | yes | 24.0 | 546.9 | 1336.1 | 9.42% | 100 | 2430 | FAIL |
| r7g.large | 20 | warm | yes | yes | yes | 271.4 | 1285.3 | 1461.3 | 51.75% | 100 | 2530 | FAIL |
| r7g.large | 50 | warm | no | no | yes | 81.3 | 578.2 | 996.8 | 15.70% | 100 | 2413 | FAIL |
| r7g.large | 50 | warm | yes | no | yes | 288.5 | 888.8 | 1415.0 | 55.97% | 100 | 2417 | FAIL |
| r7g.large | 50 | warm | no | yes | yes | 190.2 | 650.8 | 1173.4 | 31.07% | 100 | 2428 | FAIL |
| r7g.large | 50 | warm | yes | yes | yes | 303.4 | 1115.4 | 1428.9 | 73.27% | 100 | 2520 | FAIL |
| r7g.large | 100 | warm | no | no | yes | 284.4 | 644.4 | 1162.2 | 40.08% | 100 | 2408 | FAIL |
| r7g.large | 100 | warm | yes | no | yes | 314.0 | 880.0 | 1363.7 | 77.67% | 100 | 2403 | FAIL |
| r7g.large | 100 | warm | no | yes | yes | 295.5 | 710.1 | 1253.1 | 56.07% | 100 | 2407 | FAIL |
| r7g.large | 100 | warm | yes | yes | yes | 314.8 | 1241.7 | 1496.6 | 86.83% | 100 | 2577 | FAIL |

## r7g.large, 5 requests a second, warm, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 128 |
| 5 to 10 ms | 56 |
| 10 to 20 ms | 30 |
| 20 to 40 ms | 29 |
| 40 to 60 ms | 14 |
| 60 to 100 ms | 17 |
| 100 to 200 ms | 11 |
| 200 to 500 ms | 6 |
| over 500 ms | 9 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in one letter | 28 | 0 | 3.9 | 890.5 | 27% | `8 Rue d`, 1508 ms |
| three words or more, ending in 2 letters | 30 | 0 | 39.3 | 672.8 | 24% | `8 Rue de`, 1119 ms |
| two words, ending in one letter | 7 | 0 | 90.9 | 1266.4 | 12% | `8 R`, 1266 ms |
| two words, ending in 2 letters | 7 | 0 | 59.0 | 802.0 | 11% | `8 Ru`, 802 ms |
| two words, ending in 3 letters | 7 | 0 | 39.6 | 909.0 | 7% | `8 Rue`, 909 ms |
| three words or more, ending in four letters or more | 91 | 0 | 5.6 | 44.5 | 6% | `8 Rue de la Tuil`, 61 ms |
| three words or more, ending in a number | 32 | 0 | 9.1 | 101.5 | 5% | `8 Rue de la Tuilerie, 6`, 121 ms |
| three words or more, ending in 3 letters | 21 | 0 | 17.4 | 45.0 | 4% | `8 Rue de la Tui`, 212 ms |
| two words, ending in four letters or more | 21 | 0 | 6.6 | 27.3 | 2% | `1008 HILL`, 120 ms |
| one word, ending in four letters or more | 41 | 0 | 3.7 | 8.8 | 2% | `Vill`, 67 ms |
| one word, ending in 3 letters | 5 | 0 | 8.1 | 67.6 | 1% | `Vil`, 68 ms |
| two words, ending in a number | 7 | 0 | 3.8 | 7.8 | 0% | `Nazarethweg 3`, 8 ms |
| one word, ending in a number | 3 | 0 | 0.3 | 0.3 | 0% | `704`, 0 ms |

```text
CPU, 0 to 100%         ▅▃▄▅▂▁▁▁▁▁▁▁▂▂▁▁██▅▆▁▁▁▁▁▁▁▁▁▁▁▃▁▁▁▁▁▁▁▁▁▁▁▂▃▂▁▁▁▁▂▁▁▁▁▁▁▁▁
Engine memory, 0 to 2378 MB ███████████████████████████████████████████████████████████
```

Over budget: server p95 186.1 ms >= 60 ms

## r7g.large, 5 requests a second, warm, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 40 |
| 5 to 10 ms | 21 |
| 10 to 20 ms | 21 |
| 20 to 40 ms | 52 |
| 40 to 60 ms | 31 |
| 60 to 100 ms | 31 |
| 100 to 200 ms | 36 |
| 200 to 500 ms | 41 |
| over 500 ms | 26 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 31 | 0 | 290.4 | 1175.2 | 30% | `322 A NORTH END OMAK LAKE Ro`, 1503 ms |
| three words or more, ending in one letter | 33 | 0 | 59.3 | 1011.0 | 16% | `508 N D`, 1501 ms |
| three words or more, ending in four letters or more | 95 | 0 | 28.7 | 305.0 | 15% | `322 A NORTH END OMAK LAKE Road`, 884 ms |
| three words or more, ending in 3 letters | 27 | 0 | 116.6 | 520.1 | 10% | `322 A NORTH END OMAK LAKE Roa`, 981 ms |
| two words, ending in one letter | 7 | 1 | 543.6 | 1501.4 | 10% | `Plaza R`, 1501 ms |
| three words or more, ending in a number | 47 | 0 | 26.1 | 320.3 | 9% | `3494 South United States Highway 287, Decatur, TX 76`, 626 ms |
| two words, ending in four letters or more | 17 | 0 | 50.9 | 532.3 | 4% | `3494 South`, 532 ms |
| two words, ending in 2 letters | 8 | 0 | 42.3 | 591.0 | 3% | `Plaza Re`, 591 ms |
| one word, ending in 3 letters | 4 | 0 | 33.4 | 569.6 | 1% | `Via`, 570 ms |
| two words, ending in 3 letters | 6 | 0 | 49.1 | 209.1 | 1% | `Plaza Reb`, 209 ms |
| one word, ending in four letters or more | 19 | 0 | 6.8 | 54.6 | 1% | `Carreter`, 55 ms |
| two words, ending in a number | 1 | 0 | 3.9 | 3.9 | 0% | `Bramkampstraße 2`, 4 ms |
| one word, ending in a number | 4 | 0 | 0.2 | 0.3 | 0% | `349`, 0 ms |

```text
CPU, 0 to 100%         ▂█▄▃▂▄▂▁▁▅█▅▅▂▃▇▄▅▁▁▁▂▃▃▃▄▄▁▁▁▃▁▄▆▃▁▄▆▅▃▁▂▁▂▂▁▁▂▅▃▃██▆▅▆▃▂▂
Engine memory, 0 to 2390 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 47.6 ms >= 20 ms

Over budget: server p95 657.4 ms >= 60 ms

Over budget: error rate 0.33% > 0.10%

## r7g.large, 5 requests a second, warm, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 145 |
| 5 to 10 ms | 29 |
| 10 to 20 ms | 27 |
| 20 to 40 ms | 34 |
| 40 to 60 ms | 13 |
| 60 to 100 ms | 16 |
| 100 to 200 ms | 13 |
| 200 to 500 ms | 11 |
| over 500 ms | 10 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in one letter | 27 | 0 | 2.4 | 742.9 | 20% | `262 La G`, 746 ms |
| three words or more, ending in four letters or more | 91 | 0 | 4.6 | 87.9 | 15% | `269 Sout Span`, 1088 ms |
| three words or more, ending in 2 letters | 30 | 0 | 38.0 | 311.9 | 14% | `51615 Coach Ro`, 348 ms |
| two words, ending in one letter | 7 | 2 | 160.6 | 1244.4 | 14% | `Via L`, 1244 ms |
| two words, ending in 2 letters | 9 | 0 | 102.2 | 794.7 | 13% | `51615 Co`, 795 ms |
| one word, ending in 3 letters | 5 | 0 | 7.5 | 961.1 | 6% | `Via`, 961 ms |
| three words or more, ending in a number | 34 | 0 | 5.9 | 131.8 | 5% | `51615 Coach Road, La Pine, OR 97`, 141 ms |
| two words, ending in four letters or more | 27 | 0 | 3.2 | 68.6 | 5% | `269 South`, 608 ms |
| three words or more, ending in 3 letters | 21 | 0 | 21.8 | 68.7 | 3% | `51615 Coach Road, La Pin`, 91 ms |
| two words, ending in 3 letters | 8 | 0 | 10.1 | 81.1 | 1% | `51615 Coa`, 81 ms |
| one word, ending in four letters or more | 25 | 0 | 3.1 | 75.1 | 1% | `Luga`, 76 ms |
| two words, ending in a number | 6 | 0 | 2.3 | 8.6 | 0% | `Mulentalstraße 7`, 9 ms |
| one word, ending in a number | 8 | 0 | 0.2 | 1.6 | 0% | `51615`, 2 ms |

```text
CPU, 0 to 100%         ▂▁▁▁▁▁▁▁▁▁▂▃▅▁▁▁▁▂▁█▃▁▃▁▁▁▁▁▁▁▁▁▁▁▃▅▂▁▁▁▂▁▁▁▁▁▂▁▁▁▂▁▆▄▅▄▂▆█
Engine memory, 0 to 2411 MB ███████████████████████████████████████████████████████████
```

Over budget: server p95 311.9 ms >= 60 ms

Over budget: error rate 0.67% > 0.10%

## r7g.large, 5 requests a second, warm, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 33 |
| 5 to 10 ms | 23 |
| 10 to 20 ms | 18 |
| 20 to 40 ms | 14 |
| 40 to 60 ms | 12 |
| 60 to 100 ms | 16 |
| 100 to 200 ms | 11 |
| 200 to 500 ms | 33 |
| over 500 ms | 67 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 70 | 19 | 64.2 | 1306.7 | 26% | `100 County Road 1, Upnincorpo`, 1502 ms |
| three words or more, ending in a number | 50 | 9 | 76.5 | 1372.9 | 23% | `201 St Francis 225 Road, Ar, 72`, 1459 ms |
| three words or more, ending in 2 letters | 21 | 11 | 730.3 | 1244.6 | 16% | `100 County Road 1, Un`, 1454 ms |
| three words or more, ending in one letter | 24 | 6 | 40.3 | 1455.5 | 9% | `11511 East F`, 1505 ms |
| three words or more, ending in 3 letters | 17 | 5 | 218.9 | 1381.4 | 9% | `500 Ridgewood Dri`, 1381 ms |
| one word, ending in four letters or more | 9 | 2 | 225.8 | 1481.2 | 4% | `Call`, 1481 ms |
| two words, ending in four letters or more | 12 | 7 | 4.3 | 1467.9 | 4% | `500 Ridge`, 1468 ms |
| two words, ending in one letter | 3 | 6 | 657.4 | 1407.3 | 3% | `Calle U`, 1407 ms |
| two words, ending in 3 letters | 5 | 2 | 248.1 | 1498.4 | 3% | `500 Rid`, 1498 ms |
| one word, ending in 3 letters | 3 | 1 | 462.1 | 1283.3 | 2% | `Cal`, 1283 ms |
| two words, ending in 2 letters | 3 | 5 | 300.5 | 644.4 | 1% | `Calle la`, 644 ms |
| two words, ending in a number | 2 | 0 | 2.5 | 43.4 | 0% | `Ulica 3`, 43 ms |
| one word, ending in a number | 8 | 0 | 0.1 | 3.2 | 0% | `11511`, 3 ms |

```text
CPU, 0 to 100%         ▂███████████▂▁▁▅████████▄▁▁▂▄▁▁▂▃▂██▇▇▇▇█▃▁▁▅▆▆▃▅█▇██████▄▂
Engine memory, 0 to 2573 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 86.4 ms >= 20 ms

Over budget: server p95 1389.0 ms >= 60 ms

Over budget: error rate 24.33% > 0.10%

## r7g.large, 20 requests a second, warm, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 432 |
| 5 to 10 ms | 147 |
| 10 to 20 ms | 138 |
| 20 to 40 ms | 122 |
| 40 to 60 ms | 65 |
| 60 to 100 ms | 76 |
| 100 to 200 ms | 102 |
| 200 to 500 ms | 65 |
| over 500 ms | 35 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 119 | 2 | 67.4 | 616.3 | 24% | `9e Rue d’`, 1504 ms |
| three words or more, ending in one letter | 112 | 1 | 7.7 | 641.2 | 18% | `9e Rue d`, 1505 ms |
| three words or more, ending in four letters or more | 339 | 9 | 9.6 | 171.8 | 15% | `Calle Langosta la S-N, 38618 Granadilla de Abona`, 587 ms |
| three words or more, ending in a number | 174 | 2 | 14.4 | 220.0 | 13% | `1220 West 2`, 1357 ms |
| three words or more, ending in 3 letters | 91 | 3 | 27.3 | 364.8 | 8% | `Calle Langosta la S-N, 38618 Granadilla de Abo`, 538 ms |
| two words, ending in one letter | 32 | 1 | 12.5 | 642.4 | 7% | `1 S`, 1202 ms |
| two words, ending in 2 letters | 37 | 0 | 47.7 | 531.5 | 5% | `410 Ru`, 911 ms |
| two words, ending in four letters or more | 82 | 0 | 5.7 | 197.8 | 5% | `1220 West`, 675 ms |
| two words, ending in 3 letters | 30 | 0 | 22.3 | 502.0 | 4% | `410 Rue`, 994 ms |
| one word, ending in four letters or more | 103 | 0 | 2.9 | 33.2 | 1% | `Pirn`, 219 ms |
| one word, ending in 3 letters | 20 | 0 | 5.8 | 40.0 | 1% | `Pir`, 266 ms |
| two words, ending in a number | 24 | 0 | 1.8 | 47.0 | 0% | `23704 25`, 70 ms |
| one word, ending in a number | 19 | 0 | 0.1 | 3.8 | 0% | `23704`, 4 ms |

```text
CPU, 0 to 100%         ▆▂▂▅▅▅█▅▁▂▁▁█▃▂▄▆▄▇█▆████▅▅▄▆▂▅▄▁▂▂▅▂▂▂▁▁▂▃▄▂▇▆▅▅▄▂▁▁▂▂▂▆▃▂
Engine memory, 0 to 2420 MB ███████████████████████████████████████████████████████████
```

Over budget: server p95 335.9 ms >= 60 ms

Over budget: error rate 1.50% > 0.10%

## r7g.large, 20 requests a second, warm, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 128 |
| 5 to 10 ms | 54 |
| 10 to 20 ms | 50 |
| 20 to 40 ms | 65 |
| 40 to 60 ms | 48 |
| 60 to 100 ms | 59 |
| 100 to 200 ms | 131 |
| 200 to 500 ms | 253 |
| over 500 ms | 103 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 74 | 39 | 497.0 | 1399.2 | 22% | `3030 Fairlawn Co`, 1447 ms |
| three words or more, ending in four letters or more | 286 | 111 | 89.2 | 416.1 | 20% | `6 Rue Colbert de Matharel, 14270 Cesny-aux-Vi`, 915 ms |
| three words or more, ending in a number | 126 | 44 | 120.7 | 545.6 | 11% | `205 Bonita Lane, Virginia Beach City, VA 23`, 1084 ms |
| three words or more, ending in one letter | 82 | 25 | 111.4 | 1240.4 | 11% | `3 Place d`, 1507 ms |
| three words or more, ending in 3 letters | 64 | 26 | 208.5 | 698.3 | 8% | `233 RED OAK Lan`, 926 ms |
| one word, ending in four letters or more | 93 | 8 | 64.8 | 322.3 | 7% | `Calle`, 1450 ms |
| two words, ending in one letter | 19 | 12 | 425.7 | 1501.4 | 5% | `Piazza L`, 1501 ms |
| two words, ending in 2 letters | 21 | 10 | 359.4 | 1332.3 | 5% | `38 Ru`, 1407 ms |
| two words, ending in four letters or more | 56 | 18 | 158.5 | 480.9 | 5% | `70 Impas`, 510 ms |
| two words, ending in 3 letters | 20 | 9 | 195.8 | 1112.4 | 4% | `3 Rue`, 1112 ms |
| one word, ending in 3 letters | 14 | 7 | 64.0 | 1311.8 | 2% | `Cal`, 1312 ms |
| two words, ending in a number | 23 | 0 | 4.0 | 126.3 | 0% | `Sosnowa 8`, 167 ms |
| one word, ending in a number | 13 | 0 | 0.1 | 0.7 | 0% | `205`, 1 ms |

```text
CPU, 0 to 100%         ▇████████████▅▇█▆█▄▅▅████▇█████▇█▂▆▃███████▆█████████████▃▅
Engine memory, 0 to 2419 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 130.2 ms >= 20 ms

Over budget: server p95 914.9 ms >= 60 ms

Over budget: error rate 25.75% > 0.10%

## r7g.large, 20 requests a second, warm, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 273 |
| 5 to 10 ms | 141 |
| 10 to 20 ms | 110 |
| 20 to 40 ms | 98 |
| 40 to 60 ms | 48 |
| 60 to 100 ms | 67 |
| 100 to 200 ms | 106 |
| 200 to 500 ms | 184 |
| over 500 ms | 60 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 367 | 33 | 16.4 | 347.0 | 24% | `14 West 1950 South, Kaysd`, 1509 ms |
| three words or more, ending in 2 letters | 107 | 11 | 179.3 | 1117.9 | 21% | `14 West 1950 South, Ka`, 1383 ms |
| three words or more, ending in one letter | 103 | 12 | 33.8 | 905.6 | 13% | `904 North D`, 1434 ms |
| three words or more, ending in a number | 138 | 20 | 26.8 | 463.6 | 11% | `14 West 1950 South, Kaysville, UT 8403`, 1332 ms |
| three words or more, ending in 3 letters | 88 | 11 | 75.8 | 499.3 | 11% | `904 North DORIS Avenue, Not`, 1471 ms |
| two words, ending in one letter | 26 | 6 | 65.6 | 1499.9 | 5% | `Via A`, 1500 ms |
| two words, ending in four letters or more | 59 | 5 | 12.5 | 746.0 | 4% | `14 West`, 1074 ms |
| one word, ending in 3 letters | 18 | 0 | 12.1 | 1469.5 | 3% | `Cal`, 1469 ms |
| two words, ending in 2 letters | 25 | 7 | 86.6 | 581.3 | 3% | `4 La`, 975 ms |
| one word, ending in four letters or more | 92 | 2 | 3.6 | 174.7 | 3% | `Calle`, 1359 ms |
| two words, ending in 3 letters | 25 | 6 | 23.9 | 259.6 | 1% | `904 Nor`, 282 ms |
| two words, ending in a number | 20 | 0 | 2.1 | 9.3 | 0% | `Gutnnbergstraße 1`, 14 ms |
| one word, ending in a number | 19 | 0 | 0.2 | 2.4 | 0% | `14250`, 2 ms |

```text
CPU, 0 to 100%         ▅▃▆██▅▂▇██▃▂▁▁▆▇▆██▄▄▄▇██████▄▆█▂▅▄▁▃██▁▂▆▁▆███▄▇██▅▄▇▂▂▅▅▄▆
Engine memory, 0 to 2431 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 24.0 ms >= 20 ms

Over budget: server p95 546.9 ms >= 60 ms

Over budget: error rate 9.42% > 0.10%

## r7g.large, 20 requests a second, warm, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 39 |
| 5 to 10 ms | 14 |
| 10 to 20 ms | 8 |
| 20 to 40 ms | 18 |
| 40 to 60 ms | 19 |
| 60 to 100 ms | 22 |
| 100 to 200 ms | 84 |
| 200 to 500 ms | 254 |
| over 500 ms | 121 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 166 | 197 | 266.7 | 1198.7 | 25% | `79 HOMESTEAD Drive, Unincorpor`, 1461 ms |
| three words or more, ending in 2 letters | 48 | 76 | 538.7 | 1334.9 | 14% | `Calle Coahuila 306, 88810 Río Bravo, Ta`, 1475 ms |
| three words or more, ending in a number | 87 | 70 | 256.9 | 656.2 | 12% | `614 Demorse Street, Texarkana, AR 718`, 1287 ms |
| three words or more, ending in one letter | 64 | 55 | 257.4 | 1388.2 | 11% | `6777 East O`, 1505 ms |
| two words, ending in four letters or more | 45 | 67 | 307.6 | 1271.0 | 8% | `79 HOMESTEA`, 1394 ms |
| three words or more, ending in 3 letters | 42 | 53 | 398.0 | 904.6 | 8% | `23 Carriage Lan`, 997 ms |
| two words, ending in 2 letters | 17 | 17 | 851.5 | 1381.8 | 7% | `414 No`, 1382 ms |
| one word, ending in four letters or more | 50 | 25 | 157.7 | 628.1 | 6% | `Rudolf-D`, 1479 ms |
| two words, ending in one letter | 12 | 22 | 1075.6 | 1385.9 | 5% | `6777 E`, 1386 ms |
| two words, ending in 3 letters | 11 | 21 | 563.8 | 1446.1 | 4% | `914 Pri`, 1446 ms |
| one word, ending in 3 letters | 6 | 11 | 123.0 | 486.5 | 1% | `Hop`, 487 ms |
| two words, ending in a number | 5 | 7 | 11.6 | 106.3 | 0% | `Tenniskuja 1`, 106 ms |
| one word, ending in a number | 26 | 0 | 0.2 | 0.4 | 0% | `10088`, 44 ms |

```text
CPU, 0 to 100%         █████████████▇▆██████████████████████████████████████▅██████
Engine memory, 0 to 2530 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 271.4 ms >= 20 ms

Over budget: server p95 1285.3 ms >= 60 ms

Over budget: error rate 51.75% > 0.10%

## r7g.large, 50 requests a second, warm, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 533 |
| 5 to 10 ms | 149 |
| 10 to 20 ms | 190 |
| 20 to 40 ms | 156 |
| 40 to 60 ms | 139 |
| 60 to 100 ms | 164 |
| 100 to 200 ms | 359 |
| 200 to 500 ms | 666 |
| over 500 ms | 173 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 768 | 199 | 54.5 | 429.9 | 24% | `401 EAST GRIFFIN CREEK Road North`, 920 ms |
| three words or more, ending in 2 letters | 277 | 49 | 186.6 | 713.7 | 18% | `505 North 3RD St`, 1478 ms |
| three words or more, ending in one letter | 257 | 50 | 122.1 | 859.4 | 14% | `14 Rue D`, 1504 ms |
| three words or more, ending in a number | 316 | 66 | 103.4 | 465.4 | 12% | `250 South 2`, 1483 ms |
| three words or more, ending in 3 letters | 196 | 44 | 97.7 | 482.1 | 8% | `Žemaitukų 2-oji al. 34, LT-14196 Ben`, 728 ms |
| two words, ending in four letters or more | 216 | 14 | 60.4 | 407.9 | 7% | `250 South`, 1038 ms |
| two words, ending in one letter | 72 | 11 | 112.9 | 1178.9 | 5% | `Via R`, 1500 ms |
| one word, ending in four letters or more | 159 | 13 | 15.9 | 321.5 | 4% | `Calle`, 1274 ms |
| two words, ending in 2 letters | 75 | 8 | 143.6 | 754.6 | 4% | `1 La`, 1373 ms |
| two words, ending in 3 letters | 75 | 10 | 38.4 | 440.7 | 2% | `10bis Rue`, 1058 ms |
| one word, ending in 3 letters | 31 | 6 | 43.9 | 991.5 | 1% | `Cal`, 1269 ms |
| two words, ending in a number | 30 | 1 | 66.6 | 341.4 | 1% | `29004 1`, 642 ms |
| one word, ending in a number | 57 | 0 | 0.1 | 4.9 | 0% | `29004`, 265 ms |

```text
CPU, 0 to 100%         ██████▃███▆▅████▆▆█████▅▄▄▅█▆▅▇▇███▇█▇███▆▇██▇▂█▇▇██████▄▅██
Engine memory, 0 to 2414 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 81.3 ms >= 20 ms

Over budget: server p95 578.2 ms >= 60 ms

Over budget: error rate 15.70% > 0.10%

## r7g.large, 50 requests a second, warm, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 89 |
| 5 to 10 ms | 14 |
| 10 to 20 ms | 11 |
| 20 to 40 ms | 18 |
| 40 to 60 ms | 17 |
| 60 to 100 ms | 28 |
| 100 to 200 ms | 156 |
| 200 to 500 ms | 755 |
| over 500 ms | 233 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 370 | 568 | 282.7 | 627.7 | 24% | `6a Impasse de la Charronnerie, 50480 Sainte-Mè`, 1488 ms |
| three words or more, ending in 2 letters | 124 | 183 | 532.4 | 1370.9 | 17% | `Tobrova küla Lä`, 1499 ms |
| three words or more, ending in a number | 183 | 234 | 301.2 | 692.6 | 14% | `55 County Road 5`, 1174 ms |
| three words or more, ending in one letter | 132 | 163 | 298.2 | 1299.3 | 12% | `2 Pqace d`, 1508 ms |
| three words or more, ending in 3 letters | 81 | 143 | 351.2 | 752.5 | 7% | `482 Cemetery Road, Per`, 852 ms |
| one word, ending in four letters or more | 151 | 69 | 227.4 | 319.8 | 7% | `Heinrich-Heine-St`, 1174 ms |
| two words, ending in four letters or more | 82 | 137 | 293.1 | 702.8 | 6% | `127 East`, 1070 ms |
| two words, ending in one letter | 26 | 52 | 590.5 | 1482.7 | 4% | `Castle S`, 1500 ms |
| two words, ending in 2 letters | 28 | 50 | 445.8 | 1399.1 | 4% | `Starosty He`, 1477 ms |
| two words, ending in 3 letters | 32 | 44 | 332.0 | 730.5 | 3% | `Rione Mar`, 873 ms |
| two words, ending in a number | 42 | 10 | 202.2 | 296.4 | 2% | `1S 770`, 388 ms |
| one word, ending in 3 letters | 20 | 24 | 248.7 | 1410.9 | 2% | `Cal`, 1485 ms |
| one word, ending in a number | 50 | 2 | 0.1 | 41.9 | 0% | `34531`, 264 ms |

```text
CPU, 0 to 100%         ████████████████████████▇▇█████████████▇████████████████████
Engine memory, 0 to 2418 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 288.5 ms >= 20 ms

Over budget: server p95 888.8 ms >= 60 ms

Over budget: error rate 55.97% > 0.10%

## r7g.large, 50 requests a second, warm, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 316 |
| 5 to 10 ms | 95 |
| 10 to 20 ms | 80 |
| 20 to 40 ms | 94 |
| 40 to 60 ms | 67 |
| 60 to 100 ms | 97 |
| 100 to 200 ms | 315 |
| 200 to 500 ms | 829 |
| over 500 ms | 175 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 589 | 272 | 158.0 | 341.8 | 21% | `179 2nd ST, Lyhtto`, 1265 ms |
| three words or more, ending in 2 letters | 200 | 100 | 304.6 | 971.2 | 17% | `22 RADMORE Street, Worcester, MA`, 1424 ms |
| three words or more, ending in a number | 296 | 141 | 209.0 | 523.2 | 13% | `Masas Rivet S-N, 12160`, 838 ms |
| three words or more, ending in one letter | 189 | 93 | 197.3 | 847.1 | 11% | `8024 West O`, 1503 ms |
| two words, ending in four letters or more | 171 | 91 | 207.1 | 382.9 | 8% | `2255 North`, 1194 ms |
| three words or more, ending in 3 letters | 148 | 73 | 208.6 | 498.4 | 7% | `Am Teich 6, 4311 Sch`, 990 ms |
| one word, ending in four letters or more | 175 | 53 | 170.2 | 321.3 | 7% | `Calle`, 1499 ms |
| two words, ending in one letter | 59 | 26 | 288.5 | 1214.6 | 5% | `53598 C`, 1506 ms |
| two words, ending in 2 letters | 60 | 26 | 317.0 | 836.1 | 4% | `25 Pa`, 1153 ms |
| two words, ending in 3 letters | 54 | 36 | 212.9 | 438.1 | 3% | `Oeres Nat`, 851 ms |
| one word, ending in 3 letters | 37 | 13 | 201.5 | 546.2 | 2% | `Cal`, 1391 ms |
| two words, ending in a number | 30 | 6 | 66.5 | 279.0 | 1% | `179 2`, 287 ms |
| one word, ending in a number | 60 | 2 | 0.1 | 0.2 | 0% | `64144`, 286 ms |

```text
CPU, 0 to 100%         ██████████▇██████▃▇████████████████████████████▆▅▄▂████▆▆▆██
Engine memory, 0 to 2428 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 190.2 ms >= 20 ms

Over budget: server p95 650.8 ms >= 60 ms

Over budget: error rate 31.07% > 0.10%

## r7g.large, 50 requests a second, warm, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 66 |
| 5 to 10 ms | 2 |
| 10 to 20 ms | 0 |
| 20 to 40 ms | 3 |
| 40 to 60 ms | 5 |
| 60 to 100 ms | 19 |
| 100 to 200 ms | 84 |
| 200 to 500 ms | 467 |
| over 500 ms | 156 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 236 | 720 | 301.9 | 907.5 | 26% | `105 VERNA Road, Ruidos`, 1429 ms |
| three words or more, ending in 2 letters | 65 | 246 | 657.2 | 1445.3 | 15% | `503 Energy Drive, Blacksburg To`, 1490 ms |
| three words or more, ending in a number | 102 | 300 | 301.6 | 883.2 | 12% | `4875 South Tahoe Place, Tucson, AZ 8`, 1337 ms |
| three words or more, ending in one letter | 82 | 219 | 295.6 | 1275.5 | 11% | `23866 Smith R`, 1507 ms |
| three words or more, ending in 3 letters | 52 | 189 | 418.4 | 1213.6 | 9% | `4875 South Tah`, 1423 ms |
| one word, ending in four letters or more | 68 | 106 | 302.9 | 706.8 | 7% | `Ludwig-Ja`, 1211 ms |
| two words, ending in four letters or more | 45 | 184 | 301.7 | 477.4 | 5% | `12 Impasse`, 1115 ms |
| two words, ending in 2 letters | 15 | 63 | 763.4 | 1458.9 | 4% | `8 Ma`, 1459 ms |
| two words, ending in one letter | 16 | 61 | 443.9 | 1426.3 | 3% | `132 E`, 1426 ms |
| two words, ending in a number | 29 | 13 | 268.4 | 713.5 | 3% | `1146 1`, 1445 ms |
| two words, ending in 3 letters | 14 | 66 | 459.3 | 1073.4 | 2% | `12 Imp`, 1073 ms |
| one word, ending in 3 letters | 12 | 27 | 335.4 | 634.8 | 2% | `Vic`, 635 ms |
| one word, ending in a number | 66 | 4 | 0.1 | 2.4 | 1% | `19350`, 1284 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2521 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 303.4 ms >= 20 ms

Over budget: server p95 1115.4 ms >= 60 ms

Over budget: error rate 73.27% > 0.10%

## r7g.large, 100 requests a second, warm, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 153 |
| 5 to 10 ms | 31 |
| 10 to 20 ms | 28 |
| 20 to 40 ms | 51 |
| 40 to 60 ms | 28 |
| 60 to 100 ms | 82 |
| 100 to 200 ms | 483 |
| 200 to 500 ms | 2368 |
| over 500 ms | 371 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 1035 | 964 | 282.5 | 481.1 | 26% | `Clle Hamburgo 647, 25115 Saltillo, Coahuila`, 1064 ms |
| three words or more, ending in 2 letters | 364 | 230 | 373.5 | 915.4 | 15% | `217 Rue de`, 1337 ms |
| three words or more, ending in a number | 480 | 303 | 270.2 | 592.7 | 12% | `405 South 4`, 1502 ms |
| three words or more, ending in one letter | 340 | 226 | 283.7 | 1043.7 | 12% | `57 North D`, 1506 ms |
| two words, ending in four letters or more | 314 | 164 | 285.6 | 413.2 | 8% | `Via Goqffre`, 1501 ms |
| three words or more, ending in 3 letters | 261 | 208 | 306.4 | 604.1 | 8% | `10416 Bowies Knoll, Sch`, 1032 ms |
| one word, ending in four letters or more | 295 | 79 | 271.3 | 318.6 | 7% | `Call`, 1365 ms |
| two words, ending in one letter | 94 | 63 | 297.7 | 1349.4 | 4% | `Plaza S`, 1500 ms |
| two words, ending in 2 letters | 101 | 59 | 319.3 | 681.5 | 3% | `2312 VA`, 892 ms |
| two words, ending in 3 letters | 95 | 68 | 277.4 | 395.6 | 2% | `5 Rue`, 1153 ms |
| one word, ending in 3 letters | 63 | 33 | 297.5 | 458.4 | 2% | `Via`, 1146 ms |
| two words, ending in a number | 68 | 8 | 230.8 | 298.0 | 1% | `Calle 4`, 1293 ms |
| one word, ending in a number | 85 | 0 | 0.1 | 161.3 | 0% | `29420`, 310 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2408 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 284.4 ms >= 20 ms

Over budget: server p95 644.4 ms >= 60 ms

Over budget: error rate 40.08% > 0.10%

## r7g.large, 100 requests a second, warm, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 114 |
| 5 to 10 ms | 3 |
| 10 to 20 ms | 2 |
| 20 to 40 ms | 4 |
| 40 to 60 ms | 4 |
| 60 to 100 ms | 12 |
| 100 to 200 ms | 29 |
| 200 to 500 ms | 927 |
| over 500 ms | 245 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 381 | 1570 | 311.3 | 604.2 | 27% | `Urbanizacion Res. Prado de las Heras S-N, 05429 Santa María del Tiéta`, 1500 ms |
| three words or more, ending in 2 letters | 118 | 508 | 565.9 | 1268.8 | 15% | `331 Impasse du Pied de`, 1417 ms |
| three words or more, ending in a number | 188 | 591 | 315.2 | 628.3 | 14% | `101 BRAVO Street, Tn, 37`, 898 ms |
| three words or more, ending in one letter | 131 | 465 | 309.2 | 720.1 | 10% | `40 Rue d`, 1506 ms |
| three words or more, ending in 3 letters | 94 | 388 | 425.0 | 931.6 | 9% | `Calle Hermanos Flores Magón 107, 71222 Santa Mar`, 1439 ms |
| two words, ending in four letters or more | 88 | 360 | 311.2 | 610.8 | 6% | `3736 East`, 1127 ms |
| two words, ending in one letter | 35 | 124 | 670.3 | 1496.2 | 6% | `15700 N`, 1501 ms |
| one word, ending in four letters or more | 92 | 284 | 300.4 | 415.6 | 5% | `Aven`, 1223 ms |
| two words, ending in 2 letters | 28 | 130 | 473.5 | 1095.2 | 3% | `40 Ru`, 1503 ms |
| two words, ending in a number | 39 | 37 | 292.4 | 374.7 | 2% | `49100 23`, 947 ms |
| two words, ending in 3 letters | 25 | 131 | 401.6 | 698.3 | 2% | `3892 Cou`, 717 ms |
| one word, ending in 3 letters | 20 | 65 | 372.0 | 889.5 | 2% | `Str`, 1297 ms |
| one word, ending in a number | 101 | 7 | 0.1 | 0.2 | 0% | `11051`, 288 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2403 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 314.0 ms >= 20 ms

Over budget: server p95 880.0 ms >= 60 ms

Over budget: error rate 77.67% > 0.10%

## r7g.large, 100 requests a second, warm, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 106 |
| 5 to 10 ms | 12 |
| 10 to 20 ms | 6 |
| 20 to 40 ms | 13 |
| 40 to 60 ms | 13 |
| 60 to 100 ms | 33 |
| 100 to 200 ms | 214 |
| 200 to 500 ms | 1957 |
| over 500 ms | 282 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 760 | 1204 | 293.1 | 414.9 | 25% | `37 Rue des Mouettes, 34750 Villeneuve-lè`, 920 ms |
| three words or more, ending in 2 letters | 266 | 329 | 419.0 | 1194.6 | 16% | `25 Chein de`, 1460 ms |
| three words or more, ending in a number | 363 | 467 | 299.0 | 572.7 | 13% | `1023 Tom Clark Drive, Louisa County, VA 23`, 1029 ms |
| three words or more, ending in one letter | 239 | 337 | 291.2 | 1134.9 | 10% | `1835 NE 22nd D`, 1504 ms |
| one word, ending in four letters or more | 256 | 123 | 263.9 | 325.9 | 8% | `Calle`, 1258 ms |
| three words or more, ending in 3 letters | 175 | 291 | 318.6 | 550.4 | 7% | `5 Rue des`, 942 ms |
| two words, ending in four letters or more | 170 | 281 | 301.8 | 585.4 | 7% | `364 Coun`, 1396 ms |
| two words, ending in one letter | 76 | 82 | 308.6 | 1289.4 | 4% | `Privada d`, 1500 ms |
| two words, ending in 2 letters | 73 | 86 | 374.4 | 960.0 | 4% | `Aldis St`, 1412 ms |
| two words, ending in 3 letters | 58 | 93 | 316.0 | 812.0 | 3% | `892 Cou`, 1253 ms |
| one word, ending in 3 letters | 48 | 45 | 281.3 | 515.9 | 2% | `Cal`, 1470 ms |
| two words, ending in a number | 61 | 23 | 250.0 | 301.2 | 2% | `1968 36`, 363 ms |
| one word, ending in a number | 91 | 3 | 0.0 | 262.2 | 0% | `13770`, 303 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2407 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 295.5 ms >= 20 ms

Over budget: server p95 710.1 ms >= 60 ms

Over budget: error rate 56.07% > 0.10%

## r7g.large, 100 requests a second, warm, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 98 |
| 5 to 10 ms | 0 |
| 10 to 20 ms | 1 |
| 20 to 40 ms | 4 |
| 40 to 60 ms | 8 |
| 60 to 100 ms | 4 |
| 100 to 200 ms | 1 |
| 200 to 500 ms | 499 |
| over 500 ms | 175 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 207 | 1675 | 316.4 | 1158.6 | 28% | `Calle Puerto de Barazar 9, 01013 Vitoria-Ga`, 1471 ms |
| three words or more, ending in 2 letters | 70 | 533 | 600.0 | 1457.0 | 16% | `Calle Bartolomé MZ 6 LO`, 1511 ms |
| three words or more, ending in a number | 103 | 733 | 323.5 | 1031.9 | 13% | `W7218 CHERRY Street, Wi, 545`, 1502 ms |
| three words or more, ending in one letter | 82 | 495 | 309.0 | 1119.5 | 11% | `1 Rue des Q`, 1504 ms |
| three words or more, ending in 3 letters | 42 | 430 | 465.3 | 1193.3 | 7% | `18 AIR BAS`, 1474 ms |
| two words, ending in four letters or more | 53 | 450 | 314.8 | 1382.8 | 7% | `1731 13TH`, 1496 ms |
| one word, ending in four letters or more | 66 | 299 | 297.2 | 512.1 | 6% | `Priv`, 801 ms |
| two words, ending in one letter | 15 | 146 | 679.0 | 1499.9 | 4% | `W7218 C`, 1500 ms |
| two words, ending in 2 letters | 13 | 149 | 580.1 | 1412.1 | 2% | `170 Ch`, 1412 ms |
| two words, ending in a number | 22 | 57 | 288.1 | 377.4 | 2% | `400 8`, 1445 ms |
| two words, ending in 3 letters | 8 | 147 | 543.6 | 1416.8 | 2% | `829 Hac`, 1417 ms |
| one word, ending in 3 letters | 12 | 87 | 361.2 | 1241.7 | 2% | `N14`, 1242 ms |
| one word, ending in a number | 97 | 9 | 0.1 | 0.2 | 0% | `130`, 0 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2578 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 314.8 ms >= 20 ms

Over budget: server p95 1241.7 ms >= 60 ms

Over budget: error rate 86.83% > 0.10%
