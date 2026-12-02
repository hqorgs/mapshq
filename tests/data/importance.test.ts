import { describe, expect, it } from 'bun:test'
import { IMPORTANCE_MAX, IMPORTANCE_VERSION, placeImportance, roadClass, streetImportance } from '../../app/Data/Importance'

describe('importance (#36)', () => {
  it('never lowers with more addresses, all else equal', () => {
    let previous = -1
    for (const addresses of [0, 1, 2, 5, 10, 50, 100, 500, 1999, 2000, 5000, 1e6]) {
      const v = streetImportance({ addresses, localityAddresses: 10_000, name: 'rue de la paix' })
      expect(v).toBeGreaterThanOrEqual(previous)
      previous = v
    }
  })

  it('never lowers with a larger locality or population', () => {
    let previous = -1
    for (const localityAddresses of [0, 10, 1_000, 100_000, 1e7]) {
      const v = streetImportance({ addresses: 20, localityAddresses, name: 'rue de la paix' })
      expect(v).toBeGreaterThanOrEqual(previous)
      previous = v
    }
    expect(placeImportance({ population: 2_000_000, level: 'city' })).toBeGreaterThan(placeImportance({ population: 2_000, level: 'city' }))
  })

  it('is an integer in the fixed range, comparable across countries', () => {
    for (const v of [
      streetImportance({ addresses: 0, localityAddresses: 0, name: 'x' }),
      streetImportance({ addresses: 1e9, localityAddresses: 1e12, name: 'route nationale 7' }),
      streetImportance({ addresses: Number.NaN, localityAddresses: -5, name: '' }),
      placeImportance({ population: null, level: 'village' }),
      placeImportance({ population: 1e12, level: 'country' }),
    ]) {
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(IMPORTANCE_MAX)
    }
    expect(placeImportance({ population: 1e12, level: 'country' })).toBe(IMPORTANCE_MAX)
  })

  it('boosts route numbers and named major roads', () => {
    expect(roadClass('route nationale 7')).toBe('route')
    expect(roadClass('d 123')).toBe('route')
    expect(roadClass('rn7')).toBe('route')
    expect(roadClass('us 1')).toBe('route')
    expect(roadClass('avenue des champs elysees')).toBe('major')
    expect(roadClass('rue de la paix')).toBe('minor')
    expect(roadClass('rue de la paix', true)).toBe('route')
    const base = { addresses: 30, localityAddresses: 5_000 }
    expect(streetImportance({ ...base, name: 'boulevard voltaire' })).toBeGreaterThan(streetImportance({ ...base, name: 'rue voltaire' }))
  })

  /**
   * The evaluation set: for each prefix, candidates that match the prefix
   * equally well and are equally far (or with no proximity), with the
   * expected first result. Locality sizes are address counts of the
   * localities as the France build measured them; other launch countries
   * join as their builds land.
   */
  const EVALUATION: Array<{ country: string, prefix: string, expected: string, candidates: Array<{ label: string, addresses: number, localityAddresses: number, name: string }> }> = [
    {
      country: 'FR',
      prefix: 'champs',
      expected: 'Avenue des Champs-Élysées, Paris',
      candidates: [
        { label: 'Avenue des Champs-Élysées, Paris', addresses: 120, localityAddresses: 150_000, name: 'avenue des champs elysees' },
        { label: 'Rue des Champs, Ploudalmézeau', addresses: 40, localityAddresses: 3_500, name: 'rue des champs' },
        { label: 'Chemin des Champs, Saint-Aubin', addresses: 200, localityAddresses: 900, name: 'chemin des champs' },
      ],
    },
    {
      country: 'FR',
      prefix: 'canebi',
      expected: 'La Canebière, Marseille',
      candidates: [
        { label: 'La Canebière, Marseille', addresses: 90, localityAddresses: 400_000, name: 'la canebiere' },
        { label: 'Impasse de la Canebière, Lourmarin', addresses: 8, localityAddresses: 1_200, name: 'impasse de la canebiere' },
      ],
    },
    {
      country: 'DE',
      prefix: 'kurfurstend',
      expected: 'Kurfürstendamm, Berlin',
      candidates: [
        { label: 'Kurfürstendamm, Berlin', addresses: 230, localityAddresses: 600_000, name: 'kurfurstendamm' },
        { label: 'Kurfürstendamm, Ahrensfelde', addresses: 30, localityAddresses: 4_000, name: 'kurfurstendamm' },
      ],
    },
  ]

  for (const e of EVALUATION) {
    it(`ranks ${e.expected} first for "${e.prefix}" (${e.country})`, () => {
      const ranked = [...e.candidates].sort((a, b) => streetImportance(b) - streetImportance(a))
      expect(ranked[0]!.label).toBe(e.expected)
    })
  }

  it('changes output only with a version bump', () => {
    // Pinned outputs of formula version 1. If these change, bump IMPORTANCE_VERSION and re-pin.
    const pinned: Record<number, number[]> = {
      1: [
        streetImportance({ addresses: 10, localityAddresses: 1_000, name: 'rue de la paix' }),
        streetImportance({ addresses: 200, localityAddresses: 150_000, name: 'avenue foch' }),
        placeImportance({ population: 50_000, level: 'town' }),
      ],
    }
    expect(IMPORTANCE_VERSION).toBe(1)
    expect(pinned[IMPORTANCE_VERSION]).toEqual([341100, 743072, 542770])
  })
})
