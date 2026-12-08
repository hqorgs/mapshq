import type { NavigationRouteStep, RoutingEngine } from '../../app/Support/Routing/engine'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { dailyCounter, flushUsage } from '../../app/Billing/meter'
import UsageDaily from '../../app/Models/UsageDaily'
import { encodePolyline, mapValhallaTrip, setRoutingEngine } from '../../app/Support/Routing/engine'
import { cache } from '@stacksjs/cache'
import { navigationSessionKey, touchNavigationSession } from '../../app/Support/Routing/session'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let navKey: string

const navEngine: RoutingEngine = {
  async directions(params) {
    const start = params.waypoints[0]!
    const end = params.waypoints[params.waypoints.length - 1]!
    const mid = { lat: (start.lat + end.lat) / 2, lng: (start.lng + end.lng) / 2 }
    const shape = encodePolyline([start, mid, end], 6)
    return [mapValhallaTrip({
      legs: [{
        shape,
        summary: { length: 2.5, time: 240 },
        maneuvers: [
          {
            type: 1,
            instruction: 'Head north on Friedrichstraße.',
            verbal_pre_transition_instruction: 'Head north on Friedrichstraße for 1 kilometer.',
            street_names: ['Friedrichstraße'],
            length: 1.0,
            time: 100,
            begin_shape_index: 0,
            end_shape_index: 1,
            lanes: [{ directions: ['straight'], valid: true, active: true }],
          },
          {
            type: 10,
            instruction: 'Turn right onto Unter den Linden.',
            verbal_pre_transition_instruction: 'In 200 meters, turn right onto Unter den Linden.',
            street_names: ['Unter den Linden'],
            length: 1.5,
            time: 140,
            begin_shape_index: 1,
            end_shape_index: 2,
            lanes: [{ directions: ['right'], valid: true, active: true }],
          },
          {
            type: 4,
            instruction: 'You have arrived at your destination.',
            verbal_pre_transition_instruction: 'You have arrived.',
            length: 0,
            time: 0,
            begin_shape_index: 2,
            end_shape_index: 2,
          },
        ],
      }],
    })]
  },
  async matrix() { return {} },
  async isochrone() { return [] },
  async match() { return { matchings: [], tracepoints: [] } },
}

beforeAll(async () => {
  await freshBillingState('navigation-test')
  const project = await testProject('Navigation Team')
  const key = await createApiKey({
    owner: { type: 'Project', id: project.projectId },
    name: 'nav-sk',
    kind: 'secret',
    scopes: ['routing'],
  })
  navKey = key.plaintext
  setRoutingEngine(navEngine)
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  setRoutingEngine(null)
  resetThrottle()
  await flushUsage()
})

describe('turn-by-turn navigation sessions and simulated off-route rerouting (#180)', () => {
  it('completes a simulated trip with 3 forced off-route reroutes, voice/banner instructions, and bills exactly 1 navigation session', async () => {
    const token = `nav-trip-${crypto.randomUUID()}`
    const destination = { lat: 52.5163, lng: 13.3777 }

    // 1. Start trip -> opens navigation session (billed: true)
    const startRes = await http.post('/v1/directions', {
      body: {
        waypoints: [{ lat: 52.5200, lng: 13.4050 }, destination],
        profile: 'driving',
        session_token: token,
      },
      headers: { 'X-MapsHQ-Key': navKey },
    })
    expect(startRes.status).toBe(200)
    const startBody = await startRes.json() as {
      routes: Array<{ steps: NavigationRouteStep[] }>
      navigation_session: { session_token: string, reroute_count: number, billed: boolean }
    }
    expect(startBody.navigation_session.billed).toBe(true)
    expect(startBody.navigation_session.reroute_count).toBe(0)
    const steps = startBody.routes[0]!.steps
    expect(steps.length).toBe(3)
    expect(steps[0]!.voiceInstructions?.[0]?.announcement).toContain('Friedrichstraße')
    expect(steps[1]!.bannerInstructions?.[0]?.primary.text).toBe('Unter den Linden')
    expect(steps[1]!.maneuver).toBe('turn-right')
    expect(steps[2]!.maneuver).toBe('arrive')

    // 2. Three forced off-route reroutes inside the same session -> billed: false each time
    const offRoutePositions = [
      { lat: 52.5220, lng: 13.3990 },
      { lat: 52.5190, lng: 13.3920 },
      { lat: 52.5175, lng: 13.3850 },
    ]
    for (let i = 0; i < offRoutePositions.length; i++) {
      const rerouteRes = await http.post('/v1/directions', {
        body: {
          waypoints: [offRoutePositions[i], destination],
          profile: 'driving',
          session_token: token,
        },
        headers: { 'X-MapsHQ-Key': navKey },
      })
      expect(rerouteRes.status).toBe(200)
      const rerouteBody = await rerouteRes.json() as {
        routes: Array<{ steps: NavigationRouteStep[] }>
        navigation_session: { reroute_count: number, billed: boolean }
      }
      expect(rerouteBody.navigation_session.billed).toBe(false)
      expect(rerouteBody.navigation_session.reroute_count).toBe(i + 1)
      expect(rerouteBody.routes[0]!.steps[rerouteBody.routes[0]!.steps.length - 1]!.maneuver).toBe('arrive')
    }

    // 3. Verify total usage billed across the start + 3 reroutes is exactly 1 navigation session and 0 extra directions
    await dailyCounter.flush()
    const navRows = await UsageDaily.where('meter', 'navigation').get()
    const dirRows = await UsageDaily.where('meter', 'directions').get()
    expect(navRows.reduce((s, r) => s + Number(r.count), 0)).toBe(1)
    expect(dirRows.reduce((s, r) => s + Number(r.count), 0)).toBe(0)
  })

  // The counter is in the framework cache (Redis in production), so a reroute
  // that reaches another API process, or comes after a restart, is still part
  // of the trip. It used to be a Map in one process's memory, which billed
  // such a reroute as a new session and never let go of abandoned trips.
  it('keeps the session in the shared cache, with the idle window as its TTL', async () => {
    const token = `nav-${crypto.randomUUID()}`
    expect(await touchNavigationSession(7, token)).toEqual({ billable: 'session', rerouteCount: 0, sessionToken: token })
    expect(await cache.get<number>(navigationSessionKey(7, token))).toBe(1)
    expect(await touchNavigationSession(7, token)).toEqual({ billable: 'none', rerouteCount: 1, sessionToken: token })
    expect(await cache.get<number>(navigationSessionKey(7, token))).toBe(2)

    // An expired (idle) trip starts over as a new session.
    await cache.del(navigationSessionKey(7, token))
    expect((await touchNavigationSession(7, token)).billable).toBe('session')
  })

  it('never shares a session between teams that pick the same token', async () => {
    const token = `nav-${crypto.randomUUID()}`
    expect((await touchNavigationSession(1, token)).billable).toBe('session')
    expect((await touchNavigationSession(2, token)).billable).toBe('session')
    expect((await touchNavigationSession(1, token)).billable).toBe('none')
  })
})
