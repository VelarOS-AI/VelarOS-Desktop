import { memo, useCallback, useEffect } from 'react'
import { stringifyPretty } from '@velaros-ai/core'
import type { ReactElement, ReactNode } from 'react'

import type { ChatRuntimeState, ChatTraceEvent, ChatTurnContextSnapshot } from '@hooks/chat'
import {
  useDebugConsoleEntries,
  useDebugIpcTrace,
  useDebugLogRecords,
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
          ipcEvents,
          consoleEntries,
          logRecords,
        })
      )
      downloadTextFile(buildDownloadFilename(), text, {
        mimeType: 'application/json;charset=utf-8',
      })
    }, [activeModule, consoleEntries, ipcEvents, locale, logRecords, sessionId, snapshot])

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
            activeModule={activeModule}
            onActiveModuleChange={setActiveModule}
            snapshot={snapshot}
            collected={{ ipcEvents, consoleEntries, logRecords }}
          />
        )}
      </DebugPanelShell>
    )
  }
)

ChatDebugPanel.displayName = 'ChatDebugPanel'
