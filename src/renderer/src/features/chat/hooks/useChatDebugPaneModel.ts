import { useCallback, useEffect, useState } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceOptions,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatWorkspaceCrewDebugScope,
} from '@velaros/core/types'

import {
  type ActiveContextGovernanceApplyData,
  applyActiveContextGovernance,
  assessActiveContextGovernance,
  cancelWorkspaceCrewInstance,
  clearWorkspaceCrewSession as clearWorkspaceCrewSessionWithMain,
  getChatContextRetrievalIndexDiagnostics,
  getWorkspaceCrewDebugSnapshot,
  reconcileWorkspaceCrewSession,
  retryWorkspaceCrewEnvelope as retryWorkspaceCrewEnvelopeWithMain,
} from '@hooks/chat/runtime/ipc/chatDebugIpcEffects'
import {
  createWorkspaceCrewDebugSelectionKey,
  getSelectedWorkspaceCrewDebugScope,
  selectWorkspaceCrewDebugScopeForSession,
  subscribeWorkspaceCrewDebugScopeSelection,
} from '@/features/chat/crew-debug/crewDebugSelectionStore'
import type { CrewDebugSnapshot } from '@/features/chat/crew-debug/crewDebugTypes'
import { filterCrewDebugSnapshotForWorkspaceRoot } from '@/features/chat/crew-debug/filterCrewDebugSnapshotForWorkspace.pure'

export type { ActiveContextGovernanceApplyData }

