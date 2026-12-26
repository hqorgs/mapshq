import type { KnownStreet, KnownStreetsFile } from '../../app/Data/KnownStreets'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../app/Data/Clustering'
import { KnownStreets, knownStreetsFile, knownStreetsOf, MIN_ARTICLES } from '../../app/Data/KnownStreets'
import { PROFILES } from '../../app/Search/profiles'

const STREETS: KnownStreet[] = [
  ['Q1', 'DE', 52.517, 13.389, 50, 'Unter den Linden'],
  ['Q2', 'DE', 51.340, 12.375, 4, 'Karl-Liebknecht-Straße', 'Karli'],
  ['Q3', 'DE', 48.137, 11.575, MIN_ARTICLES - 1, 'Sendlinger Straße'],
  ['Q4', 'FR', 48.8697, 2.3079, 95, 'avenue des Champs-Élysées', 'Champs-Élysées'],
]
/** South, west, north and east of a street's houses. */
const LINDEN = [52.5160, 13.3800, 52.5175, 13.3960] as const

describe('streets people know (#328)', () => {
  const known = new KnownStreets('de', STREETS)

  it('finds a street by any of its names, where it is', () => {
    expect(known.articlesOf(['unter den linden'], LINDEN)).toBe(50)
    expect(known.articlesOf(['somewhere else', 'karli'], [51.32, 12.37, 51.335, 12.376])).toBe(0)
    expect(known.articlesOf(['somewhere else', 'karli'], [51.32, 12.37, 51.337, 12.376])).toBe(4)
  })

  it('leaves out one of the same name elsewhere, another country\'s, and one hardly anyone wrote about', () => {
    expect(known.articlesOf(['unter den linden'], [51.38, 6.75, 51.39, 6.76])).toBe(0)
    expect(known.articlesOf(['champs elysees'], [48.865, 2.30, 48.873, 2.32])).toBe(0)
    expect(known.articlesOf(['sendlinger strasse', 'sendlinger str'], [48.13, 11.57, 48.14, 11.58])).toBe(0)
  })

  it('says when the streets have changed', () => {
    expect(new KnownStreets('DE', STREETS).sha256).toBe(known.sha256)
    expect(new KnownStreets('DE', STREETS.slice(1)).sha256).not.toBe(known.sha256)
    expect(new KnownStreets('DE', STREETS.slice(0, 3)).sha256).toBe(known.sha256)
  })

  it('raises the importance of the street\'s document', () => {
    const row = { id: 'mhq:street:1', country: 'DE', street: 'Unter den Linden', locality: 'Berlin', region: 'BE', lat: 52.517, lon: 13.389, min_lat: LINDEN[0], min_lon: LINDEN[1], max_lat: LINDEN[2], max_lon: LINDEN[3], n_addr: 40, locality_addresses: 300_000, postcode: '10117', source: 'x' } as unknown as Parameters<typeof toDocument>[0]
    const plain = toDocument(row)
    const raised = toDocument(row, undefined, undefined, known)
    expect(raised.importance).toBeGreaterThan(plain.importance + 200_000)
    expect({ ...raised, importance: 0 }).toEqual({ ...plain, importance: 0 })
  })

  it('has a file with streets of the launch countries only, under CC0', () => {
    const file = JSON.parse(readFileSync(knownStreetsFile(), 'utf8')) as KnownStreetsFile
    expect(file.licence).toBe('CC0-1.0')
    expect(file.streets.length).toBeGreaterThan(3_500)
    const countries = new Set(PROFILES.map(profile => profile.code as string))
    expect(file.streets.filter(([id, country, lat, lng, articles, ...names]) => !/^Q\d+$/.test(id) || !countries.has(country) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || articles < MIN_ARTICLES || !names.length)).toEqual([])
    expect(new Set(file.streets.map(([id]) => id)).size).toBe(file.streets.length)
    expect(knownStreetsOf('DE').articlesOf(['unter den linden'], LINDEN)).toBeGreaterThan(20)
    expect(knownStreetsOf('FR').articlesOf(['avenue des champs elysees', 'av des champs elysees'], [48.8655, 2.3000, 48.8735, 2.3200])).toBeGreaterThan(50)
  })
})
