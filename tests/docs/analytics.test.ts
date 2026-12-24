import { describe, expect, it } from 'bun:test'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../..')

/** What `buddy build docs` reads, loaded in a process of its own with the given environment. */
async function docsAnalytics(env: Record<string, string>): Promise<Record<string, unknown>> {
  const script = `console.log('RESULT' + JSON.stringify((await import('./config/docs.ts')).default.analytics))`
  const child = Bun.spawn(['bun', '-e', script], { cwd: ROOT, env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'ignore' })
  const output = await new Response(child.stdout).text()
  return JSON.parse(output.split('RESULT')[1]!)
}

describe('analytics on the docs pages (#103)', () => {
  it('loads AnalyticsHQ for the site in production', async () => {
    expect(await docsAnalytics({ APP_ENV: 'production', ANALYTICSHQ_SITE_ID: 'site-test' })).toEqual({
      enabled: true,
      siteId: 'site-test',
      scriptSrc: 'https://analyticshq.org/script.js',
    })
  })

  it('stays off outside production and staging', async () => {
    expect(await docsAnalytics({ APP_ENV: 'testing', ANALYTICSHQ_SITE_ID: 'site-test' })).toMatchObject({ enabled: false })
  })
})
