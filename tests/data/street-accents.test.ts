import type { StreetAccentsFile } from '../../app/Data/StreetAccents'
import { describe, expect, it } from 'bun:test'
import { withoutAccents } from '../../app/Data/GreekNames'
import { accentedStreet, accentList, agreedAccents, streetAccents, streetAccentsFile } from '../../app/Data/StreetAccents'

const lists = streetAccents({ 'es': ['josé', 'maría', 'garcía', 'ibáñez'], 'es-ca': ['garcía'], 'ca': ['plaça', 'martí'], 'fr': ['église', 'général', 'pré'], 'pt': ['anunciação'] })

describe('accents the registers leave out (#414)', () => {
  it('adds the accents most people write, in the case the name has', () => {
    expect(accentedStreet('Calle Jose Maria Garcia Ibañez', 'ES', '28001', lists)).toBe('Calle José María García Ibáñez')
    expect(accentedStreet('Rue de l\'Eglise', 'FR', null, lists)).toBe('Rue de l\'Église')
    expect(accentedStreet('RUE DU GENERAL', 'FR', null, lists)).toBe('RUE DU GÉNÉRAL')
    expect(accentedStreet('Rua Anunciaçao', 'PT', '1000', lists)).toBe('Rua Anunciação')
  })

  it('leaves other words, other countries and marks that are there alone', () => {
    expect(accentedStreet('Rue des Près', 'FR', null, lists)).toBe('Rue des Près')
    expect(accentedStreet('Rue du Prè', 'FR', null, lists)).toBe('Rue du Prè')
    expect(accentedStreet('Calle José García', 'ES', '28001', lists)).toBe('Calle José García')
    expect(accentedStreet('Via Garcia', 'IT', null, lists)).toBe('Via Garcia')
  })

  it('leaves a word that is another one without the accent', () => {
    const more = streetAccents({ fr: ['marché', 'calès', 'château'], mx: ['montaño', 'yên', 'peña'] })
    expect(['Rue de la Marche', 'RUE DE LA MARCHE', 'Rue du Marche', 'Place du Marche', 'Allée des Cales', 'Rue du Chateau'].map(street => accentedStreet(street, 'FR', null, more)))
      .toEqual(['Rue de la Marche', 'RUE DE LA MARCHE', 'Rue du Marché', 'Place du Marché', 'Allée des Cales', 'Rue du Château'])
    expect(['Calle Montano', 'Calle Yen', 'Calle Pena'].map(street => accentedStreet(street, 'MX', null, more))).toEqual(['Calle Montano', 'Calle Yen', 'Calle Peña'])
  })

  it('knows Catalan and Galician from Spanish', () => {
    expect(accentedStreet('Carrer de Josep Maria', 'ES', '08001', lists)).toBe('Carrer de Josep Maria')
    expect(accentedStreet('Calle Josep Maria Garcia', 'ES', '08001', lists)).toBe('Calle Josep Maria García')
    expect(accentedStreet('Placa Marti', 'ES', '08001', lists)).toBe('Plaça Martí')
    expect(['Carrer Major', 'Calle Mayor', 'Rúa Nova', 'Avenida de Vigo'].map(street => accentList('ES', street, '36001'))).toEqual(['ca', 'es-gl', 'gl', 'es-gl'])
    expect(accentList('ES', 'Calle Mayor')).toBe('es')
    expect(accentList('MX', 'Calle Mayor', '08001')).toBe('mx')
    expect(accentList('DE', 'Hofackerstraße')).toBeUndefined()
  })

  it('takes a spelling most of its writers agree on', () => {
    expect(agreedAccents(new Map([['josé', 6], ['jose', 4]]))).toBe('josé')
    expect(agreedAccents(new Map([['josé', 5], ['jose', 5]]))).toBeUndefined()
    expect(agreedAccents(new Map([['josé', 2]]))).toBeUndefined()
    expect(agreedAccents(new Map([['mayor', 9]]))).toBeUndefined()
  })

  it('has lists of single accented words', async () => {
    const file = await Bun.file(streetAccentsFile()).json() as StreetAccentsFile
    expect(file.licence).toBe('CDLA-Permissive-2.0')
    expect(Object.keys(file.words)).toEqual(['ca', 'es', 'es-ca', 'es-gl', 'fr', 'gl', 'mx', 'pt'])
    for (const words of Object.values(file.words)) {
      expect(new Set(words.map(withoutAccents)).size).toBe(words.length)
      for (const word of words) {
        expect(word).toMatch(/^\p{Ll}{3,}$/u)
        expect(withoutAccents(word)).not.toBe(word)
      }
    }
    expect(accentedStreet('Calle Jose Garcia', 'ES', '28001')).toBe('Calle José García')
    expect(accentedStreet('Rue du Chateau', 'FR')).toBe('Rue du Château')
  })
})
