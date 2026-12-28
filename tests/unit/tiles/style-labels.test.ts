import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { styles } from 'ts-maps'
import { compileExpression, validateStyle } from 'ts-maps/style-spec'
import { labelCandidateKeys, labelTextFieldExpression, localizeStyleLabels, normalizeStyleLanguage } from '../../../app/Tiles/styleLabels'

function evalLabel(expr: unknown, properties: Record<string, unknown>): unknown {
  const compiled = compileExpression(expr as never, 'string')
  return compiled.evaluate({ zoom: 4, feature: { type: 1, properties } })
}

describe('map style labels and language localization (#404)', () => {
  it('normalizes valid BCP 47 tags and ignores local or invalid inputs', () => {
    expect(normalizeStyleLanguage('de')).toBe('de')
    expect(normalizeStyleLanguage('EN-us')).toBe('en-US')
    expect(normalizeStyleLanguage('zh-hans')).toBe('zh-Hans')
    expect(normalizeStyleLanguage('local')).toBeUndefined()
    expect(normalizeStyleLanguage('')).toBeUndefined()
    expect(normalizeStyleLanguage('not a tag!')).toBeUndefined()
  })

  it('orders OpenMapTiles name keys with name:<lang>, name_<lang>, optional name:latin and name', () => {
    expect(labelCandidateKeys()).toEqual(['name'])
    expect(labelCandidateKeys('de')).toEqual(['name:de', 'name_de', 'name:latin', 'name'])
    expect(labelCandidateKeys('en')).toEqual(['name:en', 'name_en', 'name:latin', 'name'])
    expect(labelCandidateKeys('zh-Hans')).toEqual(['name:zh-Hans', 'name:zh-hans', 'name:zh', 'name_zh', 'name'])
    expect(labelCandidateKeys('el')).toEqual(['name:el', 'name_el', 'name'])
  })

  it('returns only the first value when OpenStreetMap joins several names with a semicolon', () => {
    const localExpr = labelTextFieldExpression()
    expect(evalLabel(localExpr, { name: 'América do Sul;América del Sur' })).toBe('América do Sul')
    expect(evalLabel(localExpr, { name: 'Deutschland' })).toBe('Deutschland')
    expect(evalLabel(localExpr, {})).toBe('')

    const deExpr = labelTextFieldExpression('de')
    expect(evalLabel(deExpr, { name: 'Ελλάδα', 'name:de': 'Griechenland' })).toBe('Griechenland')
    expect(evalLabel(deExpr, { name: 'Ελλάδα', name_de: 'Griechenland' })).toBe('Griechenland')
    expect(evalLabel(deExpr, { name: 'Ελλάδα', 'name:latin': 'Ellada' })).toBe('Ellada')
    expect(evalLabel(deExpr, { name: 'América do Sul;América del Sur', 'name:de': 'Südamerika;Lateinamerika' })).toBe('Südamerika')

    const jaExpr = labelTextFieldExpression('ja')
    expect(evalLabel(jaExpr, { name: 'Ελλάδα', 'name:latin': 'Ellada' })).toBe('Ελλάδα')
    expect(evalLabel(jaExpr, { name: 'Ελλάδα', 'name:ja': 'ギリシャ' })).toBe('ギリシャ')
  })

  it('localizes light and dark ts-maps styles idempotently while leaving non-name symbol layers untouched', () => {
    for (const theme of ['light', 'dark'] as const) {
      const raw = styles.mapshq({ theme })
      const localized = localizeStyleLabels(raw, 'de')
      expect(validateStyle(localized as never)).toEqual([])
      expect((localized.metadata as Record<string, unknown>)?.['mapshq:language']).toBe('de')

      const reLocalized = localizeStyleLabels(localized, 'en')
      expect(validateStyle(reLocalized as never)).toEqual([])
      expect((reLocalized.metadata as Record<string, unknown>)?.['mapshq:language']).toBe('en')
      const placeLayer = reLocalized.layers.find(l => l.id === 'place-label')!
      expect(evalLabel(placeLayer.layout?.['text-field'], { name: 'Deutschland', 'name:en': 'Germany' })).toBe('Germany')
    }

    const withShield = {
      version: 8,
      sources: {},
      layers: [
        { id: 'road-shield', type: 'symbol', layout: { 'text-field': ['get', 'ref'] } },
        { id: 'place-label', type: 'symbol', layout: { 'text-field': ['get', 'name'] } },
      ],
    }
    const result = localizeStyleLabels(withShield, 'de')
    expect(result.layers[0]!.layout['text-field']).toEqual(['get', 'ref'])
    expect(evalLabel(result.layers[1]!.layout['text-field'], { name: 'Ελλάδα', 'name:de': 'Griechenland' })).toBe('Griechenland')
  })

  it('knows a label by the names it reads, however ts-maps or an editor writes it', () => {
    const field = (textField: unknown): unknown => localizeStyleLabels({ version: 8, sources: {}, layers: [{ id: 'l', type: 'symbol', layout: { 'text-field': textField } }] }, 'de').layers[0]!.layout['text-field']
    const german = labelTextFieldExpression('de')
    for (const name of [styles.labelName(), styles.labelName('fr'), '{name:latin}', ['get', 'name_en'], ['coalesce', ['get', 'name:en'], ['get', 'name']]])
      expect(field(name)).toEqual(german)
    // A road's number, and a label that says more than the name, stay.
    for (const other of [['get', 'ref'], '{ref}', 'Exit', ['coalesce', ['get', 'ref'], ['get', 'name']], ['concat', ['get', 'name'], ' ', ['get', 'ele']]])
      expect(field(other)).toEqual(other)
  })

  it('localizes every map rendered on mapshq.org in the page language', () => {
    for (const file of [
      'resources/components/ShowcaseMapController.ts',
      'resources/components/LiveDemoController.ts',
      'resources/components/CoverageMap.stx',
      'resources/components/PlaygroundMap.stx',
      'resources/components/ThemeGalleryController.ts',
    ]) {
      const source = readFileSync(resolve(file), 'utf8')
      expect(source).toContain('localizeStyleLabels')
      expect(source).toContain('pageLanguage')
    }
  })
})
