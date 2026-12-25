# Benchmark B2: typeahead latency

- Machine: m7g.xlarge, 4 CPUs, 15 GiB of memory
- Index: 15,245,182 documents, a built release, in Typesense, through the search pipeline in process, without the HTTP server or the result cache
- Typing: 20,000 addresses sampled, 1,354 typed in the measured cells, every prefix from three characters, about 7% with one typo
- Each cell: 60 seconds. The budget is p50 under 20 ms and p95 under 60 ms.

| Instance | RPS | State | Proximity | Countries | Tier 2 | p50 (ms) | p95 (ms) | p99 (ms) | Errors | Peak CPU (%) | Peak engine RSS (MB) | Verdict |
|---|---:|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| m7g.xlarge | 5 | warm | no | no | yes | 6.8 | 176.6 | 519.1 | 0.00% | 69 | 2486 | FAIL |
| m7g.xlarge | 5 | warm | yes | no | yes | 46.9 | 580.6 | 1205.6 | 0.00% | 65 | 2516 | FAIL |
| m7g.xlarge | 5 | warm | no | yes | yes | 5.4 | 321.3 | 913.8 | 0.67% | 49 | 2543 | FAIL |
| m7g.xlarge | 5 | warm | yes | yes | yes | 144.8 | 1079.6 | 1400.2 | 5.00% | 100 | 2655 | FAIL |
| m7g.xlarge | 20 | warm | no | no | yes | 9.5 | 232.8 | 572.6 | 0.17% | 78 | 2515 | FAIL |
| m7g.xlarge | 20 | warm | yes | no | yes | 34.5 | 652.5 | 1051.3 | 5.17% | 100 | 2524 | FAIL |
| m7g.xlarge | 20 | warm | no | yes | yes | 13.7 | 443.4 | 931.6 | 2.83% | 99 | 2573 | FAIL |
| m7g.xlarge | 20 | warm | yes | yes | yes | 123.4 | 977.3 | 1410.0 | 18.50% | 100 | 2734 | FAIL |
| m7g.xlarge | 50 | warm | no | no | yes | 20.3 | 364.6 | 684.7 | 2.83% | 97 | 2523 | FAIL |
| m7g.xlarge | 50 | warm | yes | no | yes | 228.9 | 797.6 | 1275.1 | 30.27% | 99 | 2526 | FAIL |
| m7g.xlarge | 50 | warm | no | yes | yes | 44.7 | 435.6 | 930.1 | 7.30% | 100 | 2541 | FAIL |
| m7g.xlarge | 50 | warm | yes | yes | yes | 283.9 | 986.2 | 1397.9 | 51.37% | 100 | 2687 | FAIL |
| m7g.xlarge | 100 | warm | no | no | yes | 128.7 | 418.3 | 735.2 | 11.10% | 99 | 2517 | FAIL |
| m7g.xlarge | 100 | warm | yes | no | yes | 303.4 | 848.8 | 1224.7 | 59.57% | 100 | 2527 | FAIL |
| m7g.xlarge | 100 | warm | no | yes | yes | 242.2 | 565.5 | 924.8 | 25.13% | 99 | 2541 | FAIL |
| m7g.xlarge | 100 | warm | yes | yes | yes | 306.8 | 1067.5 | 1400.8 | 73.75% | 100 | 2684 | FAIL |

## m7g.xlarge, 5 requests a second, warm, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 129 |
| 5 to 10 ms | 54 |
| 10 to 20 ms | 28 |
| 20 to 40 ms | 30 |
| 40 to 60 ms | 18 |
| 60 to 100 ms | 17 |
| 100 to 200 ms | 11 |
| 200 to 500 ms | 8 |
| over 500 ms | 5 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in one letter | 28 | 0 | 3.8 | 589.5 | 27% | `8 Rue d`, 1508 ms |
| three words or more, ending in 2 letters | 30 | 0 | 40.2 | 285.3 | 20% | `8 Rue de`, 490 ms |
| two words, ending in one letter | 7 | 0 | 91.6 | 905.8 | 12% | `8 R`, 906 ms |
| two words, ending in 2 letters | 7 | 0 | 67.6 | 517.3 | 12% | `8 Ru`, 517 ms |
| three words or more, ending in four letters or more | 91 | 0 | 5.2 | 44.5 | 8% | `8 Rue de la Tuilerie, 68620 Bitschwiller-lès-Th`, 58 ms |
| three words or more, ending in a number | 32 | 0 | 8.9 | 109.6 | 7% | `8 Rue de la Tuilerie, 6`, 121 ms |
| two words, ending in 3 letters | 7 | 0 | 42.3 | 519.1 | 6% | `8 Rue`, 519 ms |
| three words or more, ending in 3 letters | 21 | 0 | 17.6 | 45.6 | 4% | `8 Rue de la Tui`, 50 ms |
| two words, ending in four letters or more | 21 | 0 | 6.7 | 27.8 | 2% | `1008 HILL`, 122 ms |
| one word, ending in four letters or more | 41 | 0 | 3.3 | 8.8 | 2% | `Vill`, 65 ms |
| one word, ending in 3 letters | 5 | 0 | 7.9 | 66.9 | 1% | `Vil`, 67 ms |
| two words, ending in a number | 7 | 0 | 2.2 | 8.6 | 0% | `Nazarethweg 3`, 9 ms |
| one word, ending in a number | 3 | 0 | 0.2 | 0.3 | 0% | `100`, 0 ms |

