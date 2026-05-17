import { useEffect, useState } from 'react'

import { useLatest } from '@hooks/generic'
import type { EditorNavigationRequest } from '@/features/workbench/components/editor/CodeInsightPanel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'

export interface WorkbenchEditorCursorSnapshot {
  line: number
  column: number
  selection?: {
    startLine: number
    endLine: number
    startColumn: number
    endColumn: number
  }
}

interface UseWorkbenchEditorNavigationStateOptions {
  gitChangeItems: WorkbenchGitChangeItem[]
  selectedFilePath: Nullable<string>
  onSelectFile: (path: string) => Promise<unknown>
}

export function useWorkbenchEditorNavigationState({
  gitChangeItems,
  selectedFilePath,
  onSelectFile,
}: UseWorkbenchEditorNavigationStateOptions) {
  const onSelectFileLatest = useLatest(onSelectFile)
  const [cursorPosition, setCursorPosition] = useState<WorkbenchEditorCursorSnapshot>({
    line: 1,
    column: 1,
  })
  const [diffItem, setDiffItem] = useState<Nullable<WorkbenchGitChangeItem>>(null)
  const [lightTab, setLightTab] = useState<Nullable<WorkbenchLightEditorTab>>(null)
  const [navigationRequest, setNavigationRequest] = useState<Nullable<EditorNavigationRequest>>(null)

  async function selectFile(path: string): Promise<void> {
    setDiffItem(null)
    setLightTab(null)
    await onSelectFileLatest.current(path)
  }

  async function goToLocation(path: string, line: number, column?: number): Promise<void> {
    setDiffItem(null)
    setLightTab(null)
    if (path !== selectedFilePath) {
      await onSelectFileLatest.current(path)
    }

    setNavigationRequest((request) => ({
      id: (request?.id ?? 0) + 1,
      line,
      column,
    }))
  }

  useEffect(() => {
    if (!diffItem) {
      return
    }

    const next = gitChangeItems.find((item) => item.path === diffItem.path)
    if (!next) {
      setDiffItem(null)
      return
    }

    // Refresh rebuilds rows; merge to the latest entry so staged/unstaged/untracked stays correct,
    // but do **not** require statusCode parity — formatting can drift and would spuriously close diff.
    if (
      next.group !== diffItem.group ||
      next.statusCode !== diffItem.statusCode ||
      next.indexStatus !== diffItem.indexStatus ||
      next.workTreeStatus !== diffItem.workTreeStatus
    ) {
      setDiffItem(next)
    }
  }, [diffItem, gitChangeItems])

  function openDiff(item: WorkbenchGitChangeItem): void {
    setLightTab(null)
    setDiffItem(item)
  }

  function openLightTab(tab: WorkbenchLightEditorTab): void {
    setDiffItem(null)
    setLightTab(tab)
  }

  return {
    cursorPosition,
    diffItem,
    goToLocation,
    lightTab,
    navigationRequest,
    openDiff,
    openLightTab,
    selectFile,
    setCursorPosition,
    closeDiff: () => setDiffItem(null),
    closeLightTab: () => setLightTab(null),
  }
}
