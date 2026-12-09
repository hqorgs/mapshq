/**
 * The `/v1` query parameters, as the OpenAPI document shows them (#65).
 *
 * The generator (`buddy generate:openapi-spec`) documents an action's inputs
 * from its `validations`. The shared parameters are parsed in
 * app/Search/params.ts, app/Search/Session.ts, app/Search/Lookup/include.ts
 * and app/Search/debug.ts, which own the formats and the `invalid_parameter`
 * messages; the entries here only say what each one is for. Their rules
 * accept any text, so the parsers remain the one place a value is judged and
 * a request is refused exactly as before.
 *
 * An action picks the names it reads with {@link documentedParams}, so its
 * document lists what it takes and nothing it ignores.
 */

import { config } from '@stacksjs/config'
import { schema } from '@stacksjs/validation/runtime'
import { INCLUDES } from './Lookup/include'
import { RESULT_TYPES } from './params'

interface ParamDoc {
  description: string
  example?: string
}

function docs(): Record<string, ParamDoc> {
  const { maxCountries, maxLimit, defaultLimit } = config.mapshq.params
  const { defaultRadiusMeters, maxRadiusMeters } = config.mapshq.reverse
  return {
    proximity: {
      description: 'Rank results near this point: `lat,lng` in decimal degrees, or `ip` for the city the caller\'s address is in (no bias when it cannot be placed). Send either `proximity` or `lat` and `lng`, not both.',
      example: '48.8566,2.3522',
    },
    lat: {
      description: 'Latitude of the proximity point, from -90 to 90, sent with `lng` (the Gazetteer form of `proximity`).',
      example: '48.8566',
    },
    lng: {
      description: 'Longitude of the proximity point, from -180 to 180, sent with `lat`.',
      example: '2.3522',
    },
    bbox: {
      description: 'Only results inside this box: `west,south,east,north` in decimal degrees. West greater than east is a box across the antimeridian.',
      example: '2.22,48.81,2.47,48.90',
    },
    countries: {
      description: `Only results in these countries: comma-separated ISO 3166-1 alpha-2 codes, at most ${maxCountries}, each one MapsHQ covers (\`GET /v1/attribution\` lists them). Without it, the caller's country is a soft bias, never a filter.`,
      example: 'FR,BE',
    },
    language: {
      description: 'A BCP 47 language tag for display names in bilingual regions.',
      example: 'fr',
    },
    types: {
      description: `Only these result types: a comma-separated subset of ${RESULT_TYPES.map(t => `\`${t}\``).join(', ')}. \`poi\` is accepted only where the active release serves points of interest.`,
      example: 'address,street',
    },
    categories: {
      description: 'Only points of interest in these categories, comma-separated, at most 10 (`GET /v1/categories` lists them). Implies `types=poi`.',
      example: 'coffee,pharmacy',
    },
    limit: {
      description: `Most results to return, an integer from 1 to ${maxLimit}. Default ${defaultLimit}.`,
      example: '5',
    },
    session_token: {
      description: 'A UUID v4 the client generates for each typing session. Suggest calls and the retrieve that ends them bill as one session; without it each call bills as a request.',
      example: '2f1c6c1e-7d3a-4b8e-9a51-0c2d6f4b8e10',
    },
    include: {
      description: `Extra properties on each result: a comma-separated list of ${INCLUDES.map(i => `\`${i}\``).join(', ')}.`,
      example: 'timezone',
    },
    debug: {
      description: '`1` or `true` adds the ranking breakdown (`debug`) to the answer. Honoured only for keys with the `debug` scope and for the dashboard playground; ignored otherwise.',
      example: '1',
    },
    radius: {
      description: `How far from the point to look for address points, in metres, from 1 to ${maxRadiusMeters}. Default ${defaultRadiusMeters}.`,
      example: '75',
    },
    format: {
      description: 'Response wire format: `json` (default MapsHQ envelope) or `geojson` (RFC 7946 FeatureCollection with `application/geo+json`).',
      example: 'geojson',
    },
    fields: {
      description: 'Comma-separated result fields to keep (`id,text,center,bbox,placeType,relevance,properties` or `properties.<name>`), trimming response payloads.',
      example: 'id,text,center,properties.postcode',
    },
  }
}

export type DocumentedParam = 'proximity' | 'lat' | 'lng' | 'bbox' | 'countries' | 'language' | 'types' | 'categories' | 'limit' | 'session_token' | 'include' | 'debug' | 'radius' | 'format' | 'fields'

/** `validations` entries for the named parameters: any text, with a description and an example. */
export function documentedParams(...names: DocumentedParam[]): Record<string, { rule: ReturnType<typeof schema.string>, message: string, description: string, example?: string }> {
  const all = docs()
  const out: Record<string, { rule: ReturnType<typeof schema.string>, message: string, description: string, example?: string }> = {}
  for (const name of names) {
    const doc = all[name]!
    out[name] = { rule: schema.string(), message: `${name} must be text.`, description: doc.description, ...(doc.example !== undefined ? { example: doc.example } : {}) }
  }
  return out
}

