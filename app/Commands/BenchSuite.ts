// `buddy bench:suite`: unified MapsHQ hot-path benchmark suite.
// Runs deterministic in-process micro/meso benchmarks across every MapsHQ core
// subsystem, optionally saving or comparing against a JSON baseline and
// enforcing latency budgets.
import type { BenchSuiteReport } from '../Data/bench/suite'
import { readFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { compareSuiteReports, formatSuiteMarkdown, runBenchmarkSuite } from '../Data/bench/suite'

interface Options {
  suite?: string
  filter?: string
  samples?: string
  warmup?: string
  json?: boolean
  out?: string
  saveBaseline?: string
  compare?: string
  threshold?: string
  checkBudgets?: boolean
  budgetScale?: string
}

export default defineCommand((cli) => {
  cli
    .command('bench:suite', 'Run the unified MapsHQ hot-path benchmark suite')
    .option('--suite <name>', 'Run only one subsystem suite (normalize, query, geo, ranking, cache, featureId, streetIndex, tier2, tilequery, timezone, ip)')
    .option('--filter <text>', 'Substring filter matched against benchmark id or name')
    .option('--samples <n>', 'Timed batch samples per benchmark', { default: '40' })
    .option('--warmup <n>', 'Warmup batches per benchmark', { default: '6' })
    .option('--budget-scale <factor>', 'Multiplier applied to latency budgets (e.g. 2 on shared CI VMs)', { default: '1' })
    .option('--check-budgets', 'Exit non-zero if any benchmark exceeds its latency budget', { default: false })
    .option('--save-baseline <file>', 'Write JSON report to a baseline file')
    .option('--compare <file>', 'Compare against a saved JSON baseline and fail on regressions')
    .option('--threshold <pct>', 'Regression percentage threshold for --compare', { default: '20' })
    .option('--out <file>', 'Write Markdown summary table to a file')
    .option('--json', 'Emit JSON report')
    .action(async (options: Options) => {
      try {
        const samples = Number(options.samples ?? 40)
        const warmup = Number(options.warmup ?? 6)
        const budgetScale = Number(options.budgetScale ?? 1)
        const threshold = Number(options.threshold ?? 20)
        if (!Number.isFinite(samples) || samples < 5)
          throw new Error(`invalid --samples ${options.samples}`)
        if (!Number.isFinite(warmup) || warmup < 1)
          throw new Error(`invalid --warmup ${options.warmup}`)
        if (!Number.isFinite(budgetScale) || budgetScale <= 0)
          throw new Error(`invalid --budget-scale ${options.budgetScale}`)

        const report = await runBenchmarkSuite({
          suite: options.suite,
          filter: options.filter,
          samples,
          warmup,
          budgetScale,
        })

        const comparison = options.compare
          ? compareSuiteReports(JSON.parse(readFileSync(options.compare, 'utf8')) as BenchSuiteReport, report, threshold)
          : undefined

        if (options.saveBaseline)
          writeFileSync(options.saveBaseline, `${JSON.stringify(report, null, 2)}\n`)

        const markdown = formatSuiteMarkdown(report, comparison)
        if (options.out)
          writeFileSync(options.out, `${markdown}\n`)

        if (options.json) {
          console.log(JSON.stringify(comparison ? { report, comparison } : report, null, 2))
        }
        else {
          console.log(markdown)
          for (const f of report.failures)
            log.error(f)
          if (comparison && !comparison.passed) {
            for (const r of comparison.regressions)
              log.error(`regression ${r.id}: ${r.baselineMeanUs} µs -> ${r.currentMeanUs} µs (+${r.deltaPct}%)`)
          }
        }

        const failedBudget = Boolean(options.checkBudgets) && !report.passedBudgets
        const failedCompare = Boolean(comparison && !comparison.passed)
        process.exitCode = (failedBudget || failedCompare) ? ExitCode.FatalError : ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