export interface ChatDebugPaneModel {
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics>
  workspaceCrewDebugSnapshot: Nullable<Record<string, unknown>>
  selectedWorkspaceCrewDebugScope: ChatWorkspaceCrewDebugScope
  selectWorkspaceCrewDebugScope: (scope: ChatWorkspaceCrewDebugScope) => void
  stoppingWorkspaceCrewInstanceIds: string[]
  stopWorkspaceCrewInstance: (instanceId: string) => Promise<void>
  retryingWorkspaceCrewEnvelopeIds: string[]
  retryWorkspaceCrewEnvelope: (envelopeId: string) => Promise<void>
  recoveringWorkspaceCrewSession: boolean
  clearingWorkspaceCrewSession: boolean
  recoverWorkspaceCrewSession: () => Promise<void>
  clearWorkspaceCrewSession: () => Promise<void>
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
  workspaceContextId,
  workspaceRoot,
}: {
  open: boolean
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  workspaceRoot?: LooseOptional<string>
}): ChatDebugPaneModel {
  const [retrievalIndexDiagnostics, setRetrievalIndexDiagnostics] =
    useState<Nullable<ChatContextRetrievalIndexDiagnostics>>(null)
  const [workspaceCrewDebugSnapshot, setWorkspaceCrewDebugSnapshot] =
    useState<Nullable<Record<string, unknown>>>(null)
  const [selectedWorkspaceCrewDebugScope, setSelectedWorkspaceCrewDebugScope] =
    useState<ChatWorkspaceCrewDebugScope>(() =>
      getSelectedWorkspaceCrewDebugScope(sessionId, workspaceContextId)
    )
  const [stoppingWorkspaceCrewInstanceIds, setStoppingWorkspaceCrewInstanceIds] = useState<
    string[]
  >([])
  const [retryingWorkspaceCrewEnvelopeIds, setRetryingWorkspaceCrewEnvelopeIds] = useState<
    string[]
  >([])
  const [recoveringWorkspaceCrewSession, setRecoveringWorkspaceCrewSession] = useState(false)
  const [clearingWorkspaceCrewSession, setClearingWorkspaceCrewSession] = useState(false)
  const [activeContextGovernanceReport, setActiveContextGovernanceReport] =
    useState<Nullable<ActiveContextGovernanceReport>>(null)
  const [pendingGovernanceSuggestionIds, setPendingGovernanceSuggestionIds] = useState<string[]>([])
  const buildGovernanceOptions = useCallback((): ActiveContextGovernanceOptions | undefined => {
    const normalizedWorkspaceRoot = workspaceRoot?.trim()
    if (!normalizedWorkspaceRoot) return undefined
    return { workspaceRoot: normalizedWorkspaceRoot }
  }, [workspaceRoot])
  const scopeWorkspaceCrewDebugSnapshot = useCallback(
    (snapshot: Nullable<Record<string, unknown>>): Nullable<Record<string, unknown>> => {
      if (!snapshot) return null
      return filterCrewDebugSnapshotForWorkspaceRoot(
        snapshot as unknown as CrewDebugSnapshot,
        workspaceRoot
      ) as unknown as Record<string, unknown>
    },
    [workspaceRoot]
  )

  const refreshWorkspaceCrewDebugSnapshot = useCallback(async (): Promise<void> => {
    setWorkspaceCrewDebugSnapshot(
      scopeWorkspaceCrewDebugSnapshot(
        await getWorkspaceCrewDebugSnapshot(sessionId, selectedWorkspaceCrewDebugScope)
      )
    )
  }, [scopeWorkspaceCrewDebugSnapshot, selectedWorkspaceCrewDebugScope, sessionId])

  const selectWorkspaceCrewDebugScope = useCallback(
    (scope: ChatWorkspaceCrewDebugScope): void => {
      selectWorkspaceCrewDebugScopeForSession(sessionId, workspaceContextId, scope)
    },
    [sessionId, workspaceContextId]
  )

  const stopWorkspaceCrewInstance = useCallback(
    async (instanceId: string): Promise<void> => {
      setStoppingWorkspaceCrewInstanceIds((ids) => [...new Set([...ids, instanceId])])
      try {
        await cancelWorkspaceCrewInstance({
          sessionId,
          instanceId,
          reason: 'Stopped from the crew debug pane.',
        })
        await refreshWorkspaceCrewDebugSnapshot()
      } finally {
        setStoppingWorkspaceCrewInstanceIds((ids) => ids.filter((id) => id !== instanceId))
      }
    },
    [refreshWorkspaceCrewDebugSnapshot, sessionId]
  )

  const retryWorkspaceCrewEnvelope = useCallback(
    async (envelopeId: string): Promise<void> => {
      setRetryingWorkspaceCrewEnvelopeIds((ids) => [...new Set([...ids, envelopeId])])
      try {
        const retryResult = await retryWorkspaceCrewEnvelopeWithMain({
          sessionId,
          envelopeId,
          reason: 'Retried from the crew debug pane.',
        })
        const retryEnvelopeId = retryResult?.envelopeId
        if (isNonBlankString(retryEnvelopeId)) {
          const retryScope: ChatWorkspaceCrewDebugScope = {
            kind: 'envelope',
            envelopeId: retryEnvelopeId,
          }
          selectWorkspaceCrewDebugScopeForSession(sessionId, workspaceContextId, retryScope)
          setWorkspaceCrewDebugSnapshot(
            scopeWorkspaceCrewDebugSnapshot(
              await getWorkspaceCrewDebugSnapshot(sessionId, retryScope)
            )
          )
          return
        }
        await refreshWorkspaceCrewDebugSnapshot()
      } finally {
        setRetryingWorkspaceCrewEnvelopeIds((ids) => ids.filter((id) => id !== envelopeId))
      }
    },
    [
      refreshWorkspaceCrewDebugSnapshot,
      scopeWorkspaceCrewDebugSnapshot,
      sessionId,
      workspaceContextId,
    ]
  )

  const recoverWorkspaceCrewSession = useCallback(async (): Promise<void> => {
    setRecoveringWorkspaceCrewSession(true)
    try {
      await reconcileWorkspaceCrewSession({
        sessionId,
        reason: 'Recovered from the crew debug pane.',
      })
      await refreshWorkspaceCrewDebugSnapshot()
    } finally {
      setRecoveringWorkspaceCrewSession(false)
    }
  }, [refreshWorkspaceCrewDebugSnapshot, sessionId])

  const clearWorkspaceCrewSession = useCallback(async (): Promise<void> => {
    setClearingWorkspaceCrewSession(true)
    try {
      await clearWorkspaceCrewSessionWithMain({
        sessionId,
        reason: 'Cleared from the crew debug pane.',
      })
      selectWorkspaceCrewDebugScopeForSession(sessionId, workspaceContextId, { kind: 'crew' })
      setWorkspaceCrewDebugSnapshot(null)
    } finally {
      setClearingWorkspaceCrewSession(false)
    }
  }, [sessionId, workspaceContextId])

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
      setWorkspaceCrewDebugSnapshot(null)
      return () => {
        active = false
      }
    }

    void getChatContextRetrievalIndexDiagnostics(sessionId, workspaceContextId).then((data) => {
      if (!active) return
      setRetrievalIndexDiagnostics(data)
    })
    void getWorkspaceCrewDebugSnapshot(sessionId, selectedWorkspaceCrewDebugScope).then((data) => {
      if (!active) return
      setWorkspaceCrewDebugSnapshot(scopeWorkspaceCrewDebugSnapshot(data))
    })

    return () => {
      active = false
    }
  }, [
    open,
    scopeWorkspaceCrewDebugSnapshot,
    selectedWorkspaceCrewDebugScope,
    sessionId,
    workspaceContextId,
  ])

  useEffect(() => {
    setSelectedWorkspaceCrewDebugScope(getSelectedWorkspaceCrewDebugScope(sessionId, workspaceContextId))
  }, [sessionId, workspaceContextId])

  useEffect(() => subscribeWorkspaceCrewDebugScopeSelection((selection) => {
      const expectedKey = createWorkspaceCrewDebugSelectionKey(sessionId, workspaceContextId)
      const selectionKey = createWorkspaceCrewDebugSelectionKey(
        selection.sessionId,
        selection.workspaceContextId
      )
      if (selectionKey !== expectedKey) return
      setSelectedWorkspaceCrewDebugScope(selection.scope)
    }), [sessionId, workspaceContextId])

  useEffect(() => {
    if (!open) {
      setActiveContextGovernanceReport(null)
      return
    }

    void refreshGovernanceReport()
  }, [open, refreshGovernanceReport])

  return {
    retrievalIndexDiagnostics,
    workspaceCrewDebugSnapshot,
    selectedWorkspaceCrewDebugScope,
    selectWorkspaceCrewDebugScope,
    stoppingWorkspaceCrewInstanceIds,
    stopWorkspaceCrewInstance,
    retryingWorkspaceCrewEnvelopeIds,
    retryWorkspaceCrewEnvelope,
    recoveringWorkspaceCrewSession,
    clearingWorkspaceCrewSession,
    recoverWorkspaceCrewSession,
    clearWorkspaceCrewSession,
    activeContextGovernanceReport,
    pendingGovernanceSuggestionIds,
    applyGovernanceDecision,
  }
}
