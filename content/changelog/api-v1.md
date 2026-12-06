---
title: MapsHQ API v1
date: 2026-12-06
description: Address autocomplete, geocoding, verification and batch jobs for North America and Europe, with a free plan.
tags: API, Dashboard, SDK
---

The first version of the MapsHQ API.

- **Autocomplete.** `GET /v1/suggest` answers as an address is typed and `GET /v1/retrieve/{id}` returns the chosen result. A session of suggestions ending in one retrieve is billed as one unit.
- **Geocoding.** `GET /v1/search` and `GET /v1/reverse` follow the Gazetteer contract, so a Gazetteer client such as ts-maps' `GazetteerGeocoder` works when pointed at MapsHQ.
- **Verification and batches.** `POST /v1/verify` checks a structured address. `POST /v1/batch` geocodes a file in the background and sends a `batch.completed` webhook when it is done.
- **Attribution.** `GET /v1/attribution` lists the credit line of every data source in the live release.
- **Dashboard.** Projects, publishable and secret keys with origin restrictions, usage, billing, team members, an audit log and a query playground with a ranking inspector.
- **SDKs.** ts-maps ships a MapsHQ geocoder and an `AddressAutocomplete` component for React, Vue, Svelte, Solid, Nuxt, stx and React Native.

The [docs](/docs) cover authentication and every endpoint. The [coverage page](/coverage) shows what each country's data reaches today.
