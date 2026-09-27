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
  // @arch-guard:suspend code-style/prefer-meaningful-use-memo 理由：ChatDebugPanel 把 snapshot 放进 handleDownload 的 useCallback 依赖，会话未变时需要引用稳定。
  return useMemo(
    () => ({ turnContexts, trace, runtime, isStreaming, goalMode }),
    [goalMode, isStreaming, runtime, trace, turnContexts]
  )
}
