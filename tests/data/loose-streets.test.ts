import { describe, expect, it } from 'bun:test'
import { looseStreetKey } from '../../app/Data/LooseStreets'

/** Real spellings of businesses beside those of the registers (#408). */
describe('the key businesses and registers are joined by (#408)', () => {
  it.each([
    ['PT', 'Rua de Timor', 'RUA TIMOR'],
    ['PT', 'Av. Dr. Lourenço Peixinho', 'Avenida Doutor Lourenço Peixinho'],
    ['PT', 'R. 1º de Maio', 'Rua 1 de Maio'],
    ['PT', 'Praça D. João III', 'Praça Dom João III'],
    ['PT', 'Av. Visc. de Valmor', 'Avenida Visconde Valmor'],
    ['PT', 'R. Nossa Sra. de Fátima', 'Rua Nossa Senhora de Fátima'],
    ['PT', 'Rua de S.pedro nr', 'Rua São Pedro'],
    ['ES', 'C. Real', 'Calle Real'],
    ['ES', 'C/ Real', 'Calle Real'],
    ['ES', 'Iturribide Kalea', 'Calle Iturribide'],
    ['ES', 'Madariaga Etorbidea', 'Avenida Madariaga'],
    ['ES', 'Av. Andalucía', 'Avenida de Andalucía'],
    ['ES', 'Carr. del Albir', 'Carretera Albir'],
    ['ES', 'C. Isla Sta. Elena', 'CALLE ISLA SANTA ELENA'],
    ['ES', 'Carrer d\'Alfred Perenya', 'Carrer Alfred Perenya'],
    ['MX', 'C. 5 Mayo', 'Calle 5 de Mayo'],
    ['IT', 'V.le Roma', 'Viale Roma'],
    ['IT', 'P.zza Garibaldi', 'Piazza Garibaldi'],
    ['IT', 'Via F.lli Cervi', 'Via Fratelli Cervi'],
    ['IT', 'Via dell\'Industria', 'Via Industria'],
    ['RS', 'Ul. Kneza Miloša', 'Кнеза Милоша'],
    ['IT', 'V. Aurelia', 'Via Aurelia'],
    ['IT', 'Via Carlo Capelli', 'VIA CAPELLI CARLO'],
    ['IT', 'Corso Umberto I', 'Corso Umberto Primo'],
    ['IT', 'Via XX Settembre', 'Via Venti Settembre'],
    ['IT', 'Piazza 11 Settembre', 'Piazza Undici Settembre'],
    ['IT', 'Via Papa Giovanni XXIII', 'Via Papa Giovanni Ventitreesimo'],
    ['RS', 'Ulica Svetog Save', 'Sv. Save'],
    ['RS', 'Kralja Petra I', 'Kralja Petra Prvog'],
    ['RS', 'Улица Братства и јединства', 'Братства јединства'],
    ['RS', 'Mirijevski venac br.', 'Mirijevski venac'],
    ['HR', 'Ul. Stjepana Radića', 'Stjepana Radića'],
  ])('%s: %s is %s', (country, business, register) => {
    expect(looseStreetKey(country, business)).toBe(looseStreetKey(country, register))
  })

  it.each([
    ['PT', 'Largo de São João', 'Rua de São João'],
    ['PT', 'Rua 1º de Maio', 'Rua 1º de Dezembro'],
    ['ES', 'Calle A', 'Calle D'],
    ['ES', 'C-31', 'Calle 31'],
    ['ES', 'Calle San Juan', 'Calle Santa Juana'],
    ['IT', 'Via Roma', 'Viale Roma'],
    ['IT', 'Via XX Settembre', 'Via IV Novembre'],
    ['DE', 'Am Markt', 'Markt'],
  ])('%s: %s is not %s', (country, one, other) => {
    expect(looseStreetKey(country, one)).not.toBe(looseStreetKey(country, other))
  })

  it('has no key for a kind of street alone', () => {
    expect(looseStreetKey('ES', 'Calle')).toBe('')
    expect(looseStreetKey('ES', 'Avenida de la')).toBe('ave de la')
  })
})
