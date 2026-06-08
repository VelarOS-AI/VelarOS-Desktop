import { useMemo } from 'react'

import type { RunProfileSelectionId, StreamExecutionGraphPayload } from '@velaros/core/types'
import type {
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from '@hooks/chat'

export interface DebugSessionSnapshotInput {
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph: Nullable<StreamExecutionGraphPayload>
  trace: ChatTraceEvent[]
  runtime: ChatRuntimeState
  autoMemoryEnabled: boolean
  isStreaming: boolean
  runProfile: RunProfileSelectionId
  goalMode: boolean
}

export interface DebugSessionSnapshot extends DebugSessionSnapshotInput {
  latestTurnContext: Nullable<ChatTurnContextSnapshot>
  memoryEvidenceCount: number
  toolTraceCount: number
  executionTaskCount: number
}

function resolveLatestTurnContextForPrompt(
  turnContexts: ChatTurnContextSnapshot[]
): Nullable<ChatTurnContextSnapshot> {
  for (let index = turnContexts.length - 1; index >= 0; index -= 1) {
    const snapshot = turnContexts[index]
    if (snapshot.systemPrompt?.trim()) return snapshot
  }

  return turnContexts.last ?? null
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
    }
  }, [input])
}
