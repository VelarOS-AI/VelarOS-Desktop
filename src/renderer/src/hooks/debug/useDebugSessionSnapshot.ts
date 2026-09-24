import { useMemo } from 'react'
import { toNullable } from '@velaros-ai/core'

import type { ChatRuntimeState, ChatTraceEvent, ChatTurnContextSnapshot } from '@hooks/chat'

interface DebugSessionSnapshotInput {
  turnContexts: ChatTurnContextSnapshot[]
  trace: ChatTraceEvent[]
  runtime: ChatRuntimeState
  isStreaming: boolean
  goalMode: boolean
}

export interface DebugSessionSnapshot extends DebugSessionSnapshotInput {
  /** 最近一次封存的模型请求；升级前的会话只有旧内核的回合上下文，没有这一项。 */
  latestRequest: Nullable<NonNullable<ChatTurnContextSnapshot['requestSnapshot']>>
}

export function useDebugSessionSnapshot({
  turnContexts,
  trace,
  runtime,
  isStreaming,
  goalMode,
}: DebugSessionSnapshotInput): DebugSessionSnapshot {
  return useMemo(
    () => ({
      turnContexts,
      trace,
      runtime,
      isStreaming,
      goalMode,
      latestRequest: toNullable(
        turnContexts.findLast((context) => !!context.requestSnapshot)?.requestSnapshot
      ),
    }),
    [goalMode, isStreaming, runtime, trace, turnContexts]
  )
}
