import type { ReactElement, ReactNode } from 'react'
import { memo, useCallback, useEffect, useMemo } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
  RunProfileSelectionId,
  StreamExecutionGraphPayload,
} from '@velaros/core/types'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from '@hooks/chat'
import { useDebugPanelStore, useDebugSessionSnapshot } from '@hooks/debug'
import { isDebugPanelExpandedWidth } from '@hooks/debug/debugPanelWidth'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { downloadTextFile } from '@utils/dom/download.utils'
import { useI18n } from '@/i18n'

import { buildModelContextDownloadText } from '../builders/ChatDebugModelContextBuilders'
import { buildContextViewDownloadText } from '../builders/ChatDebugContextViewBuilders'

import { DebugModuleSections } from './DebugModuleSections'
import { DebugPanelShell } from './DebugPanelShell'

export interface ChatDebugPanelProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
  showCloseButton?: boolean
  headerAction?: ReactNode
  sessionId: string
  turnContexts: ChatTurnContextSnapshot[]
  trace: ChatTraceEvent[]
  executionGraph?: LooseOptional<StreamExecutionGraphPayload>
  runtime: ChatRuntimeState
  autoMemoryEnabled?: boolean
  isStreaming?: boolean
  runProfile?: RunProfileSelectionId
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
  return `velaros-debug-panel-${timestamp}.txt`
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
    executionGraph = null,
    runtime,
    autoMemoryEnabled = false,
    isStreaming = false,
    runProfile = 'auto',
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
    const { panelWidthPx, setPanelWidthPx, resetPanelWidthPx } = useDebugPanelStore()

    useEffect(() => {
      onWidthExpandedChange?.(isDebugPanelExpandedWidth(panelWidthPx))
    }, [onWidthExpandedChange, panelWidthPx])

    const snapshot = useDebugSessionSnapshot({
      turnContexts,
      trace,
      executionGraph,
      runtime,
      autoMemoryEnabled,
      isStreaming,
      runProfile,
      goalMode,
    })

    const downloadText = useMemo(
      () =>
        [
          contextView
            ? buildContextViewDownloadText(
                contextView,
                locale,
                contextViews,
                retrievalIndexDiagnostics,
                activeContextGovernanceReport
              )
            : null,
          !contextView && retrievalIndexDiagnostics
            ? formatDebugValue({ retrievalIndexDiagnostics })
            : null,
          !contextView && activeContextGovernanceReport
            ? formatDebugValue({ activeContextGovernanceReport })
            : null,
          buildModelContextDownloadText(turnContexts, locale, lastContextUsageEstimate),
          executionGraph ? formatDebugValue({ executionGraph }) : null,
          !trace.isEmpty ? formatDebugValue({ trace }) : null,
          formatDebugValue({ runtime }),
        ]
          .filter((item): item is string => !!item)
          .join('\n\n'),
      [
        activeContextGovernanceReport,
        contextView,
        contextViews,
        executionGraph,
        lastContextUsageEstimate,
        locale,
        retrievalIndexDiagnostics,
        runtime,
        trace,
        turnContexts,
      ]
    )

    const handleDownload = useCallback(() => {
      if (!downloadText) return

      downloadTextFile(buildDownloadFilename(), downloadText)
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