```text
CPU, 0 to 100%         ▂▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▆▅▃▂▁▁▁▁▁▁▁▁▁▁▁▂▁▁▁▁▁▁▁▁▁▁▁▁▂▁▁▁▁▁▁▁▁▁▁▁▁▁▁
Engine memory, 0 to 2487 MB ███████████████████████████████████████████████████████████
```

Over budget: server p95 176.6 ms >= 60 ms

## m7g.xlarge, 5 requests a second, warm, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 45 |
| 5 to 10 ms | 19 |
| 10 to 20 ms | 19 |
| 20 to 40 ms | 54 |
| 40 to 60 ms | 32 |
| 60 to 100 ms | 30 |
| 100 to 200 ms | 40 |
| 200 to 500 ms | 39 |
| over 500 ms | 22 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 31 | 0 | 281.1 | 1151.0 | 29% | `3494 South United States Highway 287, De`, 1205 ms |
| three words or more, ending in one letter | 33 | 0 | 50.8 | 789.1 | 15% | `508 N D`, 1501 ms |
| three words or more, ending in four letters or more | 95 | 0 | 28.9 | 227.4 | 14% | `2 lieu-dit le bois lachaud, 19260 Rilhac-Tr`, 532 ms |
| two words, ending in one letter | 8 | 0 | 547.9 | 1501.2 | 14% | `Plaza R`, 1501 ms |
| three words or more, ending in a number | 47 | 0 | 25.2 | 342.5 | 10% | `3494 South United States Highway 287, Decatur, TX 76`, 615 ms |
| three words or more, ending in 3 letters | 27 | 0 | 105.2 | 329.0 | 9% | `322 A NORTH END OMAK LAKE Roa`, 488 ms |
| two words, ending in four letters or more | 17 | 0 | 50.9 | 368.9 | 4% | `3494 South`, 369 ms |
| two words, ending in 2 letters | 8 | 0 | 40.7 | 580.6 | 3% | `Plaza Re`, 581 ms |
| one word, ending in 3 letters | 4 | 0 | 34.7 | 552.5 | 2% | `Via`, 553 ms |
| two words, ending in 3 letters | 6 | 0 | 48.7 | 105.0 | 1% | `Plaza Reb`, 105 ms |
| one word, ending in four letters or more | 19 | 0 | 6.7 | 55.6 | 1% | `Carreter`, 56 ms |
| two words, ending in a number | 1 | 0 | 4.2 | 4.2 | 0% | `Bramkampstraße 2`, 4 ms |
| one word, ending in a number | 4 | 0 | 0.2 | 0.3 | 0% | `508`, 0 ms |

```text
CPU, 0 to 100%         ▂▄▂▂▁▂▁▁▁▃▅▃▃▁▂▄▂▃▁▁▁▁▂▂▂▂▂▁▁▁▂▁▂▃▂▁▂▃▃▂▁▁▁▁▁▁▁▁▃▂▂▄▆▂▃▄▂▁▁
Engine memory, 0 to 2516 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 46.9 ms >= 20 ms

Over budget: server p95 580.6 ms >= 60 ms

## m7g.xlarge, 5 requests a second, warm, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 146 |
| 5 to 10 ms | 28 |
| 10 to 20 ms | 27 |
| 20 to 40 ms | 38 |
| 40 to 60 ms | 14 |
| 60 to 100 ms | 12 |
| 100 to 200 ms | 12 |
| 200 to 500 ms | 13 |
| over 500 ms | 8 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in one letter | 27 | 0 | 2.2 | 515.7 | 20% | `262 La G`, 739 ms |
| three words or more, ending in four letters or more | 91 | 0 | 4.3 | 88.8 | 16% | `269 Sout Span`, 995 ms |
| three words or more, ending in 2 letters | 30 | 0 | 38.4 | 322.6 | 15% | `51615 Coach Ro`, 346 ms |
| two words, ending in one letter | 7 | 2 | 165.1 | 1154.5 | 15% | `Via L`, 1155 ms |
| two words, ending in 2 letters | 9 | 0 | 102.1 | 748.4 | 13% | `51615 Co`, 748 ms |
| one word, ending in 3 letters | 5 | 0 | 7.1 | 913.8 | 6% | `Via`, 914 ms |
| three words or more, ending in a number | 34 | 0 | 5.6 | 133.3 | 6% | `51615 Coach Road, La Pine, OR 97`, 154 ms |
| two words, ending in four letters or more | 27 | 0 | 3.0 | 51.9 | 4% | `269 South`, 461 ms |
| three words or more, ending in 3 letters | 21 | 0 | 21.8 | 45.2 | 3% | `51615 Coach Road, La Pin`, 89 ms |
| one word, ending in four letters or more | 25 | 0 | 2.9 | 76.4 | 1% | `Lugar`, 77 ms |
| two words, ending in 3 letters | 8 | 0 | 12.1 | 47.4 | 1% | `269 Sou`, 47 ms |
| two words, ending in a number | 6 | 0 | 1.8 | 9.3 | 0% | `Mulentalstraße 7`, 9 ms |
| one word, ending in a number | 8 | 0 | 0.2 | 1.5 | 0% | `51615`, 2 ms |

```text
CPU, 0 to 100%         ▂▁▁▁▁▁▁▁▁▁▁▂▃▁▁▁▁▁▁▄▁▁▂▁▁▁▁▁▁▁▁▁▁▁▂▃▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▃▂▃▂▁▄▄
Engine memory, 0 to 2543 MB ███████████████████████████████████████████████████████████
```

Over budget: server p95 321.3 ms >= 60 ms

Over budget: error rate 0.67% > 0.10%

## m7g.xlarge, 5 requests a second, warm, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 33 |
| 5 to 10 ms | 23 |
| 10 to 20 ms | 26 |
| 20 to 40 ms | 14 |
| 40 to 60 ms | 14 |
| 60 to 100 ms | 18 |
| 100 to 200 ms | 26 |
| 200 to 500 ms | 28 |
| over 500 ms | 103 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 86 | 3 | 99.6 | 771.3 | 23% | `100 County Road 1, Upnincorpo`, 1501 ms |
| three words or more, ending in 2 letters | 30 | 2 | 562.8 | 1258.7 | 21% | `11511 East FOLSOM POINT Lane, Franktown, CO`, 1400 ms |
| three words or more, ending in a number | 58 | 1 | 89.1 | 745.3 | 16% | `11511 East FOLSOM POINT Lane, Franktown, CO 80`, 977 ms |
| three words or more, ending in one letter | 29 | 1 | 52.1 | 1123.9 | 9% | `11511 East F`, 1503 ms |
| three words or more, ending in 3 letters | 21 | 1 | 224.9 | 973.5 | 8% | `11511 East FOLSOM POINT Lane, Fra`, 1173 ms |
| two words, ending in four letters or more | 16 | 3 | 6.7 | 1035.2 | 6% | `100 Coun`, 1035 ms |
| two words, ending in one letter | 6 | 3 | 656.4 | 1356.3 | 5% | `100 C`, 1356 ms |
| one word, ending in four letters or more | 11 | 0 | 43.7 | 821.9 | 4% | `Call`, 822 ms |
| two words, ending in 2 letters | 7 | 1 | 269.6 | 1338.3 | 4% | `100 Co`, 1338 ms |
| two words, ending in 3 letters | 7 | 0 | 110.2 | 1042.2 | 2% | `100 Cou`, 1042 ms |
| one word, ending in 3 letters | 4 | 0 | 129.4 | 836.9 | 2% | `Cal`, 837 ms |
| two words, ending in a number | 2 | 0 | 3.7 | 45.4 | 0% | `Ulica 3`, 45 ms |
| one word, ending in a number | 8 | 0 | 0.2 | 3.0 | 0% | `11511`, 3 ms |

```text
CPU, 0 to 100%         ▁██▇▇▅██▆▆▆▄▁▁▁▄███▆█▆▇▅▁▁▁▁▂▁▁▁▂▁▄▅▃▄▄▅▄▁▁▁▃▃▄▂▃▅▄▄▆█▃▇▁▂▁
Engine memory, 0 to 2655 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 144.8 ms >= 20 ms

