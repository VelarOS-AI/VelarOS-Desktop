import { useMemo } from 'react'
import type { StreamExecutionGraphPayload } from '@velaros-ai/agent/protocol'
import { last,toNullable } from '@velaros-ai/core'

import type {
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat'

export interface DebugSessionSnapshotInput {
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph: Nullable<StreamExecutionGraphPayload>
  trace: ChatTraceEvent[]
  workerThreads: ChatWorkerThread[]
  runtime: ChatRuntimeState
  isStreaming: boolean
  goalMode: boolean
}

export interface DebugSessionSnapshot extends DebugSessionSnapshotInput {
  latestTurnContext: Nullable<ChatTurnContextSnapshot>
  memoryEvidenceCount: number
  toolTraceCount: number
  executionTaskCount: number
  workerThreadCount: number
  workerThreadMessageCount: number
}

function resolveLatestTurnContextForPrompt(
  turnContexts: ChatTurnContextSnapshot[]
): Nullable<ChatTurnContextSnapshot> {
  for (let index = turnContexts.length - 1; index >= 0; index -= 1) {
    const snapshot = turnContexts[index]
    if (snapshot.systemPrompt?.trim()) return snapshot
  }

  return toNullable(last(turnContexts))
}

export function useDebugSessionSnapshot(input: DebugSessionSnapshotInput): DebugSessionSnapshot {
  return useMemo(() => {
    const latestTurnContext = resolveLatestTurnContextForPrompt(input.turnContexts)

    return {
      ...input,
      latestTurnContext,
      memoryEvidenceCount: input.runtime.evidenceLedger?.length ?? 0,
      toolTraceCount: input.trace.filter(
        (event) => event.kind === 'tool-start' || event.kind === 'tool-finish'
      ).length,
      executionTaskCount: input.executionGraph?.tasks.length ?? 0,
      workerThreadCount: input.workerThreads.length,
      workerThreadMessageCount: input.workerThreads.reduce(
        (total, thread) => total + thread.messages.length,
        0
      ),
    }
  }, [input])
}
