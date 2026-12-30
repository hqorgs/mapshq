import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { IrishRecord } from '../../app/Data/IrishPlaces'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadIrishPlaces, irishNames, irishPlaces } from '../../app/Data/IrishPlaces'

const record = (English_Na: string, over: Partial<IrishRecord> = {}): IrishRecord => ({ English_Na, Irish_Name: ' ', Alternativ: ' ', County: 'CAVAN', ID: 20151, lat: 54.13, lng: -7.68, ...over })
const known: GeoNamesPlace = { id: 7, name: 'Ballymacarbry', ascii: 'Ballymacarbry', alternates: [], lat: 52.267, lng: -7.718, feature: 'PPL', country: 'IE', admin1: 'M', population: 132, timezone: '' }

describe('Ireland\'s towns and townlands (#356)', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-irish-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('writes a townland as people do, and takes both names of one', () => {
    expect(irishNames('BAWNBOY')).toEqual(['Bawnboy'])
    expect(irishNames('ROUGHAN B2133')).toEqual(['Roughan'])
    expect(irishNames('ASHGLEN or GLENNAFUNSHOGE')).toEqual(['Ashglen', 'Glennafunshoge'])
    expect(irishNames('BARCONNY (Cuppage)')).toEqual(['Barconny (Cuppage)'])
    expect(irishNames('KILCOMMON MORE (NORTH)')).toEqual(['Kilcommon More (North)'])
    expect(irishNames('St. JOHN\'S RATH')).toEqual(['St. John\'s Rath'])
    expect(irishNames('O\'MEARA\'S ACRES')).toEqual(['O\'Meara\'s Acres'])
    expect(irishNames('ABBEYLAND and CHARLESTOWN or BALLYNAMONASTER')).toEqual(['Abbeyland and Charlestown', 'Ballynamonaster'])
    expect(irishNames('Cappataggle')).toEqual(['Cappataggle'])
    expect(irishNames(' ')).toEqual([])
  })

  it('gives a townland its county and its Irish name', () => {
    const { places: [bawnboy] } = irishPlaces([record('BAWNBOY', { Irish_Name: 'An Bábhún Buí' })], [])
    expect(bawnboy!.names).toEqual({ display: { en: 'Bawnboy', ga: 'An Bábhún Buí' }, names: ['Bawnboy', 'An Bábhún Buí'] })
    expect(bawnboy!.county).toEqual({ names: ['cavan', 'county cavan', 'co cavan'], shown: 'Cavan' })
    expect(bawnboy!.place).toMatchObject({ name: 'Bawnboy', country: 'IE', population: 0, feature: 'PPL' })
  })

  it('lends its names to a place GeoNames has, and adds it no second time', () => {
    const { places, more } = irishPlaces([
      record('Ballymacarbry', { ID: ' ', County: 'WATERFORD', Irish_Name: 'Baile Mhac Cairbre', lat: 52.268, lng: -7.72 }),
      record('BALLYMACARBRY', { ID: 9, County: 'WATERFORD', lat: 52.27, lng: -7.71 }),
      // The same name in another county.
      record('BALLYMACARBRY', { ID: 10, County: 'CAVAN' }),
    ], [known])
    expect([...more]).toEqual([[7, ['Ballymacarbry', 'Baile Mhac Cairbre']]])
    expect(places.map(p => p.county?.shown)).toEqual(['Cavan'])
  })

  it('knows a place by either of its names', () => {
    const skull = record('Skull', { ID: ' ', County: 'CORK', Alternativ: 'Schull', Irish_Name: 'An Scoil', lat: 51.527, lng: -9.548 })
    const { places, more } = irishPlaces([skull], [{ ...known, name: 'Schull', lat: 51.5266, lng: -9.5456 }])
    expect(places).toEqual([])
    expect(more.get(7)).toEqual(['Skull', 'Schull', 'An Scoil'])
  })

  it('keeps an id while the register keeps the townland', () => {
    const id = (over: Partial<IrishRecord>): string => irishPlaces([record('BAWNBOY', over)], []).places[0]!.id
    expect(id({ lat: 54.1301 })).toBe(id({}))
    expect(id({ ID: 20152 })).not.toBe(id({}))
    expect(id({ ID: ' ' })).not.toBe(id({ ID: ' ', County: 'CORK' }))
  })

  it('refuses a download that was cut off, and names an error of the service', async () => {
    const answer = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch
    await expect(downloadIrishPlaces(dir, answer({ features: [{ attributes: record('BAWNBOY'), geometry: { x: -7.68, y: 54.13 } }] }))).rejects.toThrow('1 records, at least 1900 expected')
    await expect(downloadIrishPlaces(dir, answer({ error: { message: 'Invalid URL' } }))).rejects.toThrow('download answered Invalid URL')
  })

  it('reads every page', async () => {
    const asked: number[] = []
    const pages = (async (url: string) => {
      const query = new URL(url).searchParams
      const offset = Number(query.get('resultOffset'))
      asked.push(offset)
      const total = url.includes('Townlands') ? 48_500 : 2_022
      const size = Math.min(Number(query.get('resultRecordCount')), total - offset)
      return Response.json({
        features: Array.from({ length: size }, (_, i) => ({ attributes: { ...record('BAWN'), ID: offset + i }, geometry: { x: -7 - i / 1e5, y: 53 } })),
        exceededTransferLimit: offset + size < total,
      })
    }) as unknown as typeof fetch
    expect(await downloadIrishPlaces(dir, pages)).toHaveLength(50_522)
    expect(asked.slice(0, 4)).toEqual([0, 2_000, 0, 2_000])
    // Kept for the next build.
    expect(await downloadIrishPlaces(dir, (() => { throw new Error('asked again') }) as unknown as typeof fetch)).toHaveLength(50_522)
  })
})
