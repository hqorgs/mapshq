/**
 * A team's data, machine-readable (#112): what `GET /api/team/export` hands
 * an owner or admin. It covers every category docs/privacy/data-inventory.md
 * says MapsHQ holds for an account, read from the same tables the closed
 * account purge erases (app/Support/retention.ts `TEAM_TABLES`), plus the
 * team, its people, keys, billing records, webhooks and audit log.
 *
 * Secrets never leave: key hashes, webhook signing secrets and SSO client
 * secrets are dropped by column name (`SECRET_COLUMN`). End-user queries are
 * not here because they are never stored (request logs keep only a keyed
 * hash, and those live in LogHQ, not in these tables).
 */

import { config } from '@stacksjs/config'
import { db, getDatabaseDialect } from '@stacksjs/database'

/** Columns never exported: credentials, and hashes of them. */
export const SECRET_COLUMN = /(?:^|_)(?:secret|password|key_hash|client_secret|previous_secret|sealed_grant|remember_token)(?:_|$)/

export const TEAM_EXPORT_FORMAT = 'mapshq.team-export'
export const TEAM_EXPORT_VERSION = 1

type Row = Record<string, unknown>

/**
 * A row as exported: no secret columns, JSON text columns parsed, and the
 * `integers` (the table's bigint columns) as numbers.
 */
