---
title: Fitting 324 million addresses into typeahead
date: 2026-12-06
description: Why MapsHQ keeps streets in memory and house numbers on disk, and what that buys an address search that answers as you type.
author: MapsHQ team
tags: Data, Search, Infrastructure
---

Overture Maps carries 323,991,459 address points for the countries MapsHQ covers at launch: the United States, Canada, Mexico and most of Europe. An address autocomplete has to search all of them on every keystroke, and answer before the next one.

The obvious design is one search document per address. We measured what that costs and chose something else.

## One document per address does not fit

MapsHQ uses Typesense for the part of a query that has to tolerate typos and partial words. Typesense keeps its whole index in RAM. In our benchmarks one street document took 150 to 171 bytes of memory. Per address the documents are larger, and there are roughly sixteen times more of them. At that density, 324 million addresses would need tens of gigabytes of RAM, and every restart would rebuild the index for hours.

So the index holds something smaller.

## Two tiers

**Streets in memory.** Tier 1 holds one document per street in a locality, with its alternative names, postcodes, a point and an importance score. The launch countries come to 17.6 to 20.3 million street documents, 3.71 GB at the upper bound. That is the part that has to answer "123 Rue de Riv" with "Rue de Rivoli, Paris".

**House numbers on disk.** Tier 2 is a read-only SQLite file with one row per street. The row packs every house number on the street, with suffixes, units and a small coordinate offset, sorted so a number is found by binary search. In France that costs 8.63 bytes per address, losslessly. North America and Europe together come to under 3 GB, served from the operating system's page cache. A lookup takes 0.041 ms at the 95th percentile when the page is cached and 1.47 ms when it is not. Lookups run in worker threads, so the server keeps answering other requests while they read.

A query normalizes the text, works out which tokens are a house number, a postcode or a street type, and asks Typesense for the likeliest streets. When a number was typed, it then checks those streets' numbers on disk. A result says how sure it is: `rooftop` when the number is a known address point, `interpolated` when it falls between known numbers, and `street` when only the street matched.

## What it buys

- **One box.** The whole index for North America and Europe fits in a 16 GiB server with about 10 GB of page cache to spare.
- **Fast refreshes.** A street-level index imports at 28,000 to 42,000 documents a second, so a monthly data refresh is minutes of work, not hours.
- **Honest confidence.** Because the number check is separate, a result never claims an address point it does not have.

The design, the measurements behind it and the memory budget are in [ADR 0001](https://github.com/stacksjs/mapshq/blob/main/docs/adr/0001-search-architecture.md). Coverage for each country, with its sources and licences, is on the [coverage page](/coverage).
