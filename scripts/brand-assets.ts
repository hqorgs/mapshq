/**
 * Renders the MapsHQ icons and social card from the mark in
 * public/images/brand/, so they are made from one drawing rather than edited
 * one by one: `bun scripts/brand-assets.ts`.
 *
 * Headless Chrome draws each one (the same Chrome the test suite drives), so
 * the PNGs match what a browser shows for the SVG, with real transparency.
 *
 * Writes public/favicon-32x32.png, favicon-192x192.png, favicon-512x512.png,
 * apple-touch-icon.png (full-bleed: iOS rounds the corners itself),
 * favicon.ico (16 and 32) and images/og-default.png (1200 × 630), and for the
 * apps (#265) in resources/assets/images: app-icon.png (macOS: the rounded mark
 * on Apple's grid, with its margin and shadow) and app-icon-phone.png
 * (full-bleed: iOS and Android cut the shape themselves), and
 * resources/desktop/launch-lockup.png, which the launch screen starts from.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { launch } from '@stacksjs/testing/browser'

const root = resolve(import.meta.dir, '..')
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8')
const dataUrl = (svg: string): string => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`

const mark = read('public/images/brand/mapshq-mark.svg')
const square = read('public/images/brand/mapshq-mark-square.svg')
const geist = readFileSync(resolve(root, 'resources/assets/fonts/geist/geist-latin.woff2')).toString('base64')

/** The social card: the mark and wordmark, the promise, and a map drawn behind. */
function card(): string {
  // Streets: a gently warped grid, a river and a route to a pin, on the right.
  const streets: string[] = []
  for (let i = 0; i < 14; i++) {
    const x = 560 + i * 52
    streets.push(`<path d="M${x} -20 C ${x + 30} 180, ${x - 40} 420, ${x + 18} 660" />`)
  }
  for (let j = 0; j < 12; j++) {
    const y = -10 + j * 58
    streets.push(`<path d="M540 ${y} C 760 ${y + 40}, 980 ${y - 30}, 1220 ${y + 22}" />`)
  }
  return `<!doctype html><html><head><style>
    @font-face { font-family: Geist; src: url(data:font/woff2;base64,${geist}) format('woff2'); font-weight: 100 900; }
    html, body { margin: 0; }
    body { width: 1200px; height: 630px; overflow: hidden; background: #0b1215; font-family: Geist, system-ui, sans-serif; color: #f1f5f4; position: relative; }
    .map { position: absolute; inset: 0; }
    .fade { position: absolute; inset: 0; background: linear-gradient(90deg, #0b1215 38%, rgba(11,18,21,.82) 52%, rgba(11,18,21,0) 78%); }
    .copy { position: absolute; left: 80px; top: 72px; width: 640px; }
    .brand { display: flex; align-items: center; gap: 18px; font-size: 40px; font-weight: 650; letter-spacing: -0.02em; }
    .brand b { font-weight: inherit; }
    .brand span { color: #5fd4ca; }
    h1 { margin: 72px 0 0; font-size: 60px; line-height: 1.06; font-weight: 700; letter-spacing: -0.03em; }
    p { margin: 26px 0 0; font-size: 25px; line-height: 1.4; color: #a7b4b2; }
    .url { position: absolute; left: 80px; bottom: 60px; font-size: 22px; font-weight: 600; color: #5fd4ca; letter-spacing: .01em; }
  </style></head><body>
    <svg class="map" viewBox="0 0 1200 630" fill="none">
      <g stroke="#3fbfb4" stroke-opacity=".16" stroke-width="2">${streets.join('')}</g>
      <path d="M520 560 C 700 470, 760 600, 900 520 S 1120 420, 1240 470" stroke="#3fbfb4" stroke-opacity=".28" stroke-width="22" stroke-linecap="round" />
      <path d="M640 600 C 720 520, 820 500, 880 430 S 960 300, 978 246" stroke="#5fd4ca" stroke-width="7" stroke-linecap="round" stroke-dasharray="1 18" />
      <g transform="translate(978 128) scale(2.6)">
        <path d="M35 8c-8.8 0-16 7.1-16 15.9 0 4.6 2 8.8 5.3 11.7L35 46l10.7-10.4c3.3-2.9 5.3-7.1 5.3-11.7C51 15.1 43.8 8 35 8z" fill="#5fd4ca" transform="translate(-35 -8)" />
        <circle cx="0" cy="16" r="6.2" fill="#0b1215" />
      </g>
    </svg>
    <div class="fade"></div>
    <div class="copy">
      <div class="brand"><img src="${dataUrl(mark)}" width="64" height="64" alt=""><b>Maps<span>HQ</span></b></div>
      <h1>Maps, search and routing for North America and Europe</h1>
      <p>One API, one key: vector tiles, geocoding, directions, boundaries and more, built on open data.</p>
    </div>
    <div class="url">mapshq.org</div>
  </body></html>`
}

