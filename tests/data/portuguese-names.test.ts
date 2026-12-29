import type { PortugueseNamesFile } from '../../app/Data/PortugueseNames'
import { describe, expect, it } from 'bun:test'
import { agreedWords, nameParts, portugueseNames, portugueseNamesFile, portugueseStreet } from '../../app/Data/PortugueseNames'
import { foldText } from '../../app/Search/normalize'

const names = portugueseNames(['da igreja', 'da liberdade', 'antonio feliciano de castilho', 'general norton de matos', 'dos combatentes da grande guerra', 'das flores'])

describe('Portuguese street names (#413)', () => {
  it('puts the small words back that businesses write, whatever the type', () => {
    expect(portugueseStreet('Avenida Liberdade', names)).toBe('Avenida da Liberdade')
    expect(portugueseStreet('Rua Igreja', names)).toBe('Rua da Igreja')
    expect(portugueseStreet('Largo Igreja', names)).toBe('Largo da Igreja')
    expect(portugueseStreet('Rua António Feliciano Castilho', names)).toBe('Rua António Feliciano de Castilho')
    expect(portugueseStreet('Avenida Combatentes Grande Guerra', names)).toBe('Avenida dos Combatentes da Grande Guerra')
    // A title counts written out or not.
    expect(portugueseStreet('Avenida Gen. Norton Matos', names)).toBe('Avenida Gen. Norton de Matos')
  })

  it('writes a date with its small word', () => {
    expect(portugueseStreet('Rua 25 Abril', names)).toBe('Rua 25 de Abril')
    expect(portugueseStreet('Praça 5 de Outubro', names)).toBe('Praça 5 de Outubro')
    expect(portugueseStreet('Rua 25 Abril Norte', names)).toBe('Rua 25 Abril Norte')
  })

  it('leaves the other names alone', () => {
    for (const name of ['Rua Direita', 'Avenida da Liberdade', 'Rua do Igreja', 'Igreja', 'Rua', 'Rua Igreja Velha', 'Combatentes da Grande Guerra', 'Rua Nossa Senhora da'])
      expect(portugueseStreet(name, names)).toBe(name)
  })

  it('takes the words most of three or more writers agree on', () => {
    expect(agreedWords(new Map([['da', 4], ['', 1]]))).toEqual(['da'])
    expect(agreedWords(new Map([['da', 2]]))).toBeUndefined()
    expect(agreedWords(new Map([['de|', 5], ['|', 5]]))).toBeUndefined()
    expect(nameParts('Rua Dr. António de Sá')?.key).toBe('doutor antonio sa')
  })

  it('shows a type once that a register has twice (#464)', () => {
    expect(portugueseStreet('Fte Fonte Boa')).toBe('Fonte Boa')
    expect(portugueseStreet('Crzt Cruzamento Baiuca')).toBe('Cruzamento Baiuca')
    expect(portugueseStreet('Fte Santa')).toBe('Fte Santa')
  })

  it('has a list of names with small words, each of them once', async () => {
    const file = await Bun.file(portugueseNamesFile()).json() as PortugueseNamesFile
    expect(file.licence).toBe('CDLA-Permissive-2.0')
    expect(file.names.length).toBeGreaterThan(5_000)
    expect(portugueseNames(file.names).size).toBe(file.names.length)
    for (const name of file.names) {
      expect(foldText(name)).toBe(name)
      expect(name).toMatch(/(^| )(de|da|do|dos|das|e) \S/)
    }
    expect(portugueseStreet('Avenida Liberdade')).toBe('Avenida da Liberdade')
    expect(portugueseStreet('Rua Alexandre Herculano')).toBe('Rua Alexandre Herculano')
  })
})
