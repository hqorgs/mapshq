/**
 * The build report (#42): where a build stopped and what changed. Written
 * when a build ends (after the release gate, or when its countries or its
 * assembly failed), kept on the build (`index_builds.report`) and mailed to
 * `config.mapshq.refresh.reportEmail`: the outcome, counts per country against
 * the release before, golden-query recall, the coverage round trip (#43),
 * duration and builder cost.
 */

import type { NotificationPayload } from '@stacksjs/notifications'
import type { CountryTime } from './BuildProgress'
import type { BuildStatus } from './BuildState'
import type { CountCheck, GateReport } from './Gate'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import IndexBuild from '../Models/IndexBuild'
import { dbJson, dbMs, dbTime } from '../Support/dbValues'
import { siteUrl } from '../Support/seo'
import { stepTimes } from './BuildProgress'
import { countryName } from './Gate'

type Build = NonNullable<ReturnType<typeof IndexBuild.find>>

/** A build whose release reached the bucket. */
export const SUCCEEDED: readonly BuildStatus[] = ['uploaded', 'published']

/** Whole minutes from a stored timestamp (SQLite text or a PostgreSQL `Date`) to `to`. */
export function minutesBetween(from: unknown, to: Date): number {
  return Math.max(0, Math.round((to.getTime() - dbMs(from)) / 60_000))
}

export type BuildOutcome = 'published' | 'awaiting_approval' | 'gated_locally' | 'failed' | 'in_progress'

export interface CountryDiff {
  country: string
  name: string
  metrics: Array<{ metric: CountCheck['metric'], previous: number | null, current: number, change: number | null, verdict: CountCheck['verdict'] }>
  golden: { clean: number | null, typo: number | null } | null
  coverage: { sampled: number, top1: number, top5: number, passed: boolean } | null
}

export interface BuildReport {
  release: string
  trigger: 'manual' | 'refresh'
  outcome: BuildOutcome
  /** The release compared against; null for the first. */
  previous: string | null
  at: string
  startedAt: string | null
  durationMinutes: number | null
  /** Builder hours times `refresh.builderHourlyCost`; null when that is not set. */
  costUsd: number | null
  /** Why the build failed or what the gate refused, in plain sentences. */
  problems: string[]
  warnings: string[]
  override: string | null
  countries: CountryDiff[]
  /** How long each country and its steps took, the longest first (#369); reports before it have none. */
  times?: CountryTime[]
}

/** The report of a build as it stands: what happened and what changed against the release before. */
export function buildReport(build: Build, now = new Date()): BuildReport {
  const gate = (dbJson(build.gate) ?? null) as GateReport | null
  const status = String(build.status) as BuildStatus
  const outcome: BuildOutcome = status === 'failed'
    ? 'failed'
    : SUCCEEDED.includes(status)
      ? 'published'
      : status === 'gating' && gate
        ? (String(build.trigger) === 'refresh' && config.mapshq.refresh.publish === 'approval' ? 'awaiting_approval' : 'gated_locally')
        : 'in_progress'
  const startedAt = dbTime(build.startedAt)
  const durationMinutes = startedAt ? minutesBetween(startedAt, now) : null
  const rate = config.mapshq.refresh.builderHourlyCost
  const costUsd = durationMinutes !== null && rate > 0 ? Math.round(durationMinutes / 60 * rate * 100) / 100 : null

  const codes = new Set<string>([
    ...(gate?.counts ?? []).map(c => c.country),
    ...(gate?.golden?.reports ?? []).map(r => r.country),
    ...(gate?.coverage?.countries ?? []).map(c => c.code),
  ])
  const countries = [...codes].sort().map((code): CountryDiff => {
    const golden = gate?.golden?.reports.find(r => r.country === code)
    const qa = gate?.coverage?.countries.find(c => c.code === code)
    const full = qa?.roundTrip.variants.full
    return {
      country: code,
      name: countryName(code),
      metrics: (gate?.counts ?? []).filter(c => c.country === code).map(c => ({ metric: c.metric, previous: c.previous, current: c.current, change: c.change, verdict: c.verdict })),
      golden: golden ? { clean: golden.byClass.clean?.recallAt1 ?? null, typo: golden.byClass.typo?.recallAt1 ?? null } : null,
      coverage: qa && full ? { sampled: qa.roundTrip.sampled, top1: full.top1, top5: full.top5, passed: qa.roundTrip.passed } : null,
    }
  })

  const problems = status === 'failed'
    ? (gate && !gate.passed && !gate.override ? gate.failures : [String(build.error ?? 'The build failed without a recorded error.')])
    : []
  return {
    release: String(build.release),
    trigger: String(build.trigger) === 'refresh' ? 'refresh' : 'manual',
    outcome,
    previous: gate?.previous ?? null,
    at: now.toISOString(),
    startedAt,
    durationMinutes,
    costUsd,
    problems,
    warnings: gate?.warnings ?? [],
    override: gate?.override?.reason ?? null,
    countries,
    // A builder's times come with its gate report; its files are gone with the machine.
    times: gate?.times ?? stepTimes(String(build.release)),
  }
}

