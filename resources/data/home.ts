/**
 * What the homepage shows (#115 + Rex cinema-bento redesign), computed from
 * the files that decide it so the page never types a number in:
 *
 * - plans and prices: `resources/data/compare.ts`, which reads the plans
 *   ADR 0005 accepted;
 * - coverage: `database/data/coverage-matrix.json` (ADR 0003), drawn on the
 *   Natural Earth outlines in `resources/data/country-shapes.json`;
 * - the request and response samples: the result shape in ADR 0004.
 *
 * What a visitor reads is in their locale (#130): the words come from
 * `locales/*.yml` and the numbers, prices and country names from `Intl`, both
 * through the `Translator` the page passes in.
 */
import type { Translator } from '../../app/Support/i18n'
import { siteUrl } from '../../app/Support/seo'
import matrixJson from '../../database/data/coverage-matrix.json'
import { mapshqPlans } from './compare'
import shapesJson from './country-shapes.json'
import { highlight, highlightCli, highlightDiff, highlightJson } from './highlight'

type Level = 'rooftop' | 'street' | 'place'

interface MatrixCountry {
  code: string
  name: string
  expectedLevel: Level
  b0?: { addresses: number, estimated: boolean }
}

interface Shape {
  code: string
  name: string
  bbox: [number, number, number, number]
  polygons: [number, number][][][]
}

const matrix = matrixJson as unknown as { overtureRelease: string, countries: MatrixCountry[] }
const shapes = (shapesJson as unknown as { countries: Shape[] }).countries

/* ------------------------------------------------------------------ */
/* Plans                                                               */
/* ------------------------------------------------------------------ */

export interface HomePlan {
  name: string
  price: string
  /** What follows the price: "a month", or nothing for the free plan. */
  period: string
  sessions: string
  requests: string
  /** "10,000 sessions and 10,000 requests", in the visitor's language. */
  allowance: string
  beyond: string
  credit: string
  /** Whether `GET /v1/ip` is included (the `ipGeolocation` feature, #157). */
  ipGeolocation: string
}

export function homePlansFor(tr: Translator): HomePlan[] {
  return mapshqPlans.map(plan => ({
    name: plan.name,
    price: tr.money(plan.price),
    period: plan.price === 0 ? '' : tr.t('home.plans.a_month'),
    sessions: tr.count(plan.sessions),
    requests: tr.count(plan.requests),
    allowance: tr.t('home.pricing.allowance', { sessions: tr.count(plan.sessions), requests: tr.count(plan.requests) }),
    beyond: plan.sessionOverage === null || plan.requestOverage === null
      ? tr.t('home.plans.hard_cap')
      : tr.t('home.plans.overage', { session: tr.money(plan.sessionOverage), request: tr.money(plan.requestOverage), thousand: tr.count(1000) }),
    credit: tr.t(plan.attributionRequired ? 'home.plans.credit_required' : 'home.plans.no_credit'),
    ipGeolocation: tr.t(plan.ipGeolocation ? 'home.plans.ip_included' : 'home.plans.ip_paid'),
  }))
}

/* ------------------------------------------------------------------ */
/* Coverage                                                            */
/* ------------------------------------------------------------------ */

/**
 * The map window: North America and Europe on an equirectangular projection
 * squeezed for latitude 52, which keeps Greenland from dwarfing both.
 */
const WEST = -169
const EAST = 43
const SOUTH = 13
const NORTH = 85
const SQUEEZE = Math.cos(52 * Math.PI / 180)
const MAP_WIDTH = 1000
const SCALE = MAP_WIDTH / ((EAST - WEST) * SQUEEZE)
const MAP_HEIGHT = Math.round((NORTH - SOUTH) * SCALE)

