/**
 * Address corrections pipeline (#152): submission, abuse detection, admin
 * moderation, audit logging, reporter notifications and highest-priority build
 * overlay export (`source: 'mapshq-corrections'`).
 */

import type { CorrectionKind, CorrectionStatus } from '../Models/Correction'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { log } from '@stacksjs/logging'
import { logActivity } from '@stacksjs/orm'
import { CORRECTION_KINDS, CORRECTION_STATUSES } from '../Models/Correction'
import { foldText } from '../Search/normalize'
import { haversineMeters } from '../Search/StreetIndex'
import { ApiError, invalidParameter } from '../Support/ApiError'
import { streetId } from './StreetKey'

export const CORRECTIONS_SOURCE_SLUG = 'mapshq-corrections'
export const CORRECTIONS_PROVIDER = 'corrections'

export interface CorrectionRow {
  id: number
  public_id: string
  team_id: number
  project_id: number
  api_key_id: number
  feature_id: string | null
  kind: CorrectionKind
  status: CorrectionStatus
  country: string
  current_lat: number | null
  current_lng: number | null
  proposed_lat: number | null
  proposed_lng: number | null
  proposed_house_number: string | null
  proposed_street: string | null
  proposed_unit: string | null
  proposed_city: string | null
  proposed_region: string | null
  proposed_postcode: string | null
  note: string | null
  contact_email: string | null
  fingerprint: string
  flagged_abuse: number | boolean
  reviewer_id: number | null
  decision_note: string | null
  reviewed_at: string | null
  applied_release: string | null
  created_at: string | null
  updated_at: string | null
}

export interface CorrectionSubmission {
  feature_id?: string | null
  kind: CorrectionKind
  country: string
  current_lat?: number | null
  current_lng?: number | null
  proposed_lat?: number | null
  proposed_lng?: number | null
  proposed_house_number?: string | null
  proposed_street?: string | null
  proposed_unit?: string | null
  proposed_city?: string | null
  proposed_region?: string | null
  proposed_postcode?: string | null
  note?: string | null
  contact_email?: string | null
}

export interface CorrectionView {
  id: string
  feature_id: string | null
  kind: CorrectionKind
  status: CorrectionStatus
  country: string
  current: { lat: number, lng: number } | null
  proposed: {
    lat: number | null
    lng: number | null
    house_number: string | null
    street: string | null
    unit: string | null
    city: string | null
    region: string | null
    postcode: string | null
  }
  distance_delta_meters: number | null
  note: string | null
  contact_email: string | null
  flagged_abuse: boolean
  reviewer_id: number | null
  decision_note: string | null
  reviewed_at: string | null
  applied_release: string | null
  created_at: string | null
}

export type CorrectionDecision = 'accepted' | 'rejected' | 'needs_info'

export interface ExportedCorrectionRecord {
  correction_id: string
  action: 'upsert' | 'delete'
  source_slug: typeof CORRECTIONS_SOURCE_SLUG
  provider: typeof CORRECTIONS_PROVIDER
  street_id: string | null
  feature_id: string | null
  country: string
  region: string | null
  locality: string | null
  street: string | null
  house_number: string | null
  unit: string | null
  postcode: string | null
  lat: number | null
  lng: number | null
  placement: 'rooftop'
}

export type CorrectionNotifier = (payload: {
  to: string
  correctionId: string
  decision: CorrectionDecision
  note: string
}) => Promise<void> | void

let customNotifier: CorrectionNotifier | null = null

/** Override reporter decision notification sender (tests). */
export function setCorrectionNotifier(fn: CorrectionNotifier | null): void {
  customNotifier = fn
}

function optStr(raw: unknown, maxLen: number): string | null {
  if (raw === undefined || raw === null) return null
  const s = String(raw).trim()
  return s ? s.slice(0, maxLen) : null
}

function optCoord(raw: unknown, name: string, max: number): number | null {
  if (raw === undefined || raw === null || raw === '') return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < -max || n > max)
    throw invalidParameter(name, `${name} must be a number between -${max} and ${max}`)
  return n
}

