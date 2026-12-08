import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { actingAs } from '@stacksjs/testing'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import TileHealthCheck from '../../../app/Models/TileHealthCheck'
import User from '../../../app/Models/User'
import { adminGroups, dashboardGroups, footerGroups } from '../../../resources/data/navigation'
import { freshBillingState } from '../../fixtures/billing'

let staffUser: any
let regularUser: any

beforeAll(async () => {
  await freshBillingState('platform-views-test')
  staffUser = await User.create({ name: 'Staff Ops', email: 'staff-tiles@mapshq.org', password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(staffUser.id)).execute()
  regularUser = await User.create({ name: 'Regular Dev', email: 'regular-dev@example.com', password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(regularUser.id)).execute()
})

afterAll(async () => {
  // Cleanup handled by freshBillingState in next suite
})

describe('Dashboard & Admin Platform/Enterprise Views + Tile Health API', () => {
  it('registers platform, enterprise, admin tiles, and security/SLA navigation links', () => {
    const platform = dashboardGroups.find(g => g.label === 'Platform')!.links
    expect(platform.some(l => l.href === '/dashboard/datasets')).toBe(true)
    expect(platform.some(l => l.href === '/dashboard/extracts')).toBe(true)
    expect(platform.some(l => l.href === '/dashboard/exports')).toBe(true)

    const team = dashboardGroups.find(g => g.label === 'Team')!.links
    expect(team.some(l => l.href === '/dashboard/enterprise')).toBe(true)

    const ops = adminGroups.find(g => g.label === 'Operations')!.links
    expect(ops.some(l => l.href === '/admin/tiles')).toBe(true)
    expect(ops.some(l => l.href === '/admin/corrections')).toBe(true)

    const legal = footerGroups.find(g => g.label === 'Legal')!.links
    expect(legal.some(l => l.href === '/security')).toBe(true)
    expect(legal.some(l => l.href === '/legal/sla')).toBe(true)
  })

  it('renders all 5 new dashboard and admin .stx views cleanly', async () => {
    const options = await loadStxConfig(process.cwd())

    const datasetsHtml = await renderTemplate('resources/views/dashboard/datasets.stx', { options })
    expect(datasetsHtml).toContain('data-datasets="page"')
    expect(datasetsHtml).toContain('/v1/datasets')

    const extractsHtml = await renderTemplate('resources/views/dashboard/extracts.stx', { options })
    expect(extractsHtml).toContain('data-extracts="page"')
    expect(extractsHtml).toContain('data-extracts="estimate"')

    const exportsHtml = await renderTemplate('resources/views/dashboard/exports.stx', { options })
    expect(exportsHtml).toContain('data-exports="page"')
    expect(exportsHtml).toContain('/v1/exports')

    const enterpriseHtml = await renderTemplate('resources/views/dashboard/enterprise.stx', { options })
    expect(enterpriseHtml).toContain('data-enterprise="spend-cap"')
    expect(enterpriseHtml).toContain('data-enterprise="sso"')
    expect(enterpriseHtml).toContain('data-enterprise="sla"')

    const adminTilesHtml = await renderTemplate('resources/views/admin/tiles.stx', { options })
    expect(adminTilesHtml).toContain('data-admin-tiles="health"')
    expect(adminTilesHtml).toContain('data-admin-tiles="instances"')
  }, 120_000)

  it('GET /api/admin/tile-health enforces admin access and returns recorded TileHealthCheck history (#170)', async () => {
    await TileHealthCheck.create({
      status: 'ok',
      planetDate: '2026-12-07',
      ageDays: 1,
      tilejsonOk: true,
      layersOk: true,
      lowZoomBytes: 12000,
      highZoomBytes: 24500,
      buildStatus: 'succeeded',
      alertState: 'none',
    })

    const denied = await actingAs(regularUser).get('/api/admin/tile-health')
    expect(denied.status).toBe(403)

    const prevAdmins = process.env.ADMIN_EMAILS
    process.env.ADMIN_EMAILS = 'staff-tiles@mapshq.org'
    try {
      const ok = await actingAs(staffUser).get('/api/admin/tile-health')
      expect(ok.status).toBe(200)
      const body = await ok.json() as { summary: { status: string, latest_release: string }, checks: Array<{ low_zoom_bytes: number }> }
      expect(body.summary.status).toBe('ok')
      expect(body.summary.latest_release).toBe('2026-12-07')
      expect(body.checks[0]!.low_zoom_bytes).toBe(12000)
    }
    finally {
      if (prevAdmins === undefined) delete process.env.ADMIN_EMAILS
      else process.env.ADMIN_EMAILS = prevAdmins
    }
  })
})
