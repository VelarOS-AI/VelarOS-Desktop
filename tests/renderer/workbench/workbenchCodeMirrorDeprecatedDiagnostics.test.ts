import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { EditorState } from '@codemirror/state'
import { describe, expect, test } from 'bun:test'

import { mapWorkbenchDiagnosticToCodeMirror } from '../../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorDiagnostics'

const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

describe('workbench deprecated diagnostics', () => {
  test('maps deprecated references to a dedicated editor mark', () => {
    const state = EditorState.create({ doc: 'legacy()' })
    const diagnostic = mapWorkbenchDiagnosticToCodeMirror(state, {
      path: 'main.ts',
      severity: 'info',
      message: 'legacy is deprecated.',
      source: 'typescript',
      code: 6387,
      deprecated: true,
      range: {
        startLine: 1,
        startColumn: 1,
        endLine: 1,
        endColumn: 7,
      },
    })

    expect(diagnostic?.from).toBe(0)
    expect(diagnostic?.to).toBe(6)
    expect(diagnostic?.markClass).toContain('cm-workbenchDeprecated')
  })

  test('recognizes TypeScript deprecated codes when an older main process omits metadata', () => {
    const state = EditorState.create({ doc: 'MutableRefObject' })
    const diagnostic = mapWorkbenchDiagnosticToCodeMirror(state, {
      path: 'main.ts',
      severity: 'info',
      message: "'MutableRefObject' is deprecated.",
      source: 'typescript',
      code: 6385,
      range: {
        startLine: 1,
        startColumn: 1,
        endLine: 1,
        endColumn: 17,
      },
    })

    expect(diagnostic?.markClass).toContain('cm-workbenchDeprecated')
  })

  test('renders the deprecated mark with a line-through', () => {
    const source = readFileSync(WorkbenchStylePath, 'utf8')

    expect(source).toContain('.cm-workbenchDeprecated')
    expect(source).toContain('text-decoration-line: line-through !important')
  })
})
