import type { ApiErrorCode } from '../../../app/Support/apiErrorCodes'
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolveRedirect, resolveRedirectRules } from '@stacksjs/server'
import server from '../../../config/server'
import { ApiError, problemResponse } from '../../../app/Support/ApiError'
import { API_ERRORS } from '../../../app/Support/apiErrorCodes'

/** The `type` of an API error is a link (#259): it opens that code's section of the errors page. */

const page = readFileSync(new URL('../../../docs/api/errors.md', import.meta.url), 'utf8')
const rules = resolveRedirectRules(server.redirects)
const codes = Object.keys(API_ERRORS) as ApiErrorCode[]

/** A code's section: from its heading to the next one. */
function section(code: string): string {
  return page.split(/^### /m).find(part => part.startsWith(`${code}\n`)) ?? ''
}

describe('the type URL of an API error', () => {
  it.each(codes)('%s leads to its section, with the status, a cause and a fix', async (code) => {
    const { type } = await problemResponse(new ApiError(code), 'req_abc12345').json() as { type: string }
    const answer = resolveRedirect(new URL(type), rules)
    expect(answer?.status).toBe(302)

    const target = new URL(answer!.headers.get('Location')!, type)
    expect(target.pathname).toBe('/docs/api/errors')
    // BunPress writes a heading's underscores as hyphens.
    expect(target.hash).toBe(`#${code.replaceAll('_', '-')}`)

    expect(section(code)).toContain(`**${API_ERRORS[code].status}.** `)
    expect(section(code)).toContain('**Fix:** ')
    expect(page).toContain(`| ${API_ERRORS[code].status} | [\`${code}\`](${target.hash}) | ${API_ERRORS[code].title} |`)
  })

  it('has a section for nothing else', () => {
    const headings = [...page.matchAll(/^### (.+)$/gm)].map(match => match[1])
    expect(headings.sort()).toEqual([...codes].sort())
  })
})
