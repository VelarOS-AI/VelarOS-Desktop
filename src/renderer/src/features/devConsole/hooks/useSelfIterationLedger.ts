import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Result } from '@shared/result'
import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationEventRecord,
  SelfIterationLedgerChangedEvent,
  SelfIterationRunPhase,
  SelfIterationRunRecord,
  SelfIterationRunStatus,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
} from '@shared/types'
import { useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import {
  buildSelfIterationContinuationBrief,
  collectRecordedLedgerTraceIds,
  isTerminalSelfIterationRun,
  type LedgerRuntimePhase,
  type LedgerRuntimeStatus,
  type TraceEventLike,
} from './selfIterationLedger.pure'
import { useSelfIterationLedgerRuntimeSync } from './useSelfIterationLedgerRuntimeSync'

export interface SelfIterationLedgerInput {
  sessionId: string
  workspaceRoot: Nullable<string>
  runtimeStatus: LedgerRuntimeStatus
  runtimePhase: LedgerRuntimePhase
  trace: TraceEventLike[]
  scope?: SelfIterationSnapshotRequest['scope']
  syncRuntime?: boolean
}

export interface SelfIterationLedgerState {
  snapshot: Nullable<SelfIterationSnapshot>
  activeRun: Nullable<SelfIterationRunRecord>
  events: SelfIterationEventRecord[]
  isLoading: boolean
  isMutating: boolean
  error: Nullable<string>
  refresh: () => Promise<void>
  ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
  appendEvent: (
    input: Omit<SelfIterationEventRecord, 'id' | 'createdAt' | 'runId'>
  ) => Promise<Nullable<SelfIterationEventRecord>>
  updateRun: (input: {
    status?: SelfIterationRunStatus
    phase?: SelfIterationRunPhase
    currentStep?: string
    continuationBrief?: string
  }) => Promise<Nullable<SelfIterationRunRecord>>
  abortRun: (
    input?: Omit<SelfIterationAbortRunRequest, 'runId' | 'workspaceRoot'>
  ) => Promise<Nullable<SelfIterationAbortRunResult>>
}

function matchesLedgerChange(
  event: SelfIterationLedgerChangedEvent,
  input: Pick<SelfIterationLedgerInput, 'workspaceRoot' | 'sessionId' | 'scope'>
): boolean {
  return (
    event.workspaceRoot === input.workspaceRoot &&
    (input.scope === 'workspace' || event.sessionId === input.sessionId)
  )
}

export function useSelfIterationLedger({
  sessionId,
  workspaceRoot,
  runtimeStatus,
  runtimePhase,
  trace,
  scope = 'session',
  syncRuntime = true,
}: SelfIterationLedgerInput): SelfIterationLedgerState {
  const [snapshot, setSnapshot] = useState<Nullable<SelfIterationSnapshot>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const recordedTraceIdsRef = useRef<Set<string>>(new Set())
  const statusSyncRef = useRef<string>(null)

  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const activeRun = (toNullable(snapshot?.activeRun))
  const events = snapshot?.events ?? []

  const fetchLedgerSnapshot = useCallback(
    async (runId?: string): Promise<Nullable<SelfIterationSnapshot>> => {
      if (!workspaceRoot) {
        return null
      }

      return Result.unwrap(
        await rendererIpc.selfIteration.getSelfIterationSnapshot({
          sessionId,
          workspaceRoot,
          runId,
          eventLimit: 120,
          runLimit: 10,
          scope,
        })
      )
    },
    [scope, sessionId, workspaceRoot]
  )

  const applyLedgerSnapshot = useMemoizedFn((next: Nullable<SelfIterationSnapshot>) => {
    setSnapshot(next)
    recordedTraceIdsRef.current = next ? collectRecordedLedgerTraceIds(next.events) : new Set()
  })

  const loadSnapshot = useCallback(
    async (runId?: string): Promise<Nullable<SelfIterationSnapshot>> => {
      const next = await fetchLedgerSnapshot(runId)
      applyLedgerSnapshot(next)
      return next
    },
    [applyLedgerSnapshot, fetchLedgerSnapshot]
  )

  const refresh = useCallback(async (): Promise<void> => {
    if (!workspaceRoot) {
      abandonInFlightRequests()
      applyLedgerSnapshot(null)
      setError(null)
      setIsLoading(false)
      return
    }

    const gen = start()
    try {
      setIsLoading(true)
      setError(null)
      const refreshRunId = scope === 'session' ? activeRun?.id : undefined
      const next = await fetchLedgerSnapshot(refreshRunId)
      if (!isActive(gen)) {
        return
      }
      applyLedgerSnapshot(next)
    } catch (nextError) {
      if (!isActive(gen)) {
        return
      }
      setError(nextError instanceof Error ? nextError.message : 'Failed to load ledger')
    } finally {
      completeIfActive(gen, () => setIsLoading(false))
    }
  }, [
    abandonInFlightRequests,
    activeRun?.id,
    applyLedgerSnapshot,
    completeIfActive,
    fetchLedgerSnapshot,
    isActive,
    scope,
    start,
    workspaceRoot,
  ])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!workspaceRoot) return undefined

    return rendererIpc.selfIteration.onSelfIterationLedgerChanged((event) => {
      if (matchesLedgerChange(event, { workspaceRoot, sessionId, scope })) {
        void loadSnapshot(event.runId)
      }
    })
  }, [loadSnapshot, scope, sessionId, workspaceRoot])

  const appendEvent = useCallback<SelfIterationLedgerState['appendEvent']>(
    async (input) => {
      if (!activeRun) {
        return null
      }

      const event = Result.unwrap(
        await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: activeRun.id,
          kind: input.kind,
          title: input.title,
          summary: input.summary,
          payload: input.payload,
        })
      )

      setSnapshot((current) =>
        current
          ? {
              ...current,
              events: [event, ...current.events].slice(0, 120),
            }
          : current
      )
      return event
    },
    [activeRun]
  )

  const ensureRun = useCallback(
    async (objective: string): Promise<SelfIterationRunRecord> => {
      if (!workspaceRoot) {
        throw new RendererError('Development workspace is unavailable.')
      }

      try {
        setIsMutating(true)
        setError(null)
        const reusableRun = activeRun && !isTerminalSelfIterationRun(activeRun) ? activeRun : null
        const run =
          reusableRun ??
          Result.unwrap(
            await rendererIpc.selfIteration.createSelfIterationRun({
              sessionId,
              workspaceRoot,
              objective,
            })
          )

        await rendererIpc.selfIteration.updateSelfIterationRun({
          runId: run.id,
          status: 'running',
          phase: 'discover',
          currentStep: objective,
          continuationBrief: buildSelfIterationContinuationBrief(run, trace, objective),
        })
        await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: run.id,
          kind: 'user-command',
          title: 'User command',
          summary: objective,
          payload: {
            objective,
          },
        })
        const nextSnapshot = await loadSnapshot(run.id)
        return nextSnapshot?.activeRun ?? run
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : 'Failed to create run')
        throw nextError
      } finally {
        setIsMutating(false)
      }
    },
    [activeRun, loadSnapshot, sessionId, trace, workspaceRoot]
  )

  const updateRun = useCallback<SelfIterationLedgerState['updateRun']>(
    async (input) => {
      if (!activeRun) {
        return null
      }

      const updated = Result.unwrap(
        await rendererIpc.selfIteration.updateSelfIterationRun({
          runId: activeRun.id,
          ...input,
        })
      )

      setSnapshot((current) =>
        current
          ? {
              ...current,
              activeRun: updated,
              recentRuns: [updated, ...current.recentRuns.filter((run) => run.id !== updated.id)],
            }
          : current
      )
      return updated
    },
    [activeRun]
  )

  const abortRun = useCallback<SelfIterationLedgerState['abortRun']>(
    async (input = {}) => {
      if (!activeRun || !workspaceRoot) {
        return null
      }

      try {
        setIsMutating(true)
        setError(null)
        const result = Result.unwrap(
          await rendererIpc.selfIteration.abortSelfIterationRun({
            runId: activeRun.id,
            workspaceRoot,
            ...input,
          })
        )

        setSnapshot((current) =>
          current
            ? {
                ...current,
                activeRun: result.run,
                recentRuns: [
                  result.run,
                  ...current.recentRuns.filter((run) => run.id !== result.run.id),
                ],
                events: result.event
                  ? [result.event, ...current.events].slice(0, 120)
                  : current.events,
              }
            : current
        )
        return result
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : 'Failed to abort run')
        throw nextError
      } finally {
        setIsMutating(false)
      }
    },
    [activeRun, workspaceRoot]
  )

  useSelfIterationLedgerRuntimeSync({
    activeRun: syncRuntime ? activeRun : null,
    runtimeStatus,
    runtimePhase,
    trace,
    recordedTraceIdsRef,
    statusSyncRef,
    updateRun,
    loadSnapshot,
  })

  return useMemo(
    () => ({
      snapshot,
      activeRun,
      events,
      isLoading,
      isMutating,
      error,
      refresh,
      ensureRun,
      appendEvent,
      abortRun,
      updateRun,
    }),
    [
      abortRun,
      activeRun,
      appendEvent,
      ensureRun,
      error,
      events,
      isLoading,
      isMutating,
      refresh,
      snapshot,
      updateRun,
    ]
  )
}
