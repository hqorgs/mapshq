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
   **MapsHQ Studio → Sign Out** (`Cmd+Shift+L`).

## Building a macOS bundle

```bash
./buddy build:desktop
```

Output lands in `storage/framework/desktop/macos/`.

## Screens

- `resources/native/SignIn.stx` — Keychain sign-in against `/login`
- `resources/native/Main.stx` — Sidebar shell, navigation, and native app menus
- `resources/native/Settings.stx` — Account summary, API base URL, sign-out, and Quick Geocode preferences
