import type {
  DesktopAppearanceMode,
  DesktopScheme,
  DesktopShortcutHintMode,
  DesktopSidebarIconMode,
  DesktopSidebarPosition,
  DesktopSurfaceTheme,
} from '@stacksjs/stx/native/desktop'
import type { NativeCraft } from '@stacksjs/stx/native/runtime/craft'
import { batch, derived, state } from '@stacksjs/stx'
import {
  createDesktopAppearance,
  sidebarIconColor,
  sidebarIconScreenStyle as stxSidebarIconScreenStyle,
  sidebarIconTile as stxSidebarIconTile,
} from '@stacksjs/stx/native/desktop'

export type Scheme = DesktopScheme

/** The Craft bridge, or null where there is none: a unit test, a browser. */
function craftHandle(): Partial<NativeCraft> | null {
  return (globalThis as { craft?: Partial<NativeCraft> }).craft ?? null
}

function readStorage(key: string): string | null {
  try {
    const value = craftHandle()?.storage?.getSync(key)
    if (typeof value === 'string' && value.length > 0)
      return value
    if (typeof localStorage !== 'undefined')
      return localStorage.getItem(key)
  }
  catch {}
  return null
}

function writeStorage(key: string, value: string): void {
  try {
    craftHandle()?.storage?.setSync(key, value)
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(key, value)
  }
  catch {}
}

function notifyOtherWindows(payload: Record<string, unknown>): void {
  void craftHandle()?.desktop?.post?.(payload)?.catch(() => {})
}

/** The appearance macOS, iOS or Android is in right now. */
export function systemScheme(): DesktopScheme {
  return craftHandle()?.appearance?.colorScheme() === 'dark' ? 'dark' : 'light'
}

const appearance = createDesktopAppearance({
  storagePrefix: 'mapshq',
  defaults: { light: 'glacier-mint', dark: 'basalt-shore' },
  readStorage,
  writeStorage,
  notifyOtherWindows,
})

export const defaultThemes = appearance.defaults
export const paletteFor = appearance.paletteFor
export const themeOptions = appearance.themeOptions
export const selectedTheme = appearance.selectedTheme
export const selectTheme = appearance.selectTheme
export const desktopTheme = appearance.desktopTheme
export const desktopThemeCss = appearance.cssVariables

export const sidebarIconModeOptions = appearance.sidebarIconModeOptions
export const selectedSidebarIconMode = appearance.selectedSidebarIconMode
export const selectSidebarIconMode = appearance.selectSidebarIconMode
export const sidebarIconUri = appearance.sidebarIconUri

export const themeSwatches = appearance.themeSwatches
export const interfaceOptions = appearance.interfaceOptions
export const selectedAppearanceMode = appearance.selectedAppearanceMode
export const selectAppearanceMode = appearance.selectAppearanceMode
export const selectedExtendedPalette = appearance.selectedExtendedPalette
export const selectExtendedPalette = appearance.selectExtendedPalette
export const selectedShortcutHintMode = appearance.selectedShortcutHintMode
export const selectShortcutHintMode = appearance.selectShortcutHintMode
export const selectedTintWindow = appearance.selectedTintWindow
export const selectTintWindow = appearance.selectTintWindow
export const selectedCompactSidebar = appearance.selectedCompactSidebar
export const selectCompactSidebar = appearance.selectCompactSidebar
export const selectedSidebarPosition = appearance.selectedSidebarPosition
export const selectSidebarPosition = appearance.selectSidebarPosition


export const SIDEBAR_ICON_PATHS: Readonly<Record<string, string>> = {
  "keys": "M21 17a5 5 0 1 1 3 2l-6 6h-5v-4l4-4z M25 13h.1",
  "overview": "M12 10h6v5h-6z M22 10h6v5h-6z M12 19h6v5h-6z M22 19h6v5h-6z",
  "playground": "M11 12l6-2 6 2 6-2v12l-6 2-6-2-6 2z M17 10v12 M23 12v12",
  "settings": "M23 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0z M18 9h4l.5 2 2 1 2-1 2 3-1.5 2v2l1.5 2-2 3-2-1-2 1-.5 2h-4l-.5-2-2-1-2 1-2-3 1.5-2v-2l-1.5-2 2-3 2 1 2-1z",
}

