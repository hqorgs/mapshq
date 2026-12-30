import type { StreetDocument } from '../../../app/Search/StreetIndex'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { idStability } from '../../../app/Search/idStability'
import { computeRedirects, computeRedirectsTwoPass, openRedirects, readRedirects, readStreetIdCounts, REDIRECTS_FILE, writeRedirects } from '../../../app/Search/redirects'

const doc = (id: string, name: string, lat: number, lng: number, extra: Partial<StreetDocument> = {}): StreetDocument => ({
  id,
  kind: 'street',
  name,
  locality: ['paris'],
  country: 'FR',
  location: { lat, lng },
  importance: 1,
  ...extra,
})

const TODAY = '2026-12-04'
const options = { today: TODAY, tombstoneDays: 365 }
const successors = (map: Map<string, { successor: string | null }>) => Object.fromEntries([...map].map(([id, row]) => [id, row.successor]))

const root = mkdtempSync(join(tmpdir(), 'mapshq-redirects-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('id redirects (#58)', () => {
  it('redirects a merged document to the nearest successor with the same identity, and tombstones the rest', () => {
    const before = [
      doc('1', 'rue de la paix', 48.869, 2.331),
      doc('2', 'rue de rivoli', 48.86, 2.34),
      doc('3', 'rue disparue', 48.87, 2.35),
      // Same name, but another locality: no successor among Paris streets.
      doc('4', 'rue de la paix', 45.76, 4.83, { locality: ['lyon'] }),
      // Same name and place, but a place, not a street.
      doc('5', 'paris', 48.85, 2.35, { kind: 'place' }),
    ]
    const after = [
      doc('10', 'rue de la paix', 48.8695, 2.3315),
      doc('11', 'rue de la paix', 48.9, 2.4), // the same name farther away loses to the nearer one
      doc('2', 'rue de rivoli', 48.86, 2.34),
      doc('12', 'paris', 48.8566, 2.3522, { kind: 'place' }),
    ]
    const { redirects, counts } = computeRedirects(before, after, new Map(), options)
    expect(successors(redirects)).toEqual({ 1: '10', 3: null, 4: null, 5: '12' })
    expect(redirects.get('3')!.since).toBe(TODAY)
    expect(counts).toEqual({ kept: 1, moved: 2, corrected: 0, gone: 2, carried: 0, expired: 0, rows: 4, countries: { FR: { kept: 1, moved: 1, gone: 2 } } })
  })

  it('does not merge across the radius', () => {
    const { redirects } = computeRedirects([doc('1', 'rue longue', 48.8, 2.3)], [doc('2', 'rue longue', 48.82, 2.3)], new Map(), options)
    expect(redirects.get('1')!.successor).toBeNull()
  })

  describe('a street whose town or name was corrected (#289)', () => {
    const box = (west: number, south: number, east: number, north: number) => ({ bbox: [west, south, east, north] as [number, number, number, number] })
    const us = (id: string, name: string, town: string, lat: number, lng: number, bounds: [number, number, number, number], extra: Partial<StreetDocument> = {}) =>
      doc(id, name, lat, lng, { country: 'US', locality: [town], ...box(...bounds), ...extra })
    const successorOf = (before: StreetDocument, ...after: StreetDocument[]) => computeRedirects([before], after, new Map(), options)

    const old = us('1', 'main street', 'unincorporated', 39.5005, -104.7005, [-104.702, 39.5, -104.699, 39.501])

    it('is followed to its corrected town', () => {
      const { redirects, counts } = successorOf(old, us('10', 'main street', 'parker', 39.5006, -104.7004, [-104.702, 39.5, -104.699, 39.501]))
      expect(redirects.get('1')!.successor).toBe('10')
      expect(counts).toMatchObject({ moved: 1, corrected: 1, gone: 0 })
    })

    it('is followed into a longer street it is now a part of', () => {
      // The position of the whole is 5 km from that of the part.
      const whole = us('10', 'main street', 'parker', 39.55, -104.7, [-104.71, 39.49, -104.69, 39.6])
      expect(successorOf(old, whole).redirects.get('1')!.successor).toBe('10')
    })

    it('is followed when its source wrote it in another way (#307)', () => {
      const here: [number, number, number, number] = [2.65, 39.57, 2.66, 39.575]
      const at = (id: string, name: string, country: string, extra: Partial<StreetDocument> = {}) => doc(id, name, 39.572, 2.655, { country, ...box(...here), ...extra })
      for (const [country, was, now] of [
        ['ES', 'calle robles de los', 'calle de los robles'],
        ['ES', 'puerto manacor', 'manacor'],
        ['ES', 'aldea alameda requejo el', 'el requejo'],
        ['CA', '6 hwy w', 'hwy 6 w'],
        ['EE', 'kalikula suur kalikula uhistu', 'suur kalikula uhistu'],
      ] as const) {
        const { redirects, counts } = successorOf(at('1', was, country), at('10', now, country), at('11', 'otra', country))
        expect([was, redirects.get('1')!.successor]).toEqual([was, '10'])
        expect(counts).toMatchObject({ moved: 1, corrected: 1, gone: 0 })
      }
      // Without its first word it is only the same street on the same ground.
      const longer = at('10', 'manacor', 'ES', box(2.6, 39.5, 2.7, 39.6))
      expect(successorOf(at('1', 'puerto manacor', 'ES'), longer).redirects.get('1')!.successor).toBeNull()
      // The same words elsewhere are another street.
      const elsewhere = doc('10', 'calle de los robles', 40.4, -3.7, { country: 'ES', ...box(-3.71, 40.39, -3.69, 40.41) })
      expect(successorOf(at('1', 'calle robles de los', 'ES'), elsewhere).redirects.get('1')!.successor).toBeNull()
      // Fewer words left out wins, however the documents come.
      expect(successorOf(at('1', 'puerto de la mar', 'ES'), at('10', 'la mar', 'ES'), at('11', 'de la mar', 'ES')).redirects.get('1')!.successor).toBe('11')
    })

    it('is followed when its name says the same in other letters (#376)', () => {
      const here: [number, number, number, number] = [2.65, 39.57, 2.66, 39.575]
      const at = (id: string, name: string, country: string, bounds = here) => doc(id, name, 39.572, 2.655, { country, ...box(...bounds) })
      for (const [country, was, now] of [
        ['CA', 'saddlecrest landng ne', 'saddlecrest landing northeast'], ['CA', 'mahogany ctr se', 'mahogany centre se'], ['CA', 'hill ave exten', 'hill ave extension'], ['CA', '220 siderd', '220 sideroad'],
        ['CA', '16 hwy w', 'highway 16 w'], ['CA', '95a hwy', 'highway 95a'], ['CA', 'monks pssge', 'monks passage'], ['CA', '104 a frrte', '104 a fire route'], ['US', 'buchanan rd 228', 'buchanan road'], ['US', 'gulf breeze pkwy lot 7', 'gulf breeze parkway'], ['US', 'sw egret cir cir sw', 'sw egret cir'], ['US', 'east e riverview av avenue', 'east riverview avenue'],
        ['US', 'presley dr drive', 'presley drive'], ['US', 'hickory st street', 'hickory street'], ['US', 'woodruff 411 rd road', 'woodruff 411 road'],
        ['BE', 'rue de la paix mt', 'rue de la paix'], ['DE', 'germaniastr po', 'germaniastr'], ['US', 'foothills bl ste 111', 'foothills boulevard'],
        ['MX', 'calle c 37', 'calle 37'], ['MX', 'cerrada cda del pozo', 'cerrada del pozo'], ['MX', 'calle amap0la', 'calle amapola'], ['MX', 'calle c 10a sur', 'calle 10a sur'], ['MX', 'otro ctra a chicoasen', 'ctra a chicoasen'], ['MX', 'calle po de las palmas', 'po de las palmas'],
      ] as const) expect(successorOf(at('1', was, country), at('10', now, country)).redirects.get('1')!.successor).toBe('10')
      for (const [country, was, now] of [
        ['MX', 'calle c 37', 'calle 38'], ['MX', 'calle c', 'calle d'], ['MX', 'calle 20', 'calle 2'], ['ES', 'calle c 37', 'calle 37'],
        ['US', '1st street', '2nd street'], ['US', 'main street n', 'main street s'], ['US', 'elm st ct', 'elm st'], ['US', 'main street n', 'main street'], ['US', 'road 41', 'road 411'],
        ['US', 'pine ct', 'pinecrest ct'], ['CA', '16 hwy w', 'highway 17 w'], ['CA', '16 hwy w', 'highway 16 e'], ['US', 'east e street', 'east f street'], ['US', 'egret cir sw', 'egret cir'], ['US', 'county road 228', 'county road'], ['US', 'old state rd 228', 'old state rd'], ['US', 'avenue 12', 'avenue'], ['CA', 'range road 12', 'range road'], ['US', 'magnolia ct', 'magnolia dr'], ['CA', 'lake se', 'lake street'], ['DE', 'germaniastr po', 'germaniaplatz'], ['US', 'main street', 'main street north'], ['MX', 'privada ninguno', 'privada'],
      ] as const) expect(successorOf(at('1', was, country), at('10', now, country)).redirects.get('1')!.successor).toBeNull()
      const passage = doc('10', 'monks pass', 39.572, 2.655, { country: 'CA', name_alt: ['monks passage'], ...box(...here) })
      expect(successorOf(at('1', 'monks pssge', 'CA'), passage).redirects.get('1')!.successor).toBe('10')
      // On other ground a name written out is another street, and the one with more ground in common wins.
      const beside: [number, number, number, number] = [2.658, 39.57, 2.7, 39.6]
      expect(successorOf(at('1', 'drayton pvt', 'CA'), at('10', 'drayton private', 'CA', beside)).redirects.get('1')!.successor).toBeNull()
      // The part of one district, in the whole street of now.
      const whole: [number, number, number, number] = [2.6, 39.55, 2.7, 39.6]
      expect(successorOf(at('1', 'chaussee de chatelet gy', 'BE'), at('10', 'chaussee de chatelet', 'BE', whole)).redirects.get('1')!.successor).toBe('10')
      for (const [was, now] of [['calle c 37', 'calle 37'], ['otro ctra a chicoasen', 'ctra a chicoasen'], ['calle po de las palmas', 'po de las palmas']] as const)
        expect(successorOf(at('1', was, 'MX'), at('10', now, 'MX', whole)).redirects.get('1')!.successor).toBe('10')
      expect(successorOf(at('1', 'calle privanza', 'MX'), at('10', 'privanza', 'MX', whole)).redirects.get('1')!.successor).toBeNull()
      expect(successorOf(at('1', 'queenston hts se', 'CA'), at('10', 'queenston heights se', 'CA', whole)).redirects.get('1')!.successor).toBe('10')
      expect(successorOf(at('1', 'drayton pvt', 'CA'), at('10', 'drayton private', 'CA', [2.65, 39.57, 2.665, 39.576]), at('11', 'drayton private', 'CA')).redirects.get('1')!.successor).toBe('11')
    })

    it('is followed when an older reading of a register wrote more than the street (#418)', () => {
      const here: [number, number, number, number] = [-7.6, 43.5, -7.599, 43.501]
      const whole: [number, number, number, number] = [-7.61, 43.49, -7.59, 43.51]
      const at = (id: string, name: string, country: string, bounds = here, name_alt: string[] = []) => doc(id, name, 43.5005, -7.5995, { country, name_alt, ...box(...bounds) })
      for (const [country, was, now, ...alt] of [
        ['ES', 'lugar chao o pq dornas', 'lugar o chao dornas'], ['ES', 'lugar sisto pq torre a', 'lugar a sisto torre'], ['ES', 'puerto 8437', 'calle 8437', 'carrer 8437'], ['ES', 'puerto 9', 'c 9', 'calle 9'],
        ['ES', 'calleja cjon almazara', 'calleja almazara'], ['ES', 'pasaje pasadizo bernales', 'pasaje los bernales'], ['ES', 'diseminados diseminado', 'diseminado'],
        ['ES', 'cno tejar cabuea es', 'cno tejar cabuenes'], ['ES', 'cno castaa eu del jove veria a', 'cno del castaneu jove verina'], ['ES', 'calle coroa a', 'calle corona'],
        ['ES', 'calle karrika san pedro done petri', 'calle san pedro', 'done petri karrika'], ['ES', 'trva zeharkalea zariquiegui zarikiegi', 'trva zariquiegui', 'travesia zariquiegui', 'zarikiegi zeharkalea'],
        ['ES', 'calle torre', 'calle la torre'], ['ES', 'pl constitucion', 'pl de la constitucion'], ['PT', 'rua amoreiras', 'rua das amoreiras'],
        ['DE', 'hamel str 22 68', 'hamel str'], ['DE', 'bundes str 101 116', 'bundes str 1 45', 'bundes str'], ['DE', 'effengrube 14', 'effengrube'], ['DE', 'kant str wss', 'kant str'],
        ['FR', 'rue pasteur 50170 pontorson', 'rue pasteur'], ['FR', 'rue de laferte', 'rue de la ferte'], ['FR', 'mont bel', 'montbel'], ['FR', 'rue de pontoise abd', 'rue de pontoise'], ['ES', 'calle les salines de', 'calle de les salines'], ['CA', 'park st exten', 'park st extension'], ['GB', 'kiers bridge cl', 'kier s bridge cl'],
        ['BE', 'chee de gilly rte', 'chee de gilly'], ['BE', 'churchill str winston kru', 'winston churchill str'],
      ] as const) expect([was, successorOf(at('1', was, country), at('10', now, country, whole, [...alt])).redirects.get('1')!.successor]).toEqual([was, '10'])
      for (const [country, was, now, ...alt] of [
        ['ES', 'lugar chao o pq dornas', 'lugar o chao cabreiros'], ['ES', 'puerto 8437', 'calle 8438'], ['ES', 'calle a poligono sur', 'calle e poligono sur'], ['ES', 'calle karrika san pedro done petri', 'calle san pablo', 'done paulo karrika'],
        ['ES', 'calle pena alta', 'calle peral alta'], ['IT', 'via torre', 'via della torre'], ['FR', 'puerto 9', 'calle 9'],
        ['DE', 'str 5', 'str 6'], ['DE', 'strasse 5', 'strasse'], ['DE', 'weg 3', 'weg'], ['FR', '50170 pontorson', '50170'], ['FR', 'allee 1', 'allee 11'], ['GB', 'pine cl 1', 'pine cl 11'],
      ] as const) expect([was, successorOf(at('1', was, country), at('10', now, country, whole, [...alt])).redirects.get('1')!.successor]).toEqual([was, null])
      // Only where the old one was.
      expect(successorOf(at('1', 'hamel str 22 68', 'DE'), at('10', 'hamel str', 'DE', [-7.5, 43.4, -7.49, 43.41])).redirects.get('1')!.successor).toBeNull()
    })

    it('is followed when an American register no longer writes a unit or a label with it (#428, #430, #436)', () => {
      const here: [number, number, number, number] = [-92.34, 38.94, -92.33, 38.95]
      const whole: [number, number, number, number] = [-92.4, 38.9, -92.3, 39]
      const at = (id: string, name: string, bounds = here, country = 'US') => doc(id, name, 38.945, -92.335, { country, ...box(...bounds) })
      for (const [was, now] of [
        ['apt e mexico gravel road', 'east mexico gravel road'], ['ste red tail drive', 'red tail drive'], ['block luna road', 'luna road'], ['unit south bethel church rd', 'south bethel church road'],
        ['camping loop road site f30', 'camping loop road'], ['scenic river ln cnd 219', 'scenic river lane'], ['pacheco rd sp 43', 'pacheco road'], ['highway 87 s acc 2', 'highway 87 s'], ['highway 90 acc 1', 'highway 90'],
        ['aviation dr hangar aaa 2', 'aviation drive'], ['alabama st lift station 1', 'alabama street'], ['happy hollow road wc 4476', 'happy hollow road'], ['29th street rear', '29th street'], ['liberty street garag', 'liberty street'],
        ['franklin st exd', 'franklin st extended'], ['spring st exn', 'spring st extension'], ['love loop spr', 'love loop spur'], ['bilter road part', 'bilter road'], ['tyree mountain wc 14', 'tyree mountain'], ['cll los riveras', 'calle los riveras'], ['null konklin rd', 'konklin rd'], ['vz county road 3501', 'county road 3501'], ['vz co rd 1104', 'county rd 1104'], ['vz 4811', 'county rd 4811'], ['ferry road 3m', 'ferry road'], ['banks road null', 'banks road'],
        ['lake forest rd 8', 'lake forest road'], ['whitney ranch pkwy 737', 'whitney ranch parkway'], ['national ave 62', 'national avenue'],
      ] as const) expect([was, successorOf(at('1', was), at('10', now, whole)).redirects.get('1')!.successor]).toEqual([was, '10'])
      for (const [was, now] of [
        ['apt rollins road', 'rollins court'], ['lot street', 'street'], ['camping loop road site f30', 'camping road'], ['cell tower road', 'tower road'],
        ['oak office park', 'oak'], ['old barn', 'old'], ['happy hollow road wc 4476', 'happy hollow drive'], ['n shop street', 's street'],
        ['forest road 8', 'forest road'], ['n forest rd 8', 'n forest road'], ['ranch road 12', 'ranch road'], ['national forest rd 228', 'national forest road'],
      ] as const) expect([was, successorOf(at('1', was), at('10', now, whole)).redirects.get('1')!.successor]).toEqual([was, null])
      // A label is an American register's, and the street must be where the old one was.
      expect(successorOf(at('1', 'happy hollow road wc 4476', here, 'CA'), at('10', 'happy hollow road', whole, 'CA')).redirects.get('1')!.successor).toBeNull()
      expect(successorOf(at('1', 'apt rollins road'), at('10', 'rollins road', [-92.3, 38.9, -92.2, 38.92])).redirects.get('1')!.successor).toBeNull()
    })

    it('is followed to the street of its very name on shared ground, though its middle lies outside (#376)', () => {
      const curry = us('1', 'curry road', 'nc', 39.5, -104.7, [-104.71, 39.49, -104.69, 39.51])
      expect(successorOf(curry, us('10', 'curry road', 'burlington', 39.495, -104.705, [-104.71, 39.49, -104.702, 39.4985])).redirects.get('1')!.successor).toBe('10')
      expect(successorOf(curry, us('10', 'curry road', 'burlington', 39.48, -104.72, [-104.73, 39.47, -104.708, 39.4905])).redirects.get('1')!.successor).toBeNull()
    })

    it('is not taken for the street of that name in the next town', () => {
      const next = us('10', 'main street', 'franktown', 39.509, -104.7005, [-104.702, 39.5025, -104.699, 39.515])
      expect(successorOf(old, next).redirects.get('1')!.successor).toBeNull()
    })

    it('is followed to its corrected name, when the old one is still a name of it and it covers the same ground', () => {
      const before = us('1', 'ulica marszalkowska', 'warszawa', 52.23, 21.01, [21.008, 52.22, 21.012, 52.24])
      const after = us('10', 'marszalkowska', 'warszawa', 52.23, 21.01, [21.008, 52.22, 21.012, 52.24], { name_alt: ['ul marszalkowska', 'ulica marszalkowska'] })
      expect(successorOf(before, after).redirects.get('1')!.successor).toBe('10')
    })

    it('leads from a house once read as a street of its own to its street', () => {
      // 'Ulica 8. marta 48, Kneževi Vinogradi', read as a street with a town called 'marta 48 knezevi vinogradi' (#261).
      const before = us('1', 'ul 8 marta', 'marta 48 knezevi vinogradi', 45.7472, 18.726, [18.726, 45.7472, 18.726, 45.7472])
      const after = us('10', '8 marta', 'knezevi vinogradi', 45.748, 18.727, [18.725, 45.746, 18.729, 45.75], { name_alt: ['ul 8 marta'] })
      expect(successorOf(before, after).redirects.get('1')!.successor).toBe('10')
    })

    it('is not taken for a street that only crosses it and shares one of its names', () => {
      const before = us('1', 'east 5th street', 'austin', 30.265, -97.74, [-97.76, 30.264, -97.72, 30.266], { name_alt: ['5th'] })
      const crossing = us('10', '5th avenue', 'austin', 30.265, -97.74, [-97.741, 30.25, -97.739, 30.28], { name_alt: ['5th'] })
      expect(successorOf(before, crossing).redirects.get('1')!.successor).toBeNull()
    })

    it('prefers the street of its own name, then the one on the same ground', () => {
      const ground: [number, number, number, number] = [-104.702, 39.5, -104.699, 39.501]
      const other = us('9', 'old main street', 'parker', 39.5005, -104.7005, ground, { name_alt: ['main street'] })
      const long = us('10', 'main street', 'parker', 39.55, -104.7, [-104.71, 39.49, -104.69, 39.6])
      const same = us('11', 'main street', 'lone tree', 39.5005, -104.7005, ground)
      expect(successorOf(old, other, long, same).redirects.get('1')!.successor).toBe('11')
      expect(successorOf(old, other, long).redirects.get('1')!.successor).toBe('10')
    })

    it('leads to nothing in another country, and a town never leads to the one around it', () => {
      const abroad = us('10', 'main street', 'parker', 39.5005, -104.7005, [-104.702, 39.5, -104.699, 39.501], { country: 'CA' })
      expect(successorOf(old, abroad).redirects.get('1')!.successor).toBeNull()
      const town = doc('1', 'saint denis', 48.93, 2.35, { kind: 'place', locality: ['saint denis'] })
      const around = doc('10', 'saint denis', 48.93, 2.35, { kind: 'place', locality: ['seine saint denis'], ...box(2, 48, 3, 49) })
      expect(successorOf(town, around).redirects.get('1')!.successor).toBeNull()
    })

    it('comes out the same from a release read in two passes', async () => {
      const before = [old, us('2', 'gone road', 'parker', 39.6, -104.6, [-104.61, 39.59, -104.59, 39.61])]
      const after = [us('10', 'main street', 'parker', 39.5006, -104.7004, [-104.702, 39.5, -104.699, 39.501])]
      const whole = computeRedirects(before, after, new Map(), options)
      const streamed = await computeRedirectsTwoPass(() => before, () => after, new Map(), options)
      expect(streamed).toEqual(whole)
      expect(successors(streamed.redirects)).toEqual({ 1: '10', 2: null })
    })
  })

  it('carries the previous table forward, resolving chains, dropping ids that came back', () => {
    // Release 1 had 1 and 7; release 2 merged 1 into 2 and removed 7; release 3 merges 2 into 3 and brings 7 back.
    const since = '2026-11-01'
    const previous = new Map([['1', { successor: '2', since }], ['7', { successor: null, since }], ['8', { successor: '9', since }], ['9', { successor: '8', since }]])
    const { redirects, counts } = computeRedirects([doc('2', 'rue a', 48.8, 2.3)], [doc('3', 'rue a', 48.8001, 2.3), doc('7', 'rue b', 48.81, 2.3)], previous, options)
    expect(redirects.get('1')).toEqual({ successor: '3', since })
    expect(redirects.get('2')).toEqual({ successor: '3', since: TODAY })
    expect(redirects.has('7')).toBe(false)
    // A cycle, which a correct build never writes, resolves to a tombstone instead of looping.
    expect(redirects.get('8')!.successor).toBeNull()
    expect(counts.carried).toBe(3)
  })

  it('forgets tombstones after the grace period and keeps merge redirects for good', () => {
    const previous = new Map([
      ['1', { successor: null, since: '2025-12-04' }],
      ['2', { successor: null, since: '2025-12-03' }],
      ['3', { successor: '10', since: '2020-01-01' }],
    ])
    const { redirects, counts } = computeRedirects([], [doc('10', 'rue a', 48.8, 2.3)], previous, options)
    expect(successors(redirects)).toEqual({ 1: null, 3: '10' })
    expect(counts.expired).toBe(1)
  })

  it('writes, reads and serves the table, with uint64 ids beyond the signed range', () => {
    const big = (2n ** 64n - 5n).toString()
    const map = new Map([['1', { successor: '10', since: TODAY }], ['3', { successor: null, since: TODAY }], [big, { successor: '2', since: TODAY }]])
    writeRedirects(root, map, { release: 'b', previous: 'a' })
    expect(readRedirects(root)).toEqual(map)
    expect(readStreetIdCounts(root)).toBeNull()
    writeRedirects(root, map, { release: 'b', previous: 'a', countries: { FR: { kept: 5, moved: 2, gone: 1 } } })
    expect(readStreetIdCounts(root)).toEqual({ previous: 'a', countries: { FR: { kept: 5, moved: 2, gone: 1 } } })
    expect(readRedirects(root)).toEqual(map)
    const file = openRedirects(join(root, REDIRECTS_FILE))
    try {
      expect(file.get('1')).toBe('10')
      expect(file.get('3')).toBeNull()
      expect(file.get(big)).toBe('2')
      expect(file.get('99')).toBeUndefined()
      expect(file.get('not a number')).toBeUndefined()
    }
    finally {
      file.close()
    }
    expect(readRedirects(join(root, 'missing')).size).toBe(0)
  })

  it('counts redirected street and address ids as kept', () => {
    const set = (...ids: string[]) => new Set(ids)
    const before = { streets: set('1', '2', '3'), addresses: set('1:5', '1:7', '2:1') }
    const after = { streets: set('10', '2'), addresses: set('10:5', '2:1') }
    const result = idStability(before, after, new Map([['1', { successor: '10', since: TODAY }], ['3', { successor: null, since: TODAY }]]))
    expect(result.streets).toEqual({ before: 3, kept: 2, added: 1, share: 2 / 3 })
    // 1:5 follows its street to 10:5; 1:7 is not on the successor.
    expect(result.addresses).toEqual({ before: 3, kept: 2, added: 1, share: 2 / 3 })
  })
})
