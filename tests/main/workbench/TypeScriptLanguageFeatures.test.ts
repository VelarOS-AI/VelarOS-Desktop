import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'
import type * as ts from 'typescript'
import { ScriptElementKind } from 'typescript'

import { buildTypeScriptHoverResult } from '../../../src/main/workspace/workbench/TypeScriptLanguageFeatures'

function languageServiceWithQuickInfo(
  quickInfo: ts.QuickInfo
): ts.LanguageService {
  return {
    getQuickInfoAtPosition: () => quickInfo,
  } as ts.LanguageService
}

describe('TypeScript workbench hover', () => {
  test('does not show Quick Info for syntax keywords', () => {
    const content = 'export function demo() { const value = 1 }'
    const service = languageServiceWithQuickInfo({
      kind: ScriptElementKind.functionElement,
      kindModifiers: 'export',
      textSpan: { start: 16, length: 4 },
      displayParts: [{ text: 'function demo(): void', kind: 'text' }],
    })

    for (const keyword of ['export', 'function', 'const']) {
      const hover = buildTypeScriptHoverResult({
        service,
        fileName: '/project/main.ts',
        content,
        position: { offset: content.indexOf(keyword) },
      })

      expect(hover).toBeNull()
    }
  })

  test('keeps Quick Info for declared symbols', () => {
    const hover = buildTypeScriptHoverResult({
      service: languageServiceWithQuickInfo({
        kind: ScriptElementKind.constElement,
        kindModifiers: '',
        textSpan: { start: 13, length: 5 },
        displayParts: [{ text: 'const value: 1', kind: 'text' }],
      }),
      fileName: '/project/main.ts',
      content: 'export const value = 1',
      position: { offset: 13 },
    })

    expect(hover?.displayText).toBe('const value: 1')
  })
})
