/**
 * What the homepage shows (#115), computed from the files that decide it so
 * the page never types a number in:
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
import matrixJson from '../../database/data/coverage-matrix.json'
import { mapshqPlans } from './compare'
import shapesJson from './country-shapes.json'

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
/* Samples                                                             */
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

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/*
 * The colour classes below are also written out in resources/views/index.stx,
 * which is what makes ts-css generate them: its scanner reads views, not this
 * file.
 */
const KEY = 'text-fg'
const STRING = 'text-accent'
const LITERAL = 'text-fg-muted'
const PUNCTUATION = 'text-fg-soft'

const span = (cls: string, text: string): string => `<span class="${cls}">${escapeHtml(text)}</span>`

/** JSON as HTML: keys, strings, literals and punctuation each in their own colour. */
function highlightJson(json: string): string {
  return json.replace(/("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?|null|true|false)|([{}[\],])/g, (_, text: string | undefined, colon: string | undefined, literal: string | undefined, mark: string | undefined) => {
    if (text !== undefined)
      return colon === undefined ? span(STRING, text) : span(KEY, text) + span(PUNCTUATION, colon)
    if (literal !== undefined)
      return span(LITERAL, literal)
    return span(PUNCTUATION, mark ?? '')
  })
}

/** A shell command or TypeScript as HTML: quoted strings stand out, the rest stays plain. */
function highlightCode(code: string): string {
  return code.split(/('(?:[^'\\]|\\.)*')/).map((part, i) => i % 2 === 1 ? span(STRING, part) : span(KEY, part)).join('')
}

export const samples = {
  requestHtml: highlightCode(REQUEST),
  responseHtml: highlightJson(RESPONSE),
  tsMapsHtml: highlightCode(TS_MAPS),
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