function pathOf(shape: Shape): string {
  let d = ''
  for (const polygon of shape.polygons) {
    for (const ring of polygon) {
      let previous = ''
      ring.forEach(([lon, lat], i) => {
        const x = ((lon - WEST) * SQUEEZE * SCALE).toFixed(1)
        const y = ((NORTH - lat) * SCALE).toFixed(1)
        const point = `${x} ${y}`
        if (point === previous)
          return
        previous = point
        d += `${i === 0 ? 'M' : 'L'}${point}`
      })
      d += 'Z'
    }
  }
  return d
}

const inWindow = (shape: Shape): boolean =>
  shape.bbox[2] > WEST && shape.bbox[0] < EAST && shape.bbox[3] > SOUTH && shape.bbox[1] < NORTH

const LEVEL_ORDER: Level[] = ['rooftop', 'street', 'place']
const byCode = new Map(matrix.countries.map(country => [country.code, country]))

export interface MapCountry { code: string, name: string, level: Level, d: string }

const mapCountries: MapCountry[] = shapes
  .filter(shape => byCode.has(shape.code))
  .map((shape) => {
    const level = byCode.get(shape.code)!.expectedLevel
    return { code: shape.code, name: shape.name, level, d: pathOf(shape) }
  })

export const coverageMap = {
  width: MAP_WIDTH,
  height: MAP_HEIGHT,
  /** Countries outside the launch set, one path, for context only. */
  neighbours: shapes.filter(shape => !byCode.has(shape.code) && inWindow(shape)).map(pathOf).join(''),
  rooftop: mapCountries.filter(country => country.level === 'rooftop'),
  street: mapCountries.filter(country => country.level === 'street'),
  place: mapCountries.filter(country => country.level === 'place'),
}

/** Each level, its countries named and sorted in the visitor's language. */
export function coverageLevelsFor(tr: Translator): { level: Level, label: string, description: string, countries: number, inCountries: string, names: string }[] {
  return LEVEL_ORDER.map((level) => {
    const countries = matrix.countries.filter(country => country.expectedLevel === level)
    return {
      level,
      label: tr.t(`home.levels.${level}.label`),
      description: tr.t(`home.levels.${level}.description`),
      countries: countries.length,
      inCountries: tr.t('home.coverage.in_countries', { count: tr.count(countries.length) }),
      names: countries.map(country => tr.country(country.code)).sort(tr.compare).join(', '),
    }
  })
}

export const coverageTotals = {
  countries: matrix.countries.length,
  overtureRelease: matrix.overtureRelease,
  /** Address points the pinned Overture release lists for the launch countries (benchmark B0), in millions. */
  overtureAddressMillions: Math.round(
    matrix.countries.reduce((sum, country) => sum + (country.b0 && !country.b0.estimated ? country.b0.addresses : 0), 0) / 1_000_000,
  ),
}

/* ------------------------------------------------------------------ */
/* Samples (preserved contract for home-data.test.ts)                  */
/* ------------------------------------------------------------------ */

/** The query the samples type, and the documented result it stands for (ADR 0004, result shape). */
export const sample = {
  typed: '1600 pennsylvania av',
  street: '1600 Pennsylvania Avenue NW',
  locality: 'Washington, DC 20500',
  confidence: 'rooftop',
}

const REQUEST = `curl 'https://api.mapshq.org/v1/suggest?q=1600+pennsylvania+av&limit=1&session_token=3f0c2a9e-7d41-4b8a-9a55-1c2e6f7d8b90' \\
  -H 'X-MapsHQ-Key: mapshq_pk_...'`

// ADR 0004's result, as /v1/suggest returns it: the same object without `bbox`.
const RESPONSE = `{
  "results": [
    {
      "id": "mhq:address:1234567890123456789:1600",
      "text": "1600 Pennsylvania Avenue NW, Washington, DC 20500",
      "center": { "lat": 38.8977, "lng": -77.0365 },
      "placeType": "address",
      "relevance": 0.97,
      "properties": {
        "house_number": "1600", "housenumber": "1600",
        "street": "Pennsylvania Avenue NW", "unit": null,
        "postcode": "20500", "city": "Washington", "state": "DC",
        "country_code": "us", "confidence": "rooftop",
        "accuracy": "rooftop", "source": "us-nad"
      }
    }
  ],
  "attribution": "National Address Database (NAD) from the U.S. Department of Transportation"
}`

