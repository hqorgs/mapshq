import { describe, expect, it } from 'bun:test'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { canadianRoadForms } from '../../../app/Search/canadianRoads'
import { profileFor } from '../../../app/Search/profiles'

const key = (street: string): string => canonicalStreet(street, profileFor('CA')!).name
/** Whether a street of the register is found by what someone types. */
const found = (street: string, typed: string, province: string): boolean => [key(street), ...canadianRoadForms(key(street), province)].includes(key(typed))

describe('the names of a numbered road in Canada (#399)', () => {
  it('finds a highway by either word and by its province', () => {
    for (const typed of ['HWY-133', 'Highway 133', 'Rte 133', 'NB-133', 'Route 133']) expect(found('Route 133', typed, 'NB')).toBe(true)
    expect(found('Highway 3B', 'BC-3B', 'BC')).toBe(true)
    expect(found('Highway 813', 'AB-813', 'AB')).toBe(true)
    expect(found('Route 108 O', 'Highway 108 O', 'QC')).toBe(true)
    expect(found('Highway 7', 'NS 7', 'NB')).toBe(false)
  })

  it('finds the roads of the survey, a county and a concession', () => {
    for (const typed of ['Rge Rd 245', 'RR 245', 'Range Road 245']) expect(found('Range Road 245', typed, 'AB')).toBe(true)
    expect(found('11404 Range Road 52', '11404 Rge Rd 52', 'AB')).toBe(true)
    expect(found('Township Road 100A', 'Twp Rd 100A', 'AB')).toBe(true)
    expect(found('Grey Road 1', 'Grey County Road 1', 'ON')).toBe(true)
    expect(found('Halton Regional Road 25', 'Regional Road 25', 'ON')).toBe(true)
    expect(found('Concession Road 9', 'Concession 9', 'ON')).toBe(true)
    expect(found('10th Line', 'Line 10', 'ON')).toBe(true)
    expect(found('Line 6', '6th Line', 'ON')).toBe(true)
    expect(found('10e Rang O', 'Rang 10 O', 'QC')).toBe(true)
  })

  it('leaves names and numbered streets alone', () => {
    for (const street of ['York Street', 'Highway Avenue', '7 Avenue', 'Range Road', 'Line Road', 'Route 66 Drive']) expect(canadianRoadForms(key(street), 'ON')).toEqual([])
  })
})
