import { describe, expect, it } from 'bun:test'
import { spareWords } from '../../../app/Search/spareWords'

const texts = (text: string, country: string): string[] => spareWords(text, country).map(spare => spare.text)
const fits = (text: string, country: string, name: string): boolean => spareWords(text, country).some(spare => spare.fits({ name }))

describe('words a street\'s register may lack (#360)', () => {
  it('leaves out the one direction typed, in the United States and Canada', () => {
    expect(texts('state hwy 35 s palacios', 'US')).toEqual(['state hwy 35 palacios'])
    expect(texts('n main st fargo', 'US')).toEqual(['main st fargo'])
    expect(texts('n main st e fargo', 'US')).toEqual([])
    expect(texts('main st fargo', 'US')).toEqual([])
    expect(texts('n main st leeds', 'GB')).toEqual([])
  })

  it('takes no street with another direction', () => {
    expect(fits('n main st fargo', 'US', 'main st')).toBeTrue()
    expect(fits('n main st fargo', 'US', 's main st')).toBeFalse()
  })

  it('leaves out the part of town behind the name of a Mexican street (#474)', () => {
    expect(texts('ave farias sur tuxtla chico', 'MX')).toEqual(['ave farias tuxtla chico'])
    expect(texts('ramon corona nte torreon', 'MX')).toEqual(['ramon corona torreon'])
    expect(fits('ave farias sur tuxtla chico', 'MX', 'ave farias')).toBeTrue()
    // The street has a part of its own, or goes on.
    expect(fits('ave farias sur tuxtla chico', 'MX', 'ave farias norte')).toBeFalse()
    expect(fits('ave farias sur tuxtla chico', 'MX', 'ave farias gomez')).toBeFalse()
    // Numbered streets are other streets on each side, and some are called just that.
    for (const text of ['calle 8 sur puebla', 'calle oriente puebla', 'division del norte la piedad', 'ave poniente norte teopisca'])
      expect(texts(text, 'MX')).toEqual([])
  })

  it('leaves out the first of two family names after a known first name', () => {
    expect(texts('trg nikole subica zrinskog zagreb', 'HR')).toEqual(['trg nikole zrinskog zagreb'])
    expect(fits('trg nikole subica zrinskog zagreb', 'HR', 'trg nikole zrinskog')).toBeTrue()
    expect(texts('trg nikole tesle', 'HR')).toEqual([])
  })

  it('does not take the town for the family name', () => {
    expect(fits('via giuseppe garibaldi milano', 'IT', 'via giuseppe verdi')).toBeFalse()
  })
})
