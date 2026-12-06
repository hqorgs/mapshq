import type { ImagesConfig } from '@stacksjs/types'
import { socialCardPages } from '../resources/data/social-cards'

/**
 * **Images Configuration**
 *
 * Generated imagery — the social cards link previews show, the App Store
 * screenshot set, and the platform icon sets — is declared here and built by
 * `buddy generate:images`. Because Stacks is fully-typed, you may hover any of
 * the options below and the definitions will be provided. In case you have any
 * questions, feel free to reach out via Discord or GitHub Discussions.
 *
 * Every generator is off until you fill it in: each one needs an asset the
 * framework cannot invent — a TrueType face, a product capture, a square
 * source icon.
 */
export default {
  // Cards and screenshots draw real glyphs rather than relying on a system
  // font stack, so a face has to be a file the project ships or depends on.
  // Point at a `.ttf`; OpenType/CFF and WOFF2 are different outline formats
  // and will not load.
  //
  // Inter (OFL-1.1), the face the site uses.
  fonts: {
    title: '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf',
    body: '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf',
  },

  // Shared palette. Positions are fractions of the canvas, so one definition
  // renders correctly at every size the generators produce.
  //
  // The dark theme's page colours with the brand teal (resources/assets/styles/tokens.css).
  background: {
    color: '#071615',
    gradient: { angle: 165, stops: [
      { offset: 0, color: '#071615' },
      { offset: 1, color: '#0c2423' },
    ] },
    glows: [{ x: 0.84, y: 0.08, radius: 0.6, color: '#3fbfb440' }],
  },
  color: '#f2fbfa',
  accent: '#5fd4ca',

  // One card per public page (#129), drawn at deploy (.github/workflows/deploy.yml)
  // and found by the head partial from the page's path (app/Support/seo.ts).
  // Only the 1200x630 `og` card: every consumer MapsHQ links reach takes it.
  social: {
    enabled: true,
    outputDir: 'public/social',
    publicPath: '/social',
    presets: ['og'],
    brand: 'MapsHQ',
    pages: socialCardPages(),
  },

  appStore: {
    enabled: false,
    outputDir: 'resources/app-store/screenshots',
    displays: ['APP_IPHONE_67', 'APP_IPAD_PRO_3GEN_129', 'APP_DESKTOP'],
    // Each slide is one claim about the product. `capture` is a raw screenshot
    // of the app — no frame, no caption; the framing happens for you.
    // slides: [
    //   { capture: 'dist/captures/home.png', headline: 'What it does.', subheadline: 'Why that matters.' },
    // ],
  },

  appIcons: {
    enabled: false,
    // source: 'resources/icon.png',
    outputDir: 'resources/app-icons',
    platforms: ['ios', 'macos'],
    favicon: false,
    faviconDir: 'public',
  },
} satisfies ImagesConfig