export function sidebarIcon(
  id: string,
  scheme: DesktopScheme,
  themeId: string,
  mode?: DesktopSidebarIconMode,
  active = false,
): string {
  const path = SIDEBAR_ICON_PATHS[id]
  return path
    ? appearance.sidebarIconUri(path, scheme, themeId, { mode, active })
    : `bundle://sidebar/${id}.svg`
}

export function sidebarIconPath(id: string): string {
  return SIDEBAR_ICON_PATHS[id] ?? ''
}

const BRAND_TINT_HEX = '#059669'
const DEFAULT_LIGHT_ID = 'glacier-mint'
const DEFAULT_DARK_ID = 'basalt-shore'

export function sidebarIconScreenStyle(
  scheme: DesktopScheme,
  themeId: string,
  mode?: DesktopSidebarIconMode,
  active = false,
): Record<string, unknown> {
  const resolvedMode = mode ?? appearance.selectedSidebarIconMode()
  const palette = appearance.paletteFor(scheme, themeId)
  const isDefault = palette.id === DEFAULT_LIGHT_ID || palette.id === DEFAULT_DARK_ID
  return stxSidebarIconScreenStyle(scheme, palette, {
    mode: resolvedMode,
    active,
    tintHex: resolvedMode === 'theme' && isDefault ? BRAND_TINT_HEX : undefined,
  })
}

/**
 * One flat tile behind each sidebar glyph: the screen's own colour with no
 * bezel, border or bevel, so the glyph gets the whole tile instead of an
 * 11px corner of a framed screen.
 */
export function sidebarIconTileStyle(
  scheme: DesktopScheme,
  themeId: string,
  mode?: DesktopSidebarIconMode,
  active = false,
): Record<string, unknown> {
  const screen = sidebarIconScreenStyle(scheme, themeId, mode, active)
  return { backgroundColor: screen.gradientVia ?? screen.gradientFrom }
}

export function sidebarIconStroke(
  scheme: DesktopScheme,
  themeId: string,
  mode?: DesktopSidebarIconMode,
  _active = false,
): string {
  const resolvedMode = mode ?? appearance.selectedSidebarIconMode()
  if (resolvedMode === 'rex-green')
    return '#a3efa1'
  if (resolvedMode === 'monochrome')
    return '#f1f5f9'
  const palette = appearance.paletteFor(scheme, themeId)
  if (palette.id === DEFAULT_LIGHT_ID || palette.id === DEFAULT_DARK_ID)
    return '#ffffff'
  return sidebarIconColor(palette, resolvedMode)
}

export function sidebarIconTile(scheme: DesktopScheme, themeId?: string): string {
  const resolvedMode = appearance.selectedSidebarIconMode()
  if (resolvedMode === 'rex-green' || resolvedMode === 'monochrome')
    return '#3b3e45'
  const palette = themeId ? appearance.paletteFor(scheme, themeId) : undefined
  if (palette && (palette.id === DEFAULT_LIGHT_ID || palette.id === DEFAULT_DARK_ID))
    return BRAND_TINT_HEX
  return stxSidebarIconTile(scheme, palette)
}

/** A window without the tint: macOS's own neutral window colours. */
const UNTINTED: Readonly<Record<DesktopScheme, string>> = {
  light: 'color(display-p3 0.965 0.965 0.965 / 0.9)',
  dark: 'color(display-p3 0.118 0.118 0.118 / 0.9)',
}

/** The chart colours used until the extended palette is switched on. */
const CHART_COLORS: Readonly<Record<DesktopScheme, ChartColors>> = {
  light: { requests: '#2563eb', sessions: '#059669' },
  dark: { requests: '#60a5fa', sessions: '#34d399' },
}

export interface ChartColors {
  requests: string
  sessions: string
}

/** What a window posts when an appearance setting changes, as `createDesktopAppearance` sends it. */
interface AppearanceMessage {
  type: string
  scheme?: DesktopScheme
  id?: string
  iconMode?: DesktopSidebarIconMode
  appearanceMode?: DesktopAppearanceMode
  extendedPalette?: boolean
  shortcutHintMode?: DesktopShortcutHintMode
  tintWindow?: boolean
  compactSidebar?: boolean
  sidebarPosition?: DesktopSidebarPosition
}

