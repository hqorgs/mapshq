import { describe, expect, it } from 'bun:test'
import { frenchStreet } from '../../app/Data/FrenchNames'

describe('French street names with their words written out (#464)', () => {
  it('writes out the type a name opens with', () => {
    expect(frenchStreet('Rte de la Mothe')).toBe('Route de la Mothe')
    expect(frenchStreet('Imp. du Vert Vallon')).toBe('Impasse du Vert Vallon')
    expect(frenchStreet('Av des Martyrs de la Résistance')).toBe('Avenue des Martyrs de la Résistance')
    expect(frenchStreet('Rés. les Amandiers')).toBe('Résidence les Amandiers')
  })

  it('shows a type once that a register has twice', () => {
    expect(frenchStreet('Imp Impasse du Mas Azor')).toBe('Impasse du Mas Azor')
    expect(frenchStreet('Rte Route de Mausoleo')).toBe('Route de Mausoleo')
  })

  it('writes out saints and titles', () => {
    expect(frenchStreet('Impasse St Exupéry')).toBe('Impasse Saint Exupéry')
    expect(frenchStreet('Clos S.te Lucie')).toBe('Clos Sainte Lucie')
    expect(frenchStreet('Place S.t-jacques')).toBe('Place Saint-jacques')
    expect(frenchStreet('Impasse C.dt Barat')).toBe('Impasse Commandant Barat')
    expect(frenchStreet('Evedet N.d’de Grâce')).toBe('Evedet Notre-Dame de Grâce')
    expect(frenchStreet('Rue ste marguerite')).toBe('Rue sainte marguerite')
    expect(frenchStreet('Rue St-Jean')).toBe('Rue Saint-Jean')
    expect(frenchStreet('Bd du Pdt J Fitzgerald Kennedy')).toBe('Boulevard du Président J Fitzgerald Kennedy')
    expect(frenchStreet('Rue du Cdt Cousteau')).toBe('Rue du Commandant Cousteau')
    expect(frenchStreet('Rue Mal Brune')).toBe('Rue Maréchal Brune')
    expect(frenchStreet('Rue du Gal de Gaulle')).toBe('Rue du Général de Gaulle')
    expect(frenchStreet('Av du Gal Pierre Marie Burnez')).toBe('Avenue du Général Pierre Marie Burnez')
    expect(frenchStreet('Avenue Gal Leclerc')).toBe('Avenue Général Leclerc')
    expect(frenchStreet('Avenue Mal Gouvion St Cyr')).toBe('Avenue Maréchal Gouvion Saint Cyr')
    expect(frenchStreet('Place St Pierre-St Paul')).toBe('Place Saint Pierre-Saint Paul')
    expect(frenchStreet('Rue du Dr Roux')).toBe('Rue du Docteur Roux')
    expect(frenchStreet('Rue du Lt Guilbert')).toBe('Rue du Lieutenant Guilbert')
    expect(frenchStreet('Rue du 119e Rgt d’Infanterie')).toBe('Rue du 119e Régiment d’Infanterie')
    expect(frenchStreet('Rue Fbg de Belfort')).toBe('Rue Faubourg de Belfort')
  })

  it('leaves every other word alone', () => {
    for (const name of ['Pen All', 'Chemin du Mal Pas', 'Chemin du Gal Pendu', 'Route du Gal de Cambes', 'Rue Pierre Gal', 'Rue Dr Roux', 'Rue du Col', 'Place', 'Rue de l’Est', 'Avenue Foch', 'Rue Saint Maur', 'Allée des Pl', 'Bâtiment St'])
      expect(frenchStreet(name)).toBe(name)
  })
})
