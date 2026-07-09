import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { resolveWorkbenchCodeMirrorLanguage } from '../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorLanguage'

const codeMirrorEditorSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/workbench/components/editor/CodeMirrorEditor.tsx'
)
const workbenchStylesPath = resolve(
  import.meta.dir,
  '../../renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)
const editorAutosaveSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/workbench/hooks/useWorkbenchEditorAutosave.ts'
)
const editorControllerSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/workbench/hooks/useWorkbenchEditorController.ts'
)
const editorTabBarSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/workbench/components/editor/EditorTabBar.tsx'
)

describe('resolveWorkbenchCodeMirrorLanguage', () => {
  for (const extension of ['js', 'mjs', 'cjs']) {
    test(`uses builtin JavaScript syntax support for .${extension} files`, () => {
      const support = resolveWorkbenchCodeMirrorLanguage(`src/big.${extension}`, 'text')

      expect(support.mode).toBe('builtin')
      expect(support.plugin).toBeNull()
    })
  }
})

describe('workbench CodeMirror selection style', () => {
  test('uses CodeMirror block selection backgrounds with the workbench selection color', () => {
    const editorSource = readFileSync(codeMirrorEditorSourcePath, 'utf8')
    const workbenchStyles = readFileSync(workbenchStylesPath, 'utf8')

    expect(editorSource).toContain('drawSelection()')
    expect(workbenchStyles).toContain('.cm-selectionBackground')
    expect(workbenchStyles).toContain('background: var(--workbench-editor-selection) !important')
  })

  test('does not render selected text as separated token highlight segments', () => {
    const editorSource = readFileSync(codeMirrorEditorSourcePath, 'utf8')
    const workbenchStyles = readFileSync(workbenchStylesPath, 'utf8')

    expect(editorSource).not.toContain('buildWorkbenchSelectedTextDecorations')
    expect(editorSource).not.toContain('cm-workbenchTextSelection')
    expect(editorSource).not.toContain('NON_WHITESPACE_TEXT_PATTERN')
    expect(workbenchStyles).not.toContain('.cm-workbenchTextSelection')
  })

  test('does not enable selection-match highlighting from double-click selection', () => {
    const editorSource = readFileSync(codeMirrorEditorSourcePath, 'utf8')
    const languageFeaturesSource = readFileSync(
      resolve(
        import.meta.dir,
        '../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorLanguageFeatures.ts'
      ),
      'utf8'
    )
    const themeSource = readFileSync(
      resolve(
        import.meta.dir,
        '../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorTheme.ts'
      ),
      'utf8'
    )

    expect(editorSource).not.toContain('workbenchSelectionMatchHighlight')
    expect(editorSource).not.toContain('workbenchCodeMirrorSelectionMatchTheme')
    expect(languageFeaturesSource).not.toContain('highlightSelectionMatches')
    expect(themeSource).not.toContain('.cm-selectionMatch')
  })

  test('hides the active line bar only for multiline text selections', () => {
    const editorSource = readFileSync(codeMirrorEditorSourcePath, 'utf8')
    const workbenchStyles = readFileSync(workbenchStylesPath, 'utf8')

    expect(editorSource).toContain('cm-workbenchHasMultilineTextSelection')
    expect(editorSource).toContain('syncWorkbenchSelectionState')
    expect(editorSource).toContain('isWorkbenchMultilineTextSelection')
    expect(workbenchStyles).toContain('.cm-workbenchHasMultilineTextSelection .cm-activeLine')
    expect(workbenchStyles).toContain('background: transparent')
  })

  test('keeps triple-click line selections anchored on the clicked line', () => {
    const editorSource = readFileSync(codeMirrorEditorSourcePath, 'utf8')

    expect(editorSource).toContain('workbenchTripleClickLineSelectionExtension')
    expect(editorSource).toContain('EditorView.mouseSelectionStyle.of')
    expect(editorSource).toContain('event.detail < 3')
    expect(editorSource).toContain('EditorSelection.range(line.from, line.to)')
    expect(editorSource).not.toContain('line.to + 1')
  })

  test('keeps workbench editor autosave silent', () => {
    const autosaveSource = readFileSync(editorAutosaveSourcePath, 'utf8')
    const controllerSource = readFileSync(editorControllerSourcePath, 'utf8')
    const tabBarSource = readFileSync(editorTabBarSourcePath, 'utf8')

    expect(autosaveSource).toContain('saveEditorTabLatest.current(tab, { silent: true })')
    expect(controllerSource).toContain('silent?: boolean')
    expect(controllerSource).toContain('if (!options.silent) {')
    expect(controllerSource).toContain('onFileSavedLatest.current()')
    expect(tabBarSource).not.toContain('<small>*</small>')
  })
})
