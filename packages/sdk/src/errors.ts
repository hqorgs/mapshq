import type { ProblemDetails } from './types.ts'

/**
 * Typed error mirroring MapsHQ's RFC 9457 Problem Details model (#63, #186).
 */
export class MapsHQError extends Error {
  readonly status: number
  readonly code: string
  readonly detail: string
  readonly param?: string
  readonly requestId?: string
  readonly signupUrl?: string
  readonly upgradeUrl?: string
  readonly resetAt?: string
  readonly retryAfter?: number

  constructor(problem: ProblemDetails, retryAfter?: number) {
    super(problem.detail || problem.title || `MapsHQ API error (${problem.status})`)
    this.name = 'MapsHQError'
    this.status = problem.status
    this.code = problem.code || 'unknown_error'
    this.detail = problem.detail || problem.title || ''
    this.param = problem.param
    this.requestId = problem.request_id
    this.signupUrl = problem.signup_url
    this.upgradeUrl = problem.upgrade_url
    this.resetAt = problem.reset_at
    this.retryAfter = retryAfter
  }
}