Over budget: server p95 1079.6 ms >= 60 ms

Over budget: error rate 5.00% > 0.10%

## m7g.xlarge, 20 requests a second, warm, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 457 |
| 5 to 10 ms | 156 |
| 10 to 20 ms | 150 |
| 20 to 40 ms | 150 |
| 40 to 60 ms | 76 |
| 60 to 100 ms | 72 |
| 100 to 200 ms | 70 |
| 200 to 500 ms | 51 |
| over 500 ms | 16 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 120 | 1 | 60.2 | 357.3 | 25% | `9e Rue d’`, 1502 ms |
| three words or more, ending in one letter | 113 | 0 | 7.8 | 572.6 | 19% | `9e Rue d`, 1508 ms |
| three words or more, ending in four letters or more | 348 | 0 | 9.0 | 86.9 | 13% | `410 Rue Hono`, 306 ms |
| three words or more, ending in a number | 176 | 0 | 13.1 | 115.7 | 11% | `1220 West 2`, 669 ms |
| two words, ending in one letter | 33 | 0 | 42.3 | 953.4 | 10% | `1 S`, 1223 ms |
| three words or more, ending in 3 letters | 93 | 1 | 24.1 | 181.6 | 7% | `Cale Langosta la S-N`, 347 ms |
| two words, ending in 2 letters | 37 | 0 | 37.7 | 325.1 | 6% | `410 Ru`, 541 ms |
| two words, ending in four letters or more | 82 | 0 | 5.1 | 138.6 | 4% | `1220 West`, 387 ms |
| two words, ending in 3 letters | 30 | 0 | 16.7 | 290.1 | 3% | `410 Rue`, 521 ms |
| one word, ending in four letters or more | 103 | 0 | 2.8 | 14.9 | 1% | `Loca`, 36 ms |
| one word, ending in 3 letters | 20 | 0 | 5.4 | 20.0 | 0% | `Loc`, 45 ms |
| two words, ending in a number | 24 | 0 | 1.9 | 48.3 | 0% | `23704 25`, 71 ms |
| one word, ending in a number | 19 | 0 | 0.1 | 3.6 | 0% | `23704`, 4 ms |

```text
CPU, 0 to 100%         ▄▁▁▃▃▃▇▁▁▁▁▁▇▁▁▂▄▂▆▄▃▅▆▅▂▃▃▂▄▁▃▃▁▁▁▃▁▂▁▁▁▁▂▂▁▄▄▃▃▃▁▁▁▂▁▁▃▂▁
Engine memory, 0 to 2516 MB ███████████████████████████████████████████████████████████
```

Over budget: server p95 232.8 ms >= 60 ms

Over budget: error rate 0.17% > 0.10%

