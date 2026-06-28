import { memo, useCallback, useEffect, useMemo } from 'react'
import type { ReactElement, ReactNode } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
  StreamExecutionGraphPayload,
} from '@velaros/core/types'

import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat'
import {
  useDebugConsoleEntries,
  useDebugIpcTrace,
  useDebugLogRecords,
  useDebugMemoryDiagnostics,
  useDebugNetworkTrace,
  useDebugPanelStore,
  useDebugSessionSnapshot,
} from '@hooks/debug'
import { isDebugPanelExpandedWidth } from '@hooks/debug/debugPanelWidth'
import { downloadTextFile } from '@utils/dom/download.utils'
import { useI18n } from '@/i18n'

import { buildStructuredDebugDownloadPackage } from './debugDownloadPackage'
import { DebugModuleSections } from './DebugModuleSections'
import { DebugPanelShell } from './DebugPanelShell'

export interface ChatDebugPanelProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
  showCloseButton?: boolean
  headerAction?: ReactNode
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  turnContexts: ChatTurnContextSnapshot[]
  trace: ChatTraceEvent[]
  workerThreads?: ChatWorkerThread[]
  executionGraph?: LooseOptional<StreamExecutionGraphPayload>
  runtime: ChatRuntimeState
  isStreaming?: boolean
  goalMode?: boolean
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  retrievalIndexDiagnostics?: LooseOptional<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport?: LooseOptional<ActiveContextGovernanceReport>
  pendingGovernanceSuggestionIds?: string[]
  onApplyGovernanceDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<any>
  onRestoreContextView?: (viewId: string) => void | Promise<any>
}

function buildDownloadFilename(): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `velaros-debug-panel-${timestamp}.json`
}

export const ChatDebugPanel = memo(
  ({
    open = false,
    onOpenChange,
    onWidthExpandedChange,
    showCloseButton = true,
    headerAction,
    sessionId,
    workspaceContextId,
    turnContexts,
    trace,
    workerThreads = [],
    executionGraph = null,
    runtime,
    isStreaming = false,
    goalMode = false,
    lastContextUsageEstimate = null,
    contextView = null,
    contextViews = [],
    retrievalIndexDiagnostics = null,
    activeContextGovernanceReport = null,
    pendingGovernanceSuggestionIds = [],
    onApplyGovernanceDecision,
    onRestoreContextView,
  }: ChatDebugPanelProps): ReactElement => {
    const { locale } = useI18n()
    const { activeModule, panelWidthPx, setPanelWidthPx, resetPanelWidthPx } =
      useDebugPanelStore({ sessionId, workspaceContextId })

    useEffect(() => {
      onWidthExpandedChange?.(isDebugPanelExpandedWidth(panelWidthPx))
    }, [onWidthExpandedChange, panelWidthPx])

    const snapshot = useDebugSessionSnapshot({
      turnContexts,
      trace,
      workerThreads,
      executionGraph,
      runtime,
      isStreaming,
      goalMode,
    })
    const networkEntries = useDebugNetworkTrace(open, sessionId, workspaceContextId)
    const ipcEvents = useDebugIpcTrace(open, sessionId, workspaceContextId)
    const memoryDiagnostics = useDebugMemoryDiagnostics(open)
    const consoleEntries = useDebugConsoleEntries(open)
    const logRecords = useDebugLogRecords(open)

    const downloadText = useMemo(
      () =>
        JSON.stringifyPretty(buildStructuredDebugDownloadPackage({
          locale,
          sessionId,
          workspaceContextId,
          activeModule,
          snapshot,
          lastContextUsageEstimate,
          contextView,
          contextViews,
          retrievalIndexDiagnostics,
          activeContextGovernanceReport,
          debugTraces: {
            network: networkEntries,
            ipc: ipcEvents,
          },
          memoryDiagnostics,
          consoleEntries,
          logRecords,
        })),
      [
        activeContextGovernanceReport,
        activeModule,
        consoleEntries,
        contextView,
        contextViews,
        ipcEvents,
        lastContextUsageEstimate,
        locale,
        logRecords,
        memoryDiagnostics,
        networkEntries,
        retrievalIndexDiagnostics,
        sessionId,
        snapshot,
        workspaceContextId,
      ]
    )

    const handleDownload = useCallback(() => {
      if (!downloadText) return

      downloadTextFile(buildDownloadFilename(), downloadText, {
        mimeType: 'application/json;charset=utf-8',
      })
    }, [downloadText])

    return (
      <DebugPanelShell
        open={open}
        panelWidthPx={panelWidthPx}
        onPanelWidthChange={setPanelWidthPx}
        onPanelWidthReset={resetPanelWidthPx}
        onDownload={handleDownload}
        downloadDisabled={!downloadText}
        onClose={onOpenChange}
        showCloseButton={showCloseButton}
        headerAction={headerAction}
      >
        {open ? (
          <DebugModuleSections
            sessionId={sessionId}
            workspaceContextId={workspaceContextId}
            snapshot={snapshot}
            lastContextUsageEstimate={lastContextUsageEstimate}
            contextView={contextView}
            contextViews={contextViews}
            retrievalIndexDiagnostics={retrievalIndexDiagnostics}
            activeContextGovernanceReport={activeContextGovernanceReport}
            pendingGovernanceSuggestionIds={pendingGovernanceSuggestionIds}
            onApplyGovernanceDecision={onApplyGovernanceDecision}
            onRestoreContextView={onRestoreContextView}
            collectorsEnabled
          />
        ) : null}
      </DebugPanelShell>
    )
  }
)

ChatDebugPanel.displayName = 'ChatDebugPanel'
