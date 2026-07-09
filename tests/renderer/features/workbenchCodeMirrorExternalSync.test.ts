import { forEachDiagnostic, linter, setDiagnostics } from '@codemirror/lint'
import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, test } from 'bun:test'

import { buildWorkbenchExternalValueSyncTransaction } from '../../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorExternalSync'

function collectDiagnosticMessages(state: EditorState): string[] {
  const messages: string[] = []
  forEachDiagnostic(state, (diagnostic) => {
    messages.push(diagnostic.message)
  })
  return messages
}

describe('workbench CodeMirror external value sync', () => {
  test('replaces the document and clears stale diagnostics in the same transaction', () => {
    const baseState = EditorState.create({
      doc: 'const missing = OpenWorldError\n',
      extensions: [linter(() => [])],
    })
    const stateWithDiagnostic = baseState.update(
      setDiagnostics(baseState, [
        {
          from: 16,
          to: 30,
          severity: 'error',
          message: "Cannot find name 'OpenWorldError'.",
        },
      ])
    ).state

    const nextState = stateWithDiagnostic.update(
      buildWorkbenchExternalValueSyncTransaction({
        state: stateWithDiagnostic,
        value: 'const ok = WorldError\n',
        selection: EditorSelection.cursor(0),
      })
    ).state

    expect(nextState.doc.toString()).toBe('const ok = WorldError\n')
    expect(collectDiagnosticMessages(nextState)).toEqual([])
  })
})
