/**
 * Server-side syntax highlighter for marketing code samples and terminals.
 *
 * Runs during STX server rendering so code blocks arrive pre-highlighted in
 * HTML with zero client-side highlighting JS. Supports TypeScript/JavaScript,
 * JSON/GeoJSON, shell/curl CLI snippets, and unified diffs.
 */

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const TS_KEYWORDS = new Set([
  'import', 'export', 'from', 'default', 'const', 'let', 'return', 'async',
  'await', 'type', 'interface', 'function', 'new', 'if', 'else', 'for', 'of',
  'in', 'as', 'satisfies', 'extends', 'implements', 'class', 'readonly',
])

const TS_LITERALS = new Set(['true', 'false', 'null', 'undefined'])

/** Highlight TypeScript or JavaScript source into `.tok-*` spans. */
export function highlight(source: string): string {
  const tokenPattern = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b(?=\s*\()|\b[A-Za-z_$][A-Za-z0-9_$]*\b(?=\s*:)|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g

  let out = ''
  let lastIndex = 0
  for (const match of source.matchAll(tokenPattern)) {
    const index = match.index ?? 0
    if (index > lastIndex)
      out += escapeHtml(source.slice(lastIndex, index))

    const token = match[0]
    const nextChar = source[index + token.length] ?? ''

    if (token.startsWith('//') || token.startsWith('/*')) {
      out += `<span class="tok-com">${escapeHtml(token)}</span>`
    }
    else if (token.startsWith('\'') || token.startsWith('"') || token.startsWith('`')) {
      out += `<span class="tok-str">${escapeHtml(token)}</span>`
    }
    else if (/^\d/.test(token)) {
      out += `<span class="tok-bool">${escapeHtml(token)}</span>`
    }
    else if (TS_KEYWORDS.has(token)) {
      out += `<span class="tok-key">${escapeHtml(token)}</span>`
    }
    else if (TS_LITERALS.has(token)) {
      out += `<span class="tok-bool">${escapeHtml(token)}</span>`
    }
    else if (source.slice(index + token.length).trimStart().startsWith('(')) {
      out += `<span class="tok-fn">${escapeHtml(token)}</span>`
    }
    else if (nextChar === ':') {
      out += `<span class="tok-prop">${escapeHtml(token)}</span>`
    }
    else {
      out += escapeHtml(token)
    }

    lastIndex = index + token.length
  }

  if (lastIndex < source.length)
    out += escapeHtml(source.slice(lastIndex))

  return out
}

/** Highlight JSON or GeoJSON into `.tok-*` spans. */
export function highlightJson(source: string): string {
  const tokenPattern = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?|\btrue\b|\bfalse\b|\bnull\b)|([{}[\],])/g
  let out = ''
  let lastIndex = 0

  for (const match of source.matchAll(tokenPattern)) {
    const index = match.index ?? 0
    if (index > lastIndex)
      out += escapeHtml(source.slice(lastIndex, index))

    const [, str, colon, literal, punct] = match
    if (str !== undefined) {
      out += colon !== undefined
        ? `<span class="tok-prop">${escapeHtml(str)}</span><span class="tok-op">${escapeHtml(colon)}</span>`
        : `<span class="tok-str">${escapeHtml(str)}</span>`
    }
    else if (literal !== undefined) {
      out += `<span class="tok-bool">${escapeHtml(literal)}</span>`
    }
    else if (punct !== undefined) {
      out += `<span class="tok-op">${escapeHtml(punct)}</span>`
    }

    lastIndex = index + match[0].length
  }

  if (lastIndex < source.length)
    out += escapeHtml(source.slice(lastIndex))

  return out
}

/** Highlight curl, bun, or shell commands line by line into `.tok-*` spans. */
export function highlightCli(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      if (/^\s*#/.test(line))
        return `<span class="tok-com">${escapeHtml(line)}</span>`

      const tokenPattern = /('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|--?[A-Za-z0-9-]+|\$[A-Za-z_][A-Za-z0-9_]*|(?<![./-])\b(?:curl|bun|bunx|npx|npm|pnpm|git|export|mapshq|jq)\b(?![./-])|\\$|\|)/g
      let out = ''
      let lastIndex = 0

      for (const match of line.matchAll(tokenPattern)) {
        const index = match.index ?? 0
        if (index > lastIndex)
          out += escapeHtml(line.slice(lastIndex, index))

        const token = match[0]
        if (token.startsWith('\'') || token.startsWith('"'))
          out += `<span class="tok-str">${escapeHtml(token)}</span>`
        else if (token.startsWith('-'))
          out += `<span class="tok-flag">${escapeHtml(token)}</span>`
        else if (token.startsWith('$'))
          out += `<span class="tok-bool">${escapeHtml(token)}</span>`
        else if (token === '\\' || token === '|')
          out += `<span class="tok-op">${escapeHtml(token)}</span>`
        else
          out += `<span class="tok-cmd">${escapeHtml(token)}</span>`

        lastIndex = index + token.length
      }

      if (lastIndex < line.length)
        out += escapeHtml(line.slice(lastIndex))

      return out
    })
    .join('\n')
}

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx'
  lineNumber: string
  code: string
}

/** Render unified diff rows with syntax-highlighted code bodies. */
export function highlightDiff(lines: DiffLine[]): string {
  return lines
    .map((line) => {
      const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '
      const highlighted = highlight(line.code)
      return `<span class="diff-row diff-row--${line.kind}"><span class="diff-num">${escapeHtml(line.lineNumber)}</span><span class="diff-sign">${sign}</span><span class="diff-code">${highlighted}</span></span>`
    })
    .join('\n')
}