// docs/api/search.md, "With ts-maps".
const TS_MAPS = `import { GazetteerGeocoder } from 'ts-maps/services'

const geocoder = new GazetteerGeocoder({
  baseUrl: 'https://api.mapshq.org/v1',
  headers: { 'X-MapsHQ-Key': key },
})

const results = await geocoder.search('1600 Pennsylvania Avenue NW')`

// docs/api/errors.md.
const PROBLEM = `{
  "type": "https://mapshq.org/errors/invalid_parameter",
  "title": "Invalid parameter",
  "status": 400,
  "code": "invalid_parameter",
  "detail": "limit must be an integer from 1 to 10",
  "param": "limit",
  "request_id": "req_..."
}`

export const samples = {
  requestHtml: highlightCli(REQUEST),
  responseHtml: highlightJson(RESPONSE),
  tsMapsHtml: highlight(TS_MAPS),
  problemHtml: highlightJson(PROBLEM),
}

/* ------------------------------------------------------------------ */
/* Endpoints and pipeline                                              */
/* ------------------------------------------------------------------ */

/** The geocoding endpoints of ADR 0004 that `routes/v1.ts` serves. */
export function endpointsFor(tr: Translator): { method: string, path: string, purpose: string, billed: string }[] {
  return [
    { method: 'GET', path: '/v1/suggest', purpose: tr.t('home.endpoints.suggest'), billed: tr.t('home.endpoints.per_session') },
    { method: 'GET', path: '/v1/retrieve/{id}', purpose: tr.t('home.endpoints.retrieve'), billed: tr.t('home.endpoints.ends_session') },
    { method: 'GET', path: '/v1/search', purpose: tr.t('home.endpoints.search'), billed: tr.t('home.endpoints.per_request') },
    { method: 'GET', path: '/v1/reverse', purpose: tr.t('home.endpoints.reverse'), billed: tr.t('home.endpoints.per_request') },
  ]
}

/** The stages every suggest answer times in its `Server-Timing` header (SuggestAction). */
export const pipeline = ['parse', 'tier1', 'tier2', 'rank', 'format']

/* ------------------------------------------------------------------ */
/* Rex cinema-bento hero scene (<= 44 chars left / <= 28 chars right)  */
/* ------------------------------------------------------------------ */

export interface HeroLine {
  kind: 'prompt' | 'ok' | 'info' | 'dim' | 'badge'
  text: string
  html: string
  delay: string
  steps?: number
}

export interface HeroLogRow {
  text: string
  html: string
  delay: string
}

export interface HeroPhoneStep {
  icon: string
  instruction: string
  distance: string
  delay: string
}

export interface HeroScene {
  installCommand: string
  windowTitle: string
  leftTab: string
  rightTopTab: string
  rightBottomTab: string
  leftLines: HeroLine[]
  geojsonLines: HeroLogRow[]
  tileLines: HeroLogRow[]
  phoneQuery: string
  phoneEta: string
  phoneDistance: string
  phoneSteps: HeroPhoneStep[]
}

