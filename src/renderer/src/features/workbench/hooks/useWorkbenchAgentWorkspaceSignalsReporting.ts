import { useEffect } from 'react'
import { WorkbenchAgentSignalsReportDebounceMs } from '@shared/constants/workspaceAgentSignals'
import type { WorkbenchEditorCursorSnapshot } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'

interface UseWorkbenchAgentWorkspaceSignalsReportingOptions {
  projectRoot: string | null | undefined
  /** 与当前 Agent 执行对齐的 chat session；非 chat 会话选中的桌面状态传 null。 */
  chatSessionId: string | null | undefined
  focusedRelativePath: string | null | undefined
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
  useEffect(() => {
    if (!projectRoot) {
      return
    }

    const timer = window.setTimeout(() => {
      void window.api.reportWorkbenchAgentWorkspaceSignals({
        projectRoot,
        chatSessionId: chatSessionId ?? null,
        focusedRelativePath: focusedRelativePath ?? null,
        selection: cursor.selection ?? null,
      })
    }, debounceMs)

    return () => window.clearTimeout(timer)
  }, [
    projectRoot,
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
