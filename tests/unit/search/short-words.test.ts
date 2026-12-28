import { describe, expect, it } from 'bun:test'
import { joinedAsNamed, otherSpellings, spelledAsNamed } from '../../../app/Search/shortWords'

describe('words people shorten inside a street\'s name (#333)', () => {
  it('asks with the other form, in either direction, as the index spells it', () => {
    expect(otherSpellings('gl konge vej kobenhavn', 'DK', false)[0]).toBe('gammel konge vej kobenhavn')
    expect(otherSpellings('sankt pauls gata aarhus', 'DK', false)).toContain('skt pauls gata aarhus')
    expect(otherSpellings('gt portland st london', 'GB', false)).toEqual(['great portland st london'])
    expect(otherSpellings('sanct bendts gata ringsted', 'DK', false)).toContain('sct bendts gata ringsted')
    expect(otherSpellings('rue des quatre vents lanmeur', 'FR', false)).toEqual(['rue des 4 vents lanmeur'])
    expect(otherSpellings('township rd 1186 lima', 'US', false)).toEqual(['twp rd 1186 lima'])
    expect(otherSpellings('via f lli bandiera roma', 'IT', false)).toEqual(['via fratelli bandiera roma'])
    expect(otherSpellings('o z voorburgwal amsterdam', 'NL', false)).toEqual(['oudezijds voorburgwal amsterdam'])
    expect(otherSpellings('via s vitale bologna', 'IT', false)).toEqual(['via san vitale bologna', 'via santa vitale bologna', 'via sant vitale bologna'])
  })

  it('knows the short words of Croatia, Slovenia and Serbia', () => {
    expect(otherSpellings('setaliste marka marojice mlini', 'HR', false)).toEqual(['set marka marojice mlini'])
    expect(otherSpellings('obala svetog jurja vis', 'HR', false)).toContain('obala sv jurja vis')
    expect(otherSpellings('ob kneza domagoja zadar', 'HR', false)).toContain('obala kneza domagoja zadar')
    expect(otherSpellings('sv petra izola', 'SI', false)).toEqual(['svetega petra izola', 'svete petra izola', 'sveti petra izola'])
    expect(otherSpellings('vojv putnika kikinda', 'RS', false)).toEqual(['vojvode putnika kikinda'])
    expect(otherSpellings('ave 1o de maio sintra', 'PT', false)).toEqual(['ave 1 de maio sintra', 'ave primeiro de maio sintra'])
    expect(otherSpellings('ave primeiro de maio sintra', 'PT', false)).toEqual(['ave 1 de maio sintra', 'ave 1o de maio sintra'])
    expect(otherSpellings('calle 1o de mayo madrid', 'ES', false)).toEqual(['calle 1 de mayo madrid', 'calle primero de mayo madrid'])
  })

  it('writes out a glued ending once, for the street and not its town', () => {
    expect(otherSpellings('bogstadvn oslo', 'NO', false)).toEqual(['bogstad vej oslo'])
    expect(otherSpellings('kungsg goteborg', 'SE', false)).toEqual(['kungs gata goteborg'])
  })

  it('has nothing for a name without such a word, one still being typed, or another country', () => {
    expect(otherSpellings('marien pl munchen', 'DE', false)).toEqual([])
    expect(otherSpellings('rue du gal', 'FR', true)).toEqual([])
    expect(otherSpellings('gl konge vej kobenhavn', 'FR', false)).toEqual([])
    expect(otherSpellings('gt portland st london', 'XX', false)).toEqual([])
  })

  it('spells a query as the street\'s name does, or leaves it', () => {
    expect(spelledAsNamed(['gl', 'konge', 'vej', 'kobenhavn'], 'gammel konge vej', 'DK')).toEqual(['gammel', 'konge', 'vej', 'kobenhavn'])
    expect(spelledAsNamed(['via', 's', 'agnese'], 'via santa agnese', 'IT')).toEqual(['via', 'santa', 'agnese'])
    expect(spelledAsNamed(['gl', 'land', 'vej'], 'gl land vej', 'DK')).toBeNull()
    expect(spelledAsNamed(['gl', 'konge', 'vej'], 'ny konge vej', 'DK')).toBeNull()
  })

  it('joins a small word to the name after it, where names are written both ways', () => {
    expect(otherSpellings('rue la fayette toulouse', 'FR', false)).toEqual(['rue lafayette toulouse'])
    expect(otherSpellings('mc kinney av dallas', 'US', false)).toEqual(['mckinney av dallas'])
    // Never two small words, nor a word still being typed.
    expect(otherSpellings('rue de la paix paris', 'FR', false)).toEqual(['rue de lapaix paris'])
    expect(otherSpellings('rue la faye', 'FR', true)).toEqual([])
    expect(otherSpellings('mc kinney av dallas', 'DE', false)).toEqual([])
    expect(joinedAsNamed(['rue', 'la', 'fayette', 'toulouse'], 'rue lafayette', 'FR')).toEqual(['rue', 'lafayette', 'toulouse'])
    expect(joinedAsNamed(['rue', 'la', 'fayette', 'paris'], 'rue la fayette', 'FR')).toBeNull()
  })
})
