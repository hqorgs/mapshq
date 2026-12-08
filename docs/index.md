# MapsHQ documentation

MapsHQ is an address API. It suggests addresses while people type, geocodes and reverse geocodes,
verifies addresses, and serves map tiles, for North America and Europe.

**New here?** The [quickstart](./quickstart.md) takes you from signing up to suggestions in a form
in about five minutes.

## Get started

- [Quickstart](./quickstart.md): a key, one request, then an address field that suggests as you type
- [Sessions and billing units](./concepts/sessions.md): what a typeahead session is and what it costs
- [Publishable and secret keys](./concepts/keys.md): which key goes where
- [Rate limits and quotas](./limits.md): every plan's allowances

## Guides

- [Location bias](./concepts/bias.md): proximity, countries and the caller's location
- [Result confidence](./concepts/confidence.md): `rooftop`, `interpolated` and `street`
- [Attribution](./concepts/attribution.md): crediting the data sources
- [Using MapsHQ from a Stacks app](./guides/stacks.md)
- [MCP server for AI agents](./guides/mcp.md)
- Moving over [from Mapbox](./migration/from-mapbox.md) or [from Google](./migration/from-google.md)

## API reference

- [Suggest and retrieve](./api/suggest.md), [search](./api/search.md), [reverse](./api/reverse.md),
  [verify](./api/verify.md), [batch](./api/batch.md)
- [Errors](./api/errors.md), [API keys](./api/api-keys.md), [usage](./api/usage-metering.md),
  [webhooks](./api/webhooks.md)
- [Tiles](./api/tiles.md), [routing](./api/routing.md), [postcodes](./api/postcodes.md),
  [timezone](./api/timezone.md), [boundaries](./api/boundaries.md)

## Data and coverage

- [Coverage](./api/coverage.md): what each country has, down to house numbers or streets
- [Coverage roadmap](./roadmap/coverage.md)

## Billing and limits

- [Plans, quotas and rate limits](./limits.md)
- [Billing](./api/billing.md)

## Changelog

What changed, and when the data was last refreshed: [mapshq.org/changelog](https://mapshq.org/changelog).
