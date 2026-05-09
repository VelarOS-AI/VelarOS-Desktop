import { useCallback, useEffect, useState } from 'react'
import type { AgentDeveloperContext, ChatMessage } from '@shared/types'
import type { ChatRuntimeState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  markWorkbenchActionRunDispatched,
  markWorkbenchActionRunFinished,
} from '@/features/workbench/models/actions/workbenchActionRuns'
import { buildWorkbenchActionRunResultEvidence } from '@/features/workbench/models/actions/workbenchActionResultEvidence'
import {
  takeWorkbenchChatDraftHandoff,
  WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY,
} from '@/features/workbench/models/actions/workbenchChatDraftHandoff'

interface UseWorkbenchChatActionBridgeOptions {
  messages: ChatMessage[]
  onDraftHandoff: (prompt: string) => void
  runtime: ChatRuntimeState
  sessionId: string
}

interface WorkbenchChatActionBridge {
  markActionRunDispatched: (actionRunId: string) => void
  pendingActionRunId: string | null
  pendingDeveloperContext: AgentDeveloperContext | null
  setPendingActionRunId: (actionRunId: string | null) => void
  setPendingDeveloperContext: (developerContext: AgentDeveloperContext | null) => void
}

export function useWorkbenchChatActionBridge({
  messages,
  onDraftHandoff,
  runtime,
  sessionId,
}: UseWorkbenchChatActionBridgeOptions): WorkbenchChatActionBridge {
  const [pendingActionRunId, setPendingActionRunId] = useState<string | null>(null)
  const [pendingDeveloperContext, setPendingDeveloperContext] =
    useState<AgentDeveloperContext | null>(null)
  const [activeActionRunId, setActiveActionRunId] = useState<string | null>(null)

  const consumeDraftHandoff = useCallback((): void => {
    const handoff = takeWorkbenchChatDraftHandoff()
    if (!handoff) {
      return
    }

    onDraftHandoff(handoff.prompt)
    setPendingActionRunId(handoff.actionRunId)
    setPendingDeveloperContext(handoff.developerContext)
  }, [onDraftHandoff])

  useEffect(() => {
    consumeDraftHandoff()
  }, [consumeDraftHandoff])

  useEffect(() => {
    const handleStorage = (event: StorageEvent): void => {
      if (event.key === WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY && event.newValue) {
        consumeDraftHandoff()
      }
    }

    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [consumeDraftHandoff])

  useEffect(() => {
    if (!activeActionRunId || !runtime.lastRunFinishedAt) {
      return
    }

    if (!['completed', 'failed', 'aborted', 'max-steps'].includes(runtime.status)) {
      return
    }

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
    pendingDeveloperContext,
    setPendingActionRunId,
    setPendingDeveloperContext,
  }
}
