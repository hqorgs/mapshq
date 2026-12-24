/**
 * Two-part house numbers (#241): in Czech and Slovak towns a house has a
 * registry number for the municipality and a number along its street, written
 * `677/10`. People usually write only the street number, `Vodičkova 10`.
 *
 * Only countries whose profile says `registryNumbers` have them: elsewhere
 * `12/3` is a flat, a staircase or a fraction.
 */

export interface RegistryNumber {
  /** The municipality's number: `677`. */
  registry: string
  /** The number along the street, without its letter: `10`. */
  number: number
  /** What follows it: `a`, or ''. */
  suffix: string
}

const PAIR = /^\s*([1-9]\d{0,8})\s*\/\s*([1-9]\d{0,8})\s*(\p{L}{0,3})\s*$/u

/** The parts of `677/10a`, or null when the value is not two numbers. */
export function readRegistryNumber(houseNumber: string): RegistryNumber | null {
  const m = PAIR.exec(houseNumber)
  return m ? { registry: m[1]!, number: Number(m[2]), suffix: m[3]! } : null
}

/** `677/10a`, as the parts were written. */
export function writeRegistryNumber({ registry, number, suffix }: RegistryNumber): string {
  return `${registry}/${number}${suffix}`
}

/** Every way to ask for the house: `677/10`, `10` and `677`. A number of one part is its own only form. */
export function houseNumberForms(houseNumber: string): string[] {
  const pair = readRegistryNumber(houseNumber)
  return pair ? [houseNumber, `${pair.number}${pair.suffix}`, pair.registry] : [houseNumber]
}
