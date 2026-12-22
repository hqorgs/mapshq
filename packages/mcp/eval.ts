#!/usr/bin/env bun
/**
 * Fixed MCP tool evaluation harness (#189): verifies tool discovery, schema
 * compliance, dispatch accuracy across all 13 MapsHQ MCP tools, and graceful
 * error handling for invalid inputs.
 */

import { createClient } from '../sdk/src/index'
import { handleMcpRequest, MCP_TOOLS } from './src/server'

export interface McpEvalCase {
  name: string
  tool: string
  args: Record<string, unknown>
  expectError?: boolean
  expectedPath: string
}

export const MCP_EVAL_CASES: McpEvalCase[] = [
  { name: 'geocode Berlin landmark', tool: 'geocode', args: { query: 'Brandenburg Gate, Berlin', countries: ['DE'], types: ['poi'] }, expectedPath: '/v1/search' },
  { name: 'retrieve place by ID', tool: 'retrieve_place', args: { id: 'mhq:adr:12345', language: 'en' }, expectedPath: '/v1/retrieve/mhq%3Aadr%3A12345' },
  { name: 'reverse geocode point', tool: 'reverse_geocode', args: { lat: 52.5163, lng: 13.3777 }, expectedPath: '/v1/reverse' },
  { name: 'verify postal address', tool: 'verify_address', args: { line: 'Unter den Linden 1', city: 'Berlin', postalCode: '10117', country: 'DE' }, expectedPath: '/v1/verify' },
  { name: 'suggest partial prefix', tool: 'suggest_addresses', args: { prefix: 'Unter den', countries: ['DE'], categories: ['coffee'] }, expectedPath: '/v1/suggest' },
  { name: 'bulk geocode batch', tool: 'bulk_geocode', args: { items: ['Brandenburg Gate, Berlin', { lat: 52.52, lng: 13.405 }], countries: ['DE'] }, expectedPath: '/v1/geocode/bulk' },
  { name: 'bulk verify batch', tool: 'bulk_verify', args: { items: [{ line: 'Unter den Linden 1', city: 'Berlin', postalCode: '10117', country: 'DE' }] }, expectedPath: '/v1/verify/bulk' },
  { name: 'driving directions', tool: 'directions', args: { waypoints: [{ lat: 52.52, lng: 13.405 }, { lat: 52.5163, lng: 13.3777 }], profile: 'driving' }, expectedPath: '/v1/directions' },
  { name: '10-min cycling isochrone', tool: 'isochrone', args: { lat: 52.52, lng: 13.405, contours: [10], profile: 'cycling' }, expectedPath: '/v1/isochrone' },
  { name: 'point elevation lookup', tool: 'elevation', args: { points: [{ lat: 52.52, lng: 13.405 }] }, expectedPath: '/v1/elevation' },
  { name: 'timezone at Berlin', tool: 'lookup_timezone', args: { lat: 52.52, lng: 13.405 }, expectedPath: '/v1/timezone' },
  { name: 'boundaries at Berlin', tool: 'lookup_boundaries', args: { lat: 52.52, lng: 13.405, levels: ['country', 'region'] }, expectedPath: '/v1/boundaries' },
  { name: 'IP geolocation', tool: 'ip_geolocate', args: { address: '8.8.8.8' }, expectedPath: '/v1/ip/8.8.8.8' },
  { name: 'rejects empty geocode query', tool: 'geocode', args: { query: '   ' }, expectError: true, expectedPath: '' },
  { name: 'rejects empty retrieve_place id', tool: 'retrieve_place', args: { id: '  ' }, expectError: true, expectedPath: '' },
  { name: 'rejects empty bulk_geocode items', tool: 'bulk_geocode', args: { items: [] }, expectError: true, expectedPath: '' },
  { name: 'rejects empty bulk_verify items', tool: 'bulk_verify', args: { items: [] }, expectError: true, expectedPath: '' },
  { name: 'rejects an address without a postal code', tool: 'verify_address', args: { line: 'Unter den Linden 1', city: 'Berlin' }, expectError: true, expectedPath: '' },
  { name: 'rejects single waypoint directions', tool: 'directions', args: { waypoints: [{ lat: 52.52, lng: 13.405 }] }, expectError: true, expectedPath: '' },
]

export async function runMcpEval(): Promise<{ total: number, passed: number, failed: string[] }> {
  let lastPath = ''
  const sdk = createClient({
    key: 'mapshq_sk_eval',
    baseUrl: 'https://eval.mapshq.local',
    maxRetries: 0,
    fetch: (async (input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      lastPath = url.pathname
      return new Response(JSON.stringify({ ok: true, path: url.pathname }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as unknown as typeof fetch,
  })

  const failed: string[] = []
  const listRes = await handleMcpRequest({ jsonrpc: '2.0', id: 0, method: 'tools/list' }, sdk)
  const listed = (listRes.result as { tools?: unknown[] } | undefined)?.tools ?? []
  if (listed.length !== MCP_TOOLS.length) {
    failed.push(`tools/list mismatch: expected ${MCP_TOOLS.length}, got ${listed.length}`)
  }

  for (let i = 0; i < MCP_EVAL_CASES.length; i++) {
    const tc = MCP_EVAL_CASES[i]!
    lastPath = ''
    const res = await handleMcpRequest({
      jsonrpc: '2.0',
      id: i + 1,
      method: 'tools/call',
      params: { name: tc.tool, arguments: tc.args },
    }, sdk)
    const body = res.result as { isError?: boolean, structuredContent?: { ok?: boolean } } | undefined
    if (tc.expectError) {
      if (!body?.isError) failed.push(`${tc.name}: expected isError=true`)
    }
    else {
      if (body?.isError || !body?.structuredContent?.ok || lastPath !== tc.expectedPath) {
        failed.push(`${tc.name}: expected path=${tc.expectedPath}, got path=${lastPath}, error=${Boolean(body?.isError)}`)
      }
    }
  }

  return { total: MCP_EVAL_CASES.length, passed: MCP_EVAL_CASES.length - failed.length, failed }
}

if (import.meta.main) {
  const result = await runMcpEval()
  console.log(`MCP Eval: ${result.passed}/${result.total} passed`)
  if (result.failed.length > 0) {
    for (const f of result.failed) console.error(`  FAIL: ${f}`)
    process.exit(1)
  }
}
