import { describe, expect, it } from 'bun:test'
import { roadCodes } from '../../app/Data/RoadCodes'

describe('road codes in capitals (#475)', () => {
  const cases: Array<[string, string, string]> = [
    ['PT', 'En 125', 'EN 125'],
    ['PT', 'En 1 Ic 2', 'EN 1 IC 2'],
    ['PT', 'Er 1-2A Ribeira Alagoa', 'ER 1-2A Ribeira Alagoa'],
    ['FR', 'Avenue du Colonel Bouvet Rd 559', 'Avenue du Colonel Bouvet RD 559'],
    ['FR', 'Rd1075 au Dédin', 'RD1075 au Dédin'],
    ['ES', 'Carretera Acceso A Taucho Tf 583', 'Carretera Acceso A Taucho TF 583'],
    ['ES', 'Barrio Ue 12', 'Barrio UE 12'],
    ['CA', 'Pth 12', 'PTH 12'],
  ]
  for (const [country, street, shown] of cases)
    it(`${country}: ${street} is ${shown}`, () => expect(roadCodes(street, country)).toBe(shown))

  it('leaves words, signed codes and other countries alone', () => {
    for (const [country, street] of [['ES', 'Carretera Ma-1015'], ['ES', 'Carretera Me-7'], ['ES', 'Calle Ue Trav'], ['PT', 'Rua Em Frente'], ['PT', 'Rua 25 de Abril'], ['FR', 'Rue Pn'], ['CA', 'Mun 30 E'], ['US', 'Cr 12'], ['DE', 'Weg 13']] as const)
      expect(roadCodes(street, country)).toBe(street)
  })
})
