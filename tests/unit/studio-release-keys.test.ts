import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import cloud from '../../config/cloud'
import { maskCommands, missingKeys, RELEASE_KEYS, stepOutput, STORAGE_KEYS } from '../../scripts/studio-release-keys'

const root = join(import.meta.dir, '../..')

describe('the Studio release keys (#139)', () => {
  test('every one is committed, encrypted', () => {
    const file = readFileSync(join(root, '.env.production'), 'utf8')
    for (const name of RELEASE_KEYS)
      expect(file).toMatch(new RegExp(`^${name}="?encrypted:`, 'm'))
  })

  test('none is sent to the box, except the team id, which is public', () => {
    const held = (cloud as { deployOnlyEnv: { keys: string[] } }).deployOnlyEnv.keys
    expect([...held].sort()).toEqual(RELEASE_KEYS.filter(name => name !== 'APPLE_TEAM_ID').sort())
  })

  test('the workflow takes only the decryption key from GitHub, and every release key from the file', () => {
    const workflow = readFileSync(join(root, '.github/workflows/release-desktop.yml'), 'utf8')
    expect([...new Set([...workflow.matchAll(/secrets\.(\w+)/g)].map(m => m[1]))]).toEqual(['DOTENV_PRIVATE_KEY_PRODUCTION'])
    const used = new Set([...workflow.matchAll(/steps\.keys\.outputs\.(\w+)/g)].map(m => m[1]!))
    expect([...used].sort()).toEqual([...RELEASE_KEYS].sort())
    const withdraw = workflow.slice(workflow.indexOf('\n  withdraw:'))
    expect([...withdraw.matchAll(/steps\.keys\.outputs\.(\w+)/g)].map(m => m[1])).toEqual([...STORAGE_KEYS])
  })

  test('an empty, absent or still encrypted value is missing', () => {
    expect(missingKeys({ A: 'x', B: ' ', C: 'encrypted:v2:abc' }, ['A', 'B', 'C', 'D'])).toEqual(['B', 'C', 'D'])
  })

  test('masks every line of a value, and writes it back whole', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nabc\r\ndef\n-----END PRIVATE KEY-----'
    expect(maskCommands(pem)).toEqual(['::add-mask::-----BEGIN PRIVATE KEY-----', '::add-mask::abc', '::add-mask::def', '::add-mask::-----END PRIVATE KEY-----'])
    expect(stepOutput('KEY', pem, 'end')).toBe(`KEY<<end\n${pem}\nend\n`)
  })
})
