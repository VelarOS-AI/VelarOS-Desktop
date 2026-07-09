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
})
