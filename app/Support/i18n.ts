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

/** Dates follow the site's British English (`20 November 2026`), numbers and money US dollars. */
const DATE_TAG: Record<string, string> = { en: 'en-GB' }

export interface Translator {
  locale: string
  /** The BCP 47 tag `Intl` formats this locale with: `en-US`, `de-DE`. */
  tag: string
  /** The message at `key`, with `{name}` placeholders filled from `values`. */
  t: (key: string, values?: Record<string, string | number>) => string
  /** A whole number with this locale's grouping: `10,000`, `10.000`. */
  count: (value: number) => string
  /** US dollars, without cents when there are none: `$29`, `1,50 $`. */
  money: (value: number) => string
  /** US dollars, always with cents, for unit rates: `$1.00`, `1,00 $`. */
  rate: (value: number) => string
  /** A whole percentage: `80%`, `80 %`. */
  percent: (value: number) => string
  /** A day, in UTC: `20 November 2026`, `20. November 2026`; `—` for none or an invalid one. */
  date: (value: string | Date | null | undefined) => string
  /** Items joined as a list: `80% and 100%`, `80 % und 100 %`. */
  list: (items: string[]) => string
  /**
   * The message at `key` as HTML: its text escaped, and each `{name}`
   * replaced by `html[name]`, markup the caller built (a `<code>`, a link).
   */
  rich: (key: string, html: Record<string, string>) => string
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
  const percent = new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 0 })
  const days = new Intl.DateTimeFormat(DATE_TAG[locale] ?? tag, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const list = new Intl.ListFormat(tag, { type: 'conjunction' })
  return {
    locale,
    tag,
    t: (key, values) => translate(key, values, locale),
    count: value => counter.format(value),
    money: value => (Number.isInteger(value) ? whole : cents).format(value),
    rate: value => cents.format(value),
    percent: value => percent.format(value / 100),
    date: (value) => {
      const when = value ? new Date(value) : null
      return when && !Number.isNaN(when.getTime()) ? days.format(when) : '—'
    },
    list: items => list.format(items),
    rich: (key, html) => escapeHtml(translate(key, undefined, locale)).replace(/\{(\w+)\}/g, (whole, name: string) => Object.hasOwn(html, name) ? html[name]! : whole),
    country: code => regions.of(code) ?? code,
    compare: collator.compare,
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[char]!)
}
