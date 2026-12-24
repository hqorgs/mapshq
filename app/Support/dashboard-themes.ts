/**
 * The shared desktop themes on the web dashboard (#234): the catalogue Studio
 * uses (`@stacksjs/stx/native/desktop`), mapped onto MapsHQ's colour tokens.
 *
 * `scripts/build-dashboard-themes.ts` writes `themesCss()` to
 * resources/assets/styles/dashboard-themes.css. A palette names far fewer
 * colours than the dashboard uses, so the rest are mixed from it, and every
 * pair that carries text or a control's border is moved until it meets the
 * contrast resources/assets/styles/tokens.css promises.
 */
import type { DesktopScheme } from '@stacksjs/stx/native/desktop'
import { paletteFor, themeSwatches } from '@stacksjs/stx/native/desktop'

type Palette = ReturnType<typeof paletteFor>
type Rgb = [number, number, number]

/** The dashboard's own colours, from tokens.css: no theme rules apply. */
export const DEFAULT_THEME = 'default'

const linear = (channel: number): number => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
const encoded = (channel: number): number => {
  const c = Math.min(1, Math.max(0, channel))
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
}

/** An opaque `color(display-p3 …)` or hex colour as sRGB, clipped to its gamut. */
export function toRgb(color: string): Rgb {
  if (/^#[0-9a-f]{6}$/i.test(color))
    return [1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16) / 255) as Rgb
  const p3 = /^color\(display-p3 ([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(color)
  if (!p3)
    throw new Error(`Not an opaque Display P3 or hex colour: ${color}`)
  const [r, g, b] = p3.slice(1, 4).map(channel => linear(Number(channel))) as Rgb
  return [
    encoded(1.2249401 * r - 0.2249404 * g),
    encoded(-0.0420569 * r + 1.0420571 * g),
    encoded(-0.0196376 * r - 0.0786361 * g + 1.0982735 * b),
  ]
}

const toHex = (color: Rgb): string => `#${color.map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`

function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map(linear) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of two hex colours. */
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

/** `amount` of `to` mixed into `from`. */
function mix(from: string, to: string, amount: number): string {
  const [a, b] = [toRgb(from), toRgb(to)]
  return toHex(a.map((channel, i) => channel + (b[i]! - channel) * amount) as Rgb)
}

/** `color`, moved toward black or white only as far as it takes to reach `ratio` on every background. */
function readable(color: string, backgrounds: string[], ratio = 4.5): string {
  const ends = ['#000000', '#ffffff'].sort((a, b) =>
    Math.min(...backgrounds.map(bg => contrast(b, bg))) - Math.min(...backgrounds.map(bg => contrast(a, bg))))
  for (let step = 0; step <= 50; step++) {
    const moved = mix(color, ends[0]!, step / 50)
    if (backgrounds.every(bg => contrast(moved, bg) >= ratio))
      return moved
  }
  throw new Error(`No shade of ${color} reaches ${ratio}:1 on ${backgrounds.join(', ')}`)
}

/** Every `--mhq-color-*` value for one palette, keyed by role. */
export function themeTokens(scheme: DesktopScheme, palette: Palette): Record<string, string> {
  const hex = (color: string): string => toHex(toRgb(color))
  const ink = hex(palette.content)
  const page = hex(palette.surfaceSubtle)
  const content = hex(palette.paneBackground)
  const panel = hex(palette.surfaceRaised)
  const surfaces = [page, content, panel]
  const shade = (base: string, amount: number): string => mix(base, ink, amount)

  const fg = readable(ink, surfaces, 7)
  const muted = readable(hex(palette.contentSecondary), surfaces, 5.5)
  const link = readable(hex(palette.accent), surfaces)

  const tokens: Record<string, string> = {
    'fg': fg,
    'fg-strong': readable(mix(fg, muted, 0.25), surfaces, 6),
    'fg-muted': muted,
    'fg-soft': readable(mix(hex(palette.contentSecondary), page, 0.12), surfaces),
    'fg-subtle': mix(muted, page, 0.4),
    page,
    content,
    panel,
    'field': panel,
    'surface': page,
    'surface-raised': shade(page, 0.04),
    'surface-sunken': shade(page, 0.08),
    'surface-hover': shade(page, 0.06),
    'surface-raised-hover': shade(page, 0.1),
    'surface-sunken-hover': shade(page, 0.14),
    'field-hover': shade(panel, 0.04),
    'inverse': fg,
    'inverse-ink': readable(page, [fg]),
    'line': hex(palette.strokeSubtle),
    'line-strong': readable(hex(palette.stroke), surfaces, 3),
    'line-hover': readable(hex(palette.stroke), surfaces, 3.8),
    link,
    'link-hover': readable(shade(link, 0.3), surfaces),
  }

  const tone = (name: string, color: string, solid: string, soft: string): void => {
    const onSolid = scheme === 'light' ? '#ffffff' : mix(solid, '#000000', 0.85)
    const fill = readable(solid, [onSolid])
    tokens[name] = readable(color, surfaces)
    tokens[`${name}-solid`] = fill
    // Away from its ink, so the label stays readable while hovered.
    tokens[`${name}-solid-hover`] = mix(fill, scheme === 'light' ? '#000000' : '#ffffff', 0.15)
    tokens[`${name}-ink`] = onSolid
    tokens[`${name}-soft`] = soft
    tokens[`${name}-soft-ink`] = readable(color, [soft])
  }
  tone('accent', hex(palette.accent), hex(palette.accentSolid), hex(palette.accentContainer))
  tone('info', hex(palette.info), hex(palette.info), mix(panel, hex(palette.info), 0.14))
  tone('success', hex(palette.success), hex(palette.success), hex(palette.successContainer))
  tone('warning', hex(palette.warning), hex(palette.warning), hex(palette.warningContainer))
  tone('danger', hex(palette.danger), hex(palette.danger), hex(palette.dangerContainer))
  tone('secondary', muted, muted, shade(page, 0.06))
  tokens['danger-fg'] = tokens.danger!
  tokens['danger-line'] = mix(panel, hex(palette.danger), 0.45)
  return tokens
}

export interface DashboardTheme {
  id: string
  name: string
  /** What the picker draws: the theme's own page, panel, text and accent. */
  colors: { page: string, panel: string, line: string, fg: string, accent: string }
}

const listed = new Map<DesktopScheme, DashboardTheme[]>()

/** The themes for a scheme, by name. Worked out once: the dashboard's layout asks on every page. */
export function dashboardThemes(scheme: DesktopScheme): DashboardTheme[] {
  const known = listed.get(scheme)
  if (known)
    return known
  const themes = themeSwatches(scheme).map(({ id, name }) => {
    const tokens = themeTokens(scheme, paletteFor(scheme, id))
    return { id, name, colors: { page: tokens.page!, panel: tokens.panel!, line: tokens.line!, fg: tokens.fg!, accent: tokens['accent-solid']! } }
  }).sort((a, b) => a.name.localeCompare(b.name))
  listed.set(scheme, themes)
  return themes
}

/** The stylesheet: one rule per theme, for the dashboard only. */
export function themesCss(): string {
  const rules = (['light', 'dark'] as const).flatMap(scheme => dashboardThemes(scheme).map(({ id }) => {
    const mode = scheme === 'dark' ? '.dark' : ':not(.dark)'
    const values = Object.entries(themeTokens(scheme, paletteFor(scheme, id))).map(([role, value]) => `--mhq-color-${role}:${value}`)
    return `html${mode}[data-area='dashboard'][data-${scheme}-theme='${id}']{${values.join(';')}}`
  }))
  return `/* Generated by scripts/build-dashboard-themes.ts (#234). Do not edit. */\n${rules.join('\n')}\n`
}