## m7g.xlarge, 20 requests a second, warm, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 232 |
| 5 to 10 ms | 113 |
| 10 to 20 ms | 119 |
| 20 to 40 ms | 142 |
| 40 to 60 ms | 77 |
| 60 to 100 ms | 94 |
| 100 to 200 ms | 130 |
| 200 to 500 ms | 147 |
| over 500 ms | 84 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 99 | 14 | 332.8 | 1017.4 | 27% | `Welles Street, Leicester LE`, 1203 ms |
| three words or more, ending in four letters or more | 377 | 20 | 27.8 | 290.2 | 19% | `Kaltenberg 8, 4076 St.Mar`, 1090 ms |
| two words, ending in one letter | 30 | 1 | 228.0 | 1228.3 | 10% | `Piazza L`, 1503 ms |
| three words or more, ending in one letter | 99 | 8 | 15.8 | 846.7 | 9% | `3 Rue d`, 1504 ms |
| three words or more, ending in a number | 170 | 0 | 31.7 | 247.2 | 8% | `Calle Vila del Roble 131, 251`, 487 ms |
| three words or more, ending in 3 letters | 80 | 10 | 84.7 | 342.9 | 7% | `2 Rue des Par`, 482 ms |
| two words, ending in 2 letters | 28 | 3 | 183.8 | 1023.6 | 7% | `Welljs St`, 1051 ms |
| two words, ending in 3 letters | 27 | 2 | 100.7 | 618.4 | 4% | `89 Rue`, 714 ms |
| one word, ending in four letters or more | 101 | 0 | 8.4 | 652.0 | 4% | `Calle`, 716 ms |
| two words, ending in four letters or more | 70 | 4 | 25.3 | 275.3 | 3% | `2577 West`, 718 ms |
| one word, ending in 3 letters | 21 | 0 | 30.5 | 714.5 | 2% | `Cal`, 717 ms |
| two words, ending in a number | 23 | 0 | 2.2 | 24.0 | 0% | `Hauptstraße 5`, 31 ms |
| one word, ending in a number | 13 | 0 | 0.1 | 0.7 | 0% | `205`, 1 ms |

```text
CPU, 0 to 100%         ▅▅▆▃▇▇█▆▇▅▇▅▂▂▆▃▄▆▁▃▃▆▇▆▆▃▆▃▄█▄▆▄▁▄▂▇▇▅▆▇▆▅▂█▇▄▄▂▆▃▃▃▅▆█▂▁▃
Engine memory, 0 to 2524 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 34.5 ms >= 20 ms

Over budget: server p95 652.5 ms >= 60 ms

Over budget: error rate 5.17% > 0.10%

## m7g.xlarge, 20 requests a second, warm, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 331 |
| 5 to 10 ms | 182 |
| 10 to 20 ms | 152 |
| 20 to 40 ms | 119 |
| 40 to 60 ms | 66 |
| 60 to 100 ms | 93 |
| 100 to 200 ms | 92 |
| 200 to 500 ms | 80 |
| over 500 ms | 51 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 114 | 4 | 91.4 | 692.7 | 22% | `14 West 1950 South, Ka`, 1502 ms |
| three words or more, ending in four letters or more | 394 | 6 | 9.5 | 219.1 | 18% | `904 North DORIS Avenue, Not stated`, 849 ms |
| three words or more, ending in one letter | 112 | 3 | 13.5 | 591.7 | 14% | `904 North D`, 1502 ms |
| three words or more, ending in 3 letters | 95 | 4 | 52.2 | 452.5 | 11% | `2103 QUEENS Court, Sar`, 1304 ms |
| three words or more, ending in a number | 155 | 3 | 16.2 | 270.0 | 10% | `14 West 1950 South, Kaysville, UT 8403`, 810 ms |
| two words, ending in one letter | 29 | 3 | 61.0 | 939.3 | 7% | `Via A`, 1098 ms |
| two words, ending in 2 letters | 29 | 3 | 77.8 | 955.3 | 6% | `14250 Ca`, 1381 ms |
| two words, ending in four letters or more | 59 | 5 | 11.9 | 405.4 | 3% | `14 West`, 514 ms |
| one word, ending in four letters or more | 94 | 0 | 3.3 | 19.4 | 3% | `Calle`, 718 ms |
| one word, ending in 3 letters | 18 | 0 | 7.3 | 928.2 | 2% | `Via`, 928 ms |
| two words, ending in 3 letters | 28 | 3 | 20.3 | 333.8 | 2% | `41 Rue`, 991 ms |
| two words, ending in a number | 20 | 0 | 1.8 | 7.9 | 0% | `Gutnnbergstraße 1`, 12 ms |
| one word, ending in a number | 19 | 0 | 0.1 | 2.3 | 0% | `14250`, 2 ms |

```text
CPU, 0 to 100%         ▃▂▃▇▃▂▁▆█▅▂▁▁▁▅▃▂▆▄▂▂▂▄▅▄█▆▄▂▂▄▃▁▃▂▁▂▄▃▁▁▃▁▄▇██▂▅▅▃▃▂▄▁▁▃▃▂▄
Engine memory, 0 to 2574 MB ████████████████████████████████████████████████████████████
```

Over budget: server p95 443.4 ms >= 60 ms

Over budget: error rate 2.83% > 0.10%

## m7g.xlarge, 20 requests a second, warm, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 129 |
| 5 to 10 ms | 53 |
| 10 to 20 ms | 58 |
| 20 to 40 ms | 75 |
| 40 to 60 ms | 40 |
| 60 to 100 ms | 103 |
| 100 to 200 ms | 134 |
| 200 to 500 ms | 220 |
| over 500 ms | 166 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in 2 letters | 97 | 27 | 440.1 | 1283.9 | 22% | `Calle Coahuila 306, 88810 Río Br`, 1471 ms |
| three words or more, ending in four letters or more | 285 | 78 | 71.1 | 785.1 | 19% | `614 Demorse Street, Tehxarkan`, 1500 ms |
| three words or more, ending in one letter | 101 | 18 | 123.8 | 1031.5 | 11% | `Via Santo L`, 1501 ms |
| three words or more, ending in a number | 133 | 24 | 70.8 | 704.2 | 8% | `Via Santo La Rocca 40,`, 1418 ms |
| two words, ending in four letters or more | 81 | 31 | 131.3 | 803.8 | 8% | `914 Princeton`, 834 ms |
| three words or more, ending in 3 letters | 78 | 17 | 149.0 | 864.2 | 8% | `134 Broo Lan`, 1453 ms |
| two words, ending in 2 letters | 28 | 6 | 539.8 | 1409.2 | 7% | `7090 Dr`, 1446 ms |
| two words, ending in one letter | 24 | 10 | 525.5 | 1479.0 | 7% | `414 N`, 1481 ms |
| one word, ending in four letters or more | 74 | 1 | 39.9 | 855.7 | 5% | `Richard-Wagner-St`, 1320 ms |
| two words, ending in 3 letters | 25 | 7 | 354.1 | 811.0 | 3% | `146 SPR`, 857 ms |
| one word, ending in 3 letters | 14 | 3 | 93.0 | 1192.6 | 3% | `Via`, 1193 ms |
| two words, ending in a number | 12 | 0 | 2.3 | 138.3 | 0% | `Eichenmweg 3`, 138 ms |
| one word, ending in a number | 26 | 0 | 0.1 | 0.2 | 0% | `10088`, 2 ms |

```text
CPU, 0 to 100%         ▆▆▇███▇▇█████▄▄▆████▇▅▇▅██▅▅▅▄▅▃▆▇█▆▆██▇▆▅▆██▃▅▇▇███▆▂▇██▅▆▇
Engine memory, 0 to 2734 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 123.4 ms >= 20 ms

