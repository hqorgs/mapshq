# MapsHQ Studio (macOS Native App)

MapsHQ Studio is a native macOS AppKit client authored in stx native screens
(`resources/native/`) and configured in `config/desktop.ts` with no WebView.

## Local development

1. Start the local MapsHQ API server:

```bash
./buddy dev
```

2. In a second terminal, point the native app at your local server and launch
   MapsHQ Studio via Craft:

```bash
APP_URL=http://127.0.0.1:3000 ./buddy dev:desktop
```

3. Sign in with your local dev account (`dev@mapshq.test` after `./buddy maps:sample`).
   Your bearer token is stored in the macOS Keychain via `@stacksjs/stx/native`'s
   `keychainSession` helper and survives app restarts until you choose
   **Account → Sign Out** (`Cmd+Shift+L`).

## Building a macOS bundle

```bash
./buddy build:desktop
```

Output lands in `storage/framework/desktop/macos/`.

## Screens

- `resources/native/app.ts`: what belongs to the app rather than a window: the Quick Geocode hotkey, saved in Settings and registered at every launch, and the menu-bar item's menu
- `resources/native/SignIn.stx`: sign-in against `/login`, with the code step for accounts that use two-factor sign-in; the session is kept in the Keychain
- `resources/native/Main.stx`: Sidebar shell, navigation, global shortcut listener, and native app menus
- `resources/native/Overview.stx`: Current-period usage stats and native SVG charts (`/api/usage`)
- `resources/native/Keys.stx`: Selectable API key table, create-key modal with one-time copy, rotate, and revoke
- `resources/native/Playground.stx`: Live address autocomplete popover, native vector map, ranking inspector, and copy-as-curl
- `resources/native/QuickGeocode.stx`: Menu-bar status item popover summoned by a configurable global hotkey (`cmd+shift+space`)
- `resources/native/Settings.stx`: Software updates, account summary, API base URL, sign-out, and Quick Geocode preferences

Signing in needs a CSRF token, which the app fetches from `/api/csrf-token`. Every later request carries the
bearer token and no cookies. Accounts whose only second factor is a passkey need to add an authenticator app
on the web first.

## Releases

A `studio-v*` tag builds, signs, notarizes and publishes Studio; installed apps then update themselves. See
"MapsHQ Studio releases" in `DEPLOY.md`, which also covers withdrawing a bad release.
