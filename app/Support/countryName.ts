let names: Intl.DisplayNames | undefined

/** The English name of an ISO 3166-1 alpha-2 code in either case, or the code in upper case when it has none. */
export function countryName(code: string): string {
  names ??= new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' })
  const upper = code.toUpperCase()
  try {
    return names.of(upper) ?? upper
  }
  catch {
    return upper
  }
}