const HERO_LEFT_RAW: Array<{ kind: HeroLine['kind'], text: string, delay: string, mode: 'cli' | 'ts' | 'plain' }> = [
  { kind: 'prompt', text: 'curl api.mapshq.org/v1/suggest?q=1600+penn', delay: '0.15s', mode: 'cli' },
  { kind: 'ok', text: '200 OK · 11ms · tier1+tier2 · rooftop', delay: '0.85s', mode: 'plain' },
  { kind: 'info', text: '1600 Pennsylvania Ave NW, DC 20500', delay: '1.15s', mode: 'plain' },
  { kind: 'prompt', text: `geocode('1600 Pennsylvania Ave NW')`, delay: '1.5s', mode: 'ts' },
  { kind: 'ok', text: 'lat 38.8977 · lng -77.0365 · rel 0.97', delay: '2.2s', mode: 'plain' },
  { kind: 'prompt', text: `route([origin, unionStation], 'drive')`, delay: '2.6s', mode: 'ts' },
  { kind: 'ok', text: '2.9 km · 7 min · 4 steps · GeoJSON', delay: '3.3s', mode: 'plain' },
  { kind: 'prompt', text: `styles.mapshq({ theme: 'dark', key })`, delay: '3.65s', mode: 'ts' },
  { kind: 'dim', text: 'tiles.mapshq.org · 9ms · z15 vector', delay: '4.25s', mode: 'plain' },
  { kind: 'badge', text: 'Ready: search + route + tiles live', delay: '4.55s', mode: 'plain' },
]

const HERO_GEOJSON_RAW: Array<{ text: string, delay: string }> = [
  { text: '{"type":"Feature",', delay: '0.95s' },
  { text: ' "geometry":{', delay: '1.2s' },
  { text: '  "type":"Point",', delay: '1.45s' },
  { text: '  "coordinates":[', delay: '1.9s' },
  { text: '   -77.0365, 38.8977]},', delay: '2.25s' },
  { text: ' "properties":{', delay: '2.85s' },
  { text: '  "confidence":"rooftop",', delay: '3.15s' },
  { text: '  "route_min":7,', delay: '3.45s' },
  { text: '  "distance_km":2.9}}', delay: '3.75s' },
]

const HERO_TILES_RAW: Array<{ text: string, delay: string }> = [
  { text: 'GET /v1/suggest       11ms', delay: '0.9s' },
  { text: 'GET /v1/search        14ms', delay: '2.15s' },
  { text: 'GET /v1/directions    18ms', delay: '3.25s' },
  { text: 'GET /v1/styles/dark    9ms', delay: '3.95s' },
  { text: 'z15/9370/12534.mvt     6ms', delay: '4.2s' },
  { text: 'Server-Timing: tier1=2.1ms', delay: '4.45s' },
  { text: 'release: 2026-12 open-data', delay: '4.7s' },
]

export function heroSceneFor(tr: Translator): HeroScene {
  return {
    installCommand: 'bun add ts-maps',
    windowTitle: 'mapshq-api · session',
    leftTab: 'sdk + curl',
    rightTopTab: 'response.geojson',
    rightBottomTab: 'tiles.mapshq.org',
    leftLines: HERO_LEFT_RAW.map(line => ({
      kind: line.kind,
      text: line.text,
      html: line.mode === 'cli'
        ? highlightCli(line.text)
        : line.mode === 'ts'
          ? highlight(line.text)
          : highlightCli(line.text),
      delay: line.delay,
      steps: line.kind === 'prompt' ? Math.max(18, line.text.length) : undefined,
    })),
    geojsonLines: HERO_GEOJSON_RAW.map(row => ({
      text: row.text,
      html: highlightJson(row.text),
      delay: row.delay,
    })),
    tileLines: HERO_TILES_RAW.map(row => ({
      text: row.text,
      html: highlightCli(row.text),
      delay: row.delay,
    })),
    phoneQuery: '1600 Pennsylvania Ave NW',
    phoneEta: tr.t('home.rex.phone_eta'),
    phoneDistance: '2.9 km',
    phoneSteps: [
      {
        icon: 'i-hugeicons-arrow-turn-forward',
        instruction: tr.t('home.rex.phone_step_1'),
        distance: '350 m',
        delay: '1.2s',
      },
      {
        icon: 'i-hugeicons-arrow-up-02',
        instruction: tr.t('home.rex.phone_step_2'),
        distance: '1.8 km',
        delay: '2.0s',
      },
      {
        icon: 'i-hugeicons-location-check-01',
        instruction: tr.t('home.rex.phone_step_3'),
        distance: '2.9 km',
        delay: '2.8s',
      },
    ],
  }
}