export function validateCorrectionSubmission(body: Record<string, unknown>): CorrectionSubmission {
  const kind = String(body.kind ?? '').trim() as CorrectionKind
  if (!(CORRECTION_KINDS as readonly string[]).includes(kind))
    throw invalidParameter('kind', `kind must be one of: ${CORRECTION_KINDS.join(', ')}`)

  const country = optStr(body.country, 2)?.toUpperCase() ?? ''
  if (!/^[A-Z]{2}$/.test(country))
    throw invalidParameter('country', 'country must be an ISO 3166-1 alpha-2 code')

  const proposed = (body.proposed && typeof body.proposed === 'object' && !Array.isArray(body.proposed)
    ? body.proposed
    : {}) as Record<string, unknown>
  const current = (body.current && typeof body.current === 'object' && !Array.isArray(body.current)
    ? body.current
    : {}) as Record<string, unknown>

  const featureId = optStr(body.feature_id ?? body.featureId, 160)
  const currentLat = optCoord(body.current_lat ?? current.lat, 'current_lat', 90)
  const currentLng = optCoord(body.current_lng ?? current.lng, 'current_lng', 180)
  const proposedLat = optCoord(body.proposed_lat ?? proposed.lat, 'proposed_lat', 90)
  const proposedLng = optCoord(body.proposed_lng ?? proposed.lng, 'proposed_lng', 180)
  const proposedHouseNumber = optStr(body.proposed_house_number ?? proposed.house_number ?? proposed.houseNumber, 32)
  const proposedStreet = optStr(body.proposed_street ?? proposed.street, 200)
  const proposedUnit = optStr(body.proposed_unit ?? proposed.unit, 64)
  const proposedCity = optStr(body.proposed_city ?? proposed.city, 120)
  const proposedRegion = optStr(body.proposed_region ?? proposed.region ?? proposed.state, 120)
  const proposedPostcode = optStr(body.proposed_postcode ?? proposed.postcode ?? proposed.postalCode, 32)
  const note = optStr(body.note, 1000)
  const contactEmail = optStr(body.contact_email ?? body.contactEmail, 255)

  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail))
    throw invalidParameter('contact_email', 'contact_email must be a valid email address')

  if ((proposedLat === null) !== (proposedLng === null))
    throw invalidParameter('proposed_lat', 'proposed_lat and proposed_lng must be provided together')
  if ((currentLat === null) !== (currentLng === null))
    throw invalidParameter('current_lat', 'current_lat and current_lng must be provided together')

  if (kind === 'wrong_position' && (proposedLat === null || proposedLng === null))
    throw invalidParameter('proposed_lat', 'wrong_position requires proposed_lat and proposed_lng')
  if (kind === 'missing' && (!proposedStreet || proposedLat === null || proposedLng === null))
    throw invalidParameter('proposed_street', 'missing requires proposed_street, proposed_lat and proposed_lng')
  if (kind === 'should_not_exist' && !featureId && !proposedStreet)
    throw invalidParameter('feature_id', 'should_not_exist requires feature_id or proposed_street')

  return {
    feature_id: featureId,
    kind,
    country,
    current_lat: currentLat,
    current_lng: currentLng,
    proposed_lat: proposedLat,
    proposed_lng: proposedLng,
    proposed_house_number: proposedHouseNumber,
    proposed_street: proposedStreet,
    proposed_unit: proposedUnit,
    proposed_city: proposedCity,
    proposed_region: proposedRegion,
    proposed_postcode: proposedPostcode,
    note,
    contact_email: contactEmail,
  }
}

export function correctionFingerprint(input: CorrectionSubmission): string {
  const parts = [
    input.kind,
    input.feature_id ?? '',
    input.country,
    foldText(input.proposed_house_number ?? ''),
    foldText(input.proposed_street ?? ''),
    foldText(input.proposed_city ?? ''),
    foldText(input.proposed_postcode ?? ''),
    input.proposed_lat !== null && input.proposed_lat !== undefined ? input.proposed_lat.toFixed(5) : '',
    input.proposed_lng !== null && input.proposed_lng !== undefined ? input.proposed_lng.toFixed(5) : '',
  ]
  return createHash('sha256').update(parts.join('|')).digest('hex')
}

export function toCorrectionView(row: CorrectionRow): CorrectionView {
  const current = row.current_lat !== null && row.current_lng !== null
    ? { lat: Number(row.current_lat), lng: Number(row.current_lng) }
    : null
  const delta = current && row.proposed_lat !== null && row.proposed_lng !== null
    ? Math.round(haversineMeters(current, { lat: Number(row.proposed_lat), lng: Number(row.proposed_lng) }) * 10) / 10
    : null
  return {
    id: row.public_id,
    feature_id: row.feature_id,
    kind: row.kind,
    status: row.status,
    country: row.country,
    current,
    proposed: {
      lat: row.proposed_lat === null ? null : Number(row.proposed_lat),
      lng: row.proposed_lng === null ? null : Number(row.proposed_lng),
      house_number: row.proposed_house_number,
      street: row.proposed_street,
      unit: row.proposed_unit,
      city: row.proposed_city,
      region: row.proposed_region,
      postcode: row.proposed_postcode,
    },
    distance_delta_meters: delta,
    note: row.note,
    contact_email: row.contact_email,
    flagged_abuse: row.flagged_abuse === true || Number(row.flagged_abuse) === 1,
    reviewer_id: row.reviewer_id === null ? null : Number(row.reviewer_id),
    decision_note: row.decision_note,
    reviewed_at: row.reviewed_at,
    applied_release: row.applied_release,
    created_at: row.created_at,
  }
}

