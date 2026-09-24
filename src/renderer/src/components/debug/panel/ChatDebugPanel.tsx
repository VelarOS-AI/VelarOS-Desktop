import { memo, useCallback, useEffect, useMemo } from 'react'
import type {
  ChatSessionContextView,
  StreamExecutionGraphPayload,
} from '@velaros-ai/agent/protocol'
import { stringifyPretty } from '@velaros-ai/core'
import type { ReactElement, ReactNode } from 'react'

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

interface ChatDebugPanelProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
  showCloseButton?: boolean
  headerAction?: ReactNode
  sessionId: string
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
    onRestoreContextView,
  }: ChatDebugPanelProps): ReactElement => {
    const { locale } = useI18n()
    const { activeModule, panelWidthPx, setPanelWidthPx, resetPanelWidthPx } = useDebugPanelStore({
      sessionId,
    })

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
    const networkEntries = useDebugNetworkTrace(open, sessionId)
    const ipcEvents = useDebugIpcTrace(open, sessionId)
    const consoleEntries = useDebugConsoleEntries(open)
    const logRecords = useDebugLogRecords(open)

    const downloadText = useMemo(
      () =>
        stringifyPretty(
          buildStructuredDebugDownloadPackage({
            locale,
            sessionId,
            activeModule,
            snapshot,
            lastContextUsageEstimate,
            contextView,
            contextViews,
            debugTraces: {
              network: networkEntries,
              ipc: ipcEvents,
            },
            consoleEntries,
            logRecords,
          })
        ),
      [
        activeModule,
        consoleEntries,
        contextView,
        contextViews,
        ipcEvents,
        lastContextUsageEstimate,
        locale,
        logRecords,
        networkEntries,
        sessionId,
        snapshot,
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
        {open && (
          <DebugModuleSections
            sessionId={sessionId}
            snapshot={snapshot}
            lastContextUsageEstimate={lastContextUsageEstimate}
            contextView={contextView}
            contextViews={contextViews}
            onRestoreContextView={onRestoreContextView}
            collectorsEnabled
          />
        )}
      </DebugPanelShell>
    )
  }
)

ChatDebugPanel.displayName = 'ChatDebugPanel'
