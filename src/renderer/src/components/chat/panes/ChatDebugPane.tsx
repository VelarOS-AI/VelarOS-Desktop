import type { ReactElement } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
  RunProfileSelectionId,
  StreamExecutionGraphPayload,
} from '@velaros/core/types'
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
  if (!debug.open) return null

  return <ChatDebugPanel {...debug} showCloseButton={false} />
}
