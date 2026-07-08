import assert from 'node:assert/strict'

import { EditorState } from '@codemirror/state'
import { test } from 'bun:test'

import { mapWorkbenchDiagnosticToCodeMirror } from '../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorDiagnostics'

test('workbench diagnostics do not preserve legacy spellcheck styling', () => {
  const state = EditorState.create({ doc: 'const fooBarz = 1\n' })
  const diagnostic = mapWorkbenchDiagnosticToCodeMirror(state, {
    path: 'src/example.ts',
    severity: 'info',
    source: 'spellcheck',
    message: '"Barz" is not a recognized word',
    range: {
      startLine: 1,
      startColumn: 10,
      endLine: 1,
      endColumn: 14,
    },
  })

  assert.ok(diagnostic)
  assert.doesNotMatch(diagnostic.markClass ?? '', /cm-workbenchSpelling/u)
})
