/**
 * MapsHQ Model Context Protocol (MCP) JSON-RPC 2.0 server (#189).
 *
 * Exposes 13 strictly-typed geocoding, verification, bulk, routing, and lookup
 * tools over both stdio (local agent use) and hosted Streamable HTTP (`POST /v1/mcp`).
 */

import type { MapsHQClient, VerifyParams } from '@mapshq/sdk'

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number, message: string, data?: unknown }
}

/** One postal address to verify, as `POST /v1/verify` reads it. */
const VERIFY_PROPERTIES = {
  line: { type: 'string', description: 'Street and house number as written locally, e.g. "1 Main St" or "Unter den Linden 1"' },
  unit: { type: 'string', description: 'Apartment, suite or unit' },
  city: { type: 'string' },
  region: { type: 'string', description: 'State, province or region' },
  postalCode: { type: 'string' },
  country: { type: 'string', description: 'ISO 3166-1 alpha-2 country code' },
}

/** The address in a tool call's arguments; throws naming the required part that is missing. */
function verifyParams(args: Record<string, unknown>, where: string): VerifyParams {
  const text = (name: string): string | undefined => (typeof args[name] === 'string' && args[name].trim()) || undefined
  const required = (name: string): string => {
    const value = text(name)
    if (!value) throw new Error(`${where} requires ${name}`)
    return value
  }
  const [unit, region, country] = [text('unit'), text('region'), text('country')]
  return {
    line: required('line'),
    city: required('city'),
    postalCode: required('postalCode'),
    ...(unit ? { unit } : {}),
    ...(region ? { region } : {}),
    ...(country ? { country } : {}),
  }
}

