import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import { mapWorkbenchLanguageServiceCompletionToCodeMirror } from '../../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorLanguageService'

describe('Workbench language service completion presentation', () => {
  test('does not attach a documentation bubble to keyword completions', () => {
    const completion = mapWorkbenchLanguageServiceCompletionToCodeMirror({
      path: 'src/main.ts',
      item: {
        label: 'export',
        kind: 'keyword',
        documentation: 'Exports a declaration.',
      },
    })

    expect(completion.type).toBe('keyword')
    expect(completion.info).toBeUndefined()
  })

  test('keeps documentation bubbles for symbol completions', () => {
    const completion = mapWorkbenchLanguageServiceCompletionToCodeMirror({
      path: 'src/main.ts',
      item: {
        label: 'calculate',
        kind: 'function',
        documentation: 'Calculates the result.',
      },
    })

    expect(completion.type).toBe('function')
    expect(completion.info).toBe('Calculates the result.')
  })
})
