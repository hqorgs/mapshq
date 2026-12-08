import type { SourceCredit } from '../../Search/attribution'
import type { ActiveRelease } from '../../Search/runtime'
import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { BOUNDARY_DATASET } from '../../Data/Boundaries'
import { IP_DATASETS } from '../../Data/Ip/datasets'
import { TIMEZONE_DATASET } from '../../Data/Timezones'
import { creditLine, groupByCountry } from '../../Search/attribution'
import { boundaryLookup } from '../../Search/Lookup/BoundaryLookup'
import { ipLookup } from '../../Search/Lookup/IpLookup'
import { timezoneLookup } from '../../Search/Lookup/TimezoneLookup'
import { parseCountries } from '../../Search/params'
import { activeRelease, sourceCredits } from '../../Search/runtime'
import { invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { keptTileset } from '../../Tiles/tilejson'
import { TILEQUERY_DATASET } from '../../Tiles/tilequery'

const MAX_RESPONSE_CACHE = 64
let cachedReleaseRef: ActiveRelease | null | undefined
let cachedCreditsRef: Map<string, SourceCredit> | undefined
const responseCache = new Map<string, { body: string, etag: string }>()

function cachedAttributionBody(
  release: ActiveRelease | null,
  credits: Map<string, SourceCredit>,
  countries: readonly string[] | undefined,
  format: 'json' | 'text',
): { body: string, etag: string } {
  if (release !== cachedReleaseRef || credits !== cachedCreditsRef) {
    responseCache.clear()
    cachedReleaseRef = release
    cachedCreditsRef = credits
  }
  // The planet build changes apart from the release, so it is part of the key.
  const tiles = config.mapshq.tiles.query.key ? `tiles=${keptTileset() ?? ''}` : ''
  // So do the IP (#157), timezone (#154) and boundary (#155) indexes when loaded or swapped.
  const ip = `ip=${ipLookup()?.info.release ?? ''}`
  const tz = `tz=${timezoneLookup()?.version ?? ''}`
  const bnd = `bnd=${boundaryLookup()?.version ?? ''}`
  const key = `${format}:${countries ? [...countries].sort().join(',') : '*'}:${tiles}:${ip}:${tz}:${bnd}`
  const hit = responseCache.get(key)
  if (hit)
    return hit

  const present = release?.sources ?? new Set<string>()
  const grouped = groupByCountry(credits.values(), { present, ...(release?.dates ? { dates: release.dates } : {}), ...(countries ? { countries } : {}) })
  const text = creditLine(grouped.flatMap(c => c.sources.map(s => s.slug)), credits, release?.dates)
  const body = format === 'text'
    ? text
    : JSON.stringify({ release: release?.id ?? null, attribution: text, countries: grouped, datasets: releaseDatasets() })
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
  const entry = { body, etag }
  if (responseCache.size >= MAX_RESPONSE_CACHE) {
    const oldest = responseCache.keys().next().value
    if (oldest !== undefined)
      responseCache.delete(oldest)
  }
  responseCache.set(key, entry)
  return entry
}

/**
 * Datasets the release serves besides the address sources, each with its own
 * endpoint: the timezone index (#154), the boundary index (#155) and, where
 * tilequery is configured, the planet tiles it reads (#168; `version` is the
 * planet build once one has been read), and the IP databases behind
 * `/v1/ip` once one is installed (#157; `version` is each one's release in
 * the database). Not in
 * `countries`, which describes each country's address data.
 */
function releaseDatasets(): Array<Record<string, string>> {
  const datasets: Array<Record<string, string>> = []
  const timezones = timezoneLookup()
  if (timezones) {
    const { slug, name, licenseSpdx, licenseUrl, attribution, url } = TIMEZONE_DATASET
    datasets.push({ slug, name, version: timezones.version, endpoint: '/v1/timezone', licenseSpdx, licenseUrl, attribution, url })
  }
  const boundaries = boundaryLookup()
  if (boundaries) {
    const { slug, name, licenseSpdx, licenseUrl, attribution, url } = BOUNDARY_DATASET
    datasets.push({ slug, name, version: boundaries.version, endpoint: '/v1/boundaries', licenseSpdx, licenseUrl, attribution, url })
  }
  if (config.mapshq.tiles.query.key) {
    const { slug, name, licenseSpdx, licenseUrl, attribution, url } = TILEQUERY_DATASET
    const version = keptTileset()
    datasets.push({ slug, name, ...(version ? { version } : {}), endpoint: '/v1/tilequery/{lng},{lat}', licenseSpdx, licenseUrl, attribution, url })
  }
  const ip = ipLookup()
  for (const source of ip?.info.sources ?? []) {
    const dataset = IP_DATASETS[source.dataset]
    if (!dataset || datasets.some(d => d.slug === dataset.slug))
      continue
    const { slug, name, licenseSpdx, licenseUrl, attribution, url } = dataset
    datasets.push({ slug, name, version: source.version, endpoint: '/v1/ip', licenseSpdx, licenseUrl, attribution, url })
  }
  return datasets
}

/**
 * `GET /v1/attribution` (#44): the credit lines for the data behind the
 * active release, grouped by country, with each source's licence.
 *
 * Only sources the release was built from are listed. `countries` narrows
 * the list; `format=text` answers the compact one-line form for a map corner
 * or a form footer. Credits come from `DataSource`, so an edited credit line
 * shows here without a rebuild. Responses are cacheable and carry an ETag
 * over the body, so a cache revalidates cheaply once a release or a credit
 * line changes.
 */
export default new Action({
  name: 'AttributionAction',
  description: 'Credit lines and licences for the data behind the active release',
  method: 'GET',

  responses: {
    200: { description: 'Credits by country (`{ release, attribution, countries, datasets }`), or one line with `format=text`; `datasets` lists worldwide datasets with their own endpoint, such as the timezone and boundary indexes' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
    ...problemResponses('invalid_parameter', 'internal_error'),
  },
  responseHeaders: {
    'ETag': { description: 'Validator over the body' },
    'X-MapsHQ-Release': { description: 'The data release the credits describe' },
  },

  async handle(request) {
    try {
      const get = (name: string) => request.get(name) as string | null | undefined
      const countries = parseCountries(get, { covered: config.mapshq.countries, maxCountries: config.mapshq.params.maxCountries })
      const format = String(get('format') ?? 'json').trim().toLowerCase() || 'json'
      if (format !== 'json' && format !== 'text')
        throw invalidParameter('format', 'format must be json or text')

      const release = activeRelease()
      const credits = await sourceCredits()
      const { body, etag } = cachedAttributionBody(release, credits, countries, format)
      const headers = new Headers({
        'Content-Type': format === 'text' ? 'text/plain; charset=utf-8' : 'application/json',
        'Cache-Control': 'public, max-age=3600',
        'ETag': etag,
        'Vary': 'Accept-Encoding',
      })
      if (release)
        headers.set('X-MapsHQ-Release', release.id)
      const inm = request.headers.get('if-none-match')
      if (inm) {
        const matched = inm.trim() === '*' || inm.split(',').some(tag => tag.trim().replace(/^W\//i, '') === etag)
        if (matched)
          return new Response(null, { status: 304, headers })
      }
      return new Response(body, { status: 200, headers })
    }
    catch (error) {
      // The router's id: the client's `X-Request-Id` when well-formed, else its own (#63).
      return problemResponse(error, getTraceId())
    }
  },
})
