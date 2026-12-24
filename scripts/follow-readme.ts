/**
 * Runs the commands of one section of a README, in order, exactly as a reader
 * would copy them: `bun scripts/follow-readme.ts <readme> <heading>`.
 *
 * The native samples (#138) promise that their README is enough to run them.
 * desktop.yml follows each one from a clean clone, so a step the README leaves
 * out fails there instead of on somebody's Mac.
 */
import process from 'node:process'

/** The `bash` blocks under `heading`, up to the next heading of the same level, one command a line. */
export function commandsUnder(markdown: string, heading: string): string[] {
  const lines = markdown.split('\n')
  const start = lines.findIndex(line => /^#+ /.test(line) && line.replace(/^#+ /, '').trim() === heading)
  if (start < 0)
    throw new Error(`no heading "${heading}"`)
  const level = lines[start]!.match(/^#+/)![0].length
  const commands: string[] = []
  let inBlock = false
  for (const line of lines.slice(start + 1)) {
    const text = line.trim()
    if (inBlock) {
      if (text === '```')
        inBlock = false
      else if (text && !text.startsWith('#'))
        commands.push(text)
    }
    else if (text === '```bash') {
      inBlock = true
    }
    else if (/^#+ /.test(line) && line.match(/^#+/)![0].length <= level) {
      break
    }
  }
  if (!commands.length)
    throw new Error(`no commands under "${heading}"`)
  return commands
}

if (import.meta.main) {
  const [file, heading] = process.argv.slice(2)
  if (!file || !heading)
    throw new Error('usage: bun scripts/follow-readme.ts <readme> <heading>')
  for (const command of commandsUnder(await Bun.file(file).text(), heading)) {
    process.stdout.write(`\n$ ${command}\n`)
    const code = await Bun.spawn(['bash', '-c', command], { stdio: ['ignore', 'inherit', 'inherit'] }).exited
    if (code !== 0)
      throw new Error(`"${command}" in ${file} exited with ${code}`)
  }
}
