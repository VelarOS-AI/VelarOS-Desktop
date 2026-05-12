import { useEffect, useState } from 'react'
import type { WorkbenchEditorNavigationRequest } from '@/features/workbench/components/editor/WorkbenchCodeInsightPanel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'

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
  selectedFilePath: string | null
  onSelectFile: (path: string) => Promise<unknown>
}

export function useWorkbenchEditorNavigationState({
  gitChangeItems,
  selectedFilePath,
  onSelectFile,
}: UseWorkbenchEditorNavigationStateOptions) {
  const [cursorPosition, setCursorPosition] = useState<WorkbenchEditorCursorSnapshot>({
    line: 1,
    column: 1,
  })
  const [diffItem, setDiffItem] = useState<WorkbenchGitChangeItem | null>(null)
  const [navigationRequest, setNavigationRequest] =
    useState<WorkbenchEditorNavigationRequest | null>(null)

  async function selectFile(path: string): Promise<void> {
    setDiffItem(null)
    await onSelectFile(path)
  }

  async function goToLocation(path: string, line: number, column?: number): Promise<void> {
    setDiffItem(null)
    if (path !== selectedFilePath) {
      await onSelectFile(path)
    }

    setNavigationRequest((request) => ({
      id: (request?.id ?? 0) + 1,
      line,
      column,
    }))
  }

  useEffect(() => {
    if (
      diffItem &&
      !gitChangeItems.some(
        (item) =>
          item.path === diffItem.path &&
          item.group === diffItem.group &&
          item.statusCode === diffItem.statusCode
      )
    ) {
      setDiffItem(null)
    }
  }, [diffItem, gitChangeItems])

  return {
    cursorPosition,
    diffItem,
    goToLocation,
    navigationRequest,
    openDiff: setDiffItem,
    selectFile,
    setCursorPosition,
    closeDiff: () => setDiffItem(null),
  }
}
