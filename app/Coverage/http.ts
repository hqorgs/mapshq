import { createHash } from 'node:crypto'

/**
 * A public JSON answer with an ETag over its body, so a cache or a customer's
 * poller revalidates for the cost of a 304 once nothing changed (#128).
 */
export function cachedJson(request: Request, value: unknown, options: { release?: string | null, maxAge?: number, contentType?: string } = {}): Response {
  const body = JSON.stringify(value)
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
  const headers = new Headers({
    'Content-Type': options.contentType ?? 'application/json',
    'Cache-Control': `public, max-age=${options.maxAge ?? 300}`,
    'ETag': etag,
    'Vary': 'Accept-Encoding',
    'Access-Control-Allow-Origin': '*',
  })
  if (options.release)
    headers.set('X-MapsHQ-Release', options.release)
  const inm = request.headers.get('if-none-match')
  if (inm && (inm.trim() === '*' || inm.split(',').some(tag => tag.trim().replace(/^W\//i, '') === etag)))
    return new Response(null, { status: 304, headers })
  return new Response(body, { status: 200, headers })
}
