/**
 * Generates `llms.txt`, `llms-full.txt`, and plain-markdown mirrors of every
 * public documentation page for AI assistants (#118).
 *
 * Strictly follows the public sidebar in `config/docs.ts`, so internal ADRs,
 * runbooks, and operations notes in `docs/` are never exposed. BunPress
 * snippet includes (`<<< @/examples/...#region`) are expanded inline into
 * fenced code blocks so AI readers get the exact tested samples.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import docsConfig from '../../config/docs'

export interface DocsSidebarItem {
  text: string
  link: string
}

export interface DocsSidebarSection {
  text: string
  items: DocsSidebarItem[]
}

export interface DocsLlmPage {
  section: string
  title: string
  link: string
  /** Relative markdown output path, e.g. `index.md`, `quickstart.md`, `api/suggest.md`. */
  mdPath: string
  sourcePath: string
  description: string
  markdown: string
}

export interface GenerateDocsLlmOptions {
  docsDir?: string
  outDir?: string
  baseUrl?: string
  sidebar?: DocsSidebarSection[]
  title?: string
  description?: string
}

export interface GenerateDocsLlmResult {
  pages: DocsLlmPage[]
  llmsTxtPath: string
  llmsFullTxtPath: string
  writtenFiles: string[]
}

const LANG_BY_EXT: Record<string, string> = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.mjs': 'js',
  '.sh': 'sh',
  '.bash': 'sh',
  '.html': 'html',
  '.json': 'json',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.py': 'python',
  '.go': 'go',
  '.php': 'php',
  '.rb': 'ruby',
  '.vue': 'vue',
  '.svelte': 'svelte',
  '.stx': 'html',
}

/** Extracts public sidebar sections from `config/docs.ts`. */
export function publicDocsSidebar(): DocsSidebarSection[] {
  const sidebar = (docsConfig.markdown as { sidebar?: Record<string, DocsSidebarSection[]> } | undefined)?.sidebar
  return sidebar?.['/'] ?? []
}

/** Resolves a sidebar link like `/quickstart` or `/` to its markdown source & output relative path. */
export function resolveDocLink(docsDir: string, link: string): { sourcePath: string, mdPath: string } {
  const clean = link.replace(/^\/+|\/+$/g, '')
  if (!clean) {
    return { sourcePath: join(docsDir, 'index.md'), mdPath: 'index.md' }
  }
  const direct = join(docsDir, `${clean}.md`)
  if (existsSync(direct))
    return { sourcePath: direct, mdPath: `${clean}.md` }
  const nested = join(docsDir, clean, 'index.md')
  if (existsSync(nested))
    return { sourcePath: nested, mdPath: `${clean}/index.md` }
  return { sourcePath: direct, mdPath: `${clean}.md` }
}

