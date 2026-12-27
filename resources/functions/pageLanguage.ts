/**
 * The language the page is in, for the maps on it: their labels and their
 * buttons. A map asks the browser otherwise, whose language can differ from
 * the one the visitor chose here (#404).
 */
export function pageLanguage(): string | undefined {
  return document.documentElement.lang || undefined
}
