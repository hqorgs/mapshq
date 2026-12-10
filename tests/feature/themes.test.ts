import { beforeAll, describe, expect, it } from 'bun:test'
import { actingAs, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

let alice: { id: number }
let bob: { id: number }

describe('community map themes & voting gallery', () => {
  beforeAll(async () => {
    await refreshDatabase()
    alice = await User.create({ name: 'Alice Cartographer', email: 'alice@themes.test', password: 'correct horse battery staple' })
    bob = await User.create({ name: 'Bob Mapper', email: 'bob@themes.test', password: 'correct horse battery staple' })
  }, 60_000)

  it('lists built-in and Snazzy Maps classic themes publicly with filters', async () => {
    const res = await http.get('/api/themes')
    expect(res.status).toBe(200)
    const body = await res.json() as { data: Array<{ slug: string, source: string, mode: string, palette: { water: string, waterOutline?: string } }> }
    expect(body.data.length).toBeGreaterThanOrEqual(20)
    expect(body.data.some(t => t.slug === 'midnight-commander' && t.source === 'snazzy')).toBe(true)
    expect(body.data.some(t => t.slug === 'subtle-grayscale' && t.source === 'snazzy')).toBe(true)
    expect(body.data.some(t => t.slug === 'dark' && t.palette.waterOutline)).toBe(true)

    const snazzyOnly = await (await http.get('/api/themes?source=snazzy')).json() as { data: Array<{ source: string }> }
    expect(snazzyOnly.data.length).toBeGreaterThanOrEqual(8)
    expect(snazzyOnly.data.every(t => t.source === 'snazzy')).toBe(true)

    const single = await http.get('/api/themes/midnight-commander')
    expect(single.status).toBe(200)
  })

  it('allows signed-in users to vote and toggle votes on built-in and Snazzy Maps themes', async () => {
    expect((await http.post('/api/themes/midnight-commander/vote', {})).status).toBe(401)

    const vote1 = await actingAs(alice).post('/api/themes/midnight-commander/vote', {})
    expect(vote1.status).toBe(200)
    expect(await vote1.json()).toEqual({
      data: { slug: 'midnight-commander', voted: true, votesCount: 1 },
    })

    const vote2 = await actingAs(bob).post('/api/themes/midnight-commander/vote', {})
    expect(vote2.status).toBe(200)
    expect(await vote2.json()).toEqual({
      data: { slug: 'midnight-commander', voted: true, votesCount: 2 },
    })

    // Alice toggling again removes her vote cleanly.
    const unvote = await actingAs(alice).post('/api/themes/midnight-commander/vote', {})
    expect(unvote.status).toBe(200)
    expect(await unvote.json()).toEqual({
      data: { slug: 'midnight-commander', voted: false, votesCount: 1 },
    })

    // Bob still sees voted: true in the listing.
    const listForBob = await (await actingAs(bob).get('/api/themes?q=midnight')).json() as { data: Array<{ slug: string, voted: boolean, votesCount: number }> }
    const mc = listForBob.data.find(t => t.slug === 'midnight-commander')!
    expect(mc.voted).toBe(true)
    expect(mc.votesCount).toBe(1)
  })

  it('submits custom palette and Snazzy Maps JSON themes, enforces validation, and scopes deletion to the author', async () => {
    expect((await http.post('/api/themes', { body: { name: 'Guest Theme', palette: { water: '#123456' } } })).status).toBe(401)
    expect((await actingAs(alice).post('/api/themes', { name: 'Bad Color', palette: { water: 'not-a-hex' } })).status).toBe(400)
    expect((await actingAs(alice).post('/api/themes', { name: 'Empty Palette' })).status).toBe(400)

    // Submit a custom palette theme.
    const createdRes = await actingAs(alice).post('/api/themes', {
      name: 'Kyoto Dusk',
      description: 'Deep twilight indigo with glowing cyan rivers.',
      baseTheme: 'dark',
      palette: { water: '#19547b', roadMajor: '#4b6b8a' },
      tags: ['japan', 'twilight'],
    })
    expect(createdRes.status).toBe(201)
    const { data: kyoto } = await createdRes.json() as { data: { slug: string, votesCount: number, voted: boolean, canDelete: boolean, source: string, palette: { water: string, waterOutline: string } } }
    expect(kyoto.slug).toBe('kyoto-dusk')
    expect(kyoto.source).toBe('community')
    expect(kyoto.votesCount).toBe(1)
    expect(kyoto.voted).toBe(true)
    expect(kyoto.canDelete).toBe(true)
    expect(kyoto.palette.water).toBe('#19547b')
    expect(kyoto.palette.waterOutline).toBeTruthy()

    // Bob can upvote Alice's community theme, pushing it to 2 votes.
    const bobVote = await actingAs(bob).post(`/api/themes/${kyoto.slug}/vote`, {})
    expect(bobVote.status).toBe(200)
    expect((await bobVote.json() as any).data.votesCount).toBe(2)

    // Submit a theme imported directly from Snazzy Maps JSON.
    const snazzyRes = await actingAs(bob).post('/api/themes', {
      name: 'Snazzy Custom Import',
      description: 'Imported from Snazzy Maps JSON.',
      snazzyJson: JSON.stringify([
        { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#1b4f72' }] },
        { featureType: 'landscape', elementType: 'geometry', stylers: [{ color: '#111820' }] },
      ]),
    })
    expect(snazzyRes.status).toBe(201)
    const { data: snazzyItem } = await snazzyRes.json() as { data: { slug: string, palette: { water: string } } }
    expect(snazzyItem.palette.water).toBe('#1b4f72')

    // Bob cannot delete Alice's theme; Alice can.
    expect((await actingAs(bob).delete(`/api/themes/${kyoto.slug}`)).status).toBe(403)
    expect((await actingAs(alice).delete(`/api/themes/${kyoto.slug}`)).status).toBe(200)
    expect((await http.get(`/api/themes/${kyoto.slug}`)).status).toBe(404)
  })
})