Over budget: server p95 977.3 ms >= 60 ms

Over budget: error rate 18.50% > 0.10%

## m7g.xlarge, 50 requests a second, warm, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 892 |
| 5 to 10 ms | 278 |
| 10 to 20 ms | 281 |
| 20 to 40 ms | 283 |
| 40 to 60 ms | 152 |
| 60 to 100 ms | 194 |
| 100 to 200 ms | 316 |
| 200 to 500 ms | 451 |
| over 500 ms | 68 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 942 | 25 | 13.5 | 306.0 | 25% | `401 EAST GRIFFIN CREEK Road North`, 443 ms |
| three words or more, ending in 2 letters | 320 | 6 | 91.6 | 464.1 | 18% | `1602 Davis St, Corona, CA`, 939 ms |
| three words or more, ending in one letter | 298 | 9 | 19.6 | 684.7 | 16% | `14 Rue D`, 1504 ms |
| three words or more, ending in a number | 364 | 18 | 22.8 | 387.9 | 13% | `250 South 2`, 900 ms |
| three words or more, ending in 3 letters | 235 | 5 | 39.1 | 354.1 | 8% | `401 EAST GRIFFIN CREEK Road Northeast, Car`, 701 ms |
| two words, ending in one letter | 79 | 4 | 55.8 | 1118.0 | 6% | `90 S`, 1217 ms |
| two words, ending in four letters or more | 223 | 7 | 6.3 | 294.0 | 4% | `250 South`, 445 ms |
| one word, ending in four letters or more | 172 | 0 | 4.5 | 290.7 | 3% | `Calle`, 621 ms |
| two words, ending in 2 letters | 77 | 6 | 46.7 | 455.4 | 3% | `1 La`, 726 ms |
| two words, ending in 3 letters | 81 | 4 | 17.9 | 277.8 | 2% | `50 Ave`, 879 ms |
| one word, ending in 3 letters | 36 | 1 | 17.7 | 516.5 | 1% | `Cal`, 628 ms |
| two words, ending in a number | 31 | 0 | 7.6 | 212.1 | 1% | `29004 1`, 215 ms |
| one word, ending in a number | 57 | 0 | 0.1 | 3.7 | 0% | `29004`, 161 ms |

```text
CPU, 0 to 100%         ▆██▄▇▆▂▅▄█▄▃▆▆▅▆▂▅█▇█▇▆▇▄▂▃▄▃▂▂▂▅▅▅▄▆▃▅▃▄▃▄██▃▁▅▃▆▅▃██▅▃▂▄▆▆
Engine memory, 0 to 2523 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 20.3 ms >= 20 ms

Over budget: server p95 364.6 ms >= 60 ms

Over budget: error rate 2.83% > 0.10%

## m7g.xlarge, 50 requests a second, warm, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 231 |
| 5 to 10 ms | 86 |
| 10 to 20 ms | 68 |
| 20 to 40 ms | 88 |
| 40 to 60 ms | 59 |
| 60 to 100 ms | 127 |
| 100 to 200 ms | 281 |
| 200 to 500 ms | 902 |
| over 500 ms | 250 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 636 | 302 | 229.0 | 417.3 | 24% | `Lichtenbruch 4, Horn-Ba`, 971 ms |
| three words or more, ending in 2 letters | 205 | 102 | 399.7 | 1176.8 | 18% | `140 Surf Dr, Palm Desert, CA`, 1489 ms |
| three words or more, ending in a number | 263 | 154 | 242.5 | 613.7 | 12% | `37886 W Los Cocos, Rancho Mirage, CA 92`, 1446 ms |
| three words or more, ending in one letter | 203 | 92 | 259.4 | 771.1 | 11% | `42 Impasse de la S`, 1507 ms |
| two words, ending in one letter | 62 | 16 | 582.3 | 1488.5 | 8% | `59610 R`, 1503 ms |
| one word, ending in four letters or more | 202 | 18 | 107.0 | 679.4 | 6% | `Calle`, 1030 ms |
| three words or more, ending in 3 letters | 135 | 89 | 231.8 | 573.6 | 6% | `1S 770 KENILWORTH Ave`, 1449 ms |
| two words, ending in four letters or more | 146 | 73 | 184.1 | 451.3 | 5% | `16 Aven`, 660 ms |
| two words, ending in 2 letters | 56 | 22 | 325.0 | 1154.9 | 4% | `St St`, 1400 ms |
| one word, ending in 3 letters | 37 | 7 | 228.1 | 919.2 | 2% | `Cal`, 938 ms |
| two words, ending in 3 letters | 46 | 30 | 191.3 | 644.5 | 2% | `16 Ave`, 1120 ms |
| two words, ending in a number | 50 | 2 | 81.4 | 373.4 | 1% | `Calle 2`, 668 ms |
| one word, ending in a number | 51 | 1 | 0.1 | 178.5 | 0% | `59610`, 307 ms |

```text
CPU, 0 to 100%         ████████▇█████▇▄██▆███▇█▄▅██████▇██████▆██▇▅██████▇▆████████
Engine memory, 0 to 2527 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 228.9 ms >= 20 ms

