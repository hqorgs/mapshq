/**
 * MapsHQ Model Context Protocol (MCP) JSON-RPC 2.0 server (#189).
 *
 * Exposes four strictly-typed geocoding tools over both stdio (local agent use)
 * and hosted Streamable HTTP (`POST /v1/mcp`):
 *   - `geocode`
 *   - `reverse_geocode`
 *   - `verify_address`
 *   - `suggest_addresses`
 */

import type { MapsHQClient } from '../../sdk/src/index'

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
        limit: { type: 'integer', minimum: 1, maximum: 10 },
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
      required: ['country'],
      properties: {
        address: { type: 'string' },
        street: { type: 'string' },
        house_number: { type: 'string' },
        unit: { type: 'string' },
        city: { type: 'string' },
        state: { type: 'string' },
        postcode: { type: 'string' },
        country: { type: 'string', description: 'ISO 3166-1 alpha-2 country code' },
      },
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
        limit: { type: 'integer', minimum: 1, maximum: 10 },
        language: { type: 'string' },
      },
    },
  },
] as const

export async function handleMcpRequest(rpc: JsonRpcRequest, client: MapsHQClient): Promise<JsonRpcResponse> {
  const id = rpc.id ?? null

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
          limit: typeof args.limit === 'number' ? args.limit : 5,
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
        const country = String(args.country ?? '').trim()
        if (!country) throw new Error('verify_address requires country')
        data = await client.verify({
          country,
          address: typeof args.address === 'string' ? args.address : undefined,
          street: typeof args.street === 'string' ? args.street : undefined,
          house_number: typeof args.house_number === 'string' ? args.house_number : undefined,
          unit: typeof args.unit === 'string' ? args.unit : undefined,
          city: typeof args.city === 'string' ? args.city : undefined,
          state: typeof args.state === 'string' ? args.state : undefined,
          postcode: typeof args.postcode === 'string' ? args.postcode : undefined,
        })
      }
      else if (name === 'suggest_addresses') {
        const prefix = String(args.prefix ?? '').trim()
        if (!prefix) throw new Error('suggest_addresses requires a non-empty prefix')
        data = await client.suggest({
          q: prefix,
          countries: Array.isArray(args.countries) ? args.countries.map(String) : undefined,
          limit: typeof args.limit === 'number' ? args.limit : 5,
          language: typeof args.language === 'string' ? args.language : undefined,
        })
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