/**
 * Has macOS draw the window itself (its frame, menus and glass) in the chosen
 * mode: the theme only colours what the screens draw.
 */
export async function setNativeAppearance(mode: DesktopAppearanceMode): Promise<void> {
  const native = craftHandle()?.desktop?.appearance
  if (!native)
    return
  try {
    if (await native.get() !== mode)
      await native.set(mode)
  }
  catch {}
}

/**
 * The appearance a native screen draws with, as signals: the theme for the
 * scheme in force, and the Interface settings.
 *
 * Call `follow()` in `onMount` and its result in `onDestroy`. Until then the
 * signals hold what was saved; from then on they follow the system appearance
 * and what is chosen in another window.
 */
export function studioAppearance() {
  const system = state<DesktopScheme>(systemScheme())
  const appearanceMode = state<DesktopAppearanceMode>(appearance.selectedAppearanceMode())
  const lightThemeId = state(appearance.selectedTheme('light'))
  const darkThemeId = state(appearance.selectedTheme('dark'))
  const iconMode = state<DesktopSidebarIconMode>(appearance.selectedSidebarIconMode())
  const extendedPalette = state(appearance.selectedExtendedPalette())
  const shortcutHintMode = state<DesktopShortcutHintMode>(appearance.selectedShortcutHintMode())
  const tintWindow = state(appearance.selectedTintWindow())
  const compactSidebar = state(appearance.selectedCompactSidebar())
  const sidebarPosition = state<DesktopSidebarPosition>(appearance.selectedSidebarPosition())
  const commandHeld = state(false)

  const scheme = derived<DesktopScheme>(() => {
    const mode = appearanceMode()
    return mode === 'system' ? system() : mode
  })
  const themeId = derived(() => (scheme() === 'dark' ? darkThemeId() : lightThemeId()))
  const theme = derived<DesktopSurfaceTheme>(() => {
    const full = appearance.desktopTheme(scheme(), themeId())
    return tintWindow() ? full : { ...full, canvas: { backgroundColor: UNTINTED[scheme()] } }
  })
  const chartColors = derived<ChartColors>(() => (extendedPalette()
    ? { requests: theme().accentSolid, sessions: theme().success }
    : CHART_COLORS[scheme()]))
  const showShortcutHints = derived(() => shortcutHintMode() === 'always'
    || (shortcutHintMode() === 'command' && commandHeld()))

  function apply(message: AppearanceMessage): void {
    batch(() => {
      if (message.scheme === 'light' && message.id)
        lightThemeId.set(paletteFor('light', message.id).id)
      if (message.scheme === 'dark' && message.id)
        darkThemeId.set(paletteFor('dark', message.id).id)
      if (message.iconMode)
        iconMode.set(message.iconMode)
      if (message.appearanceMode)
        appearanceMode.set(message.appearanceMode)
      if (message.extendedPalette !== undefined)
        extendedPalette.set(message.extendedPalette)
      if (message.shortcutHintMode)
        shortcutHintMode.set(message.shortcutHintMode)
      if (message.tintWindow !== undefined)
        tintWindow.set(message.tintWindow)
      if (message.compactSidebar !== undefined)
        compactSidebar.set(message.compactSidebar)
      if (message.sidebarPosition)
        sidebarPosition.set(message.sidebarPosition)
    })
  }

  function follow(): () => void {
    const craft = craftHandle()
    const stops = [
      craft?.appearance?.onChange(next => system.set(next)),
      craft?.desktop?.onMessage?.((message) => {
        if ((message as AppearanceMessage | null)?.type === appearance.messageType)
          apply(message as AppearanceMessage)
      }),
      craft?.desktop?.onModifiers?.(keys => commandHeld.set(keys.command)),
    ]
    return () => stops.forEach(stop => stop?.())
  }

  return {
    scheme,
    theme,
    themeId,
    lightThemeId,
    darkThemeId,
    appearanceMode,
    iconMode,
    extendedPalette,
    chartColors,
    shortcutHintMode,
    showShortcutHints,
    tintWindow,
    compactSidebar,
    sidebarPosition,
    follow,
  }
}