export const MCP_TOOLS = [
  {
    name: 'geocode',
    description: 'Resolve a free-text address or place query to coordinates, structured components, confidence, and source attribution.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Address or place query string' },
        countries: { type: 'array', items: { type: 'string' }, description: 'Optional ISO 3166-1 alpha-2 country codes' },
        types: { type: 'array', items: { type: 'string' }, description: 'Optional place types filter (address, street, place, district, region, country, postcode, poi)' },
        categories: { type: 'array', items: { type: 'string' }, description: 'Optional POI category filter (e.g. coffee, pharmacy)' },
        limit: { type: 'integer', minimum: 1, maximum: 10 },
        language: { type: 'string' },
      },
    },
  },
  {
    name: 'retrieve_place',
    description: 'Fetch full structured coordinates, components, and metadata for a place ID returned by suggest_addresses or geocode.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Stable MapsHQ place identifier (e.g. mhq:adr:... or mhq:poi:...)' },
        language: { type: 'string' },
      },
    },
  },
  {
    name: 'reverse_geocode',
    description: 'Find the nearest address or place for a WGS84 latitude/longitude coordinate.',
    inputSchema: {
      type: 'object',
      required: ['lat', 'lng'],
      properties: {
        lat: { type: 'number', minimum: -90, maximum: 90 },
        lng: { type: 'number', minimum: -180, maximum: 180 },
        radius: { type: 'number', minimum: 1, maximum: 1000 },
        language: { type: 'string' },
      },
    },
  },
  {
    name: 'verify_address',
    description: 'Verify and normalize a structured postal address and report deliverability and corrections.',
    inputSchema: {
      type: 'object',
      required: ['line', 'city', 'postalCode'],
      properties: VERIFY_PROPERTIES,
    },
  },
  {
    name: 'suggest_addresses',
    description: 'Return typeahead address suggestions for a partial user input prefix.',
    inputSchema: {
      type: 'object',
      required: ['prefix'],
      properties: {
        prefix: { type: 'string', description: 'Partial address input' },
        countries: { type: 'array', items: { type: 'string' } },
        types: { type: 'array', items: { type: 'string' }, description: 'Optional place types filter (address, street, place, district, region, country, postcode, poi)' },
        categories: { type: 'array', items: { type: 'string' }, description: 'Optional POI category filter (e.g. coffee, pharmacy)' },
        limit: { type: 'integer', minimum: 1, maximum: 10 },
        language: { type: 'string' },
      },
    },
  },
  {
    name: 'bulk_geocode',
    description: 'Synchronously forward- or reverse-geocode up to 50 queries or coordinates in a single call, returning results in input order.',
    inputSchema: {
      type: 'object',
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          description: 'Array of free-text query strings or { q?, lat?, lng?, countries?, limit?, types?, categories? } objects',
          items: {
            oneOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: {
                  q: { type: 'string' },
                  lat: { type: 'number' },
                  lng: { type: 'number' },
                  countries: { type: 'array', items: { type: 'string' } },
                  types: { type: 'array', items: { type: 'string' } },
                  categories: { type: 'array', items: { type: 'string' } },
                  limit: { type: 'integer', minimum: 1, maximum: 10 },
                  language: { type: 'string' },
                },
              },
            ],
          },
        },
        countries: { type: 'array', items: { type: 'string' } },
        language: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 10 },
      },
    },
  },
  {
    name: 'bulk_verify',
    description: 'Synchronously verify and normalize up to 50 structured postal addresses with deliverability verdicts in a single call.',
    inputSchema: {
      type: 'object',
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: { type: 'object', required: ['line', 'city', 'postalCode'], properties: VERIFY_PROPERTIES },
        },
        countries: { type: 'array', items: { type: 'string' } },
        language: { type: 'string' },
      },
    },
  },
  {
    name: 'directions',
    description: 'Compute driving, walking, or cycling turn-by-turn directions between two or more lat/lng waypoints.',
    inputSchema: {
      type: 'object',
      required: ['waypoints'],
      properties: {
        waypoints: {
          type: 'array',
          minItems: 2,
          items: { type: 'object', required: ['lat', 'lng'], properties: { lat: { type: 'number' }, lng: { type: 'number' } } },
        },
        profile: { type: 'string', enum: ['driving', 'walking', 'cycling'] },
        alternatives: { type: 'boolean' },
        language: { type: 'string' },
      },
    },
  },
  {
    name: 'isochrone',
    description: 'Compute reachable travel-time or distance polygons from a center point.',
    inputSchema: {
      type: 'object',
      required: ['lat', 'lng', 'contours'],
      properties: {
        lat: { type: 'number', minimum: -90, maximum: 90 },
        lng: { type: 'number', minimum: -180, maximum: 180 },
        contours: { type: 'array', items: { type: 'number' }, description: 'Contour thresholds (minutes or meters)' },
        profile: { type: 'string', enum: ['driving', 'walking', 'cycling'] },
        contourMetric: { type: 'string', enum: ['time', 'distance'] },
      },
    },
  },
  {
    name: 'elevation',
    description: 'Look up Copernicus DEM surface elevation in meters for one or more lat/lng coordinates.',
    inputSchema: {
      type: 'object',
      required: ['points'],
      properties: {
        points: {
          type: 'array',
          minItems: 1,
          items: { type: 'object', required: ['lat', 'lng'], properties: { lat: { type: 'number' }, lng: { type: 'number' } } },
        },
      },
    },
  },
  {
    name: 'lookup_timezone',
    description: 'Return the IANA timezone, UTC offset, and DST status at a WGS84 latitude/longitude.',
    inputSchema: {
      type: 'object',
      required: ['lat', 'lng'],
      properties: {
        lat: { type: 'number', minimum: -90, maximum: 90 },
        lng: { type: 'number', minimum: -180, maximum: 180 },
      },
    },
  },
  {
    name: 'lookup_boundaries',
    description: 'Return the containing administrative boundaries (country, region, locality) at a coordinate.',
    inputSchema: {
      type: 'object',
      required: ['lat', 'lng'],
      properties: {
        lat: { type: 'number', minimum: -90, maximum: 90 },
        lng: { type: 'number', minimum: -180, maximum: 180 },
        levels: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'ip_geolocate',
    description: 'Geolocate an IPv4 or IPv6 address to city, region, country, and approximate coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        address: { type: 'string', description: 'Optional IPv4/IPv6 address (defaults to caller IP)' },
      },
    },
  },
] as const

