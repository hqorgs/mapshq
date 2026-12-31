import { describe, expect, it } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const PANTRY_ACTION_PIN = 'pantry-pm/pantry/packages/action@e9b3c9baf80a75c2650f0bb5dbf509158d874811'
const PANTRY_VERSION = '0.11.239'

const RELEASE_YML = readFileSync(resolve('.github/workflows/release.yml'), 'utf8')
const RELEASE_DESKTOP_YML = readFileSync(resolve('.github/workflows/release-desktop.yml'), 'utf8')

describe('Pantry release workflows', () => {
  it('pins every workflow in .github/workflows to one consistent Pantry action SHA and version', () => {
    const workflows = [...new Glob('.github/workflows/*.yml').scanSync('.')].sort()
    expect(workflows.length).toBeGreaterThan(0)

    for (const file of workflows) {
      const text = readFileSync(resolve(file), 'utf8')
      const usesMatches = [...text.matchAll(/uses:\s*(pantry-pm\/pantry\/packages\/action@\S+)/g)]
      for (const match of usesMatches)
        expect(match[1], `${file} Pantry action pin drift`).toBe(PANTRY_ACTION_PIN)

      const versionMatches = [...text.matchAll(/pantry-pm\/pantry\/packages\/action@[^\n]+\n\s+with:\n\s+version:\s*'([^']+)'/g)]
      for (const match of versionMatches)
        expect(match[1], `${file} Pantry version pin drift`).toBe(PANTRY_VERSION)
    }
  })

  it('uses the gold-standard Pantry release action settings in release.yml and release-desktop.yml', () => {
    for (const [name, content] of [['release.yml', RELEASE_YML], ['release-desktop.yml', RELEASE_DESKTOP_YML]] as const) {
      expect(content, `${name} release enabled`).toContain("release: 'true'")
      expect(content, `${name} release-files`).toContain('release-files: release/*')
      expect(content, `${name} release-checksums`).toContain("release-checksums: 'true'")
      expect(content, `${name} release-changelog`).toContain('release-changelog: auto')
      expect(content, `${name} release-attach-changelog`).toContain('release-attach-changelog: section')
      expect(content, `${name} release-prerelease`).toContain('release-prerelease: auto')
      expect(content, `${name} release-make-latest`).toContain('release-make-latest: auto')
      expect(content, `${name} handles prerelease RC tags safely`).toContain('--prepare-only')
      expect(/[\u2013\u2014]/.test(content), `${name} contains em/en-dash`).toBe(false)
    }
  })

  it('builds and verifies macOS, Linux, and Windows CLI binaries plus macOS Studio DMG in release.yml', () => {
    expect(RELEASE_YML).toContain('mapshq-darwin-arm64')
    expect(RELEASE_YML).toContain('mapshq-linux-x64')
    expect(RELEASE_YML).toContain('mapshq-windows-x64.exe')
    expect(RELEASE_YML).toContain('--no-compile-autoload-bunfig')
    expect(RELEASE_YML).toContain('--no-compile-autoload-dotenv')
    expect(RELEASE_YML).toContain('MapsHQ-Studio-')
    expect(RELEASE_YML).toContain('spctl --assess')
    expect(RELEASE_YML).toContain('xcrun stapler validate')
  })
})