/* ------------------------------------------------------------------ */
/* Zero-JS API Explorer (5 radio tabs)                                 */
/* ------------------------------------------------------------------ */

export interface ApiExplorerTab {
  id: string
  label: string
  filename: string
  endpoint: string
  summary: string
  codeHtml: string
  responseHtml: string
  href: string
}

const TAB_SNIPPETS = {
  geocoding: {
    code: `import { GazetteerGeocoder } from 'ts-maps/services'

const geocoder = new GazetteerGeocoder({
  baseUrl: 'https://api.mapshq.org/v1',
  headers: { 'X-MapsHQ-Key': key },
})

const [hit] = await geocoder.search(
  '1600 Pennsylvania Ave NW',
  { country: 'US', limit: 1 },
)`,
    response: `{
  "results": [
    {
      "text": "1600 Pennsylvania Ave NW, DC 20500",
      "center": { "lat": 38.8977, "lng": -77.0365 },
      "placeType": "address",
      "properties": {
        "confidence": "rooftop",
        "source": "us-nad"
      }
    }
  ]
}`,
  },
  autocomplete: {
    code: `curl -G 'https://api.mapshq.org/v1/suggest' \\
  --data-urlencode 'q=1600 penn' \\
  -d 'limit=5' -d 'session_token=3f0c2a9e' \\
  -H 'X-MapsHQ-Key: mapshq_pk_...'

# Complete the session on selection:
curl 'https://api.mapshq.org/v1/retrieve/mhq:addr:1600' \\
  -H 'X-MapsHQ-Key: mapshq_pk_...'`,
    response: `{
  "session": {
    "token": "3f0c2a9e",
    "billed": "1 session"
  },
  "serverTiming": "parse=0.4, tier1=2.1, tier2=4.2",
  "results": [
    {
      "text": "1600 Pennsylvania Ave NW, DC 20500",
      "relevance": 0.97
    }
  ]
}`,
  },
  routing: {
    code: `const params = new URLSearchParams({
  origin: '-77.0365,38.8977',
  destination: '-77.0063,38.8971',
  profile: 'driving',
})

const res = await fetch(
  \`https://api.mapshq.org/v1/directions?\${params}\`,
  { headers: { 'X-MapsHQ-Key': key } },
)
const route = await res.json()`,
    response: `{
  "routes": [
    {
      "distanceMeters": 2910,
      "durationSeconds": 420,
      "geometry": {
        "type": "LineString",
        "coordinates": [
          [-77.0365, 38.8977],
          [-77.0063, 38.8971]
        ]
      }
    }
  ]
}`,
  },
  tiles: {
    code: `import { Map, styles } from 'ts-maps'

const map = new Map('map', {
  center: [38.8977, -77.0365],
  zoom: 15,
  style: styles.mapshq({
    key: 'mapshq_pk_...',
    theme: 'dark',
  }),
})`,
    response: `{
  "tilejson": "3.0.0",
  "tiles": [
    "https://tiles.mapshq.org/v1/{z}/{x}/{y}.mvt"
  ],
  "glyphs": "https://api.mapshq.org/v1/fonts/{font}/{range}.pbf",
  "minzoom": 0,
  "maxzoom": 15
}`,
  },
  coverage: {
    code: `curl 'https://api.mapshq.org/v1/reverse?lat=52.517&lng=13.389' \\
  -H 'X-MapsHQ-Key: mapshq_pk_...'

# Inspect administrative boundaries at a point:
curl 'https://api.mapshq.org/v1/boundaries?lat=52.517&lng=13.389' \\
  -H 'X-MapsHQ-Key: mapshq_pk_...'`,
    response: `{
  "results": [
    {
      "text": "Unter den Linden 1, 10117 Berlin",
      "placeType": "address",
      "properties": {
        "country_code": "de",
        "confidence": "rooftop"
      }
    }
  ]
}`,
  },
}

