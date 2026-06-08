import type {
  ChatSessionContextView,
  RunProfileSelectionId,
  StreamExecutionGraphPayload,
} from '@velaros/core/types'
import { ChatDebugPane } from '@components/chat/panes/ChatDebugPane'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from '@hooks/chat'
import { useChatDebugPaneModel } from '@/features/chat/hooks/useChatDebugPaneModel'
import {
  buildChatDebugPaneState,
  chatDebugPaneConfigurationSlice,
  chatDebugPaneContextSlice,
  chatDebugPaneGovernanceSlice,
  chatDebugPanePresentationSlice,
  chatDebugPaneRuntimeSlice,
  chatDebugPaneSessionSlice,
} from '@/features/chat/surfaces/buildChatDebugPaneState.pure'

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
      debug={buildChatDebugPaneState({
        presentation: chatDebugPanePresentationSlice({
          open,
          onOpenChange,
          onWidthExpandedChange,
        }),
        session: chatDebugPaneSessionSlice({ sessionId, turnContexts }),
        runtime: chatDebugPaneRuntimeSlice({
          trace,
          executionGraph,
          runtime,
          isStreaming,
        }),
        configuration: chatDebugPaneConfigurationSlice({
          autoMemoryEnabled,
          runProfile,
          goalMode,
        }),
        context: chatDebugPaneContextSlice({
          lastContextUsageEstimate,
          contextView,
          contextViews,
          retrievalIndexDiagnostics,
        }),
        governance: chatDebugPaneGovernanceSlice({
          activeContextGovernanceReport,
          pendingGovernanceSuggestionIds,
          onApplyGovernanceDecision: applyGovernanceDecision,
          onRestoreContextView,
        }),
      })}
    />
  )
}