/** The answer to a message, or `null` for a notification, which must not be answered. */
export async function handleMcpRequest(rpc: JsonRpcRequest, client: MapsHQClient): Promise<JsonRpcResponse | null> {
  if (rpc.id === undefined)
    return null
  const id = rpc.id

  if (rpc.method === 'ping')
    return { jsonrpc: '2.0', id, result: {} }

  if (rpc.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        serverInfo: { name: 'mapshq-mcp', version: '0.1.0' },
        capabilities: { tools: {} },
      },
    }
  }

  if (rpc.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    }
  }

  if (rpc.method === 'tools/call') {
    const name = String(rpc.params?.name ?? '')
    const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>

    try {
      let data: unknown
      if (name === 'geocode') {
        const query = String(args.query ?? '').trim()
        if (!query) throw new Error('geocode requires a non-empty query')
        data = await client.search({
          q: query,
          countries: Array.isArray(args.countries) ? args.countries.map(String) : undefined,
          types: Array.isArray(args.types) ? args.types.map(String) : undefined,
          categories: Array.isArray(args.categories) ? args.categories.map(String) : undefined,
          limit: typeof args.limit === 'number' ? args.limit : 5,
          language: typeof args.language === 'string' ? args.language : undefined,
        })
      }
      else if (name === 'retrieve_place') {
        const placeId = String(args.id ?? '').trim()
        if (!placeId) throw new Error('retrieve_place requires a non-empty id')
        data = await client.retrieve(placeId, {
          language: typeof args.language === 'string' ? args.language : undefined,
        })
      }
      else if (name === 'reverse_geocode') {
        const lat = Number(args.lat)
        const lng = Number(args.lng)
        if (!Number.isFinite(lat) || !Number.isFinite(lng))
          throw new Error('reverse_geocode requires finite lat and lng')
        data = await client.reverse({
          lat,
          lng,
          radius: typeof args.radius === 'number' ? args.radius : undefined,
          language: typeof args.language === 'string' ? args.language : undefined,
        })
      }
      else if (name === 'verify_address') {
        data = await client.verify(verifyParams(args, 'verify_address'))
      }
      else if (name === 'suggest_addresses') {
        const prefix = String(args.prefix ?? '').trim()
        if (!prefix) throw new Error('suggest_addresses requires a non-empty prefix')
        data = await client.suggest({
          q: prefix,
          countries: Array.isArray(args.countries) ? args.countries.map(String) : undefined,
          types: Array.isArray(args.types) ? args.types.map(String) : undefined,
          categories: Array.isArray(args.categories) ? args.categories.map(String) : undefined,
          limit: typeof args.limit === 'number' ? args.limit : 5,
          language: typeof args.language === 'string' ? args.language : undefined,
        })
      }
      else if (name === 'bulk_geocode') {
        const items = Array.isArray(args.items) ? args.items : []
        if (items.length === 0) throw new Error('bulk_geocode requires a non-empty items array')
        data = await client.bulkGeocode({
          items: items as Array<string | Record<string, unknown>>,
          countries: Array.isArray(args.countries) ? args.countries.map(String) : undefined,
          language: typeof args.language === 'string' ? args.language : undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        })
      }
      else if (name === 'bulk_verify') {
        const items = Array.isArray(args.items) ? args.items : []
        if (items.length === 0) throw new Error('bulk_verify requires a non-empty items array')
        data = await client.bulkVerify({
          items: items.map((item, i) => verifyParams(item && typeof item === 'object' ? item as Record<string, unknown> : {}, `bulk_verify items[${i}]`)),
          countries: Array.isArray(args.countries) ? args.countries.map(String) : undefined,
          language: typeof args.language === 'string' ? args.language : undefined,
        })
      }
      else if (name === 'directions') {
        const rawWps = Array.isArray(args.waypoints) ? args.waypoints : []
        if (rawWps.length < 2) throw new Error('directions requires at least 2 waypoints')
        const waypoints = rawWps.map((w) => {
          const obj = w as { lat?: unknown, lng?: unknown }
          return { lat: Number(obj.lat), lng: Number(obj.lng) }
        })
        data = await client.directions({
          waypoints,
          profile: (args.profile === 'walking' || args.profile === 'cycling' ? args.profile : 'driving'),
          alternatives: Boolean(args.alternatives),
          language: typeof args.language === 'string' ? args.language : undefined,
        })
      }
      else if (name === 'isochrone') {
        const lat = Number(args.lat)
        const lng = Number(args.lng)
        const contours = Array.isArray(args.contours) ? args.contours.map(Number).filter(Number.isFinite) : []
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || contours.length === 0)
          throw new Error('isochrone requires finite lat, lng, and non-empty contours[]')
        data = await client.isochrone({
          center: { lat, lng },
          contours,
          profile: (args.profile === 'walking' || args.profile === 'cycling' ? args.profile : 'driving'),
          contourMetric: args.contourMetric === 'distance' ? 'distance' : 'time',
        })
      }
      else if (name === 'elevation') {
        const rawPts = Array.isArray(args.points) ? args.points : []
        if (rawPts.length === 0) throw new Error('elevation requires non-empty points[]')
        const points = rawPts.map((p) => {
          const obj = p as { lat?: unknown, lng?: unknown }
          return { lat: Number(obj.lat), lng: Number(obj.lng) }
        })
        data = await client.elevation({ points })
      }
      else if (name === 'lookup_timezone') {
        const lat = Number(args.lat)
        const lng = Number(args.lng)
        if (!Number.isFinite(lat) || !Number.isFinite(lng))
          throw new Error('lookup_timezone requires finite lat and lng')
        data = await client.timezone(lat, lng)
      }
      else if (name === 'lookup_boundaries') {
        const lat = Number(args.lat)
        const lng = Number(args.lng)
        if (!Number.isFinite(lat) || !Number.isFinite(lng))
          throw new Error('lookup_boundaries requires finite lat and lng')
        data = await client.boundaries(lat, lng, {
          levels: Array.isArray(args.levels) ? args.levels.map(String) : undefined,
        })
      }
      else if (name === 'ip_geolocate') {
        const address = typeof args.address === 'string' && args.address.trim() ? args.address.trim() : undefined
        data = await client.ip(address)
      }
      else {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        }
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data) }],
          structuredContent: data,
        },
      }
    }
    catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      }
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${rpc.method}` },
  }
}
