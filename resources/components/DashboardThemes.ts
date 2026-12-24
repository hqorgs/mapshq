import type { DashboardTheme } from '../../app/Support/dashboard-themes'

/**
 * Where the dashboard keeps the themes a person picks (#234). The layout's
 * `@appearanceBootstrap` puts them on `<html>` before the first paint; this is
 * the same store, for the settings page. They stay in this browser: the
 * privacy page says a theme choice is never sent to us.
 */
export const THEMES_STORAGE_KEY = 'mapshq-dashboard-themes'

export type ThemeScheme = 'light' | 'dark'

/** What the layout's boot script publishes. */
interface AppearanceRuntime {
  resolve: () => { choices?: Record<string, string> }
  setChoice: (key: string, value: string) => { choices?: Record<string, string> }
}

function runtime(): AppearanceRuntime | undefined {
  return (globalThis as { __stxAppearance?: AppearanceRuntime }).__stxAppearance
}

/** The theme in use for each mode. */
export function chosenThemes(): Record<ThemeScheme, string> {
  const choices = runtime()?.resolve().choices ?? {}
  return { light: choices.light ?? 'default', dark: choices.dark ?? 'default' }
}

/** Use a theme from now on, in every open tab. */
export function chooseTheme(scheme: ThemeScheme, id: string): Record<ThemeScheme, string> {
  runtime()?.setChoice(scheme, id)
  return chosenThemes()
}

export type { DashboardTheme }
