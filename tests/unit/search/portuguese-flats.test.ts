import { describe, expect, it } from 'bun:test'
import { formatAddress } from '../../../app/Search/CountryProfile'
import { flatAsWritten, flatForm } from '../../../app/Search/portugueseFlats'
import { profileFor } from '../../../app/Search/profiles'
import { matchUnit } from '../../../app/Search/tier2/UnitCodec'

/** Portugal's flats: `3 ESQ FT` in the register, `3º Esq Frente` as people write it (#321). */
describe('a Portuguese flat', () => {
  it('is compared in the form of the register', () => {
    for (const [typed, own] of [
      ['1o dto', '1 dto'], ['1odireito', '1 dto'], ['3o esquerdo frente', '3 esq ft'], ['rc', 'rc'], ['rch dt', 'rc dto'], ['cave esq', 'cv esq'],
      ['2o andar', '2'], ['3o a', '3 a'], ['3a', '3a'], ['12b', '12b'], ['casa 4', 'casa 4'], ['rcdto', 'rc dto'], ['bloco 02 1o dto', 'bl 2 1 dto'], ['c09', 'c 9'], ['bl 2 cave', 'bl 2 cv'],
    ] as const)
      expect([typed, flatForm(typed)]).toEqual([typed, own])
    const units = ['1 DTO', '1 ESQ', '10 ESQ', 'RC DTO'].map(unit => ({ unit, latE6: 0, lngE6: 0 }))
    expect(matchUnit(units as never, flatForm('1o esquerdo')).exact?.unit).toBe('1 ESQ')
    expect(matchUnit(units as never, flatForm('rc direito')).exact?.unit).toBe('RC DTO')
  })

  it('is written as people write it', () => {
    for (const [own, written] of [
      ['3 ESQ', '3º Esq'], ['3 ESQ FT', '3º Esq Frt'], ['RC DTO', 'R/C Dto'], ['RCH', 'R/C'], ['CV ESQ', 'C/V Esq'], ['0 DTO', '0º Dto'], ['5 A', '5º A'], ['2 HAB 14', '2º Hab 14'],
      ['4 2', '4º 2'], ['7', '7'], ['941 3', '941 3'], ['ANEXO', 'Anexo'], ['CASA 9', 'Casa 9'], ['2 DTO TRAS', '2º Dto Trás'], ['RC 3', 'R/C 3'], ['1º Dto', '1º Dto'], ['BL 2 1 DTO', 'Bloco 2, 1º Dto'], ['ENT 1', 'Entrada 1'], ['LJ A', 'Loja A'], ['LJ ESQ', 'Loja Esq'], ['LJ 3', 'Loja 3'], ['C 9', 'C 9'],
    ] as const)
      expect([own, flatAsWritten(own)]).toEqual([own, written])
  })

  it('stands after a comma in an address, and a letter right after the number', () => {
    const line = (unit: string): string => formatAddress({ street: 'Rua Augusta', number: '36', unit, postcode: '1100-053', city: 'Lisboa' }, profileFor('PT')!)
    expect(line('3 ESQ')).toBe('Rua Augusta 36, 3º Esq, 1100-053 Lisboa')
    expect(line('B')).toBe('Rua Augusta 36 B, 1100-053 Lisboa')
  })
})
