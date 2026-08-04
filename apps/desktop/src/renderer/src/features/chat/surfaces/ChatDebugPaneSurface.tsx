import type { ChatSessionContextView, StreamExecutionGraphPayload } from '@velaros-ai/agent/protocol'
import type { ReactElement } from 'react'

import { ChatDebugPane } from '@components/chat/panes/ChatDebugPane'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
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
  workspaceRoot?: LooseOptional<string>
  open: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
  trace: ChatTraceEvent[]
  workerThreads: ChatWorkerThread[]
  executionGraph?: LooseOptional<StreamExecutionGraphPayload>
  runtime: ChatRuntimeState
  isStreaming?: boolean
  goalMode?: boolean
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  onRestoreContextView?: (viewId: string) => void | Promise<any>
}

export function ChatDebugPaneSurface({
  sessionId,
  workspaceRoot,
  open,
  onOpenChange,
  onWidthExpandedChange,
  turnContexts,
  trace,
  workerThreads,
  executionGraph = null,
  runtime,
  isStreaming = false,
  goalMode = false,
  lastContextUsageEstimate = null,
  contextView = null,
  contextViews = [],
  onRestoreContextView,
}: ChatDebugPaneSurfaceProps): ReactElement {
  const debugPaneModel = useChatDebugPaneModel({
    open,
    sessionId,
    workspaceRoot,
  })

  return (
    <>
      <ChatDebugPane
        debug={buildChatDebugPaneState({
          presentation: chatDebugPanePresentationSlice({
            open,
            onOpenChange,
            onWidthExpandedChange,
          }),
          session: chatDebugPaneSessionSlice({
            sessionId,
            turnContexts,
            workerThreads,
          }),
          runtime: chatDebugPaneRuntimeSlice({
            trace,
            executionGraph,
            runtime,
            isStreaming,
          }),
          configuration: chatDebugPaneConfigurationSlice({
            goalMode,
          }),
          context: chatDebugPaneContextSlice({
            lastContextUsageEstimate,
            contextView,
            contextViews,
            retrievalIndexDiagnostics: debugPaneModel.retrievalIndexDiagnostics,
          }),
          governance: chatDebugPaneGovernanceSlice({
            activeContextGovernanceReport: debugPaneModel.activeContextGovernanceReport,
            pendingGovernanceSuggestionIds: debugPaneModel.pendingGovernanceSuggestionIds,
            onApplyGovernanceDecision: debugPaneModel.applyGovernanceDecision,
            onRestoreContextView,
          }),
        })}
      />
    </>
  )
}
