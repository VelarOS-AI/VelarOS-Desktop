import { useEffect } from 'react'
import { rendererIpc } from '@/ipc'

import { WorkbenchAgentSignalsReportDebounceMs } from '@shared/constants/workspaceAgentSignals'
import { useDebounceFn, useMemoizedFn } from '@hooks/generic'
import type { WorkbenchEditorCursorSnapshot } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'

interface UseWorkbenchAgentWorkspaceSignalsReportingOptions {
  projectRoot: string | undefined
  chatSessionId: string | null
  focusedRelativePath: string | null
  cursor: WorkbenchEditorCursorSnapshot
  debounceMs?: number
}

/**
 * Sync Workbench editor focus into the main-process workspace-agent pipeline (debounced IPC).
 */
export function useWorkbenchAgentWorkspaceSignalsReporting({
  projectRoot,
  chatSessionId,
  focusedRelativePath,
  cursor,
  debounceMs = WorkbenchAgentSignalsReportDebounceMs,
}: UseWorkbenchAgentWorkspaceSignalsReportingOptions): void {
  const flushReport = useMemoizedFn(() => {
    if (!projectRoot) {
      return
    }

    void rendererIpc.reportWorkbenchAgentWorkspaceSignals({
      projectRoot,
      chatSessionId,
      focusedRelativePath,
      selection: cursor.selection ?? null,
    })
  })

  const { run: scheduleReport, cancel } = useDebounceFn(flushReport, { wait: debounceMs })

  useEffect(() => {
    if (!projectRoot) {
      cancel()
      return undefined
    }

    scheduleReport()
    return cancel
  }, [
    cancel,
    projectRoot,
    scheduleReport,
    chatSessionId,
    focusedRelativePath,
    debounceMs,
    cursor.line,
    cursor.column,
    cursor.selection?.startLine,
    cursor.selection?.endLine,
    cursor.selection?.startColumn,
    cursor.selection?.endColumn,
  ])
}
