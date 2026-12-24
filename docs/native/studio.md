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
- `resources/native/Main.stx`: the shell: a sidebar with Overview, Keys and Playground beside the open section, the app menus, and Settings in a window of its own (`Cmd+,`)
- `resources/native/components/UsagePanel.stx`: current-period usage, daily requests and sessions on one scale, and use by endpoint (`/api/usage`). `Overview.stx` is the same panel as a screen, for the companion app
- `resources/native/components/KeysPanel.stx`: selectable API key table, create-key modal with one-time copy, rotate, and revoke (`Keys.stx` as a screen)
- `resources/native/components/PlaygroundPanel.stx`: live address autocomplete, map, ranking inspector, and copy-as-curl (`Playground.stx` as a screen)
- `resources/native/QuickGeocode.stx`: Menu-bar status item popover summoned by a configurable global hotkey (`cmd+shift+space`)
- `resources/native/Settings.stx`: account and sign-out, software updates, interface, themes, and Quick Geocode preferences

## Appearance

Studio follows macOS Light and Dark Mode while it runs, unless **Settings → Interface** pins one. It opens with
Glacier Mint in light and Basalt Shore in dark; **Settings → Themes** offers 14 light and 27 dark themes. The same
pane sets the window tint, compact sidebar rows, the sidebar's side and when shortcut hints show. A choice applies to
every open window at once and is kept in `mapshq.desktop.*`.

`studioAppearance()` in `resources/native/desktop/appearance.ts` holds all of it. A screen calls it once, styles
itself from `look.theme()`, and stops following when it goes:

```ts
const look = studioAppearance()
onMount(() => { onDestroy(look.follow()) })
```

Three rules the macOS host sets, which the tests cannot show in a picture:

- A bare `flex` class is a row. Leave it out of a screen that stacks its content.
- A table finds a row's cell by the column's `key`, which the cell names in `column`.
- `toLocaleString` groups nothing. Use `formatCount` for a count.

## Signing in

Signing in needs a CSRF token, which the app fetches from `/api/csrf-token`. Every later request carries the
bearer token and no cookies. Accounts whose only second factor is a passkey need to add an authenticator app
on the web first.

## Releases

A `studio-v*` tag builds, signs, notarizes and publishes Studio; installed apps then update themselves. See
"MapsHQ Studio releases" in `DEPLOY.md`, which also covers withdrawing a bad release.