export function exportRow(row: Row, integers: ReadonlySet<string> = NO_COLUMNS): Row {
  const out: Row = {}
  for (const [column, value] of Object.entries(row)) {
    if (SECRET_COLUMN.test(column))
      continue
    if (typeof value === 'string' && integers.has(column) && Number.isSafeInteger(Number(value))) {
      out[column] = Number(value)
      continue
    }
    if (typeof value === 'string' && /^[[{]/.test(value)) {
      try {
        out[column] = JSON.parse(value)
        continue
      }
      catch {}
    }
    out[column] = value
  }
  return out
}

const NO_COLUMNS: ReadonlySet<string> = new Set()
let bigintColumnsRead: Promise<Map<string, Set<string>>> | undefined

/**
 * Each table's bigint columns, on PostgreSQL: its driver hands their values
 * back as strings ("1") where SQLite gives numbers, and every id is a bigint
 * there. Without this the export said `"id": "1"` or `"id": 1` depending on
 * the database. Read once; the schema changes only with a deploy.
 */
async function bigintColumns(): Promise<Map<string, Set<string>>> {
  bigintColumnsRead ??= (async () => {
    const out = new Map<string, Set<string>>()
    if (getDatabaseDialect() !== 'postgres')
      return out
    const found = await db.selectFrom('information_schema.columns' as never)
      .select(['table_name', 'column_name'] as never)
      .where('table_schema' as never, '=', 'public' as never)
      .where('data_type' as never, '=', 'bigint' as never)
      .execute() as Array<{ table_name: string, column_name: string }>
    for (const { table_name: table, column_name: column } of found)
      out.set(table, (out.get(table) ?? new Set()).add(column))
    return out
  })()
  return await bigintColumnsRead
}

/** Rows of `table` as exported. */
async function exported(table: string, found: Row[]): Promise<Row[]> {
  const integers = (await bigintColumns()).get(table) ?? NO_COLUMNS
  return found.map(row => exportRow(row, integers))
}

async function rows(table: string, column: string, value: unknown | unknown[], order = 'id'): Promise<Row[]> {
  const query = db.selectFrom(table as never).selectAll()
  const filtered = Array.isArray(value)
    ? (value.length ? query.where(column as never, 'in', value as never) : null)
    : query.where(column as never, '=', value as never)
  if (!filtered)
    return []
  return await exported(table, await filtered.orderBy(order as never).execute() as Row[])
}

export interface TeamExport {
  format: typeof TEAM_EXPORT_FORMAT
  version: typeof TEAM_EXPORT_VERSION
  generatedAt: string
  team: Row
  members: Row[]
  invitations: Row[]
  projects: Array<Row & { keys: Row[] }>
  usage: { daily: Row[], requests: Row[], tiles: Row[], notices: Row[] }
  billing: { subscriptions: Row[], quotaGrants: Row[], slaPeriods: Row[] }
  webhooks: { endpoints: Row[], deliveries: Row[] }
  auditLog: Row[]
  content: {
    overlayPlaces: Row[]
    corrections: Row[]
    datasets: Array<Row & { features: Row[] }>
    geofences: Row[]
    geofenceStates: Row[]
    styles: Array<Row & { versions: Row[] }>
    tilesets: Row[]
    extracts: Row[]
    exports: Row[]
    batches: Row[]
  }
  security: { ssoConnections: Row[], abuseSignals: Row[], dedicatedInstances: Row[] }
  retention: Record<string, number>
}

/** Everything held for `teamId`. */
export async function teamExport(teamId: number, now: Date = new Date()): Promise<TeamExport> {
  const team = await db.selectFrom('teams').selectAll().where('id', '=', teamId).executeTakeFirst() as Row | undefined
  if (!team)
    throw new Error(`Team ${teamId} does not exist.`)

  const members = await db.selectFrom('team_members')
    .innerJoin('users', 'users.id', '=', 'team_members.user_id')
    .select(['team_members.user_id as user_id', 'users.name as name', 'users.email as email', 'team_members.role as role', 'team_members.status as status', 'team_members.created_at as joined_at'])
    .where('team_members.team_id', '=', teamId)
    .orderBy('team_members.id')
    .execute() as Row[]

  const projectRows = await rows('projects', 'team_id', teamId)
  const projectIds = projectRows.map(p => Number(p.id))
  const keys = await exported('api_keys', await db.selectFrom('api_keys').selectAll().where('owner_type', '=', 'Project').where('owner_id', 'in', projectIds.length ? projectIds.map(String) : ['']).orderBy('id').execute() as Row[])
  const projects = projectRows.map(project => ({ ...project, keys: keys.filter(k => Number(k.owner_id) === Number(project.id)) }))

  const endpoints = await exported('outbound_webhook_endpoints', await db.selectFrom('outbound_webhook_endpoints').selectAll().where('owner_type', '=', 'team').where('owner_id', '=', String(teamId)).orderBy('id').execute() as Row[])
  const endpointIds = endpoints.map(e => e.id)

  const datasets = await rows('datasets', 'team_id', teamId)
  const features = await rows('dataset_features', 'team_id', teamId)
  const styles = await rows('styles', 'team_id', teamId)
  const versions = await rows('style_versions', 'style_id', styles.map(s => s.id))

  return {
    format: TEAM_EXPORT_FORMAT,
    version: TEAM_EXPORT_VERSION,
    generatedAt: now.toISOString(),
    team: (await exported('teams', [team]))[0]!,
    members: members.map(member => ({ ...member, user_id: Number(member.user_id) })),
    invitations: await rows('team_invitations', 'team_id', teamId),
    projects,
    usage: {
      daily: await rows('usage_daily', 'team_id', teamId),
      requests: await rows('request_stats', 'team_id', teamId),
      tiles: await rows('tile_usage_hours', 'team_id', teamId),
      notices: await rows('usage_notices', 'team_id', teamId),
    },
    billing: {
      subscriptions: await exported('subscriptions', await db.selectFrom('subscriptions').selectAll().where('owner_type', '=', 'team').where('owner_id', '=', String(teamId)).orderBy('id').execute() as Row[]),
      quotaGrants: await rows('quota_grants', 'team_id', teamId),
      slaPeriods: await rows('sla_periods', 'team_id', teamId),
    },
    webhooks: {
      endpoints,
      deliveries: await rows('outbound_webhook_deliveries', 'endpoint_id', endpointIds),
    },
    auditLog: await rows('activities', 'team_id', teamId),
    content: {
      overlayPlaces: await rows('overlay_places', 'team_id', teamId),
      corrections: await rows('corrections', 'team_id', teamId),
      datasets: datasets.map(d => ({ ...d, features: features.filter(f => Number(f.dataset_id) === Number(d.id)) })),
      geofences: await rows('geofences', 'team_id', teamId),
      geofenceStates: await rows('geofence_states', 'team_id', teamId),
      styles: styles.map(s => ({ ...s, versions: versions.filter(v => Number(v.style_id) === Number(s.id)) })),
      tilesets: await rows('tilesets', 'team_id', teamId),
      extracts: await rows('extracts', 'team_id', teamId),
      exports: await rows('exports', 'team_id', teamId),
      batches: await rows('geocode_batches', 'team_id', teamId),
    },
    security: {
      ssoConnections: await rows('sso_connections', 'team_id', teamId),
      abuseSignals: await rows('abuse_signals', 'team_id', teamId),
      dedicatedInstances: await rows('dedicated_instances', 'team_id', teamId),
    },
    retention: { ...config.mapshq.privacy.retention },
  }
}