Over budget: server p95 797.6 ms >= 60 ms

Over budget: error rate 30.27% > 0.10%

## m7g.xlarge, 50 requests a second, warm, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 724 |
| 5 to 10 ms | 219 |
| 10 to 20 ms | 188 |
| 20 to 40 ms | 222 |
| 40 to 60 ms | 132 |
| 60 to 100 ms | 216 |
| 100 to 200 ms | 445 |
| 200 to 500 ms | 523 |
| over 500 ms | 112 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 800 | 61 | 20.1 | 295.3 | 20% | `Calle Pero José Méndez, 89950 El Mante, Tamaulipas`, 1424 ms |
| three words or more, ending in 2 letters | 276 | 24 | 156.3 | 630.3 | 17% | `64144 Hume Lake Rd, Hume, CA`, 1188 ms |
| three words or more, ending in one letter | 262 | 20 | 79.8 | 744.3 | 13% | `35712 ST. C`, 1501 ms |
| three words or more, ending in a number | 404 | 33 | 35.6 | 321.7 | 13% | `40 Rue Jues Caron, 6`, 1263 ms |
| one word, ending in four letters or more | 222 | 6 | 50.8 | 337.2 | 7% | `Cfalle`, 1073 ms |
| three words or more, ending in 3 letters | 198 | 23 | 59.1 | 336.0 | 7% | `115 BELL Street, Wei`, 1182 ms |
| two words, ending in one letter | 76 | 9 | 144.7 | 952.1 | 6% | `505 D`, 1423 ms |
| two words, ending in four letters or more | 236 | 26 | 25.4 | 314.9 | 6% | `8024 West`, 669 ms |
| two words, ending in 2 letters | 80 | 6 | 132.9 | 945.9 | 5% | `35712 ST`, 1417 ms |
| two words, ending in 3 letters | 82 | 8 | 45.3 | 401.5 | 3% | `35712 ST.`, 1396 ms |
| one word, ending in 3 letters | 48 | 2 | 52.3 | 710.0 | 2% | `Via`, 1014 ms |
| two words, ending in a number | 36 | 0 | 5.1 | 247.2 | 0% | `August-Roßwag-Straße 1`, 267 ms |
| one word, ending in a number | 61 | 1 | 0.1 | 1.2 | 0% | `22600`, 184 ms |

```text
CPU, 0 to 100%         ▅▇▆▅█▃▇▆█▇▃▇▅█▅▅▃▂▄▇██▆▇▆████▅█▆▇▄▆█▃▆██▆█▇███▅▂▃▇▁▅▅█▇▃▃▄▇
Engine memory, 0 to 2541 MB ███████████████████████████████████████████████████████████
```

Over budget: server p50 44.7 ms >= 20 ms

Over budget: server p95 435.6 ms >= 60 ms

Over budget: error rate 7.30% > 0.10%

## m7g.xlarge, 50 requests a second, warm, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 83 |
| 5 to 10 ms | 20 |
| 10 to 20 ms | 19 |
| 20 to 40 ms | 34 |
| 40 to 60 ms | 32 |
| 60 to 100 ms | 67 |
| 100 to 200 ms | 167 |
| 200 to 500 ms | 766 |
| over 500 ms | 271 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 464 | 492 | 277.7 | 617.5 | 26% | `43950 797 Road,`, 1353 ms |
| three words or more, ending in 2 letters | 140 | 171 | 552.6 | 1353.2 | 18% | `105 VENA Road, Ruidoso Do`, 1503 ms |
| three words or more, ending in a number | 180 | 222 | 280.9 | 661.3 | 11% | `19350 Prine Road, Al, 3652`, 1400 ms |
| three words or more, ending in one letter | 134 | 167 | 272.9 | 833.5 | 10% | `4875 South T`, 1503 ms |
| two words, ending in one letter | 42 | 35 | 881.6 | 1409.9 | 7% | `Via B`, 1500 ms |
| three words or more, ending in 3 letters | 91 | 150 | 325.2 | 745.2 | 6% | `43950 797 Road, Broken Bow`, 1392 ms |
| two words, ending in four letters or more | 100 | 129 | 270.2 | 773.1 | 6% | `4007 South`, 1273 ms |
| one word, ending in four letters or more | 116 | 58 | 256.2 | 727.7 | 6% | `Call`, 1068 ms |
| two words, ending in 2 letters | 41 | 37 | 523.5 | 1316.9 | 5% | `Hope St`, 1478 ms |
| two words, ending in 3 letters | 30 | 50 | 377.3 | 1223.3 | 3% | `7 Rue`, 1329 ms |
| one word, ending in 3 letters | 18 | 21 | 326.0 | 1352.3 | 2% | `Via`, 1352 ms |
| two words, ending in a number | 35 | 7 | 156.9 | 697.4 | 1% | `478 3`, 1027 ms |
| one word, ending in a number | 68 | 2 | 0.1 | 5.2 | 0% | `19350`, 702 ms |

