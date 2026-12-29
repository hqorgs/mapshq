# Real addresses found (#319)

The golden queries and the coverage check are drawn from the index, so neither sees a house the index lacks.
This asks for addresses that businesses give of themselves (Overture places 2026-12-16.0), written as people
write them, with a position of their own. `buddy bench:recall` runs it, and `app/Data/bench/recall.ts`
says how the addresses are drawn. The build never reads the businesses asked for here.

A house counts as found when an answer has its number within 300 m. "Street only" means that the answers have
the street, but not that house.

The figures below were measured with American and Canadian addresses written `1230 S State St, 92543 Hemet, US-CA`,
as the places data names a state. Runs since write `1230 S State St, Hemet, CA 92543`, and `20123 Milano MI` where an
Italian place gives its province. Compare those three countries only between runs of the same form.

## Result

Three trial builds of all 38 countries, each with the search code of its day: 2026-12-16.8 of 26 December,
2026-12-16.15 and 2026-12-16.16 of 28 December 2026. None is published.

| Country | Asked | House found, 2026-12-16.8 | 2026-12-16.15 | 2026-12-16.16 | Street only | Same address, over 300 m away | Found where the open registers have the house |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| IE | 300 | 44.0% | 52.7% | 52.7% | 27.0% | 0.0% | n/a |
| RO | 300 | 54.3% | 58.3% | 58.0% | 28.3% | 5.0% | n/a |
| PT | 300 | 48.0% | 53.7% | 62.7% | 24.3% | 3.0% | 80.9% |
| MX | 300 | 41.3% | 58.7% | 63.0% | 18.7% | 4.7% | 84.7% |
| GR | 300 | 44.7% | 60.7% | 63.7% | 13.3% | 3.0% | n/a |
| GB | 300 | 50.3% | 57.7% | 64.7% | 23.7% | 1.3% | n/a |
| BG | 300 | 60.0% | 67.0% | 66.7% | 24.3% | 7.0% | n/a |
| HU | 300 | 60.0% | 64.7% | 69.3% | 24.0% | 2.0% | n/a |
| SE | 300 | 69.0% | 70.7% | 72.3% | 17.0% | 1.7% | n/a |
| IT | 300 | 78.3% | 81.7% | 82.3% | 8.7% | 6.7% | 96.4% |
| CA | 300 | 72.0% | 78.0% | 84.3% | 11.3% | 3.0% | 97.9% |
| ES | 300 | 81.0% | 85.3% | 86.0% | 7.7% | 2.7% | 97.0% |
| RS | 300 | 73.7% | 86.0% | 86.3% | 7.7% | 3.7% | 96.3% |
| IS | 111 | 86.5% | 86.5% | 86.5% | 10.8% | 3.6% | 96.7% |
| SK | 300 | 82.3% | 86.0% | 87.3% | 10.0% | 3.7% | 98.3% |
| FR | 300 | 90.3% | 92.0% | 91.0% | 5.0% | 2.7% | 96.7% |
| DE | 300 | 88.3% | 91.3% | 91.3% | 7.3% | 0.3% | 99.6% |
| US | 1500 | 85.6% | 90.4% | 91.9% | 4.8% | 1.9% | 97.5% |
| HR | 300 | 86.7% | 92.7% | 92.7% | 4.3% | 1.7% | 96.5% |
| LV | 300 | 91.3% | 93.0% | 93.0% | 3.0% | 2.3% | 98.9% |
| NO | 300 | 93.3% | 93.3% | 93.7% | 4.3% | 3.7% | 99.3% |
| CZ | 300 | 88.7% | 93.7% | 93.7% | 5.0% | 2.7% | 98.1% |
| LT | 300 | 92.0% | 93.7% | 93.7% | 3.0% | 3.0% | 97.6% |
| FI | 300 | 91.0% | 93.3% | 94.0% | 4.0% | 2.3% | 98.9% |
| PL | 300 | 93.0% | 94.0% | 94.0% | 2.7% | 3.0% | 99.2% |
| SI | 300 | 94.7% | 95.0% | 95.0% | 3.3% | 3.7% | 98.9% |
| BE | 300 | 93.3% | 95.3% | 95.0% | 2.7% | 2.0% | 98.2% |
| LU | 269 | 90.7% | 95.2% | 95.2% | 1.9% | 1.1% | 98.8% |
| AT | 300 | 95.0% | 96.3% | 95.7% | 2.7% | 1.7% | 98.9% |
| DK | 300 | 96.3% | 97.0% | 97.0% | 2.3% | 2.3% | 99.7% |
| CH | 300 | 97.0% | 97.3% | 97.3% | 1.3% | 0.3% | 99.3% |
| EE | 300 | 94.0% | 97.3% | 97.3% | 2.3% | 0.7% | 99.3% |
| NL | 300 | 99.3% | 99.3% | 99.3% | 0.7% | 0.3% | 100.0% |

With 300 addresses a country, a share of 90% may be off by 3 to 4 points, and one of 60% by 5 to 6.

## The same address, more than 300 m away

275 of the 10,880 addresses (2.5%) are answered with the same house number, street and town, but further than 300 m
from where the business says it is. For the 215 in countries whose registers give houses, the neighbouring numbers of
the street (at most 6 away) tell which of the two lies wrong:

| | Addresses |
| --- | ---: |
| The answer is beside its neighbours, the business is not: the business lies wrong | 124 |
| The business is beside the neighbours, the answer is not: the answer lies wrong | 10 |
| Both are within 200 m of a neighbour | 25 |
| Neither is | 13 |
| The street has no neighbouring numbers | 19 |
| Not looked up, most of them numbers with a letter | 24 |

Where the neighbours decide, the business is the one in the wrong place in 124 of 134 cases (93%). So the share of
houses found is a little better than the table says.

## What is still missed

- **Ireland, the United Kingdom, Romania, Hungary, Greece, Bulgaria and Sweden** publish no national register of
  houses under an open licence. Their houses come from businesses, city files and food or valuation lists.
- **Portugal and Mexico** have registers with gaps: they know 30% and 33% of the houses asked for.
- **Everywhere else** many of the rest are numbers the open registers do not have on a street they know,
  kilometre points on main roads, and lines that name a shopping centre or an industrial estate and no street.
