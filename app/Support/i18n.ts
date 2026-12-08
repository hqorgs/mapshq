/**
 * The locale a page renders in, and what it needs to speak it (#130).
 *
 * Strings live in `locales/<locale>.yml` and are read through Stacks'
 * translator, so a page asks for `t('home.hero.title')` rather than typing the
 * words. The locales themselves are `site.config.ts` `i18n`: `buddy serve`
 * routes `/de/…` to German from there, writes `<html lang>` and the hreflang
 * alternates, and wires the language picker. The locale a request was routed
 * to is Stacks' `requestContext.locale()`; outside a request, and for a locale
 * this app has no strings for, it is the default.
 *
 * Numbers, money and country names are formatted with `Intl` for the same
 * locale, so German reads `10.000` and `1,50 $`, and `Vereinigte Staaten`.
 */
import { useRequestEvent } from '@stacksjs/config'
import { ensureLocalesLoaded, t as translate } from '@stacksjs/i18n'
import site from '../../site.config'

export const locales: readonly string[] = site.i18n.locales
export const defaultLocale: string = site.i18n.defaultLocale

/** The supported locale `requested` names, else the default. `de-AT` is `de`. */
export function resolveLocale(requested: unknown): string {
  if (typeof requested !== 'string' || requested === '')
    return defaultLocale
  const code = requested.toLowerCase()
  if (locales.includes(code))
    return code
  const base = code.split(/[-_]/)[0]!
  return locales.includes(base) ? base : defaultLocale
}

/** The BCP 47 tag `Intl` formats with: the region each locale is written for. */
const INTL_TAG: Record<string, string> = { en: 'en-US', de: 'de-DE' }

export interface Translator {
  locale: string
  /** The message at `key`, with `{name}` placeholders filled from `values`. */
  t: (key: string, values?: Record<string, string | number>) => string
  /** A whole number with this locale's grouping: `10,000`, `10.000`. */
  count: (value: number) => string
  /** US dollars, without cents when there are none: `$29`, `1,50 $`. */
  money: (value: number) => string
  /** A country's name from its ISO 3166 code. */
  country: (code: string) => string
  /** Compares two strings in this locale's alphabetical order. */
  compare: (a: string, b: string) => number
}

/** The translator for `requested`, or for the locale of the request being served. */
export async function translator(requested: unknown = useRequestEvent().locale): Promise<Translator> {
  await ensureLocalesLoaded()
  return translatorFor(resolveLocale(requested))
}

/** For callers that already awaited `ensureLocalesLoaded()`. */
export function translatorFor(locale: string): Translator {
  const tag = INTL_TAG[locale] ?? locale
  const counter = new Intl.NumberFormat(tag, { maximumFractionDigits: 0 })
  const whole = new Intl.NumberFormat(tag, { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 })
  const cents = new Intl.NumberFormat(tag, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const regions = new Intl.DisplayNames([tag], { type: 'region' })
  const collator = new Intl.Collator(tag)
  return {
    locale,
    t: (key, values) => translate(key, values, locale),
    count: value => counter.format(value),
    money: value => (Number.isInteger(value) ? whole : cents).format(value),
    country: code => regions.of(code) ?? code,
    compare: collator.compare,
  }
}
