import { type ReactElement, useCallback, useEffect, useState } from 'react'
import { rendererIpc } from '@/ipc'

import type {
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
} from '@shared/types'
import { ChatDebugPane } from '@components/chat/panes/ChatDebugPane'
import type { ChatTurnContextSnapshot } from '@hooks/chat'

interface ChatDebugPaneSurfaceProps {
  sessionId: string
  open: boolean
  onOpenChange?: (open: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
  contextView?: ChatSessionContextView | null
  contextViews?: ChatSessionContextView[]
  onRestoreContextView?: (viewId: string) => void | Promise<unknown>
}

export function ChatDebugPaneSurface({
  sessionId,
  open,
  onOpenChange,
  turnContexts,
  contextView = null,
  contextViews = [],
  onRestoreContextView,
}: ChatDebugPaneSurfaceProps): ReactElement | null {
  const [retrievalIndexDiagnostics, setRetrievalIndexDiagnostics] =
    useState<ChatContextRetrievalIndexDiagnostics | null>(null)
  const [activeContextGovernanceReport, setActiveContextGovernanceReport] =
    useState<ActiveContextGovernanceReport | null>(null)
  const [pendingGovernanceSuggestionIds, setPendingGovernanceSuggestionIds] = useState<string[]>([])

  const refreshGovernanceReport = useCallback(async (): Promise<void> => {
    if (!rendererIpc.assessActiveContextGovernance) {
      setActiveContextGovernanceReport(null)
      return
    }

    const result = await rendererIpc.assessActiveContextGovernance({ sessionId })
    setActiveContextGovernanceReport(result.ok ? result.data : null)
  }, [sessionId])

  const applyGovernanceDecision = useCallback(
    async (
      suggestion: ActiveContextGovernanceSuggestion,
      decision: ActiveContextGovernanceDecision
    ): Promise<ActiveContextGovernanceApplyResult | null> => {
      if (!rendererIpc.applyActiveContextGovernance) {
        return null
      }

      setPendingGovernanceSuggestionIds((ids) => [...new Set([...ids, suggestion.id])])
      try {
        const result = await rendererIpc.applyActiveContextGovernance({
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
    if (!open || !rendererIpc.getChatContextRetrievalIndexDiagnostics) {
      setRetrievalIndexDiagnostics(null)
      return () => {
        active = false
      }
    }

    void rendererIpc.getChatContextRetrievalIndexDiagnostics(sessionId).then((result) => {
      if (!active) {
        return
      }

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

  return (
    <ChatDebugPane
      debug={{
        open,
        onOpenChange,
        turnContexts,
        contextView,
        contextViews,
        retrievalIndexDiagnostics,
        activeContextGovernanceReport,
        pendingGovernanceSuggestionIds,
        onApplyGovernanceDecision: applyGovernanceDecision,
        onRestoreContextView,
      }}
    />
  )
}