/**
 * Submit a correction from `POST /v1/feedback`. Enforces per-key hourly caps
 * and flags + throttles bulk identical submissions from the same key.
 */
export async function submitCorrection(
  ctx: { teamId: number, projectId: number, apiKeyId: number },
  input: CorrectionSubmission,
): Promise<CorrectionView> {
  const fp = correctionFingerprint(input)
  const now = new Date()
  const hourAgo = new Date(now.getTime() - 3_600_000).toISOString()
  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString()

  const maxPerHour = Number(config.mapshq.corrections.maxPerKeyPerHour || 20)
  const dupThreshold = Number(config.mapshq.corrections.bulkDuplicateThreshold || 3)

  // Check bulk identical submissions from this key over the last 24 h.
  const sameRecent = await db.selectFrom('corrections')
    .select(['id'])
    .where('api_key_id', '=', ctx.apiKeyId)
    .where('fingerprint', '=', fp)
    .where('created_at', '>=', dayAgo)
    .execute() as Array<{ id: number }>

  if (sameRecent.length >= dupThreshold) {
    // Flag existing matching rows for moderator review and throttle this key.
    await db.updateTable('corrections')
      .set({ flagged_abuse: true, updated_at: now.toISOString() } as never)
      .where('api_key_id', '=', ctx.apiKeyId)
      .where('fingerprint', '=', fp)
      .execute()
    throw new ApiError(
      'rate_limited',
      'Repeated identical correction submissions from this key have been throttled and flagged for review',
      { retryAfter: 3600 },
    )
  }

  // Enforce per-key hourly submission cap.
  const hourly = await db.selectFrom('corrections')
    .select(['id'])
    .where('api_key_id', '=', ctx.apiKeyId)
    .where('created_at', '>=', hourAgo)
    .execute() as Array<{ id: number }>

  if (hourly.length >= maxPerHour) {
    throw new ApiError(
      'rate_limited',
      `At most ${maxPerHour} correction reports per API key per hour`,
      { retryAfter: 3600 },
    )
  }

  const stamp = now.toISOString()
  const publicId = `cor_${randomUUID().replace(/-/g, '').slice(0, 24)}`
  await db.insertInto('corrections').values({
    public_id: publicId,
    team_id: ctx.teamId,
    project_id: ctx.projectId,
    api_key_id: ctx.apiKeyId,
    feature_id: input.feature_id ?? null,
    kind: input.kind,
    status: 'pending',
    country: input.country,
    current_lat: input.current_lat ?? null,
    current_lng: input.current_lng ?? null,
    proposed_lat: input.proposed_lat ?? null,
    proposed_lng: input.proposed_lng ?? null,
    proposed_house_number: input.proposed_house_number ?? null,
    proposed_street: input.proposed_street ?? null,
    proposed_unit: input.proposed_unit ?? null,
    proposed_city: input.proposed_city ?? null,
    proposed_region: input.proposed_region ?? null,
    proposed_postcode: input.proposed_postcode ?? null,
    note: input.note ?? null,
    contact_email: input.contact_email ?? null,
    fingerprint: fp,
    flagged_abuse: sameRecent.length + 1 >= dupThreshold,
    created_at: stamp,
    updated_at: stamp,
  } as never).execute()

  const created = await db.selectFrom('corrections').selectAll().where('public_id', '=', publicId).executeTakeFirst() as CorrectionRow
  return toCorrectionView(created)
}

function isCorrectionStatus(value: string): value is CorrectionStatus {
  return (CORRECTION_STATUSES as readonly string[]).includes(value)
}

function isCorrectionKind(value: string): value is CorrectionKind {
  return (CORRECTION_KINDS as readonly string[]).includes(value)
}

export async function listCorrections(filters: {
  status?: string
  country?: string
  kind?: string
  flagged?: boolean
  limit?: number
} = {}): Promise<CorrectionView[]> {
  let query = db.selectFrom('corrections').selectAll()
  if (filters.status && isCorrectionStatus(filters.status))
    query = query.where('status', '=', filters.status)
  if (filters.country && /^[A-Z]{2}$/.test(filters.country.toUpperCase()))
    query = query.where('country', '=', filters.country.toUpperCase())
  if (filters.kind && isCorrectionKind(filters.kind))
    query = query.where('kind', '=', filters.kind)
  if (filters.flagged)
    query = query.where('flagged_abuse', '=', true)
  const limit = Math.min(200, Math.max(1, filters.limit ?? 100))
  const rows = await query.orderBy('id', 'desc').limit(limit).execute() as CorrectionRow[]
  return rows.map(toCorrectionView)
}

