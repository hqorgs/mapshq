/**
 * The headers a dashboard page sends for the team picked in the switcher
 * (#125): the `active_team` cookie, and the CSRF token as cookie and header.
 * Stacks asks for the token on every write that carries a cookie, also when a
 * bearer token comes with it.
 */
export function teamHeaders(teamId: number | string, cookies: string[] = []): Record<string, string> {
  const token = 'c'.repeat(64)
  return { 'Cookie': [`active_team=${teamId}`, ...cookies, `X-CSRF-Token=${token}`].join('; '), 'X-CSRF-Token': token }
}
