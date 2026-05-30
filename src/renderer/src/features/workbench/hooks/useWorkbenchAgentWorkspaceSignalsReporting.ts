import { useEffect } from 'react'

import { WorkbenchAgentSignalsReportDebounceMs } from '@shared/constants/workspaceAgentSignals'
import { useDebounceFn, useMemoizedFn } from '@hooks/generic'
import type { WorkbenchEditorCursorSnapshot } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'
import { rendererIpc } from '@/ipc'

interface UseWorkbenchAgentWorkspaceSignalsReportingOptions {
  projectRoot?: string
  chatSessionId: Nullable<string>
  focusedRelativePath: Nullable<string>
  cursor: WorkbenchEditorCursorSnapshot
  debounceMs?: number
}

/**
 * 将工作台编辑器聚焦信息同步到主进程工作区智能体流水线，进程通信会防抖。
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

    void rendererIpc.workbench.reportWorkbenchAgentWorkspaceSignals({
      projectRoot,
      chatSessionId,
      focusedRelativePath,
      selection: cursor.selection || undefined,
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