export async function reviewCorrection(
  staff: { id: number },
  publicId: string,
  input: { decision: CorrectionDecision, note: string },
): Promise<CorrectionView> {
  if (!['accepted', 'rejected', 'needs_info'].includes(input.decision))
    throw new HttpError(422, 'decision must be accepted, rejected, or needs_info.')
  const note = String(input.note ?? '').trim()
  if (note.length < 3 || note.length > 1000)
    throw new HttpError(422, 'Provide a decision note between 3 and 1000 characters.')

  const row = await db.selectFrom('corrections')
    .selectAll()
    .where('public_id', '=', publicId)
    .executeTakeFirst() as CorrectionRow | undefined
  if (!row)
    throw new HttpError(404, 'Correction not found.')

  const stamp = new Date().toISOString()
  await db.updateTable('corrections').set({
    status: input.decision,
    reviewer_id: staff.id,
    decision_note: note,
    reviewed_at: stamp,
    updated_at: stamp,
  } as never).where('id', '=', row.id).execute()

  // Audit log entry with reviewer and decision note.
  await logActivity({
    type: `correction.${input.decision}`,
    description: `Marked correction ${row.public_id} as ${input.decision}`,
    subject: { type: 'Correction', id: Number(row.id) },
    teamId: Number(row.team_id),
    properties: {
      correction: row.public_id,
      kind: row.kind,
      country: row.country,
      decision: input.decision,
      note,
      staff: staff.id,
      reviewer_id: staff.id,
    },
    changes: { status: { from: row.status, to: input.decision } },
  })

  // Notify reporter if they supplied a contact email.
  if (row.contact_email) {
    try {
      if (customNotifier) {
        await customNotifier({ to: row.contact_email, correctionId: row.public_id, decision: input.decision, note })
      }
      else {
        log.info(`[corrections] decision notice for ${row.public_id} (${input.decision}) queued for ${row.contact_email}`)
      }
    }
    catch (error) {
      log.warn(`[corrections] failed to notify reporter for ${row.public_id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const updated = await db.selectFrom('corrections').selectAll().where('id', '=', row.id).executeTakeFirst() as CorrectionRow
  return toCorrectionView(updated)
}

/**
 * Export all accepted corrections into a staged NDJSON overlay file read by
 * the index build (`source: 'mapshq-corrections'`, priority 0). Rejected or
 * pending corrections are never exported.
 */
export async function exportAcceptedCorrections(options: {
  outPath: string
  country?: string
  release?: string
}): Promise<{ source: typeof CORRECTIONS_SOURCE_SLUG, rows: number, countries: string[], path: string }> {
  let query = db.selectFrom('corrections')
    .selectAll()
    .where('status', '=', 'accepted')
  if (options.country)
    query = query.where('country', '=', options.country.toUpperCase())
  const accepted = await query.orderBy('id', 'asc').execute() as CorrectionRow[]

  const records: ExportedCorrectionRecord[] = []
  const countries = new Set<string>()
  for (const row of accepted) {
    countries.add(row.country)
    const sid = row.proposed_street
      ? String(streetId({
          country: row.country,
          region: row.proposed_region ?? '',
          locality: row.proposed_city ?? '',
          street: row.proposed_street,
        }))
      : null
    records.push({
      correction_id: row.public_id,
      action: row.kind === 'should_not_exist' ? 'delete' : 'upsert',
      source_slug: CORRECTIONS_SOURCE_SLUG,
      provider: CORRECTIONS_PROVIDER,
      street_id: sid,
      feature_id: row.feature_id,
      country: row.country,
      region: row.proposed_region,
      locality: row.proposed_city,
      street: row.proposed_street,
      house_number: row.proposed_house_number,
      unit: row.proposed_unit,
      postcode: row.proposed_postcode,
      lat: row.proposed_lat === null ? null : Number(row.proposed_lat),
      lng: row.proposed_lng === null ? null : Number(row.proposed_lng),
      placement: 'rooftop',
    })
  }

  mkdirSync(dirname(options.outPath), { recursive: true })
  writeFileSync(options.outPath, records.length ? `${records.map(r => JSON.stringify(r)).join('\n')}\n` : '', 'utf8')

  if (options.release && accepted.length > 0) {
    const ids = accepted.map(r => r.id)
    await db.updateTable('corrections')
      .set({ applied_release: options.release, updated_at: new Date().toISOString() } as never)
      .where('id', 'in', ids)
      .execute()
  }

  return {
    source: CORRECTIONS_SOURCE_SLUG,
    rows: records.length,
    countries: [...countries].sort(),
    path: options.outPath,
  }
}
