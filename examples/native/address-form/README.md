# Native Address Autocomplete Sample (Craft + stx)

A minimal checkout-style native address form for macOS, iOS, and Android using
the native Craft `TextInput` suggestions popover against MapsHQ `GET /v1/suggest`
and `GET /v1/retrieve/{id}` with session tokens.

## Setup

1. Copy `.env.example` to `.env` and add your publishable MapsHQ key:

```bash
cp .env.example .env
# Edit .env and set MAPSHQ_KEY=mapshq_pk_...
```

2. Check that the screen compiles and fills the form, from the repository root:

```bash
./buddy test tests/native/native-samples.test.ts
```

Running the sample as its own macOS app is not possible yet: `buddy dev:desktop`
builds the repository's own app (MapsHQ Studio), even with `--project` pointed
here. That is tracked in [stacksjs/stacks#3714](https://github.com/stacksjs/stacks/issues/3714).

## What it demonstrates

- Native `TextInput` anchored suggestions popover (`:suggestions`, `@suggestion-select`)
- Single-session billing (`session_token` shared across suggest + retrieve, then rotated)
- Structured address field fill (house number, unit, street, city, region, postcode, country)
- Optional current-location proximity bias (`craft.location.getCurrentPosition`)
- Clear actionable error when `MAPSHQ_KEY` is missing
