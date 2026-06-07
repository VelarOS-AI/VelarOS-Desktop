import type {
  ChatSessionContextView,
  RunProfileSelectionId,
  StreamExecutionGraphPayload,
} from '@shared/types'
import { ChatDebugPane } from '@components/chat/panes/ChatDebugPane'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from '@hooks/chat'
import { useChatDebugPaneModel } from '@/features/chat/hooks/useChatDebugPaneModel'

interface ChatDebugPaneSurfaceProps {
  sessionId: string
  open: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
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
  onRestoreContextView?: (viewId: string) => void | Promise<any>
}

export function ChatDebugPaneSurface({
  sessionId,
  open,
  onOpenChange,
  onWidthExpandedChange,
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
        onWidthExpandedChange,
        sessionId,
        turnContexts,
        trace,
        executionGraph,
        runtime,
        autoMemoryEnabled,
        isStreaming,
        runProfile,
        goalMode,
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
