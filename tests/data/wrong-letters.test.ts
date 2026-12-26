import { describe, expect, it } from 'bun:test'
import { duckdbRows } from '../../app/Data/duckdb'
import { classifiedSql } from '../../app/Data/Staging'
import { readBack, WRONG_LETTERS, WRONG_LETTERS_PATTERN } from '../../app/Data/WrongLetters'

const WRITTEN: Array<[string, string]> = [
  ['Rue de PrÃ©cy', 'Rue de Précy'],
  ['Route de lâ€™Estrade', 'Route de l’Estrade'],
  ['les Ã‰tournaliÃ¨res', 'les Étournalières'],
  ['CAMINO CABUEÃ‘ES', 'CAMINO CABUEÑES'],
  ['CAMINO GÃœERCES', 'CAMINO GÜERCES'],
  ['CARRER COLÂ·LEGI', 'CARRER COL·LEGI'],
  ['CALLE ALCALÃ\u008D', 'CALLE ALCALÍ'],
  ['Ulica Petra PreradoviÄ‡a', 'Ulica Petra Preradovića'],
  ['Strada GheorghiÈ›ei', 'Strada Gheorghiței'],
  ['CALLE SERRAT D\u0092EN PERAIRE', 'CALLE SERRAT D’EN PERAIRE'],
  ['Rue des \u008Cillets', 'Rue des Œillets'],
]

/** Names that are right as they are. */
const MEANT = ['RUA DA MANHÃ DE ABRIL', 'AVENIDA SÃO JOÃO', 'Åsgårdsvej', 'Å’s vej', 'Rue du Châtelet', 'Mâconnais', 'STRADA ÂNGELO', 'Hauptstraße', 'Ulica Ćirila i Metodija', 'Calle 2ª', 'Őr utca']

describe('names whose letters were read in the wrong encoding (#375)', () => {
  it('reads them back, and leaves the others', () => {
    for (const [written, meant] of WRITTEN)
      expect(readBack(written)).toBe(meant)
    for (const name of MEANT)
      expect(readBack(name)).toBe(name)
  })

  it('knows each pair once, none inside another', () => {
    const written = WRONG_LETTERS.map(([w]) => w)
    expect(new Set(written).size).toBe(written.length)
    const pattern = new RegExp(WRONG_LETTERS_PATTERN.replace(/\\x\{([0-9a-f]+)\}/g, '\\u{$1}'), 'u')
    for (const w of written)
      expect(pattern.test(w)).toBe(true)
  })

  it('does so for every name a build stages', async () => {
    const quote = (text: string): string => `'${text.replaceAll('\'', '\'\'')}'`
    const names = [...WRITTEN.map(([w]) => w), ...MEANT]
    const sql = names.map((name, i) => `SELECT ${i} AS source_id, ${quote(name)} AS street, NULL::VARCHAR AS street_alt, ${quote(name)} AS locality, NULL::VARCHAR AS postal_city, 48.0 AS lat, 2.0 AS lon, false AS retired`).join(' UNION ALL ')
    const rows = await Array.fromAsync(duckdbRows<{ street: string, locality: string }>(`SELECT street, locality FROM (${classifiedSql(sql, 'FR')}) ORDER BY source_id`))
    const meant = [...WRITTEN.map(([, m]) => m), ...MEANT]
    expect(rows.map(row => row.street)).toEqual(meant)
    expect(rows.map(row => row.locality)).toEqual(meant)
  })
})
