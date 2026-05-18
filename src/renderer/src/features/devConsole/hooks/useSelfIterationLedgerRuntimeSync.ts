import { type MutableRefObject,useEffect } from 'react'

import type {
  SelfIterationRunPhase,
  SelfIterationRunRecord,
  SelfIterationRunStatus,
  SelfIterationSnapshot,
} from '@shared/types'
import { rendererIpc } from '@/ipc'

import {
  buildSelfIterationContinuationBrief,
  isTerminalSelfIterationRun,
  type LedgerRuntimePhase,
  type LedgerRuntimeStatus,
  mapLedgerRuntimePhase,
  mapLedgerRuntimeStatus,
  type TraceEventLike,
} from './selfIterationLedger.pure'

interface UseSelfIterationLedgerRuntimeSyncOptions {
  activeRun: Nullable<SelfIterationRunRecord>
  runtimeStatus: LedgerRuntimeStatus
  runtimePhase: LedgerRuntimePhase
  trace: TraceEventLike[]
  recordedTraceIdsRef: MutableRefObject<Set<string>>
  statusSyncRef: MutableRefObject<Nullable<string>>
  updateRun: (input: {
    status?: SelfIterationRunStatus
    phase?: SelfIterationRunPhase
    currentStep?: string
    continuationBrief?: string
  }) => Promise<Nullable<SelfIterationRunRecord>>
  loadSnapshot: (runId?: string) => Promise<Nullable<SelfIterationSnapshot>>
}

/**
 * Mirrors live runtime phase/status into the persisted run row and tails new trace rows into ledger events.
 */
export function useSelfIterationLedgerRuntimeSync({
  activeRun,
  runtimeStatus,
  runtimePhase,
  trace,
  recordedTraceIdsRef,
  statusSyncRef,
  updateRun,
  loadSnapshot,
}: UseSelfIterationLedgerRuntimeSyncOptions): void {
  useEffect(() => {
    if (!activeRun || isTerminalSelfIterationRun(activeRun)) {
      return
    }

    const nextStatus = mapLedgerRuntimeStatus(runtimeStatus)
    const nextPhase = mapLedgerRuntimePhase(runtimePhase)
    if (!nextStatus && !nextPhase) {
      return
    }

    const resolvedStatus = nextStatus ?? activeRun.status
    const resolvedPhase = nextPhase ?? activeRun.phase
    const syncKey = `${activeRun.id}:${resolvedStatus}:${resolvedPhase}:${runtimeStatus}`
    if (statusSyncRef.current === syncKey) {
      return
    }

    statusSyncRef.current = syncKey
    void updateRun({
      status: resolvedStatus,
      phase: resolvedPhase,
      currentStep: runtimeStatus === 'idle' ? activeRun.currentStep : runtimeStatus,
      continuationBrief: buildSelfIterationContinuationBrief(
        {
          ...activeRun,
          status: resolvedStatus,
          phase: resolvedPhase,
        },
        trace,
        activeRun.currentStep
      ),
    })
  }, [activeRun, runtimePhase, runtimeStatus, trace, updateRun])

  useEffect(() => {
    if (!activeRun || isTerminalSelfIterationRun(activeRun)) {
      return
    }

    const nextEvents = trace.filter(
      (event) =>
        event.timestamp >= activeRun.createdAt && !recordedTraceIdsRef.current.has(event.id)
    )
    if (nextEvents.isEmpty) {
      return
    }

    for (const event of nextEvents) {
      recordedTraceIdsRef.current.add(event.id)
    }

    void Promise.all(
      nextEvents.map((event) =>
        rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: activeRun.id,
          kind: 'trace',
          title: event.kind,
          summary: (<T,>(value: T) => (isPresent(value) ? value : null))(event.summary ?? event.toolName ?? event.error),
          payload: {
            traceId: event.id,
            traceKind: event.kind,
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            error: event.error,
            timestamp: event.timestamp,
          },
        })
      )
    ).then(() => {
      void loadSnapshot(activeRun.id)
    })
  }, [activeRun, loadSnapshot, trace])
}
