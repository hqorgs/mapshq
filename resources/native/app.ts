import type { NativeCraft, NativeDesktop } from '@stacksjs/stx/native/runtime/craft'
import { loadQuickGeocodePrefs, QUICK_GEOCODE_SHORTCUT, registerQuickGeocodeHotkey } from '../functions/native/session'

/**
 * MapsHQ Studio's app script (`macos.nativeApp`, #132, #136): what belongs to
 * the app rather than to a window. It runs once for the app's life, so the
 * hotkey and the menu-bar item work whichever window is open, or none, and
 * signed out as well.
 */

const POPOVER = 'quick-geocode'
const MAIN_WINDOW = { name: 'main', route: 'Main', title: 'MapsHQ Studio' }

/** Opens the Quick Geocode popover, or closes it when it is already open. */
export async function toggleQuickGeocode(desktop: NativeDesktop): Promise<void> {
  const items = desktop.statusItem
  if (!items)
    return
  const open = (await items.list()).some(item => item.id === POPOVER && item.shown)
  await (open ? items.hide(POPOVER) : items.show(POPOVER))
}

export default async function studioApp(craft: NativeCraft): Promise<void | (() => void)> {
  const desktop = craft.desktop
  if (!desktop)
    return

  const stopShortcut = desktop.onGlobalShortcut?.(({ id }) => {
    if (id === QUICK_GEOCODE_SHORTCUT)
      void toggleQuickGeocode(desktop)
  })

  const stopCommand = desktop.onCommand((id) => {
    if (id === 'quit') {
      void desktop.quit()
    }
    else if (id === 'open-studio') {
      void desktop.openWindow(MAIN_WINDOW)
    }
    else if (id === 'settings') {
      // The main window holds Settings: bring it forward, then have it open them.
      void desktop.openWindow(MAIN_WINDOW).then(() => desktop.post({ type: 'mapshq:open-section', section: 'Settings' }))
    }
  })

  // The build registers the default hotkey; the one saved in Settings replaces it on every launch.
  try {
    await registerQuickGeocodeHotkey(craft, (await loadQuickGeocodePrefs(craft)).hotkey)
  }
  catch (error) {
    // Taken by another app since it was saved: the default stays registered, and Settings shows which one is active.
    console.warn(`[studio] the saved hotkey was not registered: ${error instanceof Error ? error.message : String(error)}`)
  }

  return () => {
    stopShortcut?.()
    stopCommand()
  }
}
