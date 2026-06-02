import type { ReactElement } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
} from '@shared/types'
import { ChatDebugPanel } from '@components/debug'
import type { ChatRuntimeContextUsageEstimate, ChatTurnContextSnapshot } from '@hooks/chat'

export interface ChatDebugPaneState {
  open: boolean
  onOpenChange?: (open: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
  lastContextUsageEstimate?: Nullable<ChatRuntimeContextUsageEstimate>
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
  if (!open) {
    return null
  }

  return (
    <ChatDebugPanel
      open={open}
      onOpenChange={onOpenChange}
      showCloseButton={false}
      turnContexts={turnContexts}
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
