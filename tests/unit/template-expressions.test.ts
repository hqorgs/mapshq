import { describe, expect, it } from 'bun:test'
import { Glob } from 'bun'

/**
 * The browser runs a template expression as it is written, types and all, so
 * `(a: number) => ...` in markup passes the type check and then renders nothing
 * (stacksjs/stx#2360). Typed code belongs in the script block, which is transpiled.
 */
const root = `${import.meta.dir}/../..`

function parses(code: string, loader: 'js' | 'ts'): boolean {
  try {
    new Bun.Transpiler({ loader }).transformSync(`void (${code}\n)`)
    return true
  }
  catch {
    return false
  }
}

/** Expressions in markup that are valid TypeScript but not valid JavaScript. */
function typedExpressions(source: string): string[] {
  const markup = source
    .replace(/\{\{--[\s\S]*?--\}\}/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '')
  const attributes = [...markup.matchAll(/\s[:@][\w.:-]+="([^"]*)"/g)].map(match => match[1]!.replace(/^\s*\(?[\w\s,]+\)?\s+(?:in|of)\s+/, ''))
  const texts = [...markup.matchAll(/\{\{([\s\S]*?)\}\}/g)].map(match => match[1]!)
  return [...attributes, ...texts].filter(code => code.trim() && !parses(code, 'js') && parses(code, 'ts'))
}

describe('template expressions', () => {
  it('finds TypeScript in text, attributes and loops', () => {
    expect(typedExpressions('<p>{{ days.reduce((a: number, b: number) => a + b, 0) }}</p>')).toHaveLength(1)
    expect(typedExpressions('<li :for="plan in plans.filter((p: Plan) => p.paid)" :key="plan.id">x</li>')).toHaveLength(1)
    expect(typedExpressions('<li :for="plan in plans" @click="pick(plan)">{{ plan.name }}</li>')).toEqual([])
  })

  it('are plain JavaScript in every view and component', async () => {
    const found: string[] = []
    for await (const file of new Glob('resources/**/*.stx').scan(root)) {
      for (const code of typedExpressions(await Bun.file(`${root}/${file}`).text()))
        found.push(`${file}: ${code.trim()}`)
    }
    expect(found).toEqual([])
  })
})
