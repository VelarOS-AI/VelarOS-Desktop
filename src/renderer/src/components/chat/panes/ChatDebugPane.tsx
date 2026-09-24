import type {
  ChatSessionContextView,
  StreamExecutionGraphPayload,
} from '@velaros-ai/agent/protocol'
import type { ReactElement } from 'react'

import { ChatDebugPanel } from '@components/debug'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat'

export interface ChatDebugPaneState {
  open: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
  sessionId: string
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

interface ChatDebugPaneProps {
  debug: ChatDebugPaneState
}

export function ChatDebugPane({ debug }: ChatDebugPaneProps): Nullable<ReactElement> {
  if (!debug.open) return null

  return <ChatDebugPanel {...debug} showCloseButton={false} />
}
