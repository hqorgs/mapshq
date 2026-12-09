# Native Address Verification Sample (Craft + stx)

Verifies a structured shipping address against MapsHQ `POST /v1/verify` (#141)
and displays the deliverability verdict, confidence (`rooftop`, `interpolated`,
or `street`), and normalized address.

## Setup

```bash
cp .env.example .env
# Set MAPSHQ_KEY in .env
```

Run via Craft from the repository root (`./buddy dev:desktop`) or compile the
screen bundle with `@stacksjs/stx/native`.
