import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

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

function readWorkbenchCssRuleBlock(selector: string, requiredContent?: string): string {
  const source = readFileSync(workbenchStylesPath, 'utf8')
  let searchFrom = 0
  while (searchFrom < source.length) {
    const ruleStart = source.indexOf(`${selector} {`, searchFrom)
    expect(ruleStart).toBeGreaterThanOrEqual(0)

    const bodyStart = source.indexOf('{', ruleStart)
    expect(bodyStart).toBeGreaterThanOrEqual(0)

    let depth = 0
    for (let index = bodyStart; index < source.length; index += 1) {
      const char = source[index]
      if (char === '{') depth += 1
      if (char === '}') depth -= 1
      if (depth === 0) {
        const body = source.slice(bodyStart + 1, index)
        if (!requiredContent || body.includes(requiredContent)) return body
        searchFrom = index + 1
        break
      }
    }
  }

  throw new Error(`Missing CSS rule for ${selector}`)
}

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

describe('workbench settings control theme', () => {
  test('seeds workbench text tokens before remapping semantic foreground tokens', () => {
    const workbenchShellRule = readWorkbenchCssRuleBlock(
      '.workbenchShell',
      'min-width: var(--workbench-min-width, 1040px)'
    )

    expect(workbenchShellRule).not.toContain('--workbench-text: var(--foreground)')
    expect(workbenchShellRule).not.toContain('--workbench-text-muted: var(--muted-foreground)')
    expect(workbenchShellRule).toContain('--workbench-text: oklch(0.18 0 0)')
    expect(workbenchShellRule).toContain('--workbench-text-muted: oklch(0.56 0 0)')
    expect(workbenchShellRule).toContain('--foreground: var(--workbench-text)')
    expect(workbenchShellRule).toContain('--primary: var(--workbench-text)')
  })

  test('maps primitive control tokens to the active workbench theme', () => {
    const workbenchShellRule = readWorkbenchCssRuleBlock(
      '.workbenchShell',
      'min-width: var(--workbench-min-width, 1040px)'
    )
    const selectRule = readWorkbenchCssRuleBlock('.workbenchSettingsSelectTrigger')
    const iconButtonRule = readWorkbenchCssRuleBlock('.workbenchSettingsSmallIconButton')

    expect(workbenchShellRule).toContain('--control-themed-bg: var(--workbench-control-bg)')
    expect(workbenchShellRule).toContain('--control-themed-hover-bg: var(--workbench-hover)')
    expect(workbenchShellRule).toContain('--control-themed-open-bg: var(--workbench-active-soft)')
    expect(workbenchShellRule).toContain('--control-themed-disabled-bg: var(--workbench-toolbar)')

    expect(selectRule).toContain('background: var(--workbench-control-bg)')
    expect(selectRule).toContain('color: var(--workbench-text)')
    expect(selectRule).toContain('border-color: var(--workbench-border)')
    expect(selectRule).toContain('box-shadow: none')

    expect(iconButtonRule).toContain('background: var(--workbench-control-bg)')
    expect(iconButtonRule).toContain('border-color: var(--workbench-border)')
  })
})

describe('workbench chrome alignment', () => {
  test('keeps the chat tool header height aligned with the editor tab bar', () => {
    const editorTabBarRule = readWorkbenchCssRuleBlock('.editorTabBar')
    const chatTopBarRule = readWorkbenchCssRuleBlock('.workbenchChatTopBar')

    expect(editorTabBarRule).toContain('min-height: 34px')
    expect(chatTopBarRule).toContain('min-height: 34px')
    expect(chatTopBarRule).toContain('padding: 3px 10px')
  })

  test('keeps the standalone commit header height aligned with the editor tab bar', () => {
    const editorTabBarRule = readWorkbenchCssRuleBlock('.editorTabBar')
    const commitHeaderRule = readWorkbenchCssRuleBlock('.commitToolPanel > .panelHeader')

    expect(editorTabBarRule).toContain('min-height: 34px')
    expect(commitHeaderRule).toContain('min-height: 34px')
  })

  test('keeps the standalone bottom tool window spanning the workbench chrome width', () => {
    const workbenchStyles = readFileSync(workbenchStylesPath, 'utf8')
    const bottomToolRule = readWorkbenchCssRuleBlock('.bottomToolWindowSlot', 'position: absolute')
    const standaloneBottomToolRule = readWorkbenchCssRuleBlock(
      ".workbenchShell[data-standalone='true'] .bottomToolWindowSlot"
    )

    expect(bottomToolRule).toContain('left: 38px')
    expect(bottomToolRule).toContain('right: 36px')
    expect(standaloneBottomToolRule).not.toContain('--workbench-file-pane-width')
    expect(standaloneBottomToolRule).not.toContain('--workbench-right-pane-width')
    expect(workbenchStyles).not.toContain(
      ".workbenchShell[data-workbench-viewport='narrow'] .bottomToolWindowSlot"
    )
  })
})
