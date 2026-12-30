/**
 * French street names with their words written out (#464). Some towns send
 * `Rte de la Mothe`, `Imp des Corbeaux` and `Rue du Pdt Allende`, beside
 * neighbours who write Route, Impasse and Président. Only what is shown
 * changes: search reads both forms, and the street id is made from the
 * register's.
 */

/** Types a name opens with. `Pen All` is Breton, so nowhere else. */
const OPENING_TYPES: Readonly<Record<string, string>> = {
  all: 'Allée',
  av: 'Avenue',
  ave: 'Avenue',
  bd: 'Boulevard',
  bld: 'Boulevard',
  chem: 'Chemin',
  imp: 'Impasse',
  pl: 'Place',
  res: 'Résidence',
  rés: 'Résidence',
  rte: 'Route',
  sq: 'Square',
}

/** Marshals of France. A `Mal` before any other word can be the word itself: Chemin du Mal Pas. */
const MARSHALS = 'brune|de lattre|foch|franchet|gallieni|galliéni|gouvion|joffre|juin|k(?:oe|œ)nig|lannes|leclerc|lyautey|murat|ney|p[ée]tain'

/** Words inside a name. Each keeps the case of its first letter. */
const INSIDE: ReadonlyArray<readonly [RegExp, string]> = [
  // Also with the dot inside: `S.te Lucie`, `S.t-jacques`, `C.dt Barat`, `N.d'de Grâce` (#375).
  [/(?<![\p{L}\d'’.])(s)\.?t\.?(?=[ -]\p{L}{2})/giu, 'aint'],
  [/(?<![\p{L}\d'’.])(s)\.?te\.?(?=[ -]\p{L}{2})/giu, 'ainte'],
  [/(?<![\p{L}\d'’.-])(c)\.dt\.?(?= \p{L})/giu, 'ommandant'],
  [/(?<![\p{L}\d'’.-])(n)\.d['’] ?(?=de \p{L})/giu, 'otre-Dame '],
  [/(?<![\p{L}\d'’.-])(p)dt\.?(?= \p{L})/giu, 'résident'],
  [/(?<![\p{L}\d'’.-])(c)dt\.?(?= \p{L})/giu, 'ommandant'],
  // In the south a gal is a rooster: Chemin du Gal Pendu, Route du Gal de Cambes. Streets of a town have generals.
  [/(?<=^(?:avenue|boulevard|cours|place|quai|rue|square) (?:.+ )?du )(g)al\.?(?= \p{L})/giu, 'énéral'],
  [/(?<![\p{L}\d'’.-])(g)al\.?(?= (?:de gaulle|leclerc)(?!\p{L}))/giu, 'énéral'],
  // Behind `du` they are a person's title: Rue du Lt Maurice Pollono, Impasse du Dr Daniel Manassero.
  [/(?<=(?<!\p{L})du )(l)t\.?(?= \p{L}{2})/giu, 'ieutenant'],
  [/(?<=(?<!\p{L})du )(d)r\.?(?= \p{L})/giu, 'octeur'],
  [/(?<![\p{L}\d'’.-])(r)gt\.?(?= \p{L})/giu, 'égiment'],
  [/(?<![\p{L}\d'’.-])(f)bg\.?(?= \p{L})/giu, 'aubourg'],
  [new RegExp(`(?<![\\p{L}\\d'’.-])(m)al\\.?(?= (?:${MARSHALS})(?!\\p{L}))`, 'giu'), 'aréchal'],
]

export function frenchStreet(name: string): string {
  const [first = '', second = '', ...rest] = name.split(' ')
  const type = second ? OPENING_TYPES[first.toLowerCase().replace(/\.$/, '')] : undefined
  let written = name
  if (type) {
    // `Imp Impasse du Mas Azor` has it twice.
    const twice = rest.length > 0 && second.toLowerCase() === type.toLowerCase()
    written = [type, ...twice ? rest : [second, ...rest]].join(' ')
  }
  for (const [word, end] of INSIDE)
    written = written.replace(word, (_, letter: string) => `${letter}${end}`)
  return written
}
