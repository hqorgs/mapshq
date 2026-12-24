# Static maps

`GET /v1/static/{style}/{position}/{width}x{height}[@2x][.png][?marker=<marker>][&path=<path>]`

Returns a map as a PNG image, for places a live map cannot go: emails, receipts, PDFs and link
previews.

```text
https://api.mapshq.org/v1/static/light/-122.2585,37.8025,11/600x400@2x.png?marker=pin-a%2Be11d48(-122.2585,37.8025)&key=mapshq_pk_…
```

## Request

- **`{style}`**: `light` or `dark`.
- **`{position}`**: `{lng},{lat},{zoom}`, longitude first, zoom 0 to 20; or `auto`, which fits every
  marker and path (at most zoom 16) and needs at least one.
- **`{width}x{height}`**: 64 to 1280 each. `@2x` draws the same map at twice the pixels.
- **`marker`**: `{lng},{lat}`, or `pin[-{label}][+{colour}]({lng},{lat})` with a label of one or two
  letters or digits and a hex colour. Repeat it, or separate markers with `|`.
- **`path`**: `path[-{width}][+{colour}][+{fill}](…)` holding `{lng},{lat}` pairs separated by `;`, or
  `enc:` and a precision-5 encoded polyline. A fill colour shades the area inside. Write `+` as `%2B`.
- At most 50 markers and paths together.

## Response

- `200` with `image/png`, `Cache-Control: public, max-age=86400` and an `ETag`; a request that sends
  it back as `If-None-Match` gets `304`.
- `400 invalid_parameter` for a style, position or size it cannot draw.
- `503 unavailable` with `Retry-After` when the map tiles cannot be read, the image took longer than
  10 seconds to draw, or too many images were asked for at once. An image is never returned with part
  of the map missing, and a refusal is not billed.
- A few images can be asked for together: the next ones wait in line for up to 18 seconds, so give a
  request at least 30. An image drawn before comes back at once.
- Keys need the `tiles` scope. Billed as one request (`usage-metering.md`).

The data's credit (licence row S43) is drawn in the bottom right corner and must stay visible.

## What it draws

The planet tiles in the same style as the live map: water, land, roads, buildings and place names in
Latin, Greek and Cyrillic. Street names, which follow a line, and icons are not drawn. Names in
another script are left out.

## How it works

`app/Static/Renderer.ts` reads the request and fetches tiles through the tiles Worker with
`tiles.query.key`, as tilequery does (`tilequery.md`). `app/Static/draw.ts` draws them with ts-maps'
`renderStaticMap`, letters the names from Inter's outlines, and turns the SVG into a PNG with ts-svg.
It runs in a worker (`static-map.worker.ts`), two images at once (`static.maxConcurrent`) with
eight more in line (`static.maxWaiting`), so images do not hold up address search. Tests compare it with the images in `tests/fixtures/static`.
