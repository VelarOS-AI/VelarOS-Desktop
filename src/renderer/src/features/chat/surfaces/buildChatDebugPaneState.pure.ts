import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
  StreamExecutionGraphPayload,
} from '@velaros/core/types'

import type { ChatDebugPaneState } from '@components/chat/panes/ChatDebugPane'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat'

export function chatDebugPanePresentationSlice(input: {
  open: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
}): Pick<ChatDebugPaneState, 'open' | 'onOpenChange' | 'onWidthExpandedChange'> {
  return {
    open: input.open,
    onOpenChange: input.onOpenChange,
    onWidthExpandedChange: input.onWidthExpandedChange,
  }
}

export function chatDebugPaneSessionSlice(input: {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  turnContexts: ChatTurnContextSnapshot[]
  workerThreads: ChatWorkerThread[]
}): Pick<ChatDebugPaneState, 'sessionId' | 'workspaceContextId' | 'turnContexts' | 'workerThreads'> {
  return {
    sessionId: input.sessionId,
    workspaceContextId: input.workspaceContextId,
    turnContexts: input.turnContexts,
    workerThreads: input.workerThreads,
  }
}

export function chatDebugPaneRuntimeSlice(input: {
  trace: ChatTraceEvent[]
  executionGraph: LooseOptional<StreamExecutionGraphPayload>
  runtime: ChatRuntimeState
  isStreaming: boolean
}): Pick<ChatDebugPaneState, 'trace' | 'executionGraph' | 'runtime' | 'isStreaming'> {
  return {
    trace: input.trace,
    executionGraph: input.executionGraph,
    runtime: input.runtime,
    isStreaming: input.isStreaming,
  }
}

export function chatDebugPaneConfigurationSlice(input: {
  goalMode: boolean
}): Pick<ChatDebugPaneState, 'goalMode'> {
  return {
    goalMode: input.goalMode,
  }
}

export function chatDebugPaneContextSlice(input: {
  lastContextUsageEstimate: LooseOptional<ChatRuntimeContextUsageEstimate>
  contextView: LooseOptional<ChatSessionContextView>
  contextViews: ChatSessionContextView[]
  retrievalIndexDiagnostics: LooseOptional<ChatContextRetrievalIndexDiagnostics>
}): Pick<
  ChatDebugPaneState,
  'lastContextUsageEstimate' | 'contextView' | 'contextViews' | 'retrievalIndexDiagnostics'
> {
  return {
    lastContextUsageEstimate: input.lastContextUsageEstimate,
    contextView: input.contextView,
    contextViews: input.contextViews,
    retrievalIndexDiagnostics: input.retrievalIndexDiagnostics,
  }
}

export function chatDebugPaneGovernanceSlice(input: {
  activeContextGovernanceReport: LooseOptional<ActiveContextGovernanceReport>
  pendingGovernanceSuggestionIds: string[]
  onApplyGovernanceDecision: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<any>
  onRestoreContextView?: (viewId: string) => void | Promise<any>
}): Pick<
  ChatDebugPaneState,
  | 'activeContextGovernanceReport'
  | 'pendingGovernanceSuggestionIds'
  | 'onApplyGovernanceDecision'
  | 'onRestoreContextView'
> {
  return {
    activeContextGovernanceReport: input.activeContextGovernanceReport,
    pendingGovernanceSuggestionIds: input.pendingGovernanceSuggestionIds,
    onApplyGovernanceDecision: input.onApplyGovernanceDecision,
    onRestoreContextView: input.onRestoreContextView,
  }
}

export interface ChatDebugPaneStateSlices {
  presentation: ReturnType<typeof chatDebugPanePresentationSlice>
  session: ReturnType<typeof chatDebugPaneSessionSlice>
  runtime: ReturnType<typeof chatDebugPaneRuntimeSlice>
  configuration: ReturnType<typeof chatDebugPaneConfigurationSlice>
  context: ReturnType<typeof chatDebugPaneContextSlice>
  governance: ReturnType<typeof chatDebugPaneGovernanceSlice>
}

export function buildChatDebugPaneState(slices: ChatDebugPaneStateSlices): ChatDebugPaneState {
  return {
    ...slices.presentation,
    ...slices.session,
    ...slices.runtime,
    ...slices.configuration,
    ...slices.context,
    ...slices.governance,
  }
}
