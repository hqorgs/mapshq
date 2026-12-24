# Native address form (Craft + stx)

A checkout-style address form with no web view: type an address, pick a
suggestion, and the other fields fill in. It uses Craft's native `TextInput`
suggestions popover with `GET /v1/suggest` and `GET /v1/retrieve/{id}`.

## Run it on macOS

You need a Mac with Xcode's command line tools, [Bun](https://bun.sh) and
[Pantry](https://github.com/pantry-pm/pantry), which the first build installs its compiler with.
From the root of this repository:

1. Install the packages:

   ```bash
   bun install
   ```

2. In the MapsHQ dashboard, create a **publishable** key with the `geocode` scope
   and the allowed origin `http://localhost`.
3. Copy the settings file and put the key in it:

   ```bash
   cp examples/native/address-form/.env.example examples/native/address-form/.env
   ```

4. Build and open the app:

   ```bash
   ./buddy dev:desktop --root examples/native/address-form
   ```

The first build compiles Craft's macOS host, which takes a few minutes. With no
key, or with a secret one, the app opens and says what to change.

## Settings

`STX_PUBLIC_*` values are written into the app when it is built, so rebuild
after a change, and never put a secret in one.

| Name | Value |
|---|---|
| `STX_PUBLIC_MAPSHQ_KEY` | Your publishable key (`mapshq_pk_...`) |
| `STX_PUBLIC_MAPSHQ_ORIGIN` | An origin the key allows. A browser sends the page's; a native app has none, so it names one |
| `STX_PUBLIC_MAPSHQ_API_URL` | The API; `https://api.mapshq.org` by default |

## iOS and Android

The screen is the same on every platform. Copy `AddressForm.stx` into your app's
`resources/native/`, name it in `nativeScreens` in `config/mobile.ts`, and give
the app the location capability to show **Near me**, which suggests addresses
near the person first. The macOS host has no location service, so the button is
hidden there.

## What to copy

- One session token (a UUID v4) covers every keystroke and the retrieve that ends
  the search, so the whole search is billed once.
- A newer keystroke cancels the request before it, so a late answer never
  replaces a newer one.
- An error shows the API's own `detail`, which says what to do.
