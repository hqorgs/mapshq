import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import server from '../../config/server'

/**
 * Every link written out in a page, layout, component or menu leads somewhere
 * (#444): to a page, a document, a file, a redirect, a rewrite or a route.
 */
const ROOT = resolve(import.meta.dir, '../..')
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')
const files = (pattern: string): string[] => [...new Bun.Glob(pattern).scanSync(ROOT)]

const views = files('resources/views/**/*.stx').map((file) => {
  const path = file.replace(/^resources\/views\//, '').replace(/\.stx$/, '').replace(/(?:^|\/)index$/, '')
  return {
    matches: new RegExp(`^/${path.replace(/\[[^\]]+\]/g, '[^/]+')}/?$`),
    development: /middleware: \[[^\]]*'development'/.test(read(file)),
  }
})
const apiRoutes = new Set([...read('routes/api.ts').matchAll(/route\.get\('([^']+)'/g)].map(m => `/api${m[1]}`))
const elsewhere = [...Object.keys(server.redirects ?? {}), ...Object.keys(server.rewrites ?? {})]

function leads(path: string): boolean {
  if (views.some(view => !view.development && view.matches.test(path)))
    return true
  if (path === '/docs' || path.startsWith('/docs/'))
    return ['.md', '/index.md'].some(end => existsSync(join(ROOT, path.replace(/\/$/, '') + end)))
  return (path !== '/' && existsSync(join(ROOT, 'public', path))) || elsewhere.includes(path) || apiRoutes.has(path)
    // Built from resources/assets with the pages.
    || (path.startsWith('/assets/') && existsSync(join(ROOT, 'resources', path)))
    // The framework's account routes, asked in tests/feature/dashboard/settings.test.ts.
    || path.startsWith('/me/')
}

describe('links written in pages and menus (#444)', () => {
  const links = files('resources/**/*.{stx,ts}')
    // Only developers see the style guide, and an email has no pages of its own.
    .filter(file => !/^resources\/views\/(?:styleguide|email)/.test(file))
    .flatMap(file => [...read(file).matchAll(/\bhref(?:=|: )["'](\/(?!\/)[^"'{}$#?]*)["'#?]/g)].map(m => ({ file, path: m[1]! })))

  it('finds the links', () => {
    expect(new Set(links.map(link => link.path)).size).toBeGreaterThan(40)
    expect(links.map(link => link.path)).toEqual(expect.arrayContaining(['/pricing', '/dashboard/keys', '/docs']))
  })

  it('tells a page from one that is not there or only developers have', () => {
    expect(['/', '/pricing', '/dashboard/settings/profile', '/coverage/mx'].filter(path => !leads(path))).toEqual([])
    expect(['/dashboard/account', '/dashboard/teams/new', '/styleguide', '/docs/no-such-page', '/api/no-such-route'].filter(leads)).toEqual([])
  })

  it('leads somewhere from every page', () => {
    expect(links.filter(link => !leads(link.path)).map(link => `${link.path} in ${link.file}`)).toEqual([])
  })
})
