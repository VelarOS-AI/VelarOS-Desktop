import { useCallback, useEffect, useState } from 'react'
import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceOptions,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
} from '@velaros-ai/agent/protocol'

import {
  type ActiveContextGovernanceApplyData,
  applyActiveContextGovernance,
  assessActiveContextGovernance,
  getChatContextRetrievalIndexDiagnostics,
} from '@hooks/chat/runtime/ipc/chatDebugIpcEffects'

export type { ActiveContextGovernanceApplyData }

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
  workspaceRoot,
}: {
  open: boolean
  sessionId: string
  workspaceRoot?: LooseOptional<string>
}): ChatDebugPaneModel {
  const [retrievalIndexDiagnostics, setRetrievalIndexDiagnostics] =
    useState<Nullable<ChatContextRetrievalIndexDiagnostics>>(null)
  const [activeContextGovernanceReport, setActiveContextGovernanceReport] =
    useState<Nullable<ActiveContextGovernanceReport>>(null)
  const [pendingGovernanceSuggestionIds, setPendingGovernanceSuggestionIds] = useState<string[]>([])
  const buildGovernanceOptions = useCallback((): ActiveContextGovernanceOptions | undefined => {
    const normalizedWorkspaceRoot = workspaceRoot?.trim()
    if (!normalizedWorkspaceRoot) return undefined
    return { resourceId: normalizedWorkspaceRoot }
  }, [workspaceRoot])

  const refreshGovernanceReport = useCallback(async (): Promise<void> => {
    setActiveContextGovernanceReport(
      await assessActiveContextGovernance(sessionId, buildGovernanceOptions())
    )
  }, [buildGovernanceOptions, sessionId])

  const applyGovernanceDecision = useCallback(
    async (
      suggestion: ActiveContextGovernanceSuggestion,
      decision: ActiveContextGovernanceDecision
    ) => {
      setPendingGovernanceSuggestionIds((ids) => [...new Set([...ids, suggestion.id])])
      try {
        const result = await applyActiveContextGovernance({
          sessionId,
          suggestion,
          decision,
          options: buildGovernanceOptions(),
        })
        if (result.ok) {
          setActiveContextGovernanceReport(result.data.report)
          return result.data
        }
        setActiveContextGovernanceReport(result.report)
        return null
      } finally {
        setPendingGovernanceSuggestionIds((ids) => ids.filter((id) => id !== suggestion.id))
      }
    },
    [buildGovernanceOptions, sessionId]
  )

  useEffect(() => {
    let active = true
    if (!open) {
      setRetrievalIndexDiagnostics(null)
      return () => {
        active = false
      }
    }

    void getChatContextRetrievalIndexDiagnostics(sessionId).then((data) => {
      if (!active) return
      setRetrievalIndexDiagnostics(data)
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
