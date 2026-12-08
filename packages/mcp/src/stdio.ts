#!/usr/bin/env bun
/**
 * Stdio transport entrypoint for `@mapshq/mcp` (#189).
 * Reads newline-delimited JSON-RPC 2.0 requests from stdin and writes responses to stdout.
 */

import type { JsonRpcRequest } from './server'
import { createInterface } from 'node:readline'
import { createClient } from '../../sdk/src/index'
import { handleMcpRequest } from './server'

const key = process.env.MAPSHQ_KEY
if (!key) {
  console.error('MAPSHQ_KEY environment variable is required')
  process.exit(1)
}

const client = createClient({
  key,
  baseUrl: process.env.MAPSHQ_URL ?? 'https://api.mapshq.org',
})

const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY })
for await (const line of rl) {
  const trimmed = line.trim()
  if (!trimmed) continue
  try {
    const req = JSON.parse(trimmed) as JsonRpcRequest
    const res = await handleMcpRequest(req, client)
    process.stdout.write(`${JSON.stringify(res)}\n`)
  }
  catch (err) {
    process.stdout.write(`${JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: err instanceof Error ? err.message : 'Parse error' },
    })}\n`)
  }
}
