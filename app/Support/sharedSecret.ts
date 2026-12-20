import { timingSafeEqual } from 'node:crypto'

/** Constant-time comparison of a secret a caller sent with the one configured; false when either is missing. */
export function verifySharedSecret(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected)
    return false
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}