/** `2 h 5 min`, `12 min` or `40 s`. */
export function duration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

const pct = (n: number | null | undefined): string => n === null || n === undefined ? '-' : `${(n * 100).toFixed(1)}%`
const signed = (n: number | null): string => n === null ? 'new' : `${n >= 0 ? '+' : ''}${(n * 100).toFixed(1)}%`
const OUTCOME_TEXT: Record<BuildOutcome, string> = {
  published: 'passed the release gate and was published',
  awaiting_approval: 'passed the release gate and waits for approval',
  gated_locally: 'passed the release gate and is kept local',
  failed: 'failed',
  in_progress: 'is still running',
}

/** The report as a plain-text mail. */
export function reportMail(report: BuildReport): NotificationPayload {
  const lines: string[] = [
    `Build ${report.release} (${report.trigger === 'refresh' ? 'scheduled refresh' : 'started by hand'}) ${OUTCOME_TEXT[report.outcome]}.`,
  ]
  if (report.override) lines.push(`It was accepted despite failing the gate: ${report.override}`)
  if (report.problems.length) lines.push(['What went wrong:', ...report.problems.map(p => `- ${p}`)].join('\n'))
  if (report.outcome === 'awaiting_approval') lines.push(`Publish it with: buddy maps:gate --release ${report.release}`)
  if (report.outcome === 'failed' && !report.problems.some(p => p.includes('--resume'))) lines.push(`Fix the cause, then resume it with: buddy maps:build --release ${report.release} --resume`)
  const timing = [
    report.durationMinutes !== null ? `It ran for ${Math.floor(report.durationMinutes / 60)} h ${report.durationMinutes % 60} min` : 'It has no start time',
    report.costUsd !== null ? `, about $${report.costUsd.toFixed(2)} of builder time.` : '.',
  ].join('')
  lines.push(timing)
  if (report.times?.length) {
    const longest = report.times.slice(0, 5).map((t) => {
      const [step, seconds] = Object.entries(t.steps).sort((a, b) => b[1] - a[1])[0]!
      return `- ${countryName(t.country)}: ${duration(t.seconds)}, ${step} ${duration(seconds)} of it`
    })
    lines.push(['The countries that took longest:', ...longest].join('\n'))
  }
  if (report.countries.length) {
    const table = report.countries.map((c) => {
      const counts = c.metrics.map(m => `${m.metric} ${m.current.toLocaleString('en-US')} (${signed(m.change)}${m.verdict === 'ok' ? '' : `, ${m.verdict}`})`).join(', ')
      const golden = c.golden ? `; golden ${pct(c.golden.clean)} clean, ${pct(c.golden.typo)} with a typo` : ''
      const coverage = c.coverage ? `; round trip ${pct(c.coverage.top1)} first, ${pct(c.coverage.top5)} top five${c.coverage.passed ? '' : ' (below threshold)'}` : ''
      return `- ${c.name}: ${counts || 'no counts'}${golden}${coverage}`
    })
    lines.push([`Per country, against ${report.previous ?? 'nothing (first release)'}:`, ...table].join('\n'))
  }
  if (report.warnings.length) lines.push(['Warnings:', ...report.warnings.map(w => `- ${w}`)].join('\n'))
  lines.push(`The build: ${siteUrl()}/admin/builds`)
  return {
    subject: `MapsHQ build ${report.release}: ${report.outcome.replace('_', ' ')}`,
    body: lines.join('\n\n'),
    data: report as unknown as Record<string, unknown>,
  }
}

export async function sendToOps(payload: NotificationPayload): Promise<boolean> {
  const to = config.mapshq.refresh.reportEmail
  if (!to) {
    log.warn(`[refresh] ${payload.subject} (neither MAPS_REFRESH_REPORT_EMAIL nor ALERTS_EMAIL is set, so it was not mailed)`)
    return false
  }
  const results = await notify({ email: to }, payload, ['email'], { ignorePreferences: true })
  const sent = results.some(r => r.success)
  if (!sent) log.warn(`[refresh] "${payload.subject}" was not delivered`)
  return sent
}

/**
 * Stores the build's report on it and mails it. Called where a build stops:
 * after the gate, or when its countries or its assembly failed.
 */
export async function reportBuild(buildId: number, now = new Date()): Promise<BuildReport | null> {
  const build = IndexBuild.find(buildId)
  if (!build) return null
  const report = buildReport(build, now)
  await build.update({ report: JSON.stringify(report) })
  await sendToOps(reportMail(report))
  return report
}
