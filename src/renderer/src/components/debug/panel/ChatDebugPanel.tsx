import { memo, useCallback, useEffect, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'

import { stringifyPretty } from '@velaros-ai/core'

import type { ChatRuntimeState, ChatTraceEvent, ChatTurnContextSnapshot } from '@/hooks/chat'
import {
  useDebugConsoleEntries,
  useDebugIpcTrace,
  useDebugLogRecords,
  useDebugPanelStore,
  useDebugSessionSnapshot,
} from '@/hooks/debug'
import { isDebugPanelExpandedWidth } from '@/hooks/debug/debugPanelWidth'
import { useDebugTurnTrace } from '@/hooks/debug/useDebugTurnTrace'
import { useI18n } from '@/i18n'
import { downloadTextFile } from '@/utils/dom/download.utils'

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
  runtime: ChatRuntimeState
  isStreaming?: boolean
  goalMode?: boolean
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
    runtime,
    isStreaming = false,
    goalMode = false,
  }: ChatDebugPanelProps): ReactElement => {
    const { locale } = useI18n()
    const { activeModule, setActiveModule, panelWidthPx, setPanelWidthPx, resetPanelWidthPx } =
      useDebugPanelStore({ sessionId })

    useEffect(() => {
      onWidthExpandedChange?.(isDebugPanelExpandedWidth(panelWidthPx))
    }, [onWidthExpandedChange, panelWidthPx])

    const snapshot = useDebugSessionSnapshot({
      turnContexts,
      trace,
      runtime,
      isStreaming,
      goalMode,
    })
    // 「回合」分区读 Platform 的回合追踪：运行一推进（状态、回合数、流事件变了）就增量重读
    const [branch, setBranch] = useState<Nullable<string>>(null)
    useEffect(() => setBranch(null), [sessionId])
    const revision = `${runtime.status}|${runtime.completedTurns}|${runtime.activeTurn ?? ''}|${trace.length}|${isStreaming}`
    const turnTraceData = useDebugTurnTrace({ open, sessionId, branch, revision })
    const turnTrace = { ...turnTraceData, branch, setBranch }
    const ipcEvents = useDebugIpcTrace(open, sessionId)
    const consoleEntries = useDebugConsoleEntries(open)
    const logRecords = useDebugLogRecords(open)

    const handleDownload = useCallback(() => {
      const text = stringifyPretty(
        buildStructuredDebugDownloadPackage({
          locale,
          sessionId,
          activeModule,
          snapshot,
          turns: turnTrace.page,
          ipcEvents,
          consoleEntries,
          logRecords,
        })
      )
      downloadTextFile(buildDownloadFilename(), text, {
        mimeType: 'application/json;charset=utf-8',
      })
    }, [
      activeModule,
      consoleEntries,
      ipcEvents,
      locale,
      logRecords,
      sessionId,
      snapshot,
      turnTrace.page,
    ])

    return (
      <DebugPanelShell
        open={open}
        panelWidthPx={panelWidthPx}
        onPanelWidthChange={setPanelWidthPx}
        onPanelWidthReset={resetPanelWidthPx}
        onDownload={handleDownload}
        onClose={onOpenChange}
        showCloseButton={showCloseButton}
        headerAction={headerAction}
      >
        {open && (
          <DebugModuleSections
            sessionId={sessionId}
            activeModule={activeModule}
            onActiveModuleChange={setActiveModule}
            snapshot={snapshot}
            turnTrace={turnTrace}
            collected={{ ipcEvents, consoleEntries, logRecords }}
          />
        )}
      </DebugPanelShell>
    )
  }
)

ChatDebugPanel.displayName = 'ChatDebugPanel'
