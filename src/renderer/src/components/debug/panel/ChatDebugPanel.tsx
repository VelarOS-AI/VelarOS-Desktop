import { IpcChannel } from '@velaros/ipc'
import { memo, useCallback, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'

import { stringifyPretty } from '@velaros-ai/velaros/core'

import {
  type ChatRuntimeState,
  type ChatTraceEvent,
} from '@/hooks/chat/runtime/hooks/useChat/index'
import { useDebugPanelStore } from '@/hooks/debug/debugPanelStore'
import { useDebugConsoleEntries } from '@/hooks/debug/useDebugConsoleEntries'
import { useDebugIpcTrace } from '@/hooks/debug/useDebugIpcTrace'
import { useDebugTurnTrace } from '@/hooks/debug/useDebugTurnTrace'
import { useI18n } from '@/i18n/core/I18nContext'
import { downloadTextFile } from '@/utils/dom/download.utils'

import { buildStructuredDebugDownloadPackage } from './debugDownloadPackage'
import { DebugModuleSections } from './DebugModuleSections'
import { DebugPanelShell } from './DebugPanelShell'

interface ChatDebugPanelProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  showCloseButton?: boolean
  headerAction?: ReactNode
  sessionId: string
  trace: ChatTraceEvent[]
  runtime: ChatRuntimeState
  isStreaming?: boolean
}

function buildDownloadFilename(): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `velaros-debug-panel-${timestamp}.json`
}

export const ChatDebugPanel = memo(
  ({
    open = false,
    onOpenChange,
    showCloseButton = true,
    headerAction,
    sessionId,
    trace,
    runtime,
    isStreaming = false,
  }: ChatDebugPanelProps): ReactElement => {
    const { locale } = useI18n()
    const { activeModule, setActiveModule, panelWidthPx, setPanelWidthPx, resetPanelWidthPx } =
      useDebugPanelStore({ sessionId })

    // 「回合」分区读 Platform 的回合追踪：运行一推进（状态、回合数、流事件变了）就增量重读
    const [selection, setSelection] = useState<{
      sessionId: string
      contextId: Nullable<string>
      branch: Nullable<string>
    }>({ sessionId, contextId: null, branch: null })
    const { contextId, branch } =
      selection.sessionId === sessionId ? selection : { contextId: null, branch: null }
    // 收尾建议和简报共用一次后台请求，回执经常晚于主任务的完成事件。
    const ipcEvents = useDebugIpcTrace(open, sessionId)
    const settled = ipcEvents.findLast(
      (event) => event.channel === IpcChannel.Chat_GenerateSuggestions
    )
    const revision = `${settled?.id ?? ''}|${runtime.taskActivity ?? ''}|${runtime.status}|${runtime.completedTurns}|${runtime.activeTurn ?? ''}|${trace.length}|${isStreaming}`
    const turnTraceData = useDebugTurnTrace({ open, sessionId, contextId, branch, revision })
    const setContextId = (contextId: Nullable<string>): void =>
      setSelection({ sessionId, contextId, branch: null })
    const setBranch = (branch: Nullable<string>): void =>
      setSelection({
        sessionId,
        contextId: contextId ?? turnTraceData.page?.contextId ?? null,
        branch,
      })
    const turnTrace = {
      ...turnTraceData,
      rootSessionId: sessionId,
      contextId,
      setContextId,
      branch,
      setBranch,
    }
    const consoleEntries = useDebugConsoleEntries(open)

    const handleDownload = useCallback(() => {
      const text = stringifyPretty(
        buildStructuredDebugDownloadPackage({
          locale,
          sessionId,
          activeModule,
          turns: turnTrace.page,
          ipcEvents,
          consoleEntries,
        })
      )
      downloadTextFile(buildDownloadFilename(), text, {
        mimeType: 'application/json;charset=utf-8',
      })
    }, [activeModule, consoleEntries, ipcEvents, locale, sessionId, turnTrace.page])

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
            turnTrace={turnTrace}
            collected={{ ipcEvents, consoleEntries }}
          />
        )}
      </DebugPanelShell>
    )
  }
)

ChatDebugPanel.displayName = 'ChatDebugPanel'