```text
CPU, 0 to 100%         ██████████████████████████████████▇████████████▇████████████
Engine memory, 0 to 2687 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 283.9 ms >= 20 ms

Over budget: server p95 986.2 ms >= 60 ms

Over budget: error rate 51.37% > 0.10%

## m7g.xlarge, 100 requests a second, warm, text only

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 801 |
| 5 to 10 ms | 240 |
| 10 to 20 ms | 281 |
| 20 to 40 ms | 328 |
| 40 to 60 ms | 250 |
| 60 to 100 ms | 462 |
| 100 to 200 ms | 1023 |
| 200 to 500 ms | 1775 |
| over 500 ms | 174 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 1715 | 284 | 119.2 | 323.2 | 28% | `Via Fratelli Cairoli 1, Satna`, 1069 ms |
| three words or more, ending in 2 letters | 528 | 66 | 196.4 | 560.2 | 14% | `715 West Day Av, Bakersfield, CA`, 977 ms |
| three words or more, ending in a number | 700 | 83 | 147.4 | 415.5 | 13% | `405 South 4`, 1221 ms |
| three words or more, ending in one letter | 500 | 66 | 160.3 | 702.7 | 13% | `8564 EAST S`, 1504 ms |
| three words or more, ending in 3 letters | 409 | 60 | 128.1 | 387.3 | 8% | `Neusiedler Straeß 38, 7141 Pod`, 897 ms |
| two words, ending in four letters or more | 443 | 35 | 114.7 | 308.2 | 7% | `Via Goqffre`, 1000 ms |
| one word, ending in four letters or more | 358 | 16 | 67.2 | 295.0 | 5% | `Calle`, 674 ms |
| two words, ending in one letter | 143 | 14 | 173.3 | 979.3 | 4% | `12415 S`, 1501 ms |
| two words, ending in 2 letters | 144 | 16 | 153.6 | 420.9 | 3% | `2622 Wi`, 664 ms |
| two words, ending in 3 letters | 145 | 18 | 112.2 | 313.4 | 2% | `4 Rue`, 561 ms |
| one word, ending in 3 letters | 88 | 8 | 93.7 | 330.3 | 1% | `Cal`, 663 ms |
| two words, ending in a number | 76 | 0 | 17.2 | 229.4 | 1% | `Calle 4`, 941 ms |
| one word, ending in a number | 85 | 0 | 0.1 | 32.3 | 0% | `12415`, 181 ms |

```text
CPU, 0 to 100%         ██▆▇▆██▄▆▆▇████▄▅▇█▅▅██▇▅▇▆████▆▅█████████▆▆▇█▇█▇███▅▇█▇▇███
Engine memory, 0 to 2517 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 128.7 ms >= 20 ms

Over budget: server p95 418.3 ms >= 60 ms

Over budget: error rate 11.10% > 0.10%

## m7g.xlarge, 100 requests a second, warm, proximity

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 130 |
| 5 to 10 ms | 1 |
| 10 to 20 ms | 4 |
| 20 to 40 ms | 8 |
| 40 to 60 ms | 5 |
| 60 to 100 ms | 9 |
| 100 to 200 ms | 39 |
| 200 to 500 ms | 1833 |
| over 500 ms | 397 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 627 | 1324 | 298.7 | 443.4 | 22% | `3 Rue du Château, 86210 Bonneuil-Ma`, 1335 ms |
| three words or more, ending in 2 letters | 273 | 353 | 518.1 | 1170.3 | 18% | `Lugar Terba S-N, 15325 As Pontes de García Ro`, 1500 ms |
| three words or more, ending in a number | 305 | 474 | 301.1 | 598.4 | 12% | `3367 West County Road 7`, 1095 ms |
| three words or more, ending in one letter | 249 | 347 | 298.7 | 859.9 | 11% | `301 North R`, 1504 ms |
| three words or more, ending in 3 letters | 184 | 298 | 350.5 | 625.4 | 8% | `20076 J MAR`, 1113 ms |
| one word, ending in four letters or more | 204 | 172 | 291.2 | 611.8 | 7% | `Calle`, 1047 ms |
| two words, ending in four letters or more | 184 | 264 | 299.2 | 503.9 | 6% | `7521 East`, 722 ms |
| two words, ending in one letter | 80 | 79 | 565.1 | 1260.5 | 6% | `Via L`, 1500 ms |
| two words, ending in 2 letters | 64 | 94 | 477.0 | 913.2 | 4% | `3401 Ca`, 1235 ms |
| two words, ending in a number | 67 | 9 | 261.5 | 326.0 | 2% | `49100 23`, 669 ms |
| one word, ending in 3 letters | 38 | 47 | 326.3 | 1015.5 | 2% | `Ave`, 1188 ms |
| two words, ending in 3 letters | 50 | 106 | 313.1 | 812.4 | 2% | `7 Rue`, 965 ms |
| one word, ending in a number | 101 | 7 | 0.1 | 0.2 | 0% | `49100`, 294 ms |

