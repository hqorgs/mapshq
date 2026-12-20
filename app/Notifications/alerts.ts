/** The notification types the companion app's Alerts screen lists (#137). */
export const ALERT_KINDS = ['quota_threshold', 'status_incident'] as const

export interface AlertView {
  id: number
  kind: string
  title: string
  body: string
  createdAt: string
  read: boolean
}

/** One `notifications` row as the Alerts screen reads it. */
export function serializeAlert(row: Record<string, unknown>): AlertView {
  let data: Record<string, unknown> = {}
  try {
    data = typeof row.data === 'string' ? JSON.parse(row.data) as Record<string, unknown> : (row.data as Record<string, unknown> | null) ?? {}
  }
  catch {}
  return {
    id: Number(row.id),
    kind: String(row.type),
    title: String(data.title ?? ''),
    body: String(data.body ?? ''),
    createdAt: String(row.created_at ?? ''),
    read: row.read_at !== null && row.read_at !== undefined,
  }
}
