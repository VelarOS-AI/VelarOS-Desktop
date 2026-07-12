import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const CodeMirrorEditorPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/editor/CodeMirrorEditor.tsx'
)
const TokenOccurrencePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorTokenOccurrenceHighlight.ts'
)
const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

describe('workbench editor initial presentation', () => {
  test('keeps folding imports automatically when opening a file', () => {
    const source = readFileSync(CodeMirrorEditorPath, 'utf8')

    expect(source).toContain('foldImportBlock')
    expect(source).toContain('autoFoldedPathRef.current = path')
    expect(source).not.toContain('workbench.editor.autoFoldImports')
  })

  test('does not present the default position as an active caret before editor focus', () => {
    const occurrenceSource = readFileSync(TokenOccurrencePath, 'utf8')
    const styleSource = readFileSync(WorkbenchStylePath, 'utf8')

    expect(occurrenceSource).toContain(
      'const token = update.view.hasFocus ? resolveCaretToken(update.state) : null'
    )
    expect(occurrenceSource).toContain(
      'const token = view.hasFocus ? resolveCaretToken(view.state) : null'
    )
    expect(styleSource).toContain('.codeMirrorEditor :global(.cm-focused .cm-activeLine)')
    expect(styleSource).toContain('.codeMirrorEditor :global(.cm-focused .cm-activeLineGutter)')
  })
})
