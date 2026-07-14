import { useCallback, useEffect, useState } from 'react'

import type { AgentDeveloperContext, AgentSurfaceId, ChatMessage } from '@velaros/core/types'

import type { ChatRuntimeState } from '@hooks/chat/runtime/models/chatTypes'
import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'
import { buildWorkbenchActionRunResultEvidence } from '@/features/workbench/models/actions/workbenchActionResultEvidence'
import {
  markWorkbenchActionRunDispatched,
  markWorkbenchActionRunFinished,
} from '@/features/workbench/models/actions/workbenchActionRuns'
import {
  takeWorkbenchChatDraftHandoff,
  WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY,
  type WorkbenchChatDraftHandoff,
} from '@/features/workbench/models/actions/workbenchChatDraftHandoff'

interface UseWorkbenchChatActionBridgeOptions {
  messages: ChatMessage[]
  onDraftHandoff: (prompt: string) => void
  onScopedDraftHandoff?: (handoff: WorkbenchChatDraftHandoff) => boolean
  runtime: ChatRuntimeState
  sessionId: string
}

interface WorkbenchChatActionBridge {
  markActionRunDispatched: (actionRunId: string) => void
  pendingActionRunId: Nullable<string>
  pendingAgentSurfaceId: Nullable<AgentSurfaceId>
  pendingDeveloperContext: Nullable<AgentDeveloperContext>
  setPendingActionRunId: (actionRunId: Nullable<string>) => void
  setPendingAgentSurfaceId: (agentSurfaceId: Nullable<AgentSurfaceId>) => void
  setPendingDeveloperContext: (developerContext: Nullable<AgentDeveloperContext>) => void
}

export function useWorkbenchChatActionBridge({
  messages,
  onDraftHandoff,
  onScopedDraftHandoff,
  runtime,
  sessionId,
}: UseWorkbenchChatActionBridgeOptions): WorkbenchChatActionBridge {
  const [pendingActionRunId, setPendingActionRunId] = useState<Nullable<string>>(null)
  const [pendingAgentSurfaceId, setPendingAgentSurfaceId] =
    useState<Nullable<AgentSurfaceId>>(null)
  const [pendingDeveloperContext, setPendingDeveloperContext] =
    useState<Nullable<AgentDeveloperContext>>(null)
  const [activeActionRunId, setActiveActionRunId] = useState<Nullable<string>>(null)
  const onDraftHandoffLatest = useLatest(onDraftHandoff)
  const onScopedDraftHandoffLatest = useLatest(onScopedDraftHandoff)

  const consumeDraftHandoff = useCallback((): void => {
    const handoff = takeWorkbenchChatDraftHandoff()
    if (!handoff) return

    if (handoff.projectRoot && onScopedDraftHandoffLatest.current?.(handoff)) return

    onDraftHandoffLatest.current(handoff.prompt)
    setPendingActionRunId(handoff.actionRunId)
    setPendingAgentSurfaceId(handoff.agentSurfaceId)
    setPendingDeveloperContext(handoff.developerContext)
  }, [])

  useEffect(() => {
    consumeDraftHandoff()
  }, [consumeDraftHandoff])

  const handleWorkbenchChatDraftStorage = useMemoizedFn((event: StorageEvent): void => {
    if (event.key === WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY && event.newValue) {
      consumeDraftHandoff()
    }
  })

  useEventListener('storage', handleWorkbenchChatDraftStorage)

  useEffect(() => {
    if (!activeActionRunId || !runtime.lastRunFinishedAt) return

    if (!['completed', 'failed', 'aborted'].includes(runtime.status)) return

    const latestAssistantMessage = [...messages]
      .reverse()
      .find((message) => message.role === 'assistant')
    const isCompleted = runtime.status === 'completed'
    const resultEvidence = buildWorkbenchActionRunResultEvidence(
      latestAssistantMessage,
      runtime.lastError
    )
    markWorkbenchActionRunFinished(activeActionRunId, {
      status: isCompleted ? 'completed' : 'failed',
      resultStatus: runtime.status,
      resultSummary: resultEvidence.resultSummary,
      resultDetails: resultEvidence.resultDetails,
      changedFiles: resultEvidence.changedFiles,
      verificationEvidence: resultEvidence.verificationEvidence,
    })
    setActiveActionRunId(null)
  }, [
    activeActionRunId,
    messages,
    runtime.lastError,
    runtime.lastRunFinishedAt,
    runtime.status,
  ])

  const markActionRunDispatched = useCallback((actionRunId: string): void => {
    markWorkbenchActionRunDispatched(actionRunId, sessionId)
    setActiveActionRunId(actionRunId)
  }, [sessionId])

  return {
    markActionRunDispatched,
    pendingActionRunId,
    pendingAgentSurfaceId,
    pendingDeveloperContext,
    setPendingActionRunId,
    setPendingAgentSurfaceId,
    setPendingDeveloperContext,
  }
}