export function apiExplorerTabsFor(tr: Translator): ApiExplorerTab[] {
  return [
    {
      id: 'geocoding',
      label: tr.t('home.rex.tabs.geocoding_label'),
      filename: 'geocode.ts',
      endpoint: 'GET /v1/search',
      summary: tr.t('home.rex.tabs.geocoding_summary'),
      codeHtml: highlight(TAB_SNIPPETS.geocoding.code),
      responseHtml: highlightJson(TAB_SNIPPETS.geocoding.response),
      href: '/features/geocoding',
    },
    {
      id: 'autocomplete',
      label: tr.t('home.rex.tabs.autocomplete_label'),
      filename: 'suggest.sh',
      endpoint: 'GET /v1/suggest',
      summary: tr.t('home.rex.tabs.autocomplete_summary'),
      codeHtml: highlightCli(TAB_SNIPPETS.autocomplete.code),
      responseHtml: highlightJson(TAB_SNIPPETS.autocomplete.response),
      href: '/features/autocomplete',
    },
    {
      id: 'routing',
      label: tr.t('home.rex.tabs.routing_label'),
      filename: 'directions.ts',
      endpoint: 'GET /v1/directions',
      summary: tr.t('home.rex.tabs.routing_summary'),
      codeHtml: highlight(TAB_SNIPPETS.routing.code),
      responseHtml: highlightJson(TAB_SNIPPETS.routing.response),
      href: '/features/directions',
    },
    {
      id: 'tiles',
      label: tr.t('home.rex.tabs.tiles_label'),
      filename: 'vector-style.ts',
      endpoint: 'GET /v1/styles/{style}.json',
      summary: tr.t('home.rex.tabs.tiles_summary'),
      codeHtml: highlight(TAB_SNIPPETS.tiles.code),
      responseHtml: highlightJson(TAB_SNIPPETS.tiles.response),
      href: '/features/vector-tiles',
    },
    {
      id: 'coverage',
      label: tr.t('home.rex.tabs.coverage_label'),
      filename: 'places-coverage.sh',
      endpoint: 'GET /v1/reverse',
      summary: tr.t('home.rex.tabs.coverage_summary'),
      codeHtml: highlightCli(TAB_SNIPPETS.coverage.code),
      responseHtml: highlightJson(TAB_SNIPPETS.coverage.response),
      href: '/coverage',
    },
  ]
}

/* ------------------------------------------------------------------ */
/* 3-up Workflow Highlights                                            */
/* ------------------------------------------------------------------ */

export interface WorkflowHighlight {
  id: string
  icon: string
  title: string
  body: string
  command: string
  terminalHtml: string
}

export function workflowHighlightsFor(tr: Translator): WorkflowHighlight[] {
  return [
    {
      id: 'install',
      icon: 'i-hugeicons-command-line',
      title: tr.t('home.rex.highlights.install_title'),
      body: tr.t('home.rex.highlights.install_body'),
      command: 'bun add ts-maps',
      terminalHtml: highlightCli(`$ bun add ts-maps\n+ ts-maps ready · autocomplete + tiles\n$ export MAPSHQ_KEY=mapshq_pk_...`),
    },
    {
      id: 'tiers',
      icon: 'i-hugeicons-dashboard-speed-01',
      title: tr.t('home.rex.highlights.tiers_title'),
      body: tr.t('home.rex.highlights.tiers_body'),
      command: `curl 'https://api.mapshq.org/v1/suggest?q=1600+penn' -H 'X-MapsHQ-Key: mapshq_pk_...'`,
      terminalHtml: highlightCli(`$ curl api.mapshq.org/v1/suggest?q=1600+penn\nServer-Timing: parse=0.4, tier1=2.1, tier2=4.2\n200 OK · confidence=rooftop · 11ms`),
    },
    {
      id: 'tiles',
      icon: 'i-hugeicons-maps',
      title: tr.t('home.rex.highlights.tiles_title'),
      body: tr.t('home.rex.highlights.tiles_body'),
      command: `curl 'https://api.mapshq.org/v1/styles/dark.json' -H 'X-MapsHQ-Key: mapshq_pk_...'`,
      terminalHtml: highlightCli(`$ curl api.mapshq.org/v1/styles/dark.json\ntiles.mapshq.org · global vector tiles\nlight + dark styles · glyphs + sprites`),
    },
  ]
}