```text
CPU, 0 to 100%         ████████████████████████████▇███████████████████████████████
Engine memory, 0 to 2528 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 303.4 ms >= 20 ms

Over budget: server p95 848.8 ms >= 60 ms

Over budget: error rate 59.57% > 0.10%

## m7g.xlarge, 100 requests a second, warm, countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 337 |
| 5 to 10 ms | 60 |
| 10 to 20 ms | 105 |
| 20 to 40 ms | 146 |
| 40 to 60 ms | 102 |
| 60 to 100 ms | 238 |
| 100 to 200 ms | 760 |
| 200 to 500 ms | 2456 |
| over 500 ms | 288 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 1378 | 586 | 236.1 | 338.0 | 27% | `Calle Libramiento II 17214, 82139 Mazat`, 1409 ms |
| three words or more, ending in 2 letters | 453 | 142 | 312.0 | 725.1 | 15% | `Piaazza Amedeo Nazzari 4, Cagliari, Sa`, 1263 ms |
| three words or more, ending in a number | 637 | 193 | 247.0 | 465.7 | 14% | `20 Avhenue des Platanes, 09`, 1010 ms |
| three words or more, ending in one letter | 437 | 139 | 261.2 | 769.7 | 12% | `Calle Calle d`, 1500 ms |
| three words or more, ending in 3 letters | 326 | 140 | 245.9 | 408.1 | 7% | `Calle Libramiento II 17214, 82139 Maz`, 1339 ms |
| two words, ending in four letters or more | 338 | 113 | 224.7 | 360.3 | 7% | `503 South`, 768 ms |
| one word, ending in four letters or more | 335 | 44 | 183.8 | 301.1 | 5% | `Calle`, 1005 ms |
| two words, ending in one letter | 120 | 38 | 280.5 | 1133.4 | 4% | `N E`, 1500 ms |
| two words, ending in 2 letters | 122 | 37 | 287.7 | 707.8 | 4% | `2767 St`, 1478 ms |
| two words, ending in 3 letters | 102 | 49 | 231.4 | 417.9 | 2% | `1 Rue`, 1270 ms |
| one word, ending in 3 letters | 75 | 18 | 213.5 | 811.4 | 2% | `Via`, 1177 ms |
| two words, ending in a number | 75 | 9 | 204.8 | 264.1 | 1% | `Call 1`, 954 ms |
| one word, ending in a number | 94 | 0 | 0.1 | 245.3 | 0% | `22712`, 289 ms |

```text
CPU, 0 to 100%         ████████▅██████▇███████▅▅███▇▇██████▇████████▆▇█████████████
Engine memory, 0 to 2541 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 242.2 ms >= 20 ms

Over budget: server p95 565.5 ms >= 60 ms

Over budget: error rate 25.13% > 0.10%

## m7g.xlarge, 100 requests a second, warm, proximity and countries

| Time in search | Requests |
|---|---:|
| 0 to 5 ms | 103 |
| 5 to 10 ms | 5 |
| 10 to 20 ms | 6 |
| 20 to 40 ms | 3 |
| 40 to 60 ms | 4 |
| 60 to 100 ms | 15 |
| 100 to 200 ms | 75 |
| 200 to 500 ms | 1075 |
| over 500 ms | 289 |

| What was typed | Answered | Failed | p50 (ms) | p95 (ms) | Share of the time | Slowest |
|---|---:|---:|---:|---:|---:|---|
| three words or more, ending in four letters or more | 403 | 1479 | 302.5 | 625.5 | 22% | `23165 North HAMILT`, 1340 ms |
| three words or more, ending in 2 letters | 168 | 435 | 568.2 | 1308.7 | 18% | `371 CEDAR LODGE Ro`, 1471 ms |
| three words or more, ending in a number | 223 | 613 | 300.1 | 653.3 | 12% | `30946 Sawgrass Ct, Temecula, CA 92`, 1097 ms |
| three words or more, ending in one letter | 153 | 424 | 299.0 | 1118.1 | 10% | `22 Rue P`, 1504 ms |
| three words or more, ending in 3 letters | 105 | 367 | 358.4 | 801.6 | 7% | `170 Chemin du Presbytère, 27270 La Cha`, 1248 ms |
| two words, ending in four letters or more | 116 | 387 | 297.9 | 835.4 | 7% | `130 Coun`, 1313 ms |
| one word, ending in four letters or more | 126 | 239 | 298.6 | 1097.7 | 7% | `Call`, 1249 ms |
| two words, ending in one letter | 37 | 124 | 738.6 | 1500.2 | 5% | `Via F`, 1500 ms |
| two words, ending in 2 letters | 38 | 124 | 475.2 | 1400.9 | 4% | `15962 Hi`, 1500 ms |
| one word, ending in 3 letters | 30 | 69 | 424.7 | 1367.2 | 3% | `Via`, 1401 ms |
| two words, ending in 3 letters | 28 | 127 | 388.3 | 1207.0 | 3% | `130 Cou`, 1321 ms |
| two words, ending in a number | 46 | 33 | 284.4 | 321.4 | 2% | `Kwiatowa 42`, 322 ms |
| one word, ending in a number | 102 | 4 | 0.1 | 0.2 | 0% | `15962`, 807 ms |

```text
CPU, 0 to 100%         ████████████████████████████████████████████████████████████
Engine memory, 0 to 2684 MB ████████████████████████████████████████████████████████████
```

Over budget: server p50 306.8 ms >= 20 ms

Over budget: server p95 1067.5 ms >= 60 ms

Over budget: error rate 73.75% > 0.10%