/** Strips YAML frontmatter (`--- ... ---`) and extracts optional description. */
function stripFrontmatter(raw: string): { body: string, description?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  if (!match)
    return { body: raw }
  const descMatch = /^description:\s*(.+)$/m.exec(match[1]!)
  const description = descMatch ? descMatch[1]!.trim().replace(/^["']|["']$/g, '') : undefined
  return { body: raw.slice(match[0].length), description }
}

/** Extracts a `#region <name>` block from a code file, or returns the full file when no region is named. */
function extractCodeRegion(content: string, region?: string): string {
  if (!region)
    return content.trimEnd()
  const lines = content.split(/\r?\n/)
  const startRe = new RegExp(`#region\\s+${region.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`)
  const endRe = new RegExp(`#endregion\\b`)
  const out: string[] = []
  let capturing = false
  for (const line of lines) {
    if (!capturing) {
      if (startRe.test(line))
        capturing = true
      continue
    }
    if (endRe.test(line))
      break
    out.push(line)
  }
  return (out.length ? out.join('\n') : content).trimEnd()
}

/** Expands BunPress `<<< @/<path>[#<region>]` snippet includes into fenced code blocks. */
export function expandSnippetIncludes(markdown: string, docsDir: string): string {
  return markdown.replace(/^<<<\s+@\/([^\s#]+)(?:#([\w-]+))?\s*$/gm, (_m, relPath: string, region?: string) => {
    const abs = resolve(docsDir, relPath)
    if (!existsSync(abs))
      return `<!-- missing snippet: ${relPath} -->`
    const code = extractCodeRegion(readFileSync(abs, 'utf8'), region)
    const lang = LANG_BY_EXT[extname(abs).toLowerCase()] ?? ''
    return `\`\`\`${lang}\n${code}\n\`\`\``
  })
}

/** Extracts a single-line summary from the first non-heading prose paragraph. */
function firstSentenceSummary(markdown: string, fallback: string): string {
  for (const rawBlock of markdown.split(/\r?\n\r?\n/)) {
    const block = rawBlock.trim()
    if (!block || block.startsWith('#') || block.startsWith('```') || block.startsWith('|') || block.startsWith('- ') || block.startsWith('<!--'))
      continue
    const plain = block
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
    if (!plain)
      continue
    const dot = plain.indexOf('. ')
    const sentence = dot > 0 && dot < 180 ? plain.slice(0, dot + 1) : plain.slice(0, 180)
    return sentence
  }
  return fallback
}

/** Builds the `llms.txt` index text following the llmstxt.org format. */
export function renderLlmsTxt(options: {
  title: string
  description: string
  baseUrl: string
  pages: readonly DocsLlmPage[]
}): string {
  const base = options.baseUrl.replace(/\/+$/, '')
  const lines: string[] = [
    `# ${options.title}`,
    '',
    `> ${options.description}`,
    '',
    `Full documentation in one file: ${base}/llms-full.txt`,
    '',
  ]

  let currentSection = ''
  for (const page of options.pages) {
    if (page.section !== currentSection) {
      if (currentSection)
        lines.push('')
      lines.push(`## ${page.section}`, '')
      currentSection = page.section
    }
    lines.push(`- [${page.title}](${base}/${page.mdPath}): ${page.description}`)
  }

  lines.push('')
  return lines.join('\n')
}

/** Generates `llms.txt`, `llms-full.txt`, and per-page plain Markdown mirrors into `outDir`. */
export function generateDocsLlm(options: GenerateDocsLlmOptions = {}): GenerateDocsLlmResult {
  const docsDir = resolve(options.docsDir ?? String(docsConfig.docsDir ?? './docs'))
  const outDir = resolve(options.outDir ?? String(docsConfig.outDir ?? './dist/docs'))
  const baseUrl = (options.baseUrl ?? 'https://docs.mapshq.org').replace(/\/+$/, '')
  const sidebar = options.sidebar ?? publicDocsSidebar()
  const title = options.title ?? String(docsConfig.title ?? 'MapsHQ Documentation')
  const description = options.description ?? String(docsConfig.description ?? 'Address autocomplete, geocoding and maps for North America and Europe.')

  mkdirSync(outDir, { recursive: true })
  const pages: DocsLlmPage[] = []
  const writtenFiles: string[] = []

  for (const section of sidebar) {
    for (const item of section.items) {
      const { sourcePath, mdPath } = resolveDocLink(docsDir, item.link)
      if (!existsSync(sourcePath))
        throw new Error(`Sidebar doc not found for "${item.text}" (${item.link}): ${sourcePath}`)
      const raw = readFileSync(sourcePath, 'utf8')
      const { body, description: fmDesc } = stripFrontmatter(raw)
      const expanded = expandSnippetIncludes(body, docsDir).trim()
      const pageDesc = fmDesc ?? firstSentenceSummary(expanded, item.text)

      const outPath = join(outDir, mdPath)
      mkdirSync(dirname(outPath), { recursive: true })
      writeFileSync(outPath, `${expanded}\n`)
      writtenFiles.push(outPath)

      pages.push({
        section: section.text,
        title: item.text,
        link: item.link,
        mdPath,
        sourcePath,
        description: pageDesc,
        markdown: expanded,
      })
    }
  }

  const llmsTxt = renderLlmsTxt({ title, description, baseUrl, pages })
  const llmsTxtPath = join(outDir, 'llms.txt')
  writeFileSync(llmsTxtPath, llmsTxt)
  writtenFiles.push(llmsTxtPath)

  const fullParts = pages.map(p => `<!-- source: ${baseUrl}/${p.mdPath} -->\n\n${p.markdown}`)
  const llmsFullTxtPath = join(outDir, 'llms-full.txt')
  writeFileSync(llmsFullTxtPath, `# ${title}\n\n> ${description}\n\n${fullParts.join('\n\n---\n\n')}\n`)
  writtenFiles.push(llmsFullTxtPath)

  return { pages, llmsTxtPath, llmsFullTxtPath, writtenFiles }
}