/** An image of `svg` at `size` pixels square, on a transparent page. */
function icon(svg: string, size: number): string {
  return `<!doctype html><html><head><style>html,body{margin:0;background:transparent}img{display:block}</style></head>
    <body><img src="${dataUrl(svg)}" width="${size}" height="${size}" alt=""></body></html>`
}

/** The Mac app icon: 824 of 1024 points for the shape, as Apple's icon grid has it. */
function macIcon(): string {
  return `<!doctype html><html><head><style>html,body{margin:0;background:transparent}img{display:block;margin:100px;filter:drop-shadow(0 10px 10px rgba(0,0,0,.3))}</style></head>
    <body><img src="${dataUrl(mark)}" width="824" height="824" alt=""></body></html>`
}

/** The launch screen's mark and wordmark at twice its 249 × 84 points; the letters sit where `_splashGlyphs` in Main.stx takes over. */
function lockup(): string {
  return `<!doctype html><html><head><style>
    @font-face { font-family: Geist; src: url(data:font/woff2;base64,${geist}) format('woff2'); font-weight: 100 900; }
    html, body { margin: 0; background: transparent; }
    body { width: 498px; height: 168px; position: relative; overflow: hidden; }
    img { position: absolute; left: 15px; top: 27px; }
    div { position: absolute; left: 170px; top: 31px; font: 700 78px/112px Geist; letter-spacing: -0.035em; color: #fbfbfc; white-space: nowrap; }
    span { color: #34d399; }
  </style></head><body><img src="${dataUrl(mark)}" width="114" height="114" alt=""><div>Maps<span>HQ</span></div></body></html>`
}

/** An .ico holding each PNG as it is (Vista and later read PNG entries). */
function ico(images: Array<{ size: number, png: Buffer }>): Buffer {
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, png }, i) => {
    const entry = 6 + i * 16
    header.writeUInt8(size >= 256 ? 0 : size, entry)
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map(image => image.png)])
}

const chrome = await launch({ viewport: false })
try {
  const { cdp } = chrome
  await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })

  async function shot(html: string, width: number, height: number): Promise<Buffer> {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const { frameId } = await cdp.send('Page.getFrameTree').then((tree: any) => ({ frameId: tree.frameTree.frame.id as string }))
    await cdp.send('Page.setDocumentContent', { frameId, html })
    // Fonts and data-URL images decode asynchronously.
    await cdp.send('Runtime.evaluate', { expression: 'Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode())])', awaitPromise: true })
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } }) as { data: string }
    return Buffer.from(data, 'base64')
  }

  const written: string[] = []
  const write = (path: string, data: Buffer): void => {
    writeFileSync(resolve(root, path), data)
    written.push(`${path} (${(data.length / 1024).toFixed(1)} KB)`)
  }

  const small: Array<{ size: number, png: Buffer }> = []
  for (const size of [16, 32])
    small.push({ size, png: await shot(icon(mark, size), size, size) })
  write('public/favicon-32x32.png', small[1]!.png)
  write('public/favicon.ico', ico(small))
  write('public/favicon-192x192.png', await shot(icon(mark, 192), 192, 192))
  write('public/favicon-512x512.png', await shot(icon(mark, 512), 512, 512))
  write('public/apple-touch-icon.png', await shot(icon(square, 180), 180, 180))
  write('resources/assets/images/app-icon.png', await shot(macIcon(), 1024, 1024))
  write('resources/assets/images/app-icon-phone.png', await shot(icon(square, 1024), 1024, 1024))
  write('resources/desktop/launch-lockup.png', await shot(lockup(), 498, 168))
  write('public/images/og-default.png', await shot(card(), 1200, 630))

  console.info(written.map(line => `  ${line}`).join('\n'))
}
finally {
  await chrome.close()
}
