import type { DesktopScheme } from '@stacksjs/stx/native/desktop'
import { createDesktopAppearance } from '@stacksjs/stx/native/desktop'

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
