/**
 * The kind of a street written out where a register shortens it (#469): `Žutska ul.`
 * is shown as Žutska ulica and `nám. Míru` as náměstí Míru, as their neighbours are.
 *
 * Only what is shown changes: search reads both, and names and ids stay as they
 * are. The word is written out where it opens or ends a name, in which place it
 * has its plain form; between other words it is declined (`I odv. ul. Josipa
 * Kolara`) and stays. Poland's `ul.` stays too: that is how it is written there.
 */

const KINDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  CZ: { nám: 'náměstí', tř: 'třída', ul: 'ulice' },
  HR: { ul: 'ulica' },
  SI: { ul: 'ulica' },
  SK: { nám: 'námestie', ul: 'ulica' },
}

const capital = (word: string): string => word[0]!.toUpperCase() + word.slice(1)

/** `short` in full, with a capital where it has one. */
const inFull = (short: string, words: Readonly<Record<string, string>>): string => {
  const full = words[short.toLowerCase()]!
  return short[0] === short[0]!.toLowerCase() ? full : capital(full)
}

export function kindWrittenOut(name: string, country: string): string {
  const words = KINDS[country]
  if (!words)
    return name
  const any = Object.keys(words).join('|')
  return name
    .replace(new RegExp(`^(${any})\\. ?(?=[\\p{L}\\d])`, 'iu'), (_, short: string) => `${inFull(short, words)} `)
    .replace(new RegExp(` (${any})\\.$`, 'iu'), (_, short: string) => ` ${inFull(short, words)}`)
}

/** Words a street or a place opens with, that a few registers and businesses give twice. */
const SAID_TWICE = /^(all[ée]e|avenue|boulevard|chemin|[ée]cluse|impasse|parvis|place|quai|route|rue|sente|zone|avenida|beco|estrada|largo|praça|rua|travessa|aleea|bulevardul|calea|strada|calle|callejón|cerrada|privada|via|viale|vicolo|piazza|corso) \1 (?=\S)/iu

/** `Rua Rua das Vinhas` as Rua das Vinhas (#430). `Village Village` has no other word, and stays. */
export function kindOnce(name: string): string {
  return name.replace(SAID_TWICE, (_, kind: string) => `${capital(kind)} `)
}

/** Any word France's and Portugal's registers open a name with twice: `Lot Lot les Jardins de Lusigny`, `Painel Painel Ribeiro do Buraco`. */
const ANY_TWICE = /^(\p{L}{2,}) \1 (?=\S)/iu
/** Portugal's kind once more in short: `Rua R Doutor Luís Pinto da Fonseca`, `Avenida Av José Estevão`. `Rua R` is a street called R, and `Rua R. Costa` a person. */
const SHORT_AGAIN = /^(rua (?=r )|avenida (?=ave? )|estrada (?=estr )|praça (?=p[cç] )|travessa (?=trav? ))\p{L}+ (?=\p{L}{3})/iu

/** `kindOnce` for the registers that give any word twice. */
export function openingOnce(name: string): string {
  return kindOnce(name).replace(ANY_TWICE, (_, word: string) => `${capital(word)} `).replace(SHORT_AGAIN, '$1')
}

const BULGARIAN_KINDS: Readonly<Record<string, string>> = { ул: 'Улица', бул: 'Булевард', пл: 'Площад' }

/** `Улица ул. Никола Петков` as Улица Никола Петков, and `Улица бул. Фритьоф Нансен` as Булевард Фритьоф Нансен: the short kind is the register's own. */
export function bulgarianKindOnce(name: string): string {
  return name.replace(/^(?:Улица|Булевард|Площад) (ул|бул|пл)\. ?(?=[\p{L}\d"„])/iu, (_, kind: string) => `${BULGARIAN_KINDS[kind.toLowerCase()]} `)
}

const GREEK_KINDS: Readonly<Record<string, string>> = { Λεωφ: 'Λεωφόρος', Λεώφ: 'Λεωφόρος', Λεφ: 'Λεωφόρος', Πλ: 'Πλατεία', Παρ: 'Πάροδος' }
/** A side street is numbered in front, by a number or a letter: `1η Παρ. Κύπρου`, `3 Παρ. Αθηνών`, `Α΄παρ. Σελίνου`. */
const NUMBERED_SIDE_STREET = /^(\d{1,2}[ηΑ]?|[Α-ΩΆ]η?)(['΄´`’.]?) ?[Ππ]αρ(?:\. ?| )(?=[\p{L}\d])/u

/** `Λεωφ. Κηφισίας` as Λεωφόρος Κηφισίας, and the same for a square and a side street. For Greece's and Cyprus's names. */
export function greekKindWrittenOut(name: string): string {
  // Written together, the next word often has a small letter: `Παρ.αγ. Βαρβάρας`.
  const open = (kind: string, rest: string): string => `${kind} ${capital(rest)}`
  const side = NUMBERED_SIDE_STREET.exec(name)
  if (side)
    return open(`${side[1]}${side[2]} Πάροδος`, name.slice(side[0].length))
  const [opening, kind] = /^(Λεωφ|Λεώφ|Λεφ|Πλ|Παρ)(?:\. ?| )(?=[\p{L}\d])/u.exec(name) ?? []
  return opening ? open(GREEK_KINDS[kind!]!, name.slice(opening.length)) : name.replace(/ Παρ\.?$/u, ' Πάροδος').replace(/ Λε[ωώ]φ\.?$/u, ' Λεωφόρος')
}
