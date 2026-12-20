# Native Address Verification Sample (Craft + stx)

Verifies a structured shipping address against MapsHQ `POST /v1/verify` (#141)
and displays the deliverability verdict, confidence (`rooftop`, `interpolated`,
or `street`), and normalized address.

## Setup

```bash
cp .env.example .env
# Set MAPSHQ_KEY in .env
```

Compile the screen bundle with `@stacksjs/stx/native`, or run
`./buddy test tests/native/native-samples.test.ts` from the repository root.
`buddy dev:desktop` cannot run it as its own app yet: it builds the repository's
own app instead ([stacksjs/stacks#3714](https://github.com/stacksjs/stacks/issues/3714)).
