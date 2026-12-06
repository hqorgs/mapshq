import { authenticatedUser } from '@stacksjs/auth/middleware'
import { HttpError } from '@stacksjs/error-handling'
import type { Staff } from './support'

/** The signed-in staff member; the route's `auth` and `can:access-admin` middleware have already vetted them. */
export async function staffOf(request: unknown): Promise<Staff> {
  const user = await authenticatedUser(request as never) as { id?: number | string } | undefined
  if (!user?.id)
    throw new HttpError(401, 'Sign in first.')
  return { id: Number(user.id) }
}

/** A positive integer route parameter, or 404. */
export function idParam(request: { getParam: (name: string) => unknown }, name = 'id'): number {
  const id = Number(request.getParam(name))
  if (!Number.isInteger(id) || id < 1)
    throw new HttpError(404, `No such ${name === 'id' ? 'account' : name}.`)
  return id
}

/** JSON that no cache keeps: account data is per staff request. */
export const noStore = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
