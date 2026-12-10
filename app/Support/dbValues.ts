/**
 * Column values as the database driver hands them back.
 *
 * The test suite and a developer's checkout run on SQLite; production runs on
 * PostgreSQL, and the two drivers return the same column differently:
 *
 *   column          SQLite                            PostgreSQL (Bun.sql)
 *   timestamp       text, UTC, no zone:               a `Date`
 *                   `2026-11-20 08:30:00`
 *   jsonb / json    the JSON text                     the decoded value
 *
 * Code written against one shape breaks on the other: `value.replace` on a
 * `Date` made `GET /api/coverage.json` answer 500 in production, and
 * `JSON.parse` on a decoded `jsonb` array silently read every country as
 * uncovered. Read such columns through these helpers, never by hand.
 */

const ZONED = /[zZ]|[+-]\d{2}:?\d{2}$/

/**
 * A stored timestamp as a `Date`, or null when there is none or it is not a
 * time. A bare `YYYY-MM-DD HH:MM:SS` is UTC, which is how the framework writes
 * it; a value with a zone keeps its zone.
 */
export function dbDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '')
    return null
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value
  const text = String(value).trim()
  if (!text)
    return null
  const date = new Date(ZONED.test(text) ? text : `${text.replace(' ', 'T')}Z`)
  return Number.isNaN(date.getTime()) ? null : date
}

/** A stored timestamp as ISO 8601 UTC, or null. */
export function dbTime(value: unknown): string | null {
  return dbDate(value)?.toISOString() ?? null
}

/** A stored timestamp in epoch milliseconds, or `NaN` when there is none. */
export function dbMs(value: unknown): number {
  return dbDate(value)?.getTime() ?? Number.NaN
}

/**
 * A JSON column's value: SQLite returns the text, PostgreSQL the decoded
 * value. `undefined` when the column is empty or its text is not JSON.
 */
export function dbJson(value: unknown): unknown {
  if (value === null || value === undefined || value === '')
    return undefined
  if (typeof value !== 'string')
    return value
  try {
    return JSON.parse(value) as unknown
  }
  catch {
    return undefined
  }
}
