import '../../setup/bunExtensions'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { Text } from '@codemirror/state'
import { describe, expect, test } from 'bun:test'

import { buildWorkbenchBasicKeywordDecorations } from '../../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorBasicSyntax'

const CodeMirrorEditorPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/editor/CodeMirrorEditor.tsx'
)
const StatusBarPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/chrome/StatusBar.tsx'
)
const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

describe('workbench editor progressive loading', () => {
  test('shows lightweight visible keywords before the full parser is active', () => {
    const doc = Text.of([
      'const value = "return"',
      '// import ignored from comment',
      'if (true) return value',
    ])
    const decorations = buildWorkbenchBasicKeywordDecorations(
      doc,
      [{ from: 0, to: doc.length }],
      'typescript'
    )
    const highlighted: string[] = []
    decorations.between(0, doc.length, (from, to) => highlighted.push(doc.sliceString(from, to)))

    expect(highlighted).toEqual(['const', 'if', 'true', 'return'])
  })

  test('mounts plain semantic compartments and activates richer layers later', () => {
    const source = readFileSync(CodeMirrorEditorPath, 'utf8')

    expect(source).toContain('languageCompartment.of(basicLanguageExtension)')
    expect(source).toContain('languageServiceCompartment.of([])')
    expect(source).toContain('lintCompartment.of([])')
    expect(source).toContain('FullSyntaxActivationDelayMs = 90')
    expect(source).toContain('SemanticFeaturesActivationDelayMs = 220')
    expect(source).toContain("label: 'workbench.editor.activateFullSyntax'")
    expect(source).toContain("label: 'workbench.editor.activateSemanticFeatures'")
    expect(source).not.toContain('languageCompartment.of(languageExtension)')
  })

  test('shows project indexing activity in the bottom status bar', () => {
    const source = readFileSync(StatusBarPath, 'utf8')
    const styles = readFileSync(WorkbenchStylePath, 'utf8')

    expect(source).toContain('isIndexingProject &&')
    expect(source).toContain("t('workbench.contextIndexing')")
    expect(source).toContain('role="status"')
    expect(source).toContain('statusIndexProgressTrack')
    expect(source).toContain('statusIndexProgressIndicator')
    expect(source).not.toContain('SpinnerGapIcon')
    expect(styles).toContain('@keyframes workbench-index-progress')
    expect(styles).toContain('animation: workbench-index-progress')
  })
})
