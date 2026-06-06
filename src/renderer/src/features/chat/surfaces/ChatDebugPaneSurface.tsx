import type {
  ChatSessionContextView,
} from '@shared/types'
import { ChatDebugPane } from '@components/chat/panes/ChatDebugPane'
import type { ChatRuntimeContextUsageEstimate, ChatTurnContextSnapshot } from '@hooks/chat'
import { useChatDebugPaneModel } from '@/features/chat/hooks/useChatDebugPaneModel'

interface ChatDebugPaneSurfaceProps {
  sessionId: string
  open: boolean
  onOpenChange?: (open: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  onRestoreContextView?: (viewId: string) => void | Promise<any>
}

export function ChatDebugPaneSurface({
  sessionId,
  open,
  onOpenChange,
  turnContexts,
  lastContextUsageEstimate = null,
  contextView = null,
  contextViews = [],
  onRestoreContextView,
}: ChatDebugPaneSurfaceProps) {
  const {
    activeContextGovernanceReport,
    applyGovernanceDecision,
    pendingGovernanceSuggestionIds,
    retrievalIndexDiagnostics,
  } = useChatDebugPaneModel({ open, sessionId })

  return (
    <ChatDebugPane
      debug={{
        open,
        onOpenChange,
        turnContexts,
        lastContextUsageEstimate,
        contextView,
        contextViews,
        retrievalIndexDiagnostics,
        activeContextGovernanceReport,
        pendingGovernanceSuggestionIds,
        onApplyGovernanceDecision: applyGovernanceDecision,
        onRestoreContextView,
      }}
    />
  )
}
