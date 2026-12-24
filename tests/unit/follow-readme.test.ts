import { describe, expect, it } from 'bun:test'
import { commandsUnder } from '../../scripts/follow-readme'

/** What desktop.yml runs for the native samples (#138). */
describe('following a README', () => {
  it('takes the commands of one section, in order, indented blocks and subsections included', () => {
    const readme = [
      '# Sample', '', '```bash', 'outside', '```', '', '## Run it', '', '1. Copy:', '', '   ```bash', '   cp a b', '   ```', '',
      '```ts', 'notACommand()', '```', '', '### Then', '', '```bash', '# a comment', 'open b', '```', '', '## Settings', '', '```bash', 'later', '```',
    ].join('\n')
    expect(commandsUnder(readme, 'Run it')).toEqual(['cp a b', 'open b'])
    expect(() => commandsUnder(readme, 'Build it')).toThrow('no heading')
    expect(() => commandsUnder('## Run it\n\nJust prose.\n', 'Run it')).toThrow('no commands')
  })

  it('finds every step of both samples', async () => {
    const steps = async (sample: string) => commandsUnder(await Bun.file(`examples/native/${sample}/README.md`).text(), 'Run it on macOS')
    expect(await steps('address-form')).toEqual([
      'bun install',
      'cp examples/native/address-form/.env.example examples/native/address-form/.env',
      './buddy dev:desktop --root examples/native/address-form',
    ])
    expect(await steps('address-verify')).toEqual(['bun install', './buddy dev:desktop --root examples/native/address-verify'])
  })
})
