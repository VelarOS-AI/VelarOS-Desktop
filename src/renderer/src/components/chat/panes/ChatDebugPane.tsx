import type { ReactElement } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
  RunProfileSelectionId,
  StreamExecutionGraphPayload,
} from '@shared/types'
import { ChatDebugPanel } from '@components/debug'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from '@hooks/chat'

export interface ChatDebugPaneState {
  open: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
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

interface ChatDebugPaneProps {
  debug: ChatDebugPaneState
}

export function ChatDebugPane({ debug }: ChatDebugPaneProps): Nullable<ReactElement> {
  const {
    open,
    onOpenChange,
    onWidthExpandedChange,
    sessionId,
    trace,
    executionGraph = null,
    runtime,
    autoMemoryEnabled = false,
    isStreaming = false,
    runProfile = 'auto',
    goalMode = false,
    retrievalIndexDiagnostics,
    turnContexts,
    lastContextUsageEstimate,
    contextView,
    contextViews,
    activeContextGovernanceReport,
    pendingGovernanceSuggestionIds,
    onApplyGovernanceDecision,
    onRestoreContextView,
  } = debug
  if (!open) return null

  return (
    <ChatDebugPanel
      open={open}
      onOpenChange={onOpenChange}
      onWidthExpandedChange={onWidthExpandedChange}
      showCloseButton={false}
      sessionId={sessionId}
      turnContexts={turnContexts}
      trace={trace}
      executionGraph={executionGraph}
      runtime={runtime}
      autoMemoryEnabled={autoMemoryEnabled}
      isStreaming={isStreaming}
      runProfile={runProfile}
      goalMode={goalMode}
      lastContextUsageEstimate={lastContextUsageEstimate}
      contextView={contextView}
      contextViews={contextViews}
      retrievalIndexDiagnostics={retrievalIndexDiagnostics}
      activeContextGovernanceReport={activeContextGovernanceReport}
      pendingGovernanceSuggestionIds={pendingGovernanceSuggestionIds}
      onApplyGovernanceDecision={onApplyGovernanceDecision}
      onRestoreContextView={onRestoreContextView}
    />
  )
}
