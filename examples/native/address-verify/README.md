# Native address verification (Craft + stx)

Sends a structured address to `POST /v1/verify` and shows the deliverability
verdict, the confidence, the corrected address, and what was corrected, missing or
not confirmed.

## Run it on macOS

You need a Mac with Xcode's command line tools, [Bun](https://bun.sh) and
[Pantry](https://github.com/pantry-pm/pantry), which the first build installs its compiler with.
From the root of this repository:

```bash
bun install
./buddy dev:desktop --root examples/native/address-verify
```

The app asks for a **secret** key with the `verify` scope (create one in the
MapsHQ dashboard) and keeps it in this Mac's Keychain. **Forget key** removes it.

To call another API than production, copy `.env.example` to `.env` beside this
file, change `STX_PUBLIC_MAPSHQ_API_URL` and build again.

## Before you ship something like this

Verification takes a secret key, and anyone can read a key out of an app. Send
the address to your own server and call MapsHQ from there; this sample asks you
for the key only because it is yours and stays on your Mac.
