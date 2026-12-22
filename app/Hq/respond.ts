/** What the connect endpoints answer with: JSON no cache may keep. */
export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

/** Whether the signed-in person has opened the link their verification email carried (#71). */
export function emailVerified(user: { email_verified_at?: unknown }): boolean {
  return user.email_verified_at !== null && user.email_verified_at !== undefined && user.email_verified_at !== ''
}
