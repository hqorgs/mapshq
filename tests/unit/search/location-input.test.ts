import { describe, expect, it } from 'bun:test'
import { parseLocationInput } from '../../../app/Search/Query/LocationInput'
import { decodePlusCode, encodePlusCode, isFullPlusCode, isShortPlusCode, isValidPlusCode, recoverNearest } from '../../../app/Search/Query/plusCode'

const near = (actual: number, expected: number, within = 1e-4): void => {
  expect(Math.abs(actual - expected)).toBeLessThan(within)
}

describe('plus codes (#150)', () => {
  it('decodes a full code to the middle of its cell', () => {
    const area = decodePlusCode('8FW4V75V+8Q')
    near(area.center.lat, 48.8583125, 1e-9)
    near(area.center.lng, 2.2944375, 1e-9)
    expect(area.length).toBe(10)
    near(area.north - area.south, 0.000125, 1e-9)
    near(area.east - area.west, 0.000125, 1e-9)
  })

  it('decodes eleven digits into the 5 by 4 grid, and padded codes into large cells', () => {
    const fine = decodePlusCode('8FW4V75V+8QX')
    near(fine.north - fine.south, 0.000125 / 5, 1e-10)
    near(fine.east - fine.west, 0.000125 / 4, 1e-10)
    const padded = decodePlusCode('8FW40000+')
    expect(padded.length).toBe(4)
    near(padded.north - padded.south, 1, 1e-9)
    near(padded.south, 48, 1e-9)
    near(padded.west, 2, 1e-9)
  })

  it('encodes a point and round-trips', () => {
    expect(encodePlusCode({ lat: 48.8583125, lng: 2.2944375 })).toBe('8FW4V75V+8Q')
    expect(encodePlusCode({ lat: 48.85825, lng: 2.294375 })).toBe('8FW4V75V+8Q')
    // The Sydney Opera House and a point in the south-west quadrant.
    for (const point of [{ lat: -33.8568, lng: 151.2153 }, { lat: -12.3456, lng: -77.0428 }, { lat: 0, lng: 0 }, { lat: 89.99999, lng: 179.99999 }]) {
      const area = decodePlusCode(encodePlusCode(point))
      expect(point.lat).toBeGreaterThanOrEqual(area.south)
      expect(point.lat).toBeLessThan(area.north + 1e-12)
      expect(point.lng).toBeGreaterThanOrEqual(area.west)
      expect(point.lng).toBeLessThan(area.east)
    }
  })

  it('tells valid, full and short codes apart', () => {
    for (const code of ['8FW4V75V+8Q', '8fw4v75v+8q', '8FW4V75V+', '8FW40000+', '8FW4V75V+8QX'])
      expect(isFullPlusCode(code), code).toBe(true)
    for (const code of ['V75V+8Q', 'v75v+8q', 'W4V75V+8Q', '5V+8Q'])
      expect(isShortPlusCode(code), code).toBe(true)
    for (const code of ['G+', '8FWC2345+G', '8FWC2300+G6', '8FW4V75V8Q', '8FW4V75V+8Q+', 'AFW4V75V+8Q', '8FW4V75V+8I', '0FW4V75V+', ''])
      expect(isValidPlusCode(code) && (isFullPlusCode(code) || isShortPlusCode(code)), code).toBe(false)
    // A first digit that would put the point past 90° north.
    expect(isFullPlusCode('XFW4V75V+8Q')).toBe(false)
  })

  it('recovers a short code near a reference point', () => {
    expect(recoverNearest('V75V+8Q', { lat: 48.8566, lng: 2.3522 })).toBe('8FW4V75V+8Q')
    // Across a cell boundary: the reference is in the next 1° cell west, but nearer this one's code.
    expect(recoverNearest('V75V+8Q', { lat: 48.9, lng: 1.99 })).toBe('8FW4V75V+8Q')
    expect(recoverNearest('8FW4V75V+8Q', { lat: 0, lng: 0 })).toBe('8FW4V75V+8Q')
  })

  it('recovers what was shortened, from any reference within a third of the dropped cell', () => {
    // A seeded generator, so a failure reproduces.
    let seed = 150
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let n = 0; n < 2000; n++) {
      const point = { lat: random() * 170 - 85, lng: random() * 360 - 180 }
      const full = encodePlusCode(point)
      for (const dropped of [2, 4, 6]) {
        const resolution = 20 ** (2 - dropped / 2)
        const reference = {
          lat: Math.max(-90, Math.min(90, point.lat + (random() - 0.5) * resolution * 0.6)),
          lng: point.lng + (random() - 0.5) * resolution * 0.6,
        }
        expect(recoverNearest(full.slice(dropped), reference), `${full} -${dropped} near ${reference.lat},${reference.lng}`).toBe(full)
      }
    }
  })
})

