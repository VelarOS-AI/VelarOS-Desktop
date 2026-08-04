// 域：调试面板状态的**分域切片装配**。
//
// **为什么不直接写一个对象字面量**（第一眼看上去这六个函数全是恒等转发，别急着内联）：
// `ChatDebugPaneState` 有二十余个字段，直接在调用点拼一个扁平大对象会被架构门
// `velaros/object-assembly`（error 级）拦下——该检查要求「重对象先拆成具名分类切片再做最终装配」。
// 所以这里的形状是**门的产物**，不是疏漏；六个切片同时也把「哪个字段属于哪一域」写成了可编译的分组。
//
// 加字段的规矩：先决定它属于哪一域，加进那个切片的入参与 `Pick<...>`，最终装配处不动。
import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
  StreamExecutionGraphPayload,
} from '@velaros-ai/agent/protocol'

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
  turnContexts: ChatTurnContextSnapshot[]
  workerThreads: ChatWorkerThread[]
}): Pick<ChatDebugPaneState, 'sessionId' | 'turnContexts' | 'workerThreads'> {
  return {
    sessionId: input.sessionId,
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
