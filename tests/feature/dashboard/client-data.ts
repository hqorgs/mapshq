/**
 * What a rendered dashboard page hands its client setup, by name: the
 * values its server script passed to `defineClientPayload`.
 *
 * stx writes the values into one JSON payload in the page, each under a key,
 * and the setup reads each one back as
 * `var name = JSON.parse(<the page's client payload>)["<key>"]`. This follows
 * every such line to its value, so a test checks what the browser starts
 * from rather than how stx happens to spell it.
 */
export function clientData(html: string): Record<string, unknown> {
  const payload: Record<string, string> = {}
  for (const match of html.matchAll(/<script\b[^>]*\bdata-stx-client-payload\b[^>]*>([\s\S]*?)<\/script>/g))
    Object.assign(payload, JSON.parse(match[1]!) as Record<string, string>)

  const data: Record<string, unknown> = {}
  for (const match of html.matchAll(/\bvar (\w+) = JSON\.parse\([^\n]*\bdata-stx-client-payload\b[^\n]*\)\["([0-9a-f]+)"\]\);/g)) {
    const encoded = payload[match[2]!]
    if (encoded !== undefined)
      data[match[1]!] = JSON.parse(encoded)
  }
  return data
}
