import { beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { eraseSubject, exportSubjectData } from '@stacksjs/orm'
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
    const { data: kyoto } = await createdRes.json() as { data: { slug: string, votesCount: number, voted: boolean, canEdit: boolean, canDelete: boolean, source: string, palette: { water: string, waterOutline: string } } }
    expect(kyoto.slug).toBe('kyoto-dusk')
    expect(kyoto.source).toBe('community')
    expect(kyoto.votesCount).toBe(1)
    expect(kyoto.voted).toBe(true)
    expect(kyoto.canEdit).toBe(true)
    expect(kyoto.canDelete).toBe(true)
    expect(kyoto.palette.water).toBe('#19547b')
    expect(kyoto.palette.waterOutline).toBeTruthy()

    // Bob can upvote Alice's community theme, pushing it to 2 votes.
    const bobVote = await actingAs(bob).post(`/api/themes/${kyoto.slug}/vote`, {})
    expect(bobVote.status).toBe(200)
    expect((await bobVote.json() as any).data.votesCount).toBe(2)

    // Editing enforces auth, existence, validation, and author ownership.
    expect((await http.patch(`/api/themes/${kyoto.slug}`, { body: { name: 'Guest Hack' } })).status).toBe(401)
    expect((await actingAs(alice).patch('/api/themes/midnight-commander', { name: 'Cannot Edit Builtin' })).status).toBe(404)
    expect((await actingAs(bob).patch(`/api/themes/${kyoto.slug}`, { name: 'Bob Hijack' })).status).toBe(403)
    expect((await actingAs(alice).patch(`/api/themes/${kyoto.slug}`, { name: 'x' })).status).toBe(400)
    expect((await actingAs(alice).patch(`/api/themes/${kyoto.slug}`, { palette: { water: 'nope' } })).status).toBe(400)
    expect((await actingAs(alice).patch(`/api/themes/${kyoto.slug}`, { sourceUrl: 'javascript:alert(1)' })).status).toBe(400)

    // Alice edits her own theme — palette, metadata, tags, and sourceUrl persist while preserving votes.
    const updatedRes = await actingAs(alice).patch(`/api/themes/${kyoto.slug}`, {
      name: 'Kyoto Midnight',
      description: 'Updated deep indigo with brighter teal waterways.',
      palette: { water: '#1e6e99', waterway: '#2a8ab8', roadMajor: '#5d7c9c' },
      tags: ['kyoto', 'rivers'],
      sourceUrl: 'https://snazzymaps.com/style/1/pale-dawn',
    })
    expect(updatedRes.status).toBe(200)
    const { data: kyotoUpdated } = await updatedRes.json() as {
      data: {
        slug: string
        name: string
        description: string
        votesCount: number
        canEdit: boolean
        sourceUrl: string | null
        tags: string[]
        palette: { water: string, waterway: string, roadMajor: string }
      }
    }
    expect(kyotoUpdated.name).toBe('Kyoto Midnight')
    expect(kyotoUpdated.description).toBe('Updated deep indigo with brighter teal waterways.')
    expect(kyotoUpdated.palette.water).toBe('#1e6e99')
    expect(kyotoUpdated.palette.waterway).toBe('#2a8ab8')
    expect(kyotoUpdated.palette.roadMajor).toBe('#5d7c9c')
    expect(kyotoUpdated.sourceUrl).toBe('https://snazzymaps.com/style/1/pale-dawn')
    expect(kyotoUpdated.tags).toContain('kyoto')
    expect(kyotoUpdated.votesCount).toBe(2)
    expect(kyotoUpdated.canEdit).toBe(true)

    // Bob sees canEdit: false on Alice's theme.
    const bobView = await (await actingAs(bob).get(`/api/themes/${kyoto.slug}`)).json() as { data: { name: string, canEdit: boolean, canDelete: boolean } }
    expect(bobView.data.name).toBe('Kyoto Midnight')
    expect(bobView.data.canEdit).toBe(false)
    expect(bobView.data.canDelete).toBe(false)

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

    // `?mine=1` returns only the requester's own submitted themes.
    const aliceMine = await (await actingAs(alice).get('/api/themes?mine=1')).json() as { data: Array<{ slug: string }> }
    expect(aliceMine.data.map(t => t.slug)).toEqual([kyoto.slug])
    const bobMine = await (await actingAs(bob).get('/api/themes?mine=1')).json() as { data: Array<{ slug: string }> }
    expect(bobMine.data.map(t => t.slug)).toEqual([snazzyItem.slug])
    const guestMine = await (await http.get('/api/themes?mine=1')).json() as { data: Array<{ slug: string }> }
    expect(guestMine.data).toEqual([])

    // Bob cannot delete Alice's theme; Alice can.
    expect((await actingAs(bob).delete(`/api/themes/${kyoto.slug}`)).status).toBe(403)
    expect((await actingAs(alice).delete(`/api/themes/${kyoto.slug}`)).status).toBe(200)
    expect((await http.get(`/api/themes/${kyoto.slug}`)).status).toBe(404)
  })

  it('erases the name on a person\'s themes and their votes with the account, and keeps the votes of others (#492)', async () => {
    const carol = await User.create({ name: 'Carol Hillshade', email: 'carol@themes.test', password: 'correct horse battery staple' })
    const { data: theme } = await (await actingAs(carol).post('/api/themes', { name: 'Alpine Noon', palette: { water: '#2277aa' } })).json() as { data: { slug: string } }
    expect((await actingAs(bob).post(`/api/themes/${theme.slug}/vote`, {})).status).toBe(200)
    const votes = async (userId: number) => await db.selectFrom('map_theme_votes').select('theme_slug').where('user_id', '=', userId).where('theme_slug', '=', theme.slug).execute()
    const author = async () => (await db.selectFrom('map_themes').select(['author_name']).where('slug', '=', theme.slug).executeTakeFirst() as { author_name: string } | undefined)?.author_name
    expect(await author()).toBe('Carol Hillshade')
    expect(await votes(Number(carol.id))).toHaveLength(1)

    const { data } = await exportSubjectData(Number(carol.id))
    expect(data.MapTheme).toMatchObject([{ author_name: 'Carol Hillshade' }])
    expect(data.MapThemeVote).toHaveLength(1)
    await eraseSubject(Number(carol.id))
    expect(await author()).not.toContain('Carol')
    expect(await votes(Number(carol.id))).toHaveLength(0)
    expect(await votes(bob.id)).toHaveLength(1)
    const shown = await (await http.get(`/api/themes/${theme.slug}`)).text()
    expect(shown).toContain('Alpine Noon')
    expect(shown).not.toContain('Carol')
  })
})
