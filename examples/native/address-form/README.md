# Native Address Autocomplete Sample (Craft + stx)

A minimal checkout-style native address form for macOS, iOS, and Android using
the native Craft `TextInput` suggestions popover against MapsHQ `GET /v1/suggest`
and `GET /v1/retrieve/{id}` with session tokens.

## Setup

1. Copy `.env.example` to `.env` and add your publishable MapsHQ key:

```bash
cp .env.example .env
# Edit .env and set MAPSHQ_KEY=mhq_pk_...
```

2. Run the native desktop host from the repository root:

```bash
./buddy dev:desktop
```

## What it demonstrates

- Native `TextInput` anchored suggestions popover (`:suggestions`, `@suggestion-select`)
- Single-session billing (`session_token` shared across suggest + retrieve, then rotated)
- Structured address field fill (house number, unit, street, city, region, postcode, country)
- Optional current-location proximity bias (`craft.location.getCurrentPosition`)
- Clear actionable error when `MAPSHQ_KEY` is missing
