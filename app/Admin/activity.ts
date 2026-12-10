/**
 * Audit entries as staff read them (#127): `support.*` activity rows with the
 * acting staff member's name. The account page and the flags page share it.
 */

import { db } from '@stacksjs/database'
import { dbTime } from '../Support/dbValues'

export interface SupportEntry {
  id: number
  type: string
  description: string
  reason: string | null
  actor: { id: number | null, name: string | null }
  properties: Record<string, unknown>
  createdAt: string | null
}

export interface ActivityRow { id: number, type: string, description: string | null, user_id: number | null, properties: unknown, created_at: string | null }

/** A JSON column read back, or `fallback` when it is empty or not JSON. */
export function json<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string')
    return (raw ?? fallback) as T
  try {
    return JSON.parse(raw) as T
  }
  catch {
    return fallback
  }
}

/** Display names of users, by id. */
export async function userNames(ids: number[]): Promise<Map<number, string | null>> {
  const unique = [...new Set(ids.filter(id => id > 0))]
  if (unique.length === 0)
    return new Map()
  const rows = await db.selectFrom('users').select(['id', 'name']).where('id', 'in', unique).execute() as Array<{ id: number, name: string | null }>
  return new Map(rows.map(r => [Number(r.id), r.name]))
}

/** Activity rows as support entries, with the acting staff member's name. */
export async function supportEntries(rows: ActivityRow[]): Promise<SupportEntry[]> {
  const names = await userNames(rows.map(r => Number(r.user_id ?? 0)))
  return rows.map((r) => {
    const properties = json<Record<string, unknown>>(r.properties, {})
    return {
      id: Number(r.id),
      type: r.type,
      description: r.description ?? r.type,
      reason: typeof properties.reason === 'string' ? properties.reason : null,
      actor: { id: r.user_id ? Number(r.user_id) : null, name: r.user_id ? names.get(Number(r.user_id)) ?? null : null },
      properties,
      createdAt: dbTime(r.created_at),
    }
  })
}
