import { useCallback, useEffect, useState } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
} from '@shared/types'
import { rendererIpc } from '@/ipc'

type ActiveContextGovernanceApplyResult = Awaited<
  ReturnType<typeof rendererIpc.chat.applyActiveContextGovernance>
>
type ActiveContextGovernanceApplyData = Extract<
  ActiveContextGovernanceApplyResult,
  { ok: true }
>['data']

export interface ChatDebugPaneModel {
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport: Nullable<ActiveContextGovernanceReport>
  pendingGovernanceSuggestionIds: string[]
  applyGovernanceDecision: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => Promise<Nullable<ActiveContextGovernanceApplyData>>
}

export function useChatDebugPaneModel({
  open,
  sessionId,
}: {
  open: boolean
  sessionId: string
}): ChatDebugPaneModel {
  const [retrievalIndexDiagnostics, setRetrievalIndexDiagnostics] =
    useState<Nullable<ChatContextRetrievalIndexDiagnostics>>(null)
  const [activeContextGovernanceReport, setActiveContextGovernanceReport] =
    useState<Nullable<ActiveContextGovernanceReport>>(null)
  const [pendingGovernanceSuggestionIds, setPendingGovernanceSuggestionIds] = useState<string[]>([])

  const refreshGovernanceReport = useCallback(async (): Promise<void> => {
    const result = await rendererIpc.chat.assessActiveContextGovernance({ sessionId })
    setActiveContextGovernanceReport(result.ok ? result.data : null)
  }, [sessionId])

  const applyGovernanceDecision = useCallback(
    async (
      suggestion: ActiveContextGovernanceSuggestion,
      decision: ActiveContextGovernanceDecision
    ) => {
      setPendingGovernanceSuggestionIds((ids) => [...new Set([...ids, suggestion.id])])
      try {
        const result = await rendererIpc.chat.applyActiveContextGovernance({
          sessionId,
          suggestionId: suggestion.id,
          artifactId: suggestion.artifactId,
          action: suggestion.action,
          decision,
        })
        if (result.ok) {
          setActiveContextGovernanceReport(result.data.report)
          return result.data
        }
        await refreshGovernanceReport()
        return null
      } finally {
        setPendingGovernanceSuggestionIds((ids) => ids.filter((id) => id !== suggestion.id))
      }
    },
    [refreshGovernanceReport, sessionId]
  )

  useEffect(() => {
    let active = true
    if (!open) {
      setRetrievalIndexDiagnostics(null)
      return () => {
        active = false
      }
    }

    void rendererIpc.chat.getChatContextRetrievalIndexDiagnostics(sessionId).then((result) => {
      if (!active) return

      setRetrievalIndexDiagnostics(result.ok ? result.data : null)
    })

    return () => {
      active = false
    }
  }, [open, sessionId])

  useEffect(() => {
    if (!open) {
      setActiveContextGovernanceReport(null)
      return
    }

    void refreshGovernanceReport()
  }, [open, refreshGovernanceReport])

  return {
    retrievalIndexDiagnostics,
    activeContextGovernanceReport,
    pendingGovernanceSuggestionIds,
    applyGovernanceDecision,
  }
}
