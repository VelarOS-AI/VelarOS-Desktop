import { useMemo } from 'react'

import type { ChatRuntimeState, ChatTraceEvent, ChatTurnContextSnapshot } from '@/hooks/chat'

interface DebugSessionSnapshotInput {
  turnContexts: ChatTurnContextSnapshot[]
  trace: ChatTraceEvent[]
  runtime: ChatRuntimeState
  isStreaming: boolean
  goalMode: boolean
}

export type DebugSessionSnapshot = DebugSessionSnapshotInput

export function useDebugSessionSnapshot({
  turnContexts,
  trace,
  runtime,
  isStreaming,
  goalMode,
}: DebugSessionSnapshotInput): DebugSessionSnapshot {
  return useMemo(
    () => ({ turnContexts, trace, runtime, isStreaming, goalMode }),
    [goalMode, isStreaming, runtime, trace, turnContexts]
  )
}
