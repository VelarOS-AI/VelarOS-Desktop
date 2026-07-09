import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import type { WorkbenchReadFileResult } from '@velaros/core/types'

import {
  reuseWorkbenchOpenFileSnapshots,
  toOpenedFileSnapshots,
} from '../../renderer/src/features/workbench/models/editor/workbenchEditorTabs'
import type { WorkbenchOpenEditorTab } from '../../renderer/src/features/workbench/types/workbenchTypes'

const codeMirrorEditorSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/workbench/components/editor/CodeMirrorEditor.tsx'
)

const editorControllerSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/workbench/hooks/useWorkbenchEditorController.ts'
)

const editorPanelSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/workbench/components/editor/EditorPanel.tsx'
)

function createFile(content: string, modifiedAt: number): WorkbenchReadFileResult {
  return {
    projectRoot: '/project',
    path: 'src/example.ts',
    content,
    size: content.length,
    modifiedAt,
    totalLines: content.split('\n').length,
    truncated: false,
  }
}

function createTab(fileContent: string, editorContent: string, modifiedAt: number): WorkbenchOpenEditorTab {
  return {
    path: 'src/example.ts',
    file: createFile(fileContent, modifiedAt),
    content: editorContent,
  }
}

describe('workbench editor autosave interruption guard', () => {
  test('reuses open file snapshots when autosave only advances saved file metadata', () => {
    const currentContent = 'export const value = 2\n'
    const previousSnapshots = toOpenedFileSnapshots([
      createTab('export const value = 0\n', currentContent, 1),
    ])

    const reusedSnapshots = reuseWorkbenchOpenFileSnapshots(previousSnapshots, [
      createTab('export const value = 1\n', currentContent, 2),
    ])

    expect(reusedSnapshots).toBe(previousSnapshots)
  })

  test('keeps CodeMirror language-service extensions independent from open tab object identity', () => {
    const source = readFileSync(codeMirrorEditorSourcePath, 'utf8')

    expect(source).toContain('const openTabsLatest = useLatest(openTabs)')
    expect(source).toContain('getOpenTabs: () => openTabsLatest.current')
    expect(source).not.toContain('[language, openTabs, path, projectContextIndex, projectRoot]')
    expect(source).not.toContain('[language, openTabs, path, projectRoot]')
  })

  test('keeps completion source independent from project context object identity', () => {
    const source = readFileSync(codeMirrorEditorSourcePath, 'utf8')

    expect(source).toContain('const projectContextIndexRef = useLatest(projectContextIndex)')
    expect(source).toContain('getProjectContextIndex: () => projectContextIndexRef.current')
    expect(source).not.toContain('[language, openTabsLatest, path, projectContextIndex, projectRoot]')
  })

  test('preserves selection when syncing an external editor value', () => {
    const source = readFileSync(codeMirrorEditorSourcePath, 'utf8')

    expect(source).toContain('function preserveExternalValueSyncSelection(')
    expect(source).toContain('selection: preserveExternalValueSyncSelection(view, value.length)')
  })

  test('applies saved editor content through a functional updater to avoid stale-ref revert', () => {
    const source = readFileSync(editorControllerSourcePath, 'utf8')

    expect(source).toContain(
      'setEditorContent((current) => (current === savedContent ? saved.content : current))'
    )
    // 旧的滞后引用守卫会在保存瞬间回灌旧内容、覆盖用户按键并触发整篇 value 同步。
    expect(source).not.toContain('if (editorContentRef.current === savedContent)')
  })

  test('applies each editor navigation request only once so a save cannot re-trigger it', () => {
    const source = readFileSync(editorPanelSourcePath, 'utf8')

    // 保存会刷新 selectedFile 身份；导航 effect 必须按单调 id 去重，
    // 否则每次自动保存都会把光标拽回上次导航位置并关闭补全面板。
    expect(source).toContain('appliedNavigationRequestIdRef')
    expect(source).toContain(
      'if (appliedNavigationRequestIdRef.current === navigationRequest.id) return'
    )
  })
})
