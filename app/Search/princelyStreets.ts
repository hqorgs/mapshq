/**
 * The two names of a Serbian street called after a prince (#243).
 *
 * `Kneza Mihaila` (Prince Mihailo's) and `Knez Mihailova` are one name in two
 * grammatical forms: the genitive most registers write, and the possessive
 * people say, which the register writes in 59 places. Belgrade has only
 * `KNEZA MIHAILA` for the street every sign and map calls `Knez Mihailova`.
 * A street named one way is therefore indexed under the other as well.
 *
 * Only princes: the register writes no king's or emperor's street the spoken
 * way. A name of three words or more (`Kneza Miloša Obrenovića`) has no
 * spoken form.
 */

import type { CountryProfile } from './CountryProfile'

/** `knez` and its older form `knjaz`, in the genitive. */
const GENITIVE = /^(knez|knjaz)a (\p{L}{2,})([ae])$/u
const POSSESSIVE = /^(knez|knjaz) (\p{L}{2,})(ov|ev|in)a$/u

/** Endings after which the possessive is `-eva` (`Stanojeva`), or, once folded, may be (`Miloševa`, `Lazareva`). */
const SOFT = /j$/
const EITHER = /[cszr]$/

/** The other form, or forms, of a folded street name after a prince. */
export function princelyForms(name: string, profile: CountryProfile): string[] {
  if (!profile.languages.includes('sr'))
    return []
  const genitive = GENITIVE.exec(name)
  // `Knjaza Mihajlova` (28 addresses) mixes the two and has no other form.
  if (genitive && !/[oe]v$/.test(genitive[2]!)) {
    const [, title, stem, ending] = genitive as unknown as [string, string, string, string]
    // Mileta, Milete, Miletina: a name that ends in `a` itself.
    if (ending === 'e')
      return [`${title} ${stem}ina`]
    const endings = SOFT.test(stem) ? ['eva'] : EITHER.test(stem) ? ['eva', 'ova'] : ['ova']
    return endings.map(possessive => `${title} ${stem}${possessive}`)
  }
  const possessive = POSSESSIVE.exec(name)
  if (possessive) {
    const [, title, stem, ending] = possessive as unknown as [string, string, string, string]
    return [`${title}a ${stem}${ending === 'in' ? 'e' : 'a'}`]
  }
  return []
}