describe('location input (#150)', () => {
  const coordinate = (q: string) => {
    const parsed = parseLocationInput(q)
    expect(parsed?.kind, q).toBe('coordinate')
    return parsed!.kind === 'coordinate' ? parsed!.candidates : []
  }

  it('reads decimal pairs, latitude first, with the swapped reading second when both fit', () => {
    expect(coordinate('48.8584, 2.2945')).toEqual([{ lat: 48.8584, lng: 2.2945 }, { lat: 2.2945, lng: 48.8584 }])
    expect(coordinate('48.8584 2.2945')[0]).toEqual({ lat: 48.8584, lng: 2.2945 })
    expect(coordinate('-33.8568;151.2153')).toEqual([{ lat: -33.8568, lng: 151.2153 }])
    // Only the swapped order is on the earth.
    expect(coordinate('151.2153, -33.8568')).toEqual([{ lat: -33.8568, lng: 151.2153 }])
    expect(coordinate('48,8584 2,2945')[0]).toEqual({ lat: 48.8584, lng: 2.2945 })
  })

  it('reads hemisphere letters and degrees, minutes and seconds', () => {
    expect(coordinate('48.8584 N, 2.2945 E')).toEqual([{ lat: 48.8584, lng: 2.2945 }])
    expect(coordinate('N 48.8584 E 2.2945')).toEqual([{ lat: 48.8584, lng: 2.2945 }])
    expect(coordinate('2.2945E 48.8584N')).toEqual([{ lat: 48.8584, lng: 2.2945 }])
    const [sydney] = coordinate('33.86S 151.21E')
    expect(sydney).toEqual({ lat: -33.86, lng: 151.21 })
    const [dms] = coordinate('48°51\'30.2"N 2°17\'40.2"E')
    near(dms!.lat, 48 + 51 / 60 + 30.2 / 3600, 1e-9)
    near(dms!.lng, 2 + 17 / 60 + 40.2 / 3600, 1e-9)
    const [typographic] = coordinate('48° 51′ 30.2″ N, 2° 17′ 40.2″ W')
    near(typographic!.lng, -(2 + 17 / 60 + 40.2 / 3600), 1e-9)
    const [minutes] = coordinate('48° 51.5\' N, 2° 17.7\' E')
    near(minutes!.lat, 48 + 51.5 / 60, 1e-9)
    // Degree signs alone say it is a coordinate.
    expect(coordinate('48.8584° 2.2945°')[0]).toEqual({ lat: 48.8584, lng: 2.2945 })
  })

  it('reads plus codes, full and short, with a locality', () => {
    expect(parseLocationInput('8FW4V75V+8Q')).toEqual({ kind: 'plus_code', code: '8FW4V75V+8Q', full: true })
    expect(parseLocationInput(' 8fw4v75v+8q ')).toEqual({ kind: 'plus_code', code: '8FW4V75V+8Q', full: true })
    expect(parseLocationInput('V75V+8Q')).toEqual({ kind: 'plus_code', code: 'V75V+8Q', full: false })
    expect(parseLocationInput('V75V+8Q Paris, France')).toEqual({ kind: 'plus_code', code: 'V75V+8Q', full: false, locality: 'Paris, France' })
  })

  it('leaves address text, contradictions and out-of-range numbers alone', () => {
    for (const q of ['12,5 main st', '12, 5', '12 5', '1600 pennsylvania ave', '75008 rue de', 'hauptstr 12', '95.1, 200.2', '48.8584 N, 2.2945 N', '-33.86 S 151.21 E', '48°61\' N 2° E', '48.5°30\' N 2° E', 'G+', '8FWC2345+G', 'plus code', 'N 48 E', '8F+W4', 'CX+', ''])
      expect(parseLocationInput(q), q).toBeNull()
  })
})
