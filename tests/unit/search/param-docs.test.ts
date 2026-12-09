import { describe, expect, it } from 'bun:test'
import CategoriesAction from '../../../app/Actions/Geocode/CategoriesAction'
import RetrieveAction from '../../../app/Actions/Geocode/RetrieveAction'
import ReverseAction from '../../../app/Actions/Geocode/ReverseAction'
import SearchAction from '../../../app/Actions/Geocode/SearchAction'
import SuggestAction from '../../../app/Actions/Geocode/SuggestAction'
import { documentedParams } from '../../../app/Search/paramDocs'

type Entry = { rule: { validate: (v: unknown) => { valid: boolean } }, description?: string, example?: unknown }
const validations = (action: unknown): Record<string, Entry> => (action as { validations: Record<string, Entry> }).validations

const GEO = ['proximity', 'lat', 'lng', 'bbox', 'countries', 'language', 'types', 'categories', 'limit']

// #65: the OpenAPI document lists an action's query parameters from its
// `validations`, so every parameter an action's parsers read is declared there.
describe('documented /v1 parameters', () => {
  it('declares every parameter each geocode action reads', () => {
    expect(Object.keys(validations(SuggestAction)).sort()).toEqual(['q', ...GEO, 'session_token', 'debug', 'format', 'fields'].sort())
    expect(Object.keys(validations(SearchAction)).sort()).toEqual(['q', ...GEO, 'include', 'debug', 'format', 'fields'].sort())
    expect(Object.keys(validations(ReverseAction)).sort()).toEqual(['lat', 'lng', 'radius', 'language', 'types', 'categories', 'limit', 'include', 'format', 'fields'].sort())
    expect(Object.keys(validations(RetrieveAction)).sort()).toEqual(['session_token', 'language', 'include', 'format', 'fields'].sort())
    expect(Object.keys(validations(CategoriesAction))).toEqual(['language'])
  })

  it('describes every declared parameter', () => {
    for (const action of [SuggestAction, SearchAction, ReverseAction, RetrieveAction, CategoriesAction]) {
      for (const [name, entry] of Object.entries(validations(action))) {
        expect(typeof entry.description, name).toBe('string')
        expect(entry.description!.length, name).toBeGreaterThan(20)
        expect(entry.example, name).toBeDefined()
      }
    }
  })

  // The parsers in app/Search own the formats and the refusals; a documented
  // rule that judged values too would refuse with a different message.
  it('accepts any text, so the parsers still decide', () => {
    for (const [name, entry] of Object.entries(documentedParams('proximity', 'bbox', 'countries', 'limit', 'session_token', 'include', 'debug', 'radius'))) {
      for (const value of ['', 'nonsense', ' 48.85 , 2.35 ', '999', 'ip'])
        expect(entry.rule.validate(value).valid, `${name}=${value}`).toBe(true)
      expect(entry.rule.validate(undefined).valid, `${name} absent`).toBe(true)
    }
  })

  it('states the configured limits', () => {
    const { limit, countries, radius } = documentedParams('limit', 'countries', 'radius')
    expect(limit!.description).toContain('from 1 to 10')
    expect(limit!.description).toContain('Default 5')
    expect(countries!.description).toContain('at most 10')
    expect(radius!.description).toContain('from 1 to 1000')
  })
})
