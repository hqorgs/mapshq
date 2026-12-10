import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Export from '../Models/Export'
import { getBatchJob } from '../Search/batch'
import { dbTime } from '../Support/dbValues'

export interface BuildExportPayload {
  exportId: number
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Stream usage, invoice, or batch-result rows into a CSV or JSON file without buffering all rows in memory (#185). */
export async function buildExportById(payload: BuildExportPayload): Promise<{ publicId: string, rowCount: number, byteSize: number, file: string }> {
  const row = await Export.where('id', payload.exportId).first()
  if (!row)
    throw new Error(`Export ${payload.exportId} not found`)

  await Export.where('id', row.id).update({ status: 'running' })
  try {
    const params = JSON.parse(row.parameters || '{}') as { month?: string, from?: string, to?: string, batch_id?: string }
    const ext = row.format === 'json' ? 'json' : 'csv'
    const outFile = join(config.mapshq.exports.dir, String(row.teamId), `${row.publicId}.${ext}`)
    mkdirSync(dirname(outFile), { recursive: true })

    const stream = createWriteStream(outFile, { encoding: 'utf8' })
    let rowCount = 0

    const writeRows = async (headers: string[], records: AsyncIterable<Record<string, unknown>> | Iterable<Record<string, unknown>>): Promise<void> => {
      if (row.format === 'csv') {
        stream.write(`${headers.join(',')}\n`)
        for await (const rec of records) {
          stream.write(`${headers.map(h => csvCell(rec[h])).join(',')}\n`)
          rowCount++
        }
      }
      else {
        stream.write('[\n')
        let first = true
        for await (const rec of records) {
          if (!first) stream.write(',\n')
          stream.write(JSON.stringify(rec))
          first = false
          rowCount++
        }
        stream.write('\n]\n')
      }
    }

    const fromDay = params.month ? `${params.month}-01` : (params.from ?? '1970-01-01')
    const toDay = params.month ? `${params.month}-31` : (params.to ?? '2999-12-31')

    if (row.type === 'usage_by_day') {
      const dailyRows = await db.selectFrom('usage_daily')
        .select(['day', 'meter', 'source', 'count'])
        .where('team_id', '=', Number(row.teamId))
        .where('day', '>=', fromDay)
        .where('day', '<=', toDay)
        .orderBy('day', 'asc')
        .execute() as Array<{ day: string, meter: string, source: string, count: number }>

      const grouped = new Map<string, { day: string, meter: string, count: number }>()
      for (const r of dailyRows) {
        const key = `${r.day}|${r.meter}`
        const cur = grouped.get(key)
        if (cur) cur.count += Number(r.count)
        else grouped.set(key, { day: r.day, meter: r.meter, count: Number(r.count) })
      }
      await writeRows(['day', 'meter', 'count'], grouped.values())
    }
    else if (row.type === 'usage_by_key') {
      const dailyRows = await db.selectFrom('usage_daily')
        .select(['api_key_id', 'day', 'meter', 'source', 'count'])
        .where('team_id', '=', Number(row.teamId))
        .where('day', '>=', fromDay)
        .where('day', '<=', toDay)
        .orderBy('day', 'asc')
        .execute() as Array<{ api_key_id: number, day: string, meter: string, source: string, count: number }>

      await writeRows(['api_key_id', 'day', 'meter', 'source', 'count'], dailyRows.map(r => ({
        api_key_id: Number(r.api_key_id),
        day: r.day,
        meter: r.meter,
        source: r.source,
        count: Number(r.count),
      })))
    }
    else if (row.type === 'invoices') {
      const subs = await db.selectFrom('subscriptions')
        .select(['id', 'plan', 'provider_status', 'created_at'])
        .where('owner_type', '=', 'team')
        .where('owner_id', '=', String(row.teamId))
        .execute() as Array<{ id: number, plan: string | null, provider_status: string, created_at: unknown }>
      await writeRows(['subscription_id', 'plan', 'status', 'created_at'], subs.map(s => ({
        subscription_id: Number(s.id),
        plan: s.plan ?? 'free',
        status: s.provider_status,
        created_at: dbTime(s.created_at),
      })))
    }
    else if (row.type === 'batch_results') {
      if (!params.batch_id)
        throw new Error('batch_results export requires parameters.batch_id')
      const batch = await getBatchJob(params.batch_id, Number(row.teamId))
      if (!batch.result_path || !existsSync(batch.result_path))
        throw new Error(`Batch result file for ${params.batch_id} is unavailable`)
      const lines = readFileSync(batch.result_path, 'utf8').split(/\r?\n/).filter(Boolean)
      const records = lines.map(l => JSON.parse(l) as Record<string, unknown>)
      const headers = records.length > 0 ? Object.keys(records[0]!) : ['row', 'status']
      await writeRows(headers, records)
    }

    await new Promise<void>((resolve, reject) => {
      stream.on('finish', resolve)
      stream.on('error', reject)
      stream.end()
    })

    const byteSize = statSync(outFile).size
    const ttlHours = Number(config.mapshq.exports.retentionHours || 24)
    const expiresAt = new Date(Date.now() + ttlHours * 3_600_000).toISOString()

    await Export.where('id', row.id).update({
      status: 'ready',
      rowCount,
      byteSize,
      storagePath: outFile,
      expiresAt,
      errorMessage: undefined,
    })

    log.info(`[exports] built ${row.publicId} (${row.type}/${row.format}): ${rowCount} rows, ${byteSize} bytes`)
    return { publicId: row.publicId, rowCount, byteSize, file: outFile }
  }
  catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await Export.where('id', row.id).update({ status: 'failed', errorMessage: message.slice(0, 500) })
    throw err
  }
}

export default new Job({
  name: 'BuildExportJob',
  description: 'Stream customer usage, invoice or batch exports to CSV or JSON (#185)',
  queue: 'default',
  tries: 1,
  timeout: 600,
  async handle(payload: BuildExportPayload) {
    return await buildExportById(payload)
  },
})
