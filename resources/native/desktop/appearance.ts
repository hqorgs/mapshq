import type { DesktopScheme, DesktopSidebarIconMode } from '@stacksjs/stx/native/desktop'
import {
  createDesktopAppearance,
  sidebarIconColor,
  sidebarIconFrameStyle as stxSidebarIconFrameStyle,
  sidebarIconScreenStyle as stxSidebarIconScreenStyle,
  sidebarIconTile as stxSidebarIconTile,
} from '@stacksjs/stx/native/desktop'

export type Scheme = DesktopScheme

function craftHandle(): any {
  return (globalThis as Record<string, any>).craft ?? null
}

function readStorage(key: string): string | null {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.getSync === 'function') {
      const val = craft.storage.getSync(key)
      if (typeof val === 'string' && val.length > 0)
        return val
    }
    if (typeof localStorage !== 'undefined')
      return localStorage.getItem(key)
  }
  catch {}
  return null
}

function writeStorage(key: string, value: string): void {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.setSync === 'function')
      craft.storage.setSync(key, value)
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(key, value)
  }
  catch {}
}

function notifyOtherWindows(payload: Record<string, unknown>): void {
  try {
    const post = craftHandle()?.desktop?.post
    if (typeof post === 'function')
      void post(payload)
  }
  catch {}
}

export function desktopScheme(): DesktopScheme {
  try {
    const raw = craftHandle()?.desktop?.appearance?.()
    if (raw === 'light' || raw === 'dark')
      return raw
  }
  catch {}
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  catch {}
  return 'light'
}

export function onDesktopScheme(handler: (scheme: DesktopScheme) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onAppearanceChange
    if (typeof register === 'function') {
      const stop = register((next: unknown) => {
        if (next === 'light' || next === 'dark')
          handler(next)
      })
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export function onDesktopThemeMessage(handler: (msg: Record<string, any>) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onMessage
    if (typeof register === 'function') {
      const stop = register((msg: unknown) => {
        if (msg && typeof msg === 'object')
          handler(msg as Record<string, any>)
      })
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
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

export function sidebarIconFrameStyle(
  scheme: DesktopScheme,
  _themeId?: string,
  _mode?: DesktopSidebarIconMode,
  active = false,
): Record<string, unknown> {
  return stxSidebarIconFrameStyle(scheme, active)
}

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
