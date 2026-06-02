import { useCallback, useEffect, useState } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
} from '@shared/types'
import { ChatDebugPane } from '@components/chat/panes/ChatDebugPane'
import type { ChatRuntimeContextUsageEstimate, ChatTurnContextSnapshot } from '@hooks/chat'
import { rendererIpc } from '@/ipc'

interface ChatDebugPaneSurfaceProps {
  sessionId: string
  open: boolean
  onOpenChange?: (open: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
  lastContextUsageEstimate?: Nullable<ChatRuntimeContextUsageEstimate>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  onRestoreContextView?: (viewId: string) => void | Promise<any>
}

export function ChatDebugPaneSurface({
  sessionId,
  open,
  onOpenChange,
  turnContexts,
  lastContextUsageEstimate = null,
  contextView = null,
  contextViews = [],
  onRestoreContextView,
}: ChatDebugPaneSurfaceProps) {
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
        lastContextUsageEstimate,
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
