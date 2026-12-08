# Hosted map font stacks and glyph PBFs (#163)

MapsHQ hosts signed-distance-field (SDF) glyph ranges at:

```text
https://api.mapshq.org/v1/fonts/{fontstack}/{range}.pbf
```

Multi-font stacks (`Noto Sans Regular,Noto Sans Bold/0-255.pbf`) are composed server-side in stack priority order and served with `Cache-Control: public, max-age=31536000, immutable` and `Access-Control-Allow-Origin: *`.

## Font families & licences

| Font family | Hosted stacks | Scripts covered | Licence |
|---|---|---|---|
| **Noto Sans** (Google Fonts) | `Noto Sans Regular`, `Noto Sans Medium`, `Noto Sans Bold`, `Noto Sans Italic` | Basic Latin (`0-255`), Latin-1 (`256-511`), Latin Extended-A/B (`512-767`), Greek & Coptic (`768-1023`), Cyrillic (`1024-1279`) | **SIL Open Font License 1.1** (redistribution as glyph ranges permitted without royalty) |

All 35 North America & Europe launch countries (including Greek for `GR` and Cyrillic for `RS`) are covered without missing-glyph boxes.

## Building & hosting

```bash
./buddy maps:glyphs:build
```

Glyph files are written to the MapsHQ-owned assets directory (`config.mapshq.styles.glyphsDir` / assets bucket) — never to the shared tiles R2 bucket.