/* ------------------------------------------------------------------ */
/* 6-Step SDK/CLI Workflow Accordion                                   */
/* ------------------------------------------------------------------ */

export interface DxPrimitive {
  id: string
  index: string
  title: string
  body: string
  stageLabel: string
  stageBadge: string
  codeHtml: string
  isDiff?: boolean
}

export function dxPrimitivesFor(tr: Translator): DxPrimitive[] {
  return [
    {
      id: 'step-install',
      index: '01',
      title: tr.t('home.rex.steps.s1_title'),
      body: tr.t('home.rex.steps.s1_body'),
      stageLabel: 'terminal',
      stageBadge: 'ts-maps',
      codeHtml: highlightCli(`$ bun add ts-maps\n$ export MAPSHQ_KEY=mapshq_pk_...\n# Works with Bun, Node, browsers, and plain curl`),
    },
    {
      id: 'step-session',
      index: '02',
      title: tr.t('home.rex.steps.s2_title'),
      body: tr.t('home.rex.steps.s2_body'),
      stageLabel: 'session.ts',
      stageBadge: '1 session',
      codeHtml: highlight(`const token = crypto.randomUUID()

const hits = await fetch(
  \`https://api.mapshq.org/v1/suggest?q=\${encodeURIComponent(q)}&session_token=\${token}\`,
  { headers: { 'X-MapsHQ-Key': key } },
).then(r => r.json())`),
    },
    {
      id: 'step-retrieve',
      index: '03',
      title: tr.t('home.rex.steps.s3_title'),
      body: tr.t('home.rex.steps.s3_body'),
      stageLabel: 'retrieve.json',
      stageBadge: 'rooftop',
      codeHtml: highlightJson(`{
  "id": "mhq:address:123456:1600",
  "text": "1600 Pennsylvania Avenue NW, Washington, DC 20500",
  "center": { "lat": 38.8977, "lng": -77.0365 },
  "properties": { "confidence": "rooftop", "postcode": "20500" }
}`),
    },
    {
      id: 'step-route',
      index: '04',
      title: tr.t('home.rex.steps.s4_title'),
      body: tr.t('home.rex.steps.s4_body'),
      stageLabel: 'route.ts',
      stageBadge: 'GeoJSON',
      codeHtml: highlight(`const dir = await fetch(
  'https://api.mapshq.org/v1/directions?origin=-77.0365,38.8977&destination=-77.0063,38.8971',
  { headers: { 'X-MapsHQ-Key': key } },
).then(r => r.json())

map.addRoute(dir.routes[0].geometry)`),
    },
    {
      id: 'step-style',
      index: '05',
      title: tr.t('home.rex.steps.s5_title'),
      body: tr.t('home.rex.steps.s5_body'),
      stageLabel: 'style.diff',
      stageBadge: 'tiles.mapshq.org',
      isDiff: true,
      codeHtml: highlightDiff([
        { kind: 'ctx', lineNumber: '1', code: `import { Map, styles } from 'ts-maps'` },
        { kind: 'del', lineNumber: '2', code: `const style = 'https://legacy-tiles.example/style.json'` },
        { kind: 'add', lineNumber: '2', code: `const style = styles.mapshq({ key, theme: 'auto' })` },
        { kind: 'ctx', lineNumber: '3', code: `const map = new Map('map', { style, zoom: 14 })` },
      ]),
    },
    {
      id: 'step-verify',
      index: '06',
      title: tr.t('home.rex.steps.s6_title'),
      body: tr.t('home.rex.steps.s6_body'),
      stageLabel: 'verify.sh',
      stageBadge: 'batch 100k',
      codeHtml: highlightCli(`$ curl -X POST 'https://api.mapshq.org/v1/verify' \\\n  -H 'X-MapsHQ-Key: mapshq_sk_...' \\\n  -d '{"text":"1600 Pennsylvania Ave NW, DC 20500"}'\n# Returns verified fields, confidence, and open-data credit`),
    },
  ]
}

