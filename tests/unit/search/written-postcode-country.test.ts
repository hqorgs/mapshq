import { describe, expect, it } from 'bun:test'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'

/** The country of an address by the digits, the place and the letters of its postcode (#367). */

const TOWNS: Record<string, string[]> = { barcelona: ['ES'], dubrovnik: ['HR'], lausanne: ['CH'], kaunas: ['LT'], valencia: ['ES', 'US'] }
const read = (q: string, context = {}) => {
  const [first] = buildHypotheses(q, { towns: { countriesOf: (name: string) => TOWNS[name] ?? [] }, ...context })
  return { country: first!.country, text: first!.search.text, number: first!.houseNumber?.number, countries: first!.search.countries }
}

describe('the country of an address by its postcode (#367)', () => {
  it('takes four digits before the town for a postcode, also where the house number comes first', () => {
    const written: Record<string, [string, string, string]> = {
      '7 Tržaška cesta, 2000 Maribor': ['SI', 'trzaska cesta 2000 maribor', '7'],
      '4 Moskovska ulica, 1000 Ljubljana': ['SI', 'moskovska ul 1000 ljubljana', '4'],
      '1 Lauteracher Straße, 6922 Wolfurt': ['AT', 'lauteracher str 6922 wolfurt', '1'],
      'Kornhausstrasse 5, 9000 St. Gallen': ['AT', 'kornhaus str 9000 st gallen', '5'],
      'Chemin du Stade 4, 1007 Lausanne': ['CH', 'ch du stade 1007 lausanne', '4'],
      'Vinkelvej 5, 5600 Korinth': ['DK', 'vinkel vej 5600 korinth', '5'],
      'Shipka Street 12, 1504 София': ['BG', 'shipka street 1504 sofija', '12'],
    }
    for (const [q, [country, text, number]] of Object.entries(written)) {
      const got = read(q)
      expect([q, got.country, got.text, got.number]).toEqual([q, country, text, number])
      expect(got.countries).toContain(country)
      expect(got.countries).not.toContain('US')
    }
  })

  it('knows the Dutch, Irish, Latvian, Romanian and Icelandic forms', () => {
    const written: Record<string, [string, string, string]> = {
      'De Dreef 38, 2542 NJ Den Haag': ['NL', 'de dreef 2542nj den haag', '38'],
      'Boerhaar 26, 8131 SW Den Nul': ['NL', 'boerhaar 8131sw den nul', '26'],
      '24 William St, H91 F970 Gaillimh': ['IE', 'william st h91f970 gaillimh', '24'],
      'Rīgas 4, LV-4201 Valmiera': ['LV', 'rigas 4201 valmiera', '4'],
      'Lindargata 3, 550 Sauðárkrókur': ['IS', 'lindar gata 550 saudarkrokur', '3'],
      'Strada Lipscani 5, 030031 Bucuresti': ['RO', 'str lipscani 030031 bucuresti', '5'],
    }
    for (const [q, [country, text, number]] of Object.entries(written))
      expect([q, read(q)]).toEqual([q, { country, text, number, countries: [country] }])
  })

  it('takes the town and five digits together', () => {
    expect(read('Rambla de Badal 43, 08014 Barcelona').country).toBe('ES')
    expect(read('Placa 1, 20000 Dubrovnik').country).toBe('HR')
    // Two countries have a Valencia, and both write five digits.
    expect(read('12 Main St, 46060 Valencia').country).toBe('US')
  })

  it('leaves an American address with a second number, a suite or an apartment', () => {
    for (const q of ['Suite 5, 1200 Broadway', 'Apt 5, 101 Broadway', 'Building 3, 1200 Broadway', 'Suite 5, 1200 NW 23rd St', 'Ivy House 2, 1200 Main St', '221 Baker St, 1500 Pine St, Seattle', '5 Oak Dr, 3000 Elm Ave', '12 main st unit d12 1200', '5 Main St D12 Park', '350 5th Ave, 10118 New York', '13420 Newport Ave Ste G, Tustin, CA 92780'])
      expect([q, read(q).country, read(q).countries]).toEqual([q, 'US', undefined])
  })

  it('takes a letter only one language has for its country, where no street type tells', () => {
    for (const [q, country] of [['7 Přemyslova Praha', 'CZ'], ['Poľovnícka 4', 'SK'], ['Marszałkowska', 'PL'], ['Őrség', 'HU'], ['Þórunnartún 1', 'IS']] as const)
      expect([q, read(q).country, read(q).countries]).toEqual([q, country, undefined])
    expect(read('5 Dvořák Street').country).toBe('US')
    expect(read('Dvořákova 12', { countries: ['SK'] }).country).toBe('SK')
  })
})