/* ------------------------------------------------------------------ */
/* Core Pillars (4x2 Breathing-Room Icon Grid)                         */
/* ------------------------------------------------------------------ */

export interface CorePillar {
  icon: string
  title: string
  body: string
}

export function corePillarsFor(tr: Translator): CorePillar[] {
  return [
    { icon: 'i-hugeicons-open-source', title: tr.t('home.rex.pillars.open_title'), body: tr.t('home.rex.pillars.open_body') },
    { icon: 'i-hugeicons-dashboard-speed-01', title: tr.t('home.rex.pillars.speed_title'), body: tr.t('home.rex.pillars.speed_body') },
    { icon: 'i-hugeicons-maps', title: tr.t('home.rex.pillars.tiles_title'), body: tr.t('home.rex.pillars.tiles_body') },
    { icon: 'i-hugeicons-route-01', title: tr.t('home.rex.pillars.routing_title'), body: tr.t('home.rex.pillars.routing_body') },
    { icon: 'i-hugeicons-key-01', title: tr.t('home.rex.pillars.keys_title'), body: tr.t('home.rex.pillars.keys_body') },
    { icon: 'i-hugeicons-timer-01', title: tr.t('home.rex.pillars.sessions_title'), body: tr.t('home.rex.pillars.sessions_body') },
    { icon: 'i-hugeicons-git-branch', title: tr.t('home.rex.pillars.contract_title'), body: tr.t('home.rex.pillars.contract_body') },
    { icon: 'i-hugeicons-shield-01', title: tr.t('home.rex.pillars.errors_title'), body: tr.t('home.rex.pillars.errors_body') },
  ]
}

/* ------------------------------------------------------------------ */
/* FAQs + Schema.org JSON-LD helpers                                   */
/* ------------------------------------------------------------------ */

export interface HomeFaq {
  question: string
  answer: string
}

export function homeFaqsFor(tr: Translator): HomeFaq[] {
  return [
    { question: tr.t('home.rex.faq.q1'), answer: tr.t('home.rex.faq.a1') },
    { question: tr.t('home.rex.faq.q2'), answer: tr.t('home.rex.faq.a2') },
    { question: tr.t('home.rex.faq.q3'), answer: tr.t('home.rex.faq.a3') },
    { question: tr.t('home.rex.faq.q4'), answer: tr.t('home.rex.faq.a4') },
    { question: tr.t('home.rex.faq.q5'), answer: tr.t('home.rex.faq.a5') },
  ]
}

/** Schema.org WebSite entry for the homepage JSON-LD graph. */
export function webSiteData(): Record<string, unknown> {
  return {
    '@type': 'WebSite',
    'name': 'MapsHQ',
    'url': siteUrl(),
  }
}

/** Schema.org FAQPage built from the exact same Q&As rendered in `<details>`. */
export function faqPageData(faqs: HomeFaq[]): Record<string, unknown> {
  return {
    '@type': 'FAQPage',
    'mainEntity': faqs.map(item => ({
      '@type': 'Question',
      'name': item.question,
      'acceptedAnswer': {
        '@type': 'Answer',
        'text': item.answer,
      },
    })),
  }
}
